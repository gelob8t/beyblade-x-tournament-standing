// Run from the repository root inside firebase emulators:exec.
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { doc, collection, getDoc, getDocs, setDoc, updateDoc, writeBatch, serverTimestamp } = require("firebase/firestore");

async function verifyRules() {
  const env = await initializeTestEnvironment({ projectId: "demo-beyblade-rules" });
  const host = env.authenticatedContext("host").firestore();
  const guest = env.authenticatedContext("guest").firestore();
  const other = env.authenticatedContext("other").firestore();
  const anon = env.unauthenticatedContext().firestore();

  const invite = (db, code = "ABCDEFGHJKLM") => doc(db, "tournamentInvites", code);
  const player = (db, uid, code) => doc(invite(db, code), "players", uid);
  const ownerInvite = { ownerUid: "host", name: "Open", inviteOnly: true, open: true, count: 0 };
  const entry = () => ({ name: "Blader", createdAt: serverTimestamp() });

  function register(db, uid, count, code) {
    const batch = writeBatch(db);
    batch.set(player(db, uid, code), entry());
    batch.update(invite(db, code), { count });
    return batch.commit();
  }

  try {
    await assertSucceeds(setDoc(invite(host), ownerInvite));
    await assertSucceeds(getDoc(invite(guest)));
    await assertFails(getDoc(invite(anon)));
    await assertFails(getDocs(collection(guest, "tournamentInvites")));
    await assertFails(setDoc(player(guest, "guest"), entry()));
    await assertFails(updateDoc(invite(guest), { count: 1 }));
    await assertFails(register(guest, "other", 1));
    await assertSucceeds(register(guest, "guest", 1));
    await assertFails(register(guest, "guest", 2));
    await assertSucceeds(getDoc(player(guest, "guest")));
    await assertFails(getDoc(player(other, "guest")));
    await assertFails(getDocs(collection(invite(guest), "players")));
    await assertSucceeds(getDocs(collection(invite(host), "players")));
    await assertSucceeds(register(host, "other", 2));
    await assertFails(updateDoc(invite(guest), { open: false }));
    await assertSucceeds(updateDoc(invite(host), { open: false }));
    await assertFails(register(env.authenticatedContext("late").firestore(), "late", 3));

    const privateCode = "LMKJHGFEDCBA";
    await assertSucceeds(setDoc(invite(host, privateCode), { ...ownerInvite, inviteOnly: false }));
    await assertFails(getDoc(invite(guest, privateCode)));
    await assertFails(register(guest, "guest", 1, privateCode));
    await assertSucceeds(register(host, "guest", 1, privateCode));

    const fullCode = "ACDEFGHJKLMN";
    await assertSucceeds(setDoc(invite(host, fullCode), { ...ownerInvite, count: 32 }));
    await assertFails(register(guest, "guest", 33, fullCode));
    console.log("Tournament registration rules passed.");
  } finally {
    await env.cleanup();
  }
}

verifyRules().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
