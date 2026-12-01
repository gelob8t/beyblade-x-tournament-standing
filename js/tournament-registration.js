import {
  auth, db, collection, doc, getDoc, getDocs, onSnapshot, orderBy, query,
  runTransaction, serverTimestamp, writeBatch,
} from "./firebase.js";
import { MAX_PLAYERS, normalizeManualPlayers, buildRegisteredTournament } from "./tournament.js";

export const HOSTED_COLLECTION = "hostedTournaments";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function normalizeInviteCode(value) {
  const code = String(value ?? "").trim().toUpperCase();
  return /^[A-HJ-NP-Z2-9]{12}$/.test(code) ? code : "";
}

function makeCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");
}

function signedInUser() {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in to manage tournament registration.");
  if (!navigator.onLine) throw new Error("Connect to the internet to manage tournament registration.");
  return user;
}

const inviteRef = (code) => doc(db, "tournamentInvites", code);
const rosterRef = (code) => collection(inviteRef(code), "players");

export async function createRegistration(settings, rawNames, inviteOnly) {
  const { uid } = signedInUser();
  const name = settings.name.trim();
  if (!name || name.length > 100) throw new Error("Enter a tournament name up to 100 characters.");
  const names = normalizeManualPlayers(rawNames);
  const ref = doc(collection(db, "users", uid, HOSTED_COLLECTION));
  const code = makeCode();
  const batch = writeBatch(db);
  batch.set(ref, {
    name, format: settings.format, names, settings, registrationCode: code,
    draft: true, inviteOnly, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  batch.set(inviteRef(code), { ownerUid: uid, name, inviteOnly, open: true, count: names.length });
  await batch.commit();
  return ref.id;
}

export function watchRegistrations(code, onChange, onError) {
  return onSnapshot(query(rosterRef(code), orderBy("createdAt")), (snap) => {
    onChange(snap.docs.map((row) => ({ ...row.data(), uid: row.id })));
  }, onError);
}

async function register(code, manualCode) {
  const user = signedInUser();
  const invite = inviteRef(code);
  return runTransaction(db, async (transaction) => {
    const snap = await transaction.get(invite);
    if (!snap.exists()) throw new Error("Tournament invite code not found.");
    const lobby = snap.data();
    let player = user.uid;
    if (manualCode) {
      if (lobby.ownerUid !== user.uid) throw new Error("Only the host can add another account.");
      const account = await transaction.get(doc(db, "friendCodes", manualCode));
      if (!account.exists()) throw new Error("No account matches that friend code.");
      player = account.data().uid;
    }
    const ref = doc(rosterRef(code), player);
    const existing = await transaction.get(ref);
    if (existing.exists()) return { name: lobby.name, joined: false };
    if (!lobby.open) throw new Error("Registration is closed.");
    if (!manualCode && !lobby.inviteOnly) throw new Error("This tournament uses a host-managed roster.");
    if (lobby.count >= MAX_PLAYERS) throw new Error("This tournament is full.");
    const card = await transaction.get(doc(db, "playerCards", player));
    const cardName = card.data()?.name;
    const fallback = player === user.uid ? user.displayName : "";
    const name = (typeof cardName === "string" && cardName.trim() || fallback || "Blader").trim().slice(0, 80);
    transaction.set(ref, { name: name || "Blader", createdAt: serverTimestamp() });
    transaction.update(invite, { count: lobby.count + 1 });
    return { name: lobby.name, joined: true };
  });
}

export function addAccount(code, rawFriendCode) {
  const friendCode = String(rawFriendCode).trim().toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(friendCode)) throw new Error("Enter the player's six-character friend code.");
  return register(code, friendCode);
}

export async function getInviteName(rawCode) {
  const code = normalizeInviteCode(rawCode);
  if (!code) throw new Error("This tournament invite code is invalid.");
  try {
    const snap = await getDoc(inviteRef(code));
    if (snap.data()?.inviteOnly) return snap.data().name;
  } catch (error) {
    if (error.code !== "permission-denied") throw error;
  }
  throw new Error("This tournament invite is unavailable.");
}

export async function joinRegistration(rawCode) {
  const code = normalizeInviteCode(rawCode);
  if (!code) throw new Error("Enter a valid 12-character tournament invite code.");
  try {
    return await register(code);
  } catch (error) {
    if (error.code === "permission-denied") throw new Error("This tournament invite is unavailable.");
    throw error;
  }
}

export async function startRegistration(draft) {
  const { uid } = signedInUser();
  const invite = inviteRef(draft.registrationCode);
  const event = doc(db, "users", uid, HOSTED_COLLECTION, draft.id);
  // The total is checked inside the transaction so a concurrent signup cannot be dropped.
  const roster = await getDocs(query(rosterRef(draft.registrationCode), orderBy("createdAt")));
  const accounts = roster.docs.map((row) => ({ ...row.data(), uid: row.id }));
  await runTransaction(db, async (transaction) => {
    const [current, registration] = await Promise.all([transaction.get(event), transaction.get(invite)]);
    if (!current.data()?.draft || !registration.data()?.open) throw new Error("This tournament has already started.");
    if (registration.data().count !== current.data().names.length + accounts.length) {
      throw new Error("The roster changed. Start the tournament again to include the latest players.");
    }
    const tournament = buildRegisteredTournament(current.data(), accounts);
    transaction.set(event, { ...tournament, createdAt: current.data().createdAt, updatedAt: serverTimestamp() });
    transaction.update(invite, { open: false });
  });
}
