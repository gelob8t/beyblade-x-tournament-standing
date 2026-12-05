// Run from the repository root inside firebase emulators:exec.
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { doc, collection, getDoc, getDocs, query, where, orderBy, limit, deleteDoc, setDoc, updateDoc, writeBatch, serverTimestamp } = require("firebase/firestore");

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

    const publicCode = "DEFGHJKLMNPQ";
    const listing = (db, code = publicCode) => doc(db, "publicTournamentEvents", code);
    const publicFeed = (db) => collection(db, "publicTournamentEvents");
    const publicDetails = { name: "Open", date: "2027-01-16", venue: "Bay Hall, Manila", format: "swiss" };
    const publicInvite = invite(host, publicCode);
    await assertSucceeds(setDoc(publicInvite, ownerInvite));
    await assertFails(setDoc(listing(host, privateCode), publicDetails));
    await assertFails(setDoc(listing(other), publicDetails));
    await assertFails(setDoc(listing(anon), publicDetails));
    await assertFails(setDoc(listing(host), { ...publicDetails, roster: ["Blader"] }));
    await assertFails(setDoc(listing(host), { ...publicDetails, name: "Wrong event" }));
    await assertFails(setDoc(listing(host), { ...publicDetails, date: "2027-13-99" }));
    const unlisted = await assertSucceeds(getDocs(query(publicFeed(anon), limit(25))));
    if (!unlisted.empty) throw new Error("Unlisted tournament appeared publicly.");
    await assertSucceeds(setDoc(listing(host), publicDetails));
    await assertSucceeds(getDoc(listing(anon)));
    await assertFails(getDocs(publicFeed(anon)));
    await assertFails(getDocs(query(publicFeed(anon), limit(51))));
    const published = await assertSucceeds(getDocs(query(publicFeed(anon), limit(25))));
    if (published.size !== 1 || published.docs[0].id !== publicCode) throw new Error("Published tournament was missing.");
    const publicEventsFrom = (date) => query(publicFeed(anon), where("date", ">=", date), orderBy("date"), limit(25));
    const fromEventDay = await assertSucceeds(getDocs(publicEventsFrom(publicDetails.date)));
    const fromTomorrow = await assertSucceeds(getDocs(publicEventsFrom("2027-01-17")));
    if (fromEventDay.docs[0]?.id !== publicCode || !fromTomorrow.empty) throw new Error("Public dates were filtered incorrectly.");
    await assertFails(getDoc(invite(anon, publicCode)));
    await assertFails(register(anon, "anonymous", 1, publicCode));
    await assertSucceeds(register(guest, "guest", 1, publicCode));
    await assertFails(getDoc(player(anon, "guest", publicCode)));
    await assertFails(getDocs(collection(invite(guest, publicCode), "players")));
    await assertFails(deleteDoc(listing(other)));
    await assertSucceeds(deleteDoc(listing(host)));
    await assertSucceeds(register(other, "other", 2, publicCode));
    await assertSucceeds(setDoc(listing(host), publicDetails));
    const controls = (capacity, signupPaused = false) => ({ capacity, signupPaused });
    await assertFails(updateDoc(invite(guest, publicCode), controls(3)));
    await assertFails(updateDoc(publicInvite, controls(1)));
    await assertFails(updateDoc(publicInvite, controls(33)));
    await assertFails(updateDoc(publicInvite, controls(2.5)));
    await assertFails(updateDoc(publicInvite, controls(2, "yes")));
    await assertSucceeds(updateDoc(publicInvite, controls(2)));
    const third = env.authenticatedContext("third").firestore();
    const fourth = env.authenticatedContext("fourth").firestore();
    await assertFails(register(third, "third", 3, publicCode));
    await assertFails(register(host, "third", 3, publicCode));
    await assertFails(updateDoc(publicInvite, controls(3, true)));
    await assertFails(updateDoc(listing(host), { signupPaused: true }));
    function changeControls(capacity, signupPaused) {
      const batch = writeBatch(host);
      batch.update(publicInvite, controls(capacity, signupPaused));
      batch.update(listing(host), { signupPaused });
      return batch.commit();
    }
    await assertSucceeds(changeControls(3, true));
    const pausedListing = await assertSucceeds(getDoc(listing(anon)));
    if (pausedListing.data().signupPaused !== true) throw new Error("Public registration status was stale.");
    await assertFails(register(third, "third", 3, publicCode));
    await assertFails(register(host, "third", 3, publicCode));
    await assertSucceeds(updateDoc(player(guest, "guest", publicCode), { lineup: ["Dran Sword · 3-60 · Flat"] }));
    await assertSucceeds(updateDoc(player(host, "guest", publicCode), { checkedInAt: serverTimestamp() }));
    await assertSucceeds(changeControls(3, false));
    const lastSpot = await Promise.allSettled([register(third, "third", 3, publicCode), register(fourth, "fourth", 3, publicCode)]);
    if (lastSpot.filter(({ status }) => status === "fulfilled").length !== 1) {
      throw new Error("The last registration spot must go to exactly one player.");
    }
    await assertFails(updateDoc(publicInvite, controls(2)));
    console.log("Tournament registration controls passed.");
    await assertFails(updateDoc(publicInvite, { open: false }));
    const closePublic = writeBatch(host);
    closePublic.update(publicInvite, { open: false });
    closePublic.delete(listing(host));
    await assertSucceeds(closePublic.commit());
    const closed = await assertSucceeds(getDocs(query(publicFeed(anon), limit(25))));
    if (!closed.empty) throw new Error("Closed tournament remained publicly visible.");
    await assertFails(setDoc(listing(host), publicDetails));
    await assertFails(updateDoc(publicInvite, controls(4)));
    console.log("Public tournament discovery permissions passed.");

    const waitCode = "EFGHJKLMNPQR";
    const waitInvite = invite(host, waitCode);
    const waitRow = (db, uid) => doc(invite(db, waitCode), "waitlist", uid);
    const waitInbox = (db, uid) => doc(db, "tournamentWaitlists", uid, "events", waitCode);
    const waitMembership = (db, uid) => doc(db, "users", uid, "tournamentEntries", waitCode);
    const rosterChange = (db) => doc(invite(db, waitCode), "rosterChanges", "latest");
    function queuePlayer(db, uid, count) {
      const batch = writeBatch(db);
      batch.set(waitRow(db, uid), entry());
      batch.set(waitInbox(db, uid), { name: "Open" });
      batch.update(invite(db, waitCode), { waitlistCount: count });
      return batch.commit();
    }
    function leaveQueue(db, uid, count) {
      const batch = writeBatch(db);
      batch.delete(waitRow(db, uid));
      batch.delete(waitInbox(db, uid));
      batch.update(invite(db, waitCode), { waitlistCount: count });
      return batch.commit();
    }
    await assertSucceeds(setDoc(waitInvite, ownerInvite));
    await assertSucceeds(updateDoc(waitInvite, { ...controls(2), waitlistEnabled: true }));
    await assertFails(queuePlayer(third, "third", 1));
    await assertSucceeds(register(guest, "guest", 1, waitCode));
    await assertSucceeds(register(other, "other", 2, waitCode));
    await assertFails(queuePlayer(other, "other", 1));
    await assertFails(updateDoc(invite(third, waitCode), { waitlistCount: 1 }));
    await assertFails(setDoc(waitInbox(third, "third"), { name: "Open" }));
    await assertSucceeds(queuePlayer(third, "third", 1));
    await assertFails(queuePlayer(third, "third", 2));
    await assertSucceeds(queuePlayer(fourth, "fourth", 2));
    await assertFails(getDoc(waitRow(third, "fourth")));
    await assertFails(getDoc(waitInbox(third, "fourth")));
    await assertFails(getDoc(waitRow(anon, "third")));
    await assertFails(getDocs(collection(invite(third, waitCode), "waitlist")));
    await assertSucceeds(getDocs(collection(invite(host, waitCode), "waitlist")));
    await assertFails(leaveQueue(third, "fourth", 1));
    await assertSucceeds(leaveQueue(fourth, "fourth", 1));

    const oldPass = "ABCDEFGHJKLMNPQR";
    const guestTicket = (db) => doc(invite(db, waitCode), "checkInPasses", oldPass);
    await assertSucceeds(setDoc(waitMembership(host, "guest"), { name: "Open" }));
    const issueWaitPass = writeBatch(guest);
    issueWaitPass.update(player(guest, "guest", waitCode), { checkInPass: oldPass });
    issueWaitPass.set(guestTicket(guest), { playerUid: "guest", name: "Blader", checkedInAt: null });
    await assertSucceeds(issueWaitPass.commit());
    await assertFails(updateDoc(waitInvite, { count: 1 }));
    await assertFails(deleteDoc(player(host, "guest", waitCode)));
    const removeConfirmed = writeBatch(host);
    removeConfirmed.delete(player(host, "guest", waitCode));
    removeConfirmed.delete(waitMembership(host, "guest"));
    removeConfirmed.delete(guestTicket(host));
    removeConfirmed.set(rosterChange(host), { action: "remove", playerUid: "guest", at: serverTimestamp() });
    removeConfirmed.update(waitInvite, { count: 1 });
    await assertSucceeds(removeConfirmed.commit());
    if ((await getDoc(guestTicket(host))).exists() || (await getDoc(waitMembership(guest, "guest"))).exists()) {
      throw new Error("Removing a confirmed player left registration data behind.");
    }
    await assertFails(register(guest, "guest", 2, waitCode));
    await assertFails(register(host, "guest", 2, waitCode));
    await assertFails(updateDoc(waitInvite, { count: 2, waitlistCount: 0 }));
    await assertFails(register(third, "third", 2, waitCode));
    const promote = writeBatch(host);
    promote.set(player(host, "third", waitCode), entry());
    promote.set(waitMembership(host, "third"), { name: "Open" });
    promote.set(rosterChange(host), { action: "promote", playerUid: "third", at: serverTimestamp() });
    promote.delete(waitRow(host, "third"));
    promote.delete(waitInbox(host, "third"));
    promote.update(waitInvite, { count: 2, waitlistCount: 0 });
    await assertSucceeds(promote.commit());
    if ((await getDoc(waitInbox(third, "third"))).exists() || !(await getDoc(waitMembership(third, "third"))).exists()) {
      throw new Error("Promotion did not update the player's registration.");
    }
    await assertSucceeds(queuePlayer(fourth, "fourth", 1));
    await assertSucceeds(updateDoc(waitInvite, { open: false }));
    await assertSucceeds(leaveQueue(fourth, "fourth", 0));
    console.log("Tournament waitlist permissions passed.");

    const feeCode = "NPQRSTUVWXYZ";
    const feeInvite = invite(host, feeCode);
    const fee = (db) => doc(invite(db, feeCode), "entryFees", "main");
    const receipt = (db, uid = "guest") => doc(invite(db, feeCode), "paymentReceipts", uid);
    const rate = { amount: 15000, currency: "PHP" };
    const payment = { ...rate, paidAt: serverTimestamp(), voidedAt: null };
    await assertSucceeds(setDoc(feeInvite, ownerInvite));
    await assertSucceededFeeRules();
    async function assertSucceededFeeRules() {
      await assertFails(setDoc(fee(guest), rate));
      await assertFails(setDoc(fee(host), { ...rate, amount: -1 }));
      await assertFails(setDoc(fee(host), { ...rate, currency: "ZZZ" }));
      await assertSucceeds(setDoc(fee(host), rate));
      await assertSucceeds(getDoc(fee(guest)));
      await assertFails(getDoc(fee(anon)));
      await assertFails(setDoc(receipt(host), payment));
      await assertSucceeds(register(guest, "guest", 1, feeCode));
      await assertFails(setDoc(receipt(guest), payment));
      await assertFails(setDoc(receipt(host), { ...payment, amount: 1 }));
      await assertSucceeds(setDoc(receipt(host), payment));
      await assertSucceeds(getDoc(receipt(guest)));
      await assertFails(getDoc(receipt(other)));
      await assertFails(getDocs(collection(invite(guest, feeCode), "paymentReceipts")));
      await assertFails(updateDoc(receipt(guest), { voidedAt: serverTimestamp() }));
      await assertFails(updateDoc(receipt(host), { amount: 1, voidedAt: serverTimestamp() }));
      await assertSucceeds(updateDoc(feeInvite, { open: false }));
      await assertFails(setDoc(fee(host), { ...rate, amount: 1 }));
      await assertSucceeds(updateDoc(receipt(host), { voidedAt: serverTimestamp() }));
      await assertSucceeds(setDoc(receipt(host), payment));
      await assertFails(deleteDoc(receipt(host)));
      console.log("Private entry fees and payment confirmations passed.");
    }

    const chatCode = "JKLMNPQRSTUV";
    const chatInvite = invite(host, chatCode);
    const chatSettings = (db) => doc(invite(db, chatCode), "chatSettings", "main");
    const message = (db, id) => doc(invite(db, chatCode), "chatMessages", id);
    const postLimit = (db, uid) => doc(invite(db, chatCode), "chatPostLimits", uid);
    const history = (db) => query(collection(invite(db, chatCode), "chatMessages"), limit(40));
    function post(db, uid, id, author, fromHost, text = "Meet at the desk.") {
      const batch = writeBatch(db);
      batch.set(message(db, id), { author, host: fromHost, text, createdAt: serverTimestamp() });
      batch.set(postLimit(db, uid), { messageId: id, at: serverTimestamp() });
      return batch.commit();
    }
    await assertSucceeds(setDoc(chatInvite, ownerInvite));
    await assertSucceeds(register(guest, "guest", 1, chatCode));
    await assertSucceeds(getDoc(chatSettings(guest)));
    await assertFails(getDoc(chatSettings(other)));
    await assertFails(setDoc(chatSettings(guest), { mode: "conversation" }));
    await assertFails(setDoc(chatSettings(host), { mode: "public" }));
    await assertFails(post(host, "host", "before-open", "Host", true));
    await assertSucceeds(setDoc(chatSettings(host), { mode: "announcements" }));
    await assertSucceeds(post(host, "host", "announcement", "Host", true));
    await assertFails(post(host, "host", "too-quick", "Host", true));
    await assertSucceeds(getDocs(history(guest)));
    await assertFails(getDocs(history(other)));
    await assertFails(getDocs(history(anon)));
    await assertFails(getDocs(query(collection(invite(guest, chatCode), "chatMessages"), limit(41))));
    await assertFails(post(guest, "guest", "no-replies", "Blader", false));
    await assertSucceeds(setDoc(chatSettings(host), { mode: "conversation" }));
    await assertFails(post(guest, "guest", "spoof-host", "Host", true));
    await assertFails(post(guest, "guest", "spoof-name", "Someone else", false));
    await assertFails(post(guest, "guest", "long-message", "Blader", false, "a".repeat(501)));
    await assertFails(setDoc(message(guest, "without-rate-limit"), {
      author: "Blader", host: false, text: "One message", createdAt: serverTimestamp(),
    }));
    await assertSucceeds(post(guest, "guest", "reply", "Blader", false));
    await assertFails(deleteDoc(message(guest, "announcement")));
    await assertFails(getDoc(postLimit(guest, "host")));
    await assertSucceeds(deleteDoc(message(host, "reply")));
    await assertSucceeds(setDoc(chatSettings(host), { mode: "off" }));
    await assertFails(getDocs(history(guest)));
    console.log("Private event chat permissions passed.");

    const ballotCode = "FGHJKLMNPQRS";
    const ballotInvite = invite(host, ballotCode);
    const ballotDraw = (db) => doc(invite(db, ballotCode), "ballot", "draw");
    const ballotRow = (db, uid) => doc(invite(db, ballotCode), "waitlist", uid);
    const ballotInbox = (db, uid) => doc(db, "tournamentWaitlists", uid, "events", ballotCode);
    const ballotChange = doc(ballotInvite, "rosterChanges", "latest");
    const fifth = env.authenticatedContext("fifth").firestore();
    function ballotEntry(db, uid, count) {
      const batch = writeBatch(db);
      batch.set(ballotRow(db, uid), entry());
      batch.set(ballotInbox(db, uid), { name: "Open" });
      batch.update(invite(db, ballotCode), { waitlistCount: count });
      return batch.commit();
    }
    function ballotPhase(phase, order) {
      const batch = writeBatch(host);
      batch.update(ballotInvite, { ballotPhase: phase });
      batch.update(listing(host, ballotCode), { ballotPhase: phase });
      if (order) batch.set(ballotDraw(host), { order, cursor: 0, drawnAt: serverTimestamp() });
      return batch.commit();
    }
    function withdrawBallot(db, uid, count) {
      const batch = writeBatch(db);
      batch.delete(ballotRow(db, uid));
      batch.delete(ballotInbox(db, uid));
      batch.update(invite(db, ballotCode), { waitlistCount: count });
      return batch.commit();
    }
    function confirmBallotPlayer(uid, cursor) {
      const batch = writeBatch(host);
      batch.set(player(host, uid, ballotCode), entry());
      batch.set(doc(host, "users", uid, "tournamentEntries", ballotCode), { name: "Open" });
      batch.set(ballotChange, { action: "promote", playerUid: uid, at: serverTimestamp() });
      batch.delete(ballotRow(host, uid));
      batch.delete(ballotInbox(host, uid));
      batch.update(ballotInvite, { count: 2, waitlistCount: 1 });
      batch.update(ballotDraw(host), { cursor });
      return batch.commit();
    }
    function startBallotEvent() {
      const batch = writeBatch(host);
      batch.update(ballotInvite, { open: false });
      batch.delete(listing(host, ballotCode));
      return batch.commit();
    }
    await assertSucceeds(setDoc(ballotInvite, ownerInvite));
    await assertSucceeds(updateDoc(ballotInvite, controls(2)));
    await assertSucceeds(setDoc(listing(host, ballotCode), publicDetails));
    await assertSucceeds(register(guest, "guest", 1, ballotCode));
    await assertFails(updateDoc(invite(third, ballotCode), { ballotPhase: "collecting" }));
    await assertFails(updateDoc(ballotInvite, { ballotPhase: "collecting" }));
    await assertSucceeds(ballotPhase("collecting"));
    await assertFails(register(third, "third", 2, ballotCode));
    await assertFails(register(host, "third", 2, ballotCode));
    await assertSucceeds(ballotEntry(third, "third", 1));
    await assertSucceeds(ballotEntry(fourth, "fourth", 2));
    await assertSucceeds(ballotEntry(fifth, "fifth", 3));
    await assertFails(ballotPhase("drawn", ["third", "fourth", "fifth"]));
    await assertFails(startBallotEvent());
    await assertSucceeds(ballotPhase("closed"));
    await assertFails(ballotPhase("collecting"));
    await assertFails(withdrawBallot(third, "third", 2));
    await assertFails(ballotEntry(other, "other", 4));
    await assertFails(ballotPhase("drawn"));
    await assertFails(ballotPhase("drawn", ["third"]));
    await assertFails(ballotPhase("drawn", ["third", "third", "fifth"]));
    await assertSucceeds(ballotPhase("drawn", ["third", "fourth", "fifth"]));
    await assertFails(getDoc(ballotDraw(third)));
    await assertFails(getDoc(ballotDraw(anon)));
    await assertFails(ballotPhase("drawn", ["fifth", "fourth", "third"]));
    await assertFails(updateDoc(ballotDraw(host), { cursor: 1 }));
    await assertFails(confirmBallotPlayer("fourth", 1));
    await assertFails(startBallotEvent());
    await assertFails(ballotEntry(other, "other", 4));
    await assertSucceeds(withdrawBallot(third, "third", 2));
    await assertSucceeds(updateDoc(ballotDraw(host), { cursor: 1 }));
    await assertSucceeds(confirmBallotPlayer("fourth", 2));
    await assertSucceeds(startBallotEvent());
    console.log("Tournament ballot permissions passed.");

    const fullCode = "ACDEFGHJKLMN";
    await assertSucceeds(setDoc(invite(host, fullCode), { ...ownerInvite, count: 32 }));
    await assertFails(register(guest, "guest", 33, fullCode));
    const lineupCode = "BCDEFGHJKLMN";
    const lineupInvite = invite(host, lineupCode);
    const lineupPlayer = player(guest, "guest", lineupCode);
    const entryRef = doc(host, "users", "guest", "tournamentEntries", lineupCode);
    const lineup = ["Dran Sword · 3-60 · Flat"];
    await assertSucceeds(setDoc(lineupInvite, { ...ownerInvite, inviteOnly: false, deckRules: { size: 1, repeats: false, allowed: [] } }));
    await assertFails(setDoc(entryRef, { name: "Open" }));
    const addPlayer = writeBatch(host);
    addPlayer.set(player(host, "guest", lineupCode), entry());
    addPlayer.update(lineupInvite, { count: 1 });
    addPlayer.set(entryRef, { name: "Open" });
    await assertSucceeds(addPlayer.commit());
    await assertSucceeds(getDoc(doc(guest, "users", "guest", "tournamentEntries", lineupCode)));
    await assertSucceeds(getDoc(invite(guest, lineupCode)));
    await assertFails(updateDoc(player(other, "guest", lineupCode), { lineup }));
    await assertFails(updateDoc(player(host, "guest", lineupCode), { lineup }));
    await assertFails(updateDoc(lineupPlayer, { lineup: [...lineup, ...lineup] }));
    await assertSucceeds(updateDoc(lineupPlayer, { lineup }));
    await assertSucceeds(updateDoc(lineupInvite, { open: false, lineupPhase: "qualifying" }));
    await assertSucceeds(updateDoc(lineupPlayer, { lineup: ["Wizard Rod · 5-60 · Ball"] }));
    await assertFails(updateDoc(lineupPlayer, { lineup: [123] }));
    await assertSucceeds(updateDoc(lineupInvite, { lineupPhase: "locked" }));
    await assertFails(updateDoc(lineupPlayer, { lineup }));
    await assertFails(updateDoc(lineupInvite, { lineupPhase: "qualifying" }));

    const pass = "ABCDEFGHJKLMNPQR";
    const privatePlayer = player(guest, "guest", privateCode);
    const privateRoster = (db) => collection(invite(db, privateCode), "players");
    await assertFails(updateDoc(player(other, "guest", privateCode), { checkInPass: pass }));
    await assertFails(updateDoc(player(host, "guest", privateCode), { checkInPass: pass }));
    await assertFails(updateDoc(privatePlayer, { checkInPass: "invalid" }));
    await assertFails(updateDoc(privatePlayer, { checkInPass: pass, checkedInAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(privatePlayer, { checkInPass: pass }));
    await assertFails(updateDoc(privatePlayer, { checkInPass: "BCDEFGHJKLMNPQRS" }));
    const passQuery = (db) => query(privateRoster(db), where("checkInPass", "==", pass), limit(2));
    const ticket = await assertSucceeds(getDocs(passQuery(host)));
    if (ticket.docs.length !== 1 || ticket.docs[0].id !== "guest") throw new Error("Host pass lookup failed.");
    await assertFails(getDocs(passQuery(guest)));
    await assertFails(getDocs(passQuery(other)));
    await assertFails(getDocs(passQuery(anon)));
    await assertFails(updateDoc(lineupPlayer, { checkInPass: pass }));

    const checkedInRow = player(host, "guest", privateCode);
    await assertFails(updateDoc(player(guest, "guest", privateCode), { checkedInAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(checkedInRow, { checkedInAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(checkedInRow, { checkedInAt: null }));
    await assertFails(updateDoc(checkedInRow, { checkedInAt: serverTimestamp(), name: "Updated" }));

    const staffDb = env.authenticatedContext("check-in-staff").firestore();
    const staffRole = (db, code = privateCode) => doc(invite(db, code), "checkInStaff", "check-in-staff");
    const staffInbox = (db, code = privateCode) => doc(db, "checkInAssignments", "check-in-staff", "events", code);
    const passDoc = (db, code = privateCode) => doc(invite(db, code), "checkInPasses", pass);
    function assignStaff(db, assign = true, code = privateCode) {
      const batch = writeBatch(db);
      if (assign) {
        batch.set(staffRole(db, code), { name: "Desk Staff" });
        batch.set(staffInbox(db, code), { eventName: "Open" });
      } else {
        batch.delete(staffRole(db, code));
        batch.delete(staffInbox(db, code));
      }
      return batch.commit();
    }
    function usePass(db, checkedInAt = serverTimestamp()) {
      const batch = writeBatch(db);
      batch.update(passDoc(db), { checkedInAt });
      batch.update(player(db, "guest", privateCode), { checkedInAt });
      return batch.commit();
    }
    await assertFails(assignStaff(other));
    await assertFails(setDoc(staffRole(host), { name: "Desk Staff" }));
    await assertFails(setDoc(staffInbox(host), { eventName: "Open" }));
    await assertSucceeds(assignStaff(host));
    await assertSucceeds(getDoc(staffInbox(staffDb)));
    await assertFails(getDoc(staffInbox(other)));
    await assertFails(getDoc(invite(staffDb, privateCode)));
    await assertFails(getDoc(player(staffDb, "guest", privateCode)));
    await assertFails(getDocs(privateRoster(staffDb)));
    await assertFails(getDocs(collection(invite(staffDb, privateCode), "checkInPasses")));
    const freshPass = "BCDEFGHJKLMNPQRS";
    const issue = writeBatch(other);
    issue.update(player(other, "other"), { checkInPass: freshPass });
    issue.set(doc(invite(other), "checkInPasses", freshPass), { playerUid: "other", name: "Blader", checkedInAt: null });
    await assertFails(issue.commit());
    await assertSucceeds(register(host, "other", 2, privateCode));
    const issuePrivatePass = writeBatch(other);
    issuePrivatePass.update(player(other, "other", privateCode), { checkInPass: freshPass });
    issuePrivatePass.set(doc(invite(other, privateCode), "checkInPasses", freshPass), {
      playerUid: "other", name: "Blader", checkedInAt: null,
    });
    await assertSucceeds(issuePrivatePass.commit());
    await assertFails(setDoc(passDoc(guest), { playerUid: "guest", name: "Changed", checkedInAt: null }));
    await assertSucceeds(setDoc(passDoc(guest), { playerUid: "guest", name: "Blader", checkedInAt: null }));
    await assertFails(getDoc(passDoc(other)));
    await assertFails(getDoc(passDoc(staffDb, lineupCode)));
    await assertSucceeds(getDoc(passDoc(staffDb)));
    await assertFails(updateDoc(passDoc(staffDb), { checkedInAt: serverTimestamp() }));
    await assertFails(updateDoc(player(staffDb, "guest", privateCode), { checkedInAt: serverTimestamp() }));
    await assertSucceeds(usePass(staffDb));
    const checkedIn = (await getDoc(checkedInRow)).data().checkedInAt;
    if (!checkedIn.isEqual((await getDoc(passDoc(host))).data().checkedInAt)) throw new Error("Check-in status is out of sync.");
    await assertFails(usePass(staffDb));
    await assertFails(usePass(staffDb, null));
    await assertFails(updateDoc(checkedInRow, { checkedInAt: null }));
    await assertSucceeds(usePass(host, null));
    await assertFails(deleteDoc(staffRole(host)));
    await assertSucceeds(assignStaff(host, false));
    await assertFails(getDoc(passDoc(staffDb)));
    console.log("Tournament check-in staff permissions passed.");
    await assertFails(usePass(staffDb));
    await assertSucceeds(assignStaff(host));
    await assertSucceeds(updateDoc(invite(host, privateCode), { open: false }));
    await assertFails(updateDoc(checkedInRow, { checkedInAt: serverTimestamp() }));
    await assertFails(usePass(staffDb));
    await assertFails(getDoc(passDoc(staffDb)));

    const directory = (db) => collection(db, "bladerDirectory");
    const profile = { name: "Casey", searchName: "casey", region: "Manila" };
    await assertSucceeds(setDoc(doc(directory(guest), "guest"), profile));
    await assertFails(setDoc(doc(directory(other), "guest"), { ...profile, name: "Changed" }));
    await assertFails(setDoc(doc(directory(guest), "guest"), { ...profile, email: "private@example.test" }));
    const matchesByName = (db) => query(directory(db), where("searchName", ">=", "ca"), limit(20));
    const found = await assertSucceeds(getDocs(matchesByName(host)));
    if (found.docs[0]?.id !== "guest") throw new Error("Blader search did not return the matching account.");
    await assertFails(getDocs(matchesByName(anon)));
    await assertFails(getDocs(directory(host)));
    await assertFails(getDocs(query(collection(host, "playerCards"), limit(20))));

    console.log("Tournament registration rules passed.");

    const team = (db) => doc(db, "teams", "verify-team");
    const row = (db, uid) => doc(team(db), "members", uid);
    const member = () => ({ bladerName: "New member", role: "member", joinedAt: serverTimestamp(), stats: {} });
    await assertSucceeds(setDoc(team(host), { name: "Team", ownerUid: "host", memberUids: ["host"] }));
    await assertSucceeds(updateDoc(team(host), { memberUids: ["host", "other"] }));
    await assertSucceeds(setDoc(row(host, "host"), { ...member(), role: "owner" }));
    await assertFails(setDoc(row(other, "other"), { ...member(), role: "owner" }));
    await assertSucceeds(setDoc(row(other, "other"), member()));
    await assertSucceeds(updateDoc(row(host, "other"), { role: "editor" }));
    await assertSucceeds(setDoc(doc(guest, "playerCards", "guest"), { bladerName: "Guest" }));
    await assertFails(setDoc(row(host, "guest"), member()));
    const add = (db) => {
      const batch = writeBatch(db);
      batch.set(row(db, "guest"), member());
      batch.update(team(db), { memberUids: ["host", "other", "guest"] });
      return batch.commit();
    };
    await assertFails(add(other));
    await assertSucceeds(add(host));
    await assertFails(getDocs(collection(guest, "teams")));
    const matches = await assertSucceeds(getDocs(query(collection(guest, "teams"), where("memberUids", "array-contains", "guest"))));
    if (matches.size !== 1 || matches.docs[0].id !== "verify-team") throw new Error("Added team was not discoverable.");
    await assertSucceeds(getDocs(collection(team(guest), "members")));
    console.log("Team owner roster rules passed.");

    const hosted = doc(host, "users", "host", "hostedTournaments", "event");
    await setDoc(hosted, { name: "Summer Open", players: ["Host Player", "Guest"], playerUids: [null, "guest"], matches: [{ a: 0, b: 1, table: null, winner: null }] });
    await assertSucceeds(getDoc(hosted));
    await assertFails(getDoc(doc(guest, "users", "host", "hostedTournaments", "event")));
    await assertFails(getDoc(doc(anon, "users", "host", "hostedTournaments", "event")));
    const games = (db) => collection(db, "users", "host", "hostedTournaments", "event", "gameLogs");
    await assertSucceeds(setDoc(doc(games(host), "0"), { matchId: 0, games: [{ side: 0, finish: "burst" }] }));
    await assertSucceeds(getDocs(games(host)));
    await assertFails(getDocs(games(guest)));
    await assertFails(getDocs(games(anon)));
    const auditEntries = (db, owner = "host", event = "event") =>
      collection(db, "tournamentAudit", owner, "events", event, "entries");
    const auditEntry = (db, event = "event") => doc(auditEntries(db, "host", event), "first");
    const activity = { action: "called", match: 1, stadium: 2, at: serverTimestamp() };
    await assertFails(setDoc(auditEntry(guest), activity));
    await assertFails(setDoc(auditEntry(host, "missing"), activity));
    await assertFails(setDoc(auditEntry(host), { ...activity, text: "Private details" }));
    await assertFails(setDoc(auditEntry(host), { ...activity, action: "unknown" }));
    await assertFails(setDoc(auditEntry(host), { ...activity, stadium: 0 }));
    const auditBatch = writeBatch(host);
    auditBatch.set(doc(host, "users", "host", "hostedTournaments", "audit-draft"), { draft: true });
    auditBatch.set(auditEntry(host, "audit-draft"), {
      action: "created", match: null, stadium: null, at: serverTimestamp(),
    });
    await assertSucceeds(auditBatch.commit());
    await assertSucceeds(setDoc(auditEntry(host), activity));
    await assertSucceeds(getDocs(query(auditEntries(host), limit(25))));
    await assertFails(getDocs(auditEntries(host)));
    await assertFails(getDocs(query(auditEntries(guest), limit(25))));
    await assertFails(getDocs(query(auditEntries(anon), limit(25))));
    await assertFails(updateDoc(auditEntry(host), { action: "returned" }));
    await assertFails(deleteDoc(auditEntry(host)));
    console.log("Private append-only tournament activity permissions passed.");
    const resultEvent = doc(host, "users", "host", "hostedTournaments", "records");
    const participants = Array.from({ length: 32 }, (_, i) => i === 0 ? "guest" : `entrant-${i}`);
    const resultRef = (db, uid = "guest") => doc(db, "hostedPlayerRecords", uid, "events", "host_records");
    const resultData = (player) => ({
      eventId: "records", name: "Record Open", format: "swiss", player, wins: 0, losses: 0,
      champion: player === 0, publishedAt: serverTimestamp(),
    });
    await setDoc(resultEvent, {
      name: "Record Open", format: "swiss", champion: null, draft: false, playerUids: participants, matches: [],
    });
    function publishResults(champion, rows) {
      const batch = writeBatch(host);
      batch.update(resultEvent, { champion, recordsPublishedAt: serverTimestamp() });
      for (const [uid, record] of rows) batch.set(resultRef(host, uid), record);
      batch.set(doc(auditEntries(host, "host", "records")), {
        action: "completed", match: 1, stadium: 2, at: serverTimestamp(),
      });
      return batch.commit();
    }
    await assertFails(setDoc(resultRef(host), resultData(0)));
    await assertFails(publishResults(null, [["guest", resultData(0)]]));
    await assertFails(publishResults(0, [["other", resultData(0)]]));
    await assertFails(publishResults(0, [["guest", { ...resultData(0), email: "private@example.test" }]]));
    await assertFails(publishResults(0, [["guest", { ...resultData(0), champion: false }]]));
    await assertSucceeds(publishResults(0, participants.map((uid, index) => [uid, resultData(index)])));
    await assertSucceeds(getDoc(resultRef(guest)));
    await assertSucceeds(getDocs(collection(guest, "hostedPlayerRecords", "guest", "events")));
    await assertFails(getDoc(resultRef(other)));
    await assertFails(getDoc(resultRef(anon)));
    await assertFails(getDoc(resultRef(host)));
    await assertFails(updateDoc(resultRef(guest), { wins: 1 }));
    await assertFails(updateDoc(resultRef(host), { wins: 1 }));
    await assertFails(publishResults(0, [["guest", resultData(0)]]));
    console.log("Private hosted player records permissions passed.");
    const overlayToken = "8".repeat(32);
    const overlay = (db) => doc(db, "streamOverlays", overlayToken);
    const overlayOwner = (db) => doc(db, "streamOverlayOwners", overlayToken);
    const scorecard = { stadium: 2, state: "called", bName: "Blader B", xName: "Blader X", bScore: null, xScore: null };
    function publishOverlay(data) {
      const batch = writeBatch(host);
      batch.set(overlayOwner(host), { uid: "host" });
      batch.set(overlay(host), data);
      return batch.commit();
    }
    await assertFails(setDoc(overlay(host), scorecard));
    await assertFails(publishOverlay({ ...scorecard, playerUid: "private" }));
    await assertFails(publishOverlay({ ...scorecard, bScore: 0 }));
    await assertSucceeds(publishOverlay(scorecard));
    await assertSucceeds(getDoc(overlay(anon)));
    await assertFails(getDoc(overlayOwner(anon)));
    await assertFails(getDocs(collection(anon, "streamOverlays")));
    await assertFails(updateDoc(overlay(guest), { bName: "Other" }));
    await assertFails(deleteDoc(overlay(guest)));
    await assertSucceeds(updateDoc(overlay(host), { state: "final", bScore: 4, xScore: 0 }));
    const replacementToken = "9".repeat(32);
    const replacement = (db) => doc(db, "streamOverlays", replacementToken);
    const replacementOwner = (db) => doc(db, "streamOverlayOwners", replacementToken);
    const rotateOverlay = writeBatch(host);
    rotateOverlay.delete(overlay(host));
    rotateOverlay.delete(overlayOwner(host));
    rotateOverlay.set(replacementOwner(host), { uid: "host" });
    rotateOverlay.set(replacement(host), scorecard);
    rotateOverlay.update(hosted, { streamOverlay: { token: replacementToken, stadium: 2 } });
    await assertSucceeds(rotateOverlay.commit());
    if ((await getDoc(overlay(anon))).exists()) throw new Error("Replaced overlay was still visible.");
    if (!(await getDoc(replacement(anon))).exists()) throw new Error("Replacement overlay was missing.");
    const disableOverlay = writeBatch(host);
    disableOverlay.delete(replacement(host));
    disableOverlay.delete(replacementOwner(host));
    disableOverlay.update(hosted, { streamOverlay: null });
    await assertSucceeds(disableOverlay.commit());
    if ((await getDoc(replacement(anon))).exists()) throw new Error("Revoked overlay was still visible.");
    console.log("Stream overlay permissions passed.");
    const call = (db, uid) => doc(db, "matchCalls", uid, "items", "host_event_0");
    const notice = { ownerUid: "host", eventId: "event", matchId: 0, stadium: 2, eventName: "Summer Open", opponent: "Host Player", round: 1, createdAt: serverTimestamp() };
    await assertFails(setDoc(call(host, "guest"), notice));
    const sendCall = (uid) => {
      const batch = writeBatch(host);
      batch.update(hosted, { matches: [{ a: 0, b: 1, table: 2, winner: null, round: 1 }] });
      batch.set(call(host, uid), notice);
      return batch.commit();
    };
    await assertFails(sendCall("other"));
    await assertSucceeds(sendCall("guest"));
    const delivered = await assertSucceeds(getDoc(call(guest, "guest")));
    if (delivered.data().stadium !== 2) throw new Error("Wrong stadium in match call.");
    await assertFails(getDoc(call(other, "guest")));
    await assertFails(deleteDoc(call(guest, "guest")));
    await assertSucceeds(deleteDoc(call(host, "guest")));
    const assignment = (db) => doc(db, "judgeAssignments", "guest", "stadiums", "host_event_2");
    const share = {
      ownerUid: "host", eventId: "event", stadium: 2, stadiumKey: "2",
      match: { id: 0, assignment: 1 },
    };
    await assertFails(setDoc(assignment(host), share));
    const assignJudge = writeBatch(host);
    assignJudge.update(hosted, {
      judges: { "2": { uid: "guest" } },
      matches: [{ a: 0, b: 1, table: 2, winner: null, assignment: 1 }],
    });
    assignJudge.set(assignment(host), share);
    await assertSucceeds(assignJudge.commit());
    await assertSucceeds(getDoc(assignment(guest)));
    await assertFails(getDoc(assignment(other)));
    const score = { games: [{ side: 0, finish: "burst" }], submittedAt: serverTimestamp() };
    await assertFails(updateDoc(assignment(other), score));
    await assertFails(updateDoc(assignment(guest), { ...score, stadium: 3 }));
    await assertSucceeds(updateDoc(assignment(guest), score));
    await assertFails(updateDoc(assignment(guest), score));
    await assertSucceeds(getDoc(assignment(host)));
    await assertSucceeds(setDoc(assignment(host), share));
    await assertSucceeds(updateDoc(hosted, { matches: [{ a: 0, b: 1, table: null, winner: null, assignment: 2 }] }));
    await assertFails(updateDoc(assignment(guest), score));
    await assertSucceeds(deleteDoc(assignment(host)));
    console.log("Stadium judge permissions passed.");

    console.log("Player match call rules passed.");
  } finally {
    await env.cleanup();
  }
}

verifyRules().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
