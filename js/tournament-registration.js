import { englishText, localizedText } from "./language.js";
import {
  auth, db, collection, doc, getDoc, getDocs, onSnapshot, orderBy, query, where, limit, startAfter,
  deleteDoc, runTransaction, serverTimestamp, writeBatch,
} from "./firebase.js";
import { MAX_PLAYERS, normalizeManualPlayers, buildRegisteredTournament, validateTournamentLineup } from "./tournament.js";
import { writeTournamentAudit } from "./tournament-audit.js";

export const HOSTED_COLLECTION = "hostedTournaments";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function normalizeInviteCode(value) {
  const code = String(value ?? "").trim().toUpperCase();
  return /^[A-HJ-NP-Z2-9]{12}$/.test(code) ? code : "";
}

function makeCode(length = 12) {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) =>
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
const publicEventsRef = () => collection(db, "publicTournamentEvents");
const publicEventRef = (code) => doc(publicEventsRef(), code);
const waitlistRef = (code) => collection(inviteRef(code), "waitlist");
const waitlistInbox = (uid) => collection(db, "tournamentWaitlists", uid, "events");
const entryRef = (code, uid) => doc(db, "users", uid, "tournamentEntries", code);
const rosterChangeRef = (code) => doc(inviteRef(code), "rosterChanges", "latest");
const ballotRef = (code) => doc(inviteRef(code), "ballot", "draw");
const MAX_WAITLIST = 64;

export async function listPublicEvents(after, fromDate, throughDate) {
  const pageSize = 25;
  const snapshot = await getDocs(query(publicEventsRef(),
    ...(fromDate ? [where("date", ">=", fromDate)] : []),
    ...(throughDate ? [where("date", "<=", throughDate)] : []), orderBy("date"),
    ...(after ? [startAfter(after)] : []), limit(pageSize)));
  return {
    events: snapshot.docs.map((row) => ({ ...row.data(), code: row.id })),
    next: snapshot.docs.length === pageSize ? snapshot.docs.at(-1) : null,
    fromCache: Boolean(snapshot.metadata?.fromCache),
  };
}

export async function getPublicEvent(code) {
  return (await getDoc(publicEventRef(code))).data();
}

export function savePublicEvent(event, date, rawVenue) {
  signedInUser();
  const venue = rawVenue.trim();
  if (!venue || venue.length > 120) throw new Error("Enter a venue up to 120 characters.");
  const code = event.registrationCode;
  return runTransaction(db, async (transaction) => {
    const registration = (await transaction.get(inviteRef(code))).data();
    if (!registration?.open) throw new Error("Registration is closed.");
    transaction.set(publicEventRef(code), {
      name: event.name, format: event.format, date, venue, signupPaused: registration.signupPaused ?? false,
      ballotPhase: registration.ballotPhase ?? "",
    });
  });
}

export function removePublicEvent(code) {
  signedInUser();
  return deleteDoc(publicEventRef(code));
}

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
  batch.set(inviteRef(code), { ownerUid: uid, name, inviteOnly, open: true, count: names.length, ...(settings.deckRules ? { deckRules: settings.deckRules } : {}) });
  writeTournamentAudit(batch, uid, ref.id, { action: "created" });
  await batch.commit();
  return ref.id;
}

export function watchRegistrations(code, onChange, onError) {
  return onSnapshot(query(rosterRef(code), orderBy("createdAt")), (snap) => {
    onChange(snap.docs.map((row) => ({ ...row.data(), uid: row.id })));
  }, onError);
}

export async function readRegistrationRoster(code) {
  const snapshot = await getDocs(query(rosterRef(code), orderBy("createdAt")));
  return snapshot.docs.map((row) => ({ ...row.data(), uid: row.id }));
}

export function registrationUnavailable(registration, text = englishText) {
  if (!registration?.open) return text("registrationClosed");
  if (registration.signupPaused) return text("registrationPaused");
  if (registration.ballotPhase === "collecting") return registration.waitlistCount >= MAX_WAITLIST
    ? text("registrationBallotFull") : text("registrationBallotOpen");
  if (registration.ballotPhase === "closed") return text("registrationBallotPending");
  if (registration.count >= (registration.capacity ?? MAX_PLAYERS)) return text("registrationFull");
  if (registration.waitlistCount > 0) return text("registrationWaitlistPriority");
  return "";
}

export function ballotAllowsStart(registration) {
  const { ballotPhase, waitlistCount, count, capacity = MAX_PLAYERS } = registration ?? {};
  if (ballotPhase === "collecting" || ballotPhase === "closed") return false;
  return ballotPhase !== "drawn" || !waitlistCount || count >= capacity;
}

export async function advanceBallot(code, phase, locale = "en") {
  const { uid } = signedInUser();
  const invite = inviteRef(code);
  const listing = publicEventRef(code);
  const draw = ballotRef(code);
  const previous = { collecting: "", closed: "collecting", drawn: "closed" }[phase];
  const entries = phase === "drawn" ? (await getDocs(waitlistRef(code))).docs.map(({ id }) => id) : null;
  await runTransaction(db, async (transaction) => {
    const [lobby, published] = await Promise.all([transaction.get(invite), transaction.get(listing)]);
    const registration = lobby.data();
    if (!registration?.open || !registration.inviteOnly || registration.ownerUid !== uid) {
      throw new Error(localizedText("hostBallotUnavailable", undefined, locale));
    }
    if ((registration.ballotPhase ?? "") !== previous) throw new Error(localizedText("hostBallotPhaseChanged", undefined, locale));
    if (phase === "collecting" && (registration.waitlistCount > 0 || registration.count >= (registration.capacity ?? MAX_PLAYERS))) {
      throw new Error(localizedText("hostBallotNeedsSpot", undefined, locale));
    }
    if (entries && entries.length !== (registration.waitlistCount ?? 0)) throw new Error(localizedText("hostBallotEntriesChanged", undefined, locale));
    if (entries) transaction.set(draw, { order: shuffleBallot(entries), cursor: 0, drawnAt: serverTimestamp() });
    if (published.exists()) transaction.update(listing, { ballotPhase: phase });
    transaction.update(invite, { ballotPhase: phase });
  });
}

function shuffleBallot(entries) {
  const order = [...entries];
  const sample = new Uint32Array(1);
  const range = 2 ** 32;
  for (let i = order.length - 1; i > 0; i--) {
    const size = i + 1;
    const limit = range - (range % size);
    do { crypto.getRandomValues(sample); } while (sample[0] >= limit);
    const j = sample[0] % size;
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

export function saveRegistrationControls(code, capacity, signupPaused, waitlistEnabled, locale = "en") {
  const { uid } = signedInUser();
  const ref = inviteRef(code);
  return runTransaction(db, async (transaction) => {
    const registration = (await transaction.get(ref)).data();
    if (registration?.ownerUid !== uid) throw new Error(localizedText("regSettingsHostOnly", undefined, locale));
    if (!registration.open) throw new Error(localizedText("regSettingsClosed", undefined, locale));
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > MAX_PLAYERS) {
      throw new Error(localizedText("regSettingsRangeError", MAX_PLAYERS, locale));
    }
    if (capacity < registration.count) throw new Error(localizedText("regSettingsRosterGrew", registration.count, locale));
    const listing = publicEventRef(code);
    if (Boolean(registration.signupPaused) !== signupPaused && (await transaction.get(listing)).exists()) {
      transaction.update(listing, { signupPaused });
    }
    transaction.update(ref, { capacity, signupPaused, waitlistEnabled });
  });
}

async function register(code, selectedUid) {
  const user = signedInUser();
  const invite = inviteRef(code);
  return runTransaction(db, async (transaction) => {
    const snap = await transaction.get(invite);
    if (!snap.exists()) throw new Error("Tournament invite code not found.");
    const lobby = snap.data();
    let player = user.uid;
    if (selectedUid) {
      if (lobby.ownerUid !== user.uid) throw new Error("Only the host can add another account.");
      player = selectedUid;
    }
    const ref = doc(rosterRef(code), player);
    const existing = await transaction.get(ref);
    const membership = entryRef(code, player);
    if (existing.exists()) {
      transaction.set(membership, { name: lobby.name });
      return { name: lobby.name, joined: false };
    }
    if (!selectedUid && !lobby.inviteOnly) throw new Error("This tournament uses a host-managed roster.");
    const unavailable = registrationUnavailable(lobby);
    if (unavailable) throw new Error(unavailable);
    const card = await transaction.get(doc(db, "playerCards", player));
    if (selectedUid && !card.exists()) throw new Error("This player profile is unavailable.");
    const name = registrationName(card.data(), player === user.uid ? user.displayName : "");
    transaction.set(ref, { name, createdAt: serverTimestamp() });
    transaction.update(invite, { count: lobby.count + 1 });
    transaction.set(membership, { name: lobby.name });
    return { name: lobby.name, joined: true };
  });
}

function registrationName(card, fallback) {
  const cardName = card?.bladerName ?? card?.name;
  return (typeof cardName === "string" && cardName.trim() || fallback || "").trim().slice(0, 80) || "Blader";
}

function canJoinWaitlist(registration) {
  return registration?.open && registration.inviteOnly && !registration.signupPaused
    && (registration.waitlistCount ?? 0) < MAX_WAITLIST
    && (registration.ballotPhase === "collecting"
      || (!registration.ballotPhase && registration.waitlistEnabled
        && (registration.count >= (registration.capacity ?? MAX_PLAYERS) || registration.waitlistCount > 0)));
}

export function joinWaitlist(rawCode, ballot = false, locale = "en") {
  const user = signedInUser();
  const code = normalizeInviteCode(rawCode);
  if (!code) throw new Error(localizedText("enterValidInvite", undefined, locale));
  const invite = inviteRef(code);
  const position = doc(waitlistRef(code), user.uid);
  return runTransaction(db, async (transaction) => {
    const [lobby, queued, registered] = await Promise.all([
      transaction.get(invite), transaction.get(position), transaction.get(doc(rosterRef(code), user.uid)),
    ]);
    const registration = lobby.data();
    if (!registration) throw new Error(localizedText("waitlistStatusUnavailable", undefined, locale));
    if (registered.exists()) throw new Error(localizedText("waitlistAlreadyRegistered", undefined, locale));
    if (queued.exists()) return registration.name;
    if (!canJoinWaitlist(registration) || ballot !== (registration.ballotPhase === "collecting")) {
      throw new Error(localizedText(ballot ? "ballotJoinUnavailable" : "waitlistJoinUnavailable", undefined, locale));
    }
    const card = await transaction.get(doc(db, "playerCards", user.uid));
    transaction.set(position, { name: registrationName(card.data(), user.displayName), createdAt: serverTimestamp() });
    transaction.set(doc(waitlistInbox(user.uid), code), { name: registration.name });
    transaction.update(invite, { waitlistCount: (registration.waitlistCount ?? 0) + 1 });
    return registration.name;
  });
}

export function leaveWaitlist(code, locale = "en") {
  const { uid } = signedInUser();
  const invite = inviteRef(code);
  const position = doc(waitlistRef(code), uid);
  return runTransaction(db, async (transaction) => {
    const [lobby, queued] = await Promise.all([transaction.get(invite), transaction.get(position)]);
    if (!queued.exists()) return;
    const registration = lobby.data();
    if (!registration) throw new Error(localizedText("waitlistStatusUnavailable", undefined, locale));
    if (registration.ballotPhase === "closed") {
      throw Object.assign(new Error(localizedText("ballotWithdrawalLocked", undefined, locale)), { code: "ballot-locked" });
    }
    transaction.delete(position);
    transaction.delete(doc(waitlistInbox(uid), code));
    transaction.update(invite, { waitlistCount: registration.waitlistCount - 1 });
  });
}

export async function listMyWaitlists() {
  const { uid } = signedInUser();
  const snapshot = await getDocs(waitlistInbox(uid));
  const rows = await Promise.all(snapshot.docs.map(async (row) => {
    const invite = await getDoc(inviteRef(row.id)).catch(() => null);
    const registration = invite?.data();
    return {
      unavailable: !invite || (!registration && invite.metadata?.fromCache),
      fromCache: invite?.metadata?.fromCache,
      code: row.id, name: row.data().name, open: registration?.open, ballotPhase: registration?.ballotPhase,
      hasOpenSpot: !registration?.signupPaused && registration?.count < (registration?.capacity ?? MAX_PLAYERS),
    };
  }));
  return { entries: rows, fromCache: Boolean(snapshot.metadata?.fromCache || rows.some((row) => row.fromCache)) };
}

export function watchWaitlist(code, onChange, onError) {
  return onSnapshot(query(waitlistRef(code), orderBy("createdAt")), (snapshot) => {
    onChange(snapshot.docs.map((row) => ({ uid: row.id, name: row.data().name })));
  }, onError);
}

export async function getBallotOrder(code) {
  return (await getDoc(ballotRef(code))).data()?.order ?? [];
}

export async function promoteNextWaitlistedPlayer(code, locale = "en") {
  const { uid } = signedInUser();
  const invite = inviteRef(code);
  const next = (await getDocs(query(waitlistRef(code), orderBy("createdAt"), limit(1)))).docs[0];
  if (!next) throw new Error(localizedText("hostQueuePromoteEmpty", undefined, locale));
  return runTransaction(db, async (transaction) => {
    const [lobby, queued] = await Promise.all([transaction.get(invite), transaction.get(next.ref)]);
    const registration = lobby.data();
    if (!registration?.open || registration.ownerUid !== uid) throw new Error(localizedText("hostQueuePromoteRosterUnavailable", undefined, locale));
    if (registration.signupPaused) throw new Error(localizedText("hostQueuePromotePaused", undefined, locale));
    if (registration.count >= (registration.capacity ?? MAX_PLAYERS)) throw new Error(localizedText("hostQueuePromoteFull", undefined, locale));
    if (!queued.exists()) throw new Error(localizedText("hostQueuePromoteChanged", undefined, locale));
    return promotePlayer(transaction, code, next.id, queued, registration);
  });
}

function promotePlayer(transaction, code, uid, queued, registration) {
  const { name } = queued.data();
  transaction.set(doc(rosterRef(code), uid), { name, createdAt: serverTimestamp() });
  transaction.set(entryRef(code, uid), { name: registration.name });
  transaction.set(rosterChangeRef(code), { action: "promote", playerUid: uid, at: serverTimestamp() });
  transaction.delete(doc(waitlistRef(code), uid));
  transaction.delete(doc(waitlistInbox(uid), code));
  transaction.update(inviteRef(code), { count: registration.count + 1, waitlistCount: registration.waitlistCount - 1 });
  return name;
}

const WITHDRAWN = Symbol("withdrawn ballot entry");

async function promoteNextBallotEntry(code, hostUid, locale) {
  const draw = ballotRef(code);
  for (let i = 0; i < MAX_WAITLIST; i++) {
    const result = await runTransaction(db, async (transaction) => {
      const [lobby, ballot] = await Promise.all([transaction.get(inviteRef(code)), transaction.get(draw)]);
      const registration = lobby.data();
      if (!registration?.open || registration.ownerUid !== hostUid || registration.ballotPhase !== "drawn") {
        throw new Error(localizedText("hostBallotDrawUnavailable", undefined, locale));
      }
      if (registration.signupPaused || !registration.waitlistCount || registration.count >= (registration.capacity ?? MAX_PLAYERS)) {
        return null;
      }
      const ballotData = ballot.data();
      if (!ballotData) throw new Error(localizedText("hostBallotDrawUnavailable", undefined, locale));
      const { order, cursor } = ballotData;
      const uid = order[cursor];
      if (!uid) throw new Error(localizedText("hostBallotOrderExhausted", undefined, locale));
      const queued = await transaction.get(doc(waitlistRef(code), uid));
      transaction.update(draw, { cursor: cursor + 1 });
      return queued.exists() ? promotePlayer(transaction, code, uid, queued, registration) : WITHDRAWN;
    });
    if (result !== WITHDRAWN) return result;
  }
  return null;
}

export async function confirmDrawnPlayers(code, locale = "en") {
  const { uid } = signedInUser();
  let confirmed = 0;
  while (confirmed < MAX_PLAYERS && await promoteNextBallotEntry(code, uid, locale)) confirmed++;
  return confirmed;
}

export function removeRegisteredPlayer(code, playerUid) {
  const { uid } = signedInUser();
  const invite = inviteRef(code);
  const player = doc(rosterRef(code), playerUid);
  return runTransaction(db, async (transaction) => {
    const [lobby, row] = await Promise.all([transaction.get(invite), transaction.get(player)]);
    const registration = lobby.data();
    if (!registration?.open || registration.ownerUid !== uid) throw new Error("The roster is unavailable.");
    if (!row.exists()) throw new Error("This player is no longer on the roster.");
    const pass = row.data().checkInPass;
    if (pass) {
      const ticket = checkInPassRef(code, pass);
      if ((await transaction.get(ticket)).exists()) transaction.delete(ticket);
    }
    transaction.delete(player);
    transaction.delete(entryRef(code, playerUid));
    transaction.set(rosterChangeRef(code), { action: "remove", playerUid, at: serverTimestamp() });
    transaction.update(invite, { count: registration.count - 1 });
  });
}

export async function findBladers(rawName, friendCards = {}) {
  signedInUser();
  const prefix = rawName.trim().toLowerCase();
  if ([...prefix].length < 2) throw new Error("Enter at least two characters of the blader name.");
  const friends = Object.entries(friendCards).flatMap(([uid, card]) => {
    const name = String(card?.bladerName ?? card?.name ?? "").trim();
    return name.toLowerCase().startsWith(prefix) ? [{ uid, name, region: card.region }] : [];
  });

  let directory = [];
  try {
    const results = await getDocs(query(collection(db, "bladerDirectory"),
      where("searchName", ">=", prefix), where("searchName", "<=", prefix + "\u{10ffff}"),
      orderBy("searchName"), limit(20)));
    directory = results.docs.map((row) => ({ ...row.data(), uid: row.id }));
  } catch (error) {
    if (!friends.length) throw error;
    return friends;
  }

  const matches = new Map(friends.map((player) => [player.uid, player]));
  for (const player of directory) {
    if (!matches.has(player.uid)) matches.set(player.uid, player);
  }
  return [...matches.values()];
}

export function addAccount(code, playerUid) {
  return register(code, playerUid);
}

export async function getInviteDetails(rawCode, text = englishText) {
  const code = normalizeInviteCode(rawCode);
  if (!code) throw new Error(text("invalidInvite"));
  try {
    const registration = (await getDoc(inviteRef(code))).data();
    if (registration?.inviteOnly) {
      const unavailable = registrationUnavailable(registration, text);
      const uid = auth.currentUser?.uid;
      const alreadyJoined = Boolean(unavailable && uid && (await getDoc(doc(rosterRef(code), uid))).exists());
      const waitlisted = Boolean(uid && registration.waitlistCount > 0 && (await getDoc(doc(waitlistRef(code), uid))).exists());
      return {
        name: registration.name, unavailable, alreadyJoined, waitlisted, canWaitlist: canJoinWaitlist(registration),
        ballotPhase: registration.ballotPhase,
      };
    }
  } catch (error) {
    if (error.code !== "permission-denied") throw error;
  }
  throw new Error(text("unavailableInvite"));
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
  const change = rosterChangeRef(draft.registrationCode);
  const previousChange = (await getDoc(change)).data()?.at;
  // A removal and a promotion can leave the total unchanged.
  const accounts = await readRegistrationRoster(draft.registrationCode);
  await runTransaction(db, async (transaction) => {
    const [current, registration, latestChange] = await Promise.all([
      transaction.get(event), transaction.get(invite), transaction.get(change),
    ]);
    if (!current.data()?.draft || !registration.data()?.open) throw new Error("This tournament has already started.");
    if (!ballotAllowsStart(registration.data())) throw new Error("Complete the ballot and confirm the available spots before starting.");
    const latest = latestChange.data()?.at;
    if (registration.data().count !== current.data().names.length + accounts.length
      || (latest && (!previousChange || !latest.isEqual(previousChange)))) {
      throw new Error("The roster changed. Start the tournament again to include the latest players.");
    }
    const tournament = buildRegisteredTournament(current.data(), accounts);
    transaction.set(event, {
      ...tournament,
      ...(current.data().settings.deckRules ? { deckRules: current.data().settings.deckRules } : {}),
      ...(current.data().challongeUrl ? { challongeUrl: current.data().challongeUrl } : {}),
      registrationCode: draft.registrationCode,
      createdAt: current.data().createdAt,
      startedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    transaction.update(invite, { open: false, lineupPhase: lineupPhase(tournament) });
    transaction.delete(publicEventRef(draft.registrationCode));
    writeTournamentAudit(transaction, uid, draft.id, { action: "started" });
  });
}

export function lineupPhase(event) {
  return event.champion === null && event.phase === "qualifying" ? "qualifying" : "locked";
}

export function updateLineupPhase(transaction, event, previousPhase) {
  if (event.registrationCode && lineupPhase(event) !== previousPhase) {
    transaction.update(inviteRef(event.registrationCode), { lineupPhase: lineupPhase(event) });
  }
}

export async function readMatchLineups(transaction, event, match) {
  const load = async (player) => {
    const uid = event.playerUids?.[player];
    const lineup = uid ? (await transaction.get(doc(rosterRef(event.registrationCode), uid))).data()?.lineup ?? []
      : event.guestLineups?.[player] ?? [];
    try {
      validateTournamentLineup(lineup, event.deckRules);
    } catch (error) {
      throw new Error(`${event.players[player]}: ${error.message}`);
    }
    return lineup;
  };
  const [a, b] = await Promise.all([load(match.a), load(match.b)]);
  return { a, b };
}

function tournamentEntries(snapshot) {
  return snapshot.docs.map((row) => ({ code: row.id, name: row.data().name }))
    .filter(({ code }) => normalizeInviteCode(code) === code);
}

export async function listMyTournamentEntries() {
  const { uid } = signedInUser();
  return tournamentEntries(await getDocs(collection(db, "users", uid, "tournamentEntries")));
}

export function watchMyTournamentEntries(onChange, onError) {
  return onSnapshot(collection(db, "users", auth.currentUser.uid, "tournamentEntries"),
    (snapshot) => onChange(tournamentEntries(snapshot)), onError);
}

export function watchTournamentRegistration(code, onChange, onError) {
  return onSnapshot(inviteRef(code), (snapshot) => onChange(snapshot.data()), onError);
}

export function setPlayerCheckIn(code, playerUid, checkedIn) {
  signedInUser();
  return runTransaction(db, async (transaction) => {
    const ref = doc(rosterRef(code), playerUid);
    const player = (await transaction.get(ref)).data();
    await writeHostCheckIn(transaction, code, ref, player, checkedIn);
  });
}

const checkInPassRef = (code, pass) => doc(inviteRef(code), "checkInPasses", pass);

async function writeHostCheckIn(transaction, code, ref, player, checkedIn) {
  const checkedInAt = checkedIn ? serverTimestamp() : null;
  if (player.checkInPass) {
    const passRef = checkInPassRef(code, player.checkInPass);
    if ((await transaction.get(passRef)).exists()) transaction.update(passRef, { checkedInAt });
  }
  transaction.update(ref, { checkedInAt });
}

export function normalizeCheckInPass(value) {
  const pass = String(value ?? "").trim().toUpperCase();
  return /^[A-HJ-NP-Z2-9]{16}$/.test(pass) ? pass : "";
}

export async function getMyCheckInPass(code, text = englishText) {
  const { uid } = signedInUser();
  const ref = doc(rosterRef(code), uid);
  return runTransaction(db, async (transaction) => {
    const [lobby, player] = await Promise.all([transaction.get(inviteRef(code)), transaction.get(ref)]);
    if (!player.exists()) throw new Error(text("checkInRegistrationUnavailable"));
    if (!lobby.data()?.open) throw new Error(text("checkInClosed"));
    const { checkedInAt } = player.data();
    if (checkedInAt) return { checkedIn: true, checkedInAt };

    const { checkInPass: existing, name } = player.data();
    const pass = existing || makeCode(16);
    const passRef = checkInPassRef(code, pass);
    if (!existing || !(await transaction.get(passRef)).exists()) {
      transaction.set(passRef, { playerUid: uid, name, checkedInAt: null });
    }
    if (!existing) transaction.update(ref, { checkInPass: pass });
    return { pass };
  });
}

export async function checkInWithPass(code, value, text = englishText) {
  const { uid } = signedInUser();
  const pass = normalizeCheckInPass(value);
  if (!pass) throw new Error(text("checkInCodeLength"));

  const invite = inviteRef(code);
  const lobby = (await getDoc(invite)).data();
  if (lobby?.ownerUid !== uid) throw new Error(text("checkInHostOnly"));
  if (!lobby.open) throw new Error(text("checkInClosed"));
  const matches = await getDocs(query(rosterRef(code), where("checkInPass", "==", pass), limit(2)));
  if (matches.docs.length !== 1) throw new Error(text("checkInPassNotFound"));

  const ref = matches.docs[0].ref;
  return runTransaction(db, async (transaction) => {
    const [currentLobby, player] = await Promise.all([transaction.get(invite), transaction.get(ref)]);
    if (!currentLobby.data()?.open) throw new Error(text("checkInClosed"));
    const data = player.data();
    if (data?.checkInPass !== pass) throw new Error(text("checkInPassExpired"));
    if (data.checkedInAt) return { name: data.name, alreadyCheckedIn: true };
    await writeHostCheckIn(transaction, code, ref, data, true);
    return { name: data.name, alreadyCheckedIn: false };
  });
}

function checkInStaffCollection(code) {
  return collection(inviteRef(code), "checkInStaff");
}

function checkInAssignments(uid) {
  return collection(db, "checkInAssignments", uid, "events");
}

export function watchCheckInStaff(code, onChange, onError) {
  return onSnapshot(checkInStaffCollection(code), (snapshot) => {
    onChange(snapshot.docs.map((row) => ({ uid: row.id, name: row.data().name })));
  }, onError);
}

export function changeCheckInStaff(event, uid, name) {
  signedInUser();
  const staff = doc(checkInStaffCollection(event.registrationCode), uid);
  const assignment = doc(checkInAssignments(uid), event.registrationCode);
  const batch = writeBatch(db);
  if (name) {
    batch.set(staff, { name });
    batch.set(assignment, { eventName: event.name });
  } else {
    batch.delete(staff);
    batch.delete(assignment);
  }
  return batch.commit();
}

export async function listMyCheckInAssignments() {
  const { uid } = signedInUser();
  const snapshot = await getDocs(checkInAssignments(uid));
  return snapshot.docs.map((row) => ({ code: row.id, name: row.data().eventName }));
}

export async function staffCheckInWithPass(code, value, text = englishText) {
  signedInUser();
  const pass = normalizeCheckInPass(value);
  if (!pass) throw new Error(text("checkInCodeLength"));

  try {
    return await runTransaction(db, async (transaction) => {
      const passRef = checkInPassRef(code, pass);
      const ticket = (await transaction.get(passRef)).data();
      if (!ticket) throw new Error(text("checkInReopenPass"));
      const { name, playerUid } = ticket;
      if (ticket.checkedInAt) return { name, alreadyCheckedIn: true };
      const checkedInAt = serverTimestamp();
      transaction.update(passRef, { checkedInAt });
      transaction.update(doc(rosterRef(code), playerUid), { checkedInAt });
      return { name, alreadyCheckedIn: false };
    });
  } catch (error) {
    if (error.code === "permission-denied") throw new Error(text("checkInStaffAccessEnded"));
    throw error;
  }
}

export async function getMyLineup(code, locale = "en") {
  const { uid } = signedInUser();
  const [lobby, player] = await Promise.all([getDoc(inviteRef(code)), getDoc(doc(rosterRef(code), uid))]);
  if (!lobby.exists() || !player.exists()) throw new Error(localizedText("playerLineupUnavailable", undefined, locale));
  return {
    lineup: player.data().lineup ?? [],
    deckRules: lobby.data().deckRules,
    editable: lobby.data().open || lobby.data().lineupPhase === "qualifying",
  };
}

export async function saveMyLineup(code, lineup, locale = "en") {
  const { uid } = signedInUser();
  if (lineup.length < 1 || lineup.length > 5 || lineup.some((combo) => !combo || combo.length > 160)) {
    throw new Error(localizedText("playerLineupComboLimit", undefined, locale));
  }
  await runTransaction(db, async (transaction) => {
    const lobby = (await transaction.get(inviteRef(code))).data();
    if (!lobby || (!lobby.open && lobby.lineupPhase !== "qualifying")) {
      throw new Error(localizedText("playerLineupSaveLocked", undefined, locale));
    }
    validateTournamentLineup(lineup, lobby.deckRules, locale);
    transaction.update(doc(rosterRef(code), uid), { lineup });
  });
}
