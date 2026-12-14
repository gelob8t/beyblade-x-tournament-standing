import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { createTournament, DEFAULT_POINTS, queue, changeTable, recordResult } from "../js/tournament.js";

const names = ["Alice", "Bea", "Casey", "Drew", "Ellis", "Finn", "Gail", "Harper"];
const event = createTournament({
  name: "Championship", format: "swiss-cut", names, points: DEFAULT_POINTS, target: 4,
  rounds: 5, cut: 4, tables: 2, cutTarget: 5, finalTarget: 7,
});
while (event.phase === "qualifying") {
  const [match] = queue(event);
  changeTable(event, match.id, 1, match.assignment);
  recordResult(event, match.id, match.assignment, [{ side: 0, finish: "burst" }, { side: 0, finish: "over" }]);
}
const root = new URL("../", import.meta.url);
const html = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="/styles.css"><main id="main" class="main"></main><div id="modal"></div>
  <script type="module">
    import { renderHostedTournaments, leaveHostedTournaments, mountHostedTournamentList, mountJoinedTournamentList, openPlayerLineup, openJoinTournament, openMyWaitlists } from "/js/hosted-tournaments.js";
    import { auth } from "/js/firebase.js";
    import { openPublicEvents } from "/js/public-events.js";
    import { openPlayerCheckInPass } from "/js/check-in.js";
    import { mountVenueDisplay } from "/js/venue-display.js";
    import { openHostedPlayerRecords } from "/js/hosted-player-records.js";
    import { openEventChat } from "/js/event-chat.js";
    import { openOwnPayment } from "/js/entry-fees.js";
    const main = document.querySelector("main");
    let modalCleanup;
    const options = { modal: {
      open(title, body, cleanup) {
        this.close();
        const dialog = document.querySelector("#modal");
        dialog.dataset.title = title;
        dialog.replaceChildren(body);
        modalCleanup = cleanup;
      },
      close() { modalCleanup?.(); modalCleanup = null; document.querySelector("#modal").replaceChildren(); },
    }, toast() {}, getFriendCards: () => ({ "judge-account": { bladerName: "Judge Test", region: "Manila" } }), decks: [{ name: "Tournament deck", combos: ["Dran Sword 3-60 Flat"] }] };
    renderHostedTournaments(main, options);
    window.switchTestAccount = (uid, eventId) => {
      leaveHostedTournaments();
      auth.currentUser = { uid, displayName: { avery: "Avery", baker: "Baker", drew: "Drew" }[uid] };
      renderHostedTournaments(main, { ...options, eventId });
    };
    window.openTestPass = () => openPlayerCheckInPass(options.modal, "BCDEFGHJKLMN", "Check-in test");
    let stopVenue;
    window.openTestVenue = (owner) => {
      stopVenue?.();
      options.modal.close();
      leaveHostedTournaments();
      main.className = "venue-display";
      stopVenue = mountVenueDisplay(main, owner, "open");
    };
    window.closeTestVenue = () => stopVenue?.();
    window.openTestWaitlists = () => openMyWaitlists(options.modal);
    window.openTestRecords = () => openHostedPlayerRecords(options.modal);
    window.openTestChat = () => openEventChat(options.modal, "BCDEFGHJKLMN", "Check-in test");
    window.openTestPayment = () => openOwnPayment(options.modal, "BCDEFGHJKLMN", "Check-in test");
    window.closeTestModal = () => options.modal.close();
    window.openTestPublicEvents = (signedIn) => openPublicEvents(options.modal,
      signedIn ? (code) => openJoinTournament(options.modal, code) : undefined);
    let stopDirectory;
    window.showTournamentDirectory = (filter = "") => {
      stopDirectory?.();
      leaveHostedTournaments();
      main.innerHTML = "<section aria-label='Hosted tournaments'></section><section aria-label='Joined tournaments'></section>";
      const stopJoined = mountJoinedTournamentList(main.lastElementChild, filter,
        (code) => openPlayerLineup(options.modal, options.decks, code));
      const stopHosted = mountHostedTournamentList(main.firstElementChild, filter, (eventId) => {
        stopDirectory();
        renderHostedTournaments(main, { ...options, eventId });
      });
      stopDirectory = () => { stopHosted(); stopJoined(); };
    };
  </script>`;
const firebase = `
  const event = ${JSON.stringify(event)};
  window.setTestGuestDeckRules = (rules) => {
    event.deckRules = rules;
    window.refreshTournament();
  };
  const assignments = new Map();
  const staff = new Map();
  const staffInbox = new Map();
  const waitlist = new Map();
  const waitlistInbox = new Map();
  const passes = new Map();
  const overlays = new Map();
  const hostedRecords = new Map();
  window.seedTestRecordHistory = () => {
    const current = hostedRecords.get("record-player");
    hostedRecords.set("record-player", [
      current,
      ...Array.from({ length: 20 }, (_, i) => ({
        name: "Previous event " + (i + 1), format: "swiss", wins: 1, losses: 1, champion: i === 19,
        publishedAt: { toDate: () => new Date("2027-01-16T12:00:00Z") },
      })),
    ]);
    return { wins: current.wins, losses: current.losses };
  };
  const gameLogs = new Map();
  window.seedStatsCombo = () => {
    const matchId = event.matches.findIndex((match) => match.b !== null && match.winner !== null);
    gameLogs.set("test-combo", { matchId, games: [
      { side: 0, finish: "spin", combos: ["Dran Sword · 3-60 · Flat"] },
      { side: 0, finish: "spin", combos: ["Wizard Rod · 5-60 · Ball"] },
      { side: 1, finish: "spin", combos: ["Wizard Rod · 5-60 · Ball"] },
    ] });
  };
  window.clearStatsCombo = () => gameLogs.delete("test-combo");
  const auditLog = [];
  const chat = new Map();
  let chatMode;
  let entryFee;
  const paymentReceipts = new Map();
  const paymentTime = { toDate: () => new Date(0), isEqual: (other) => other === paymentTime };
  window.addTestPreviousPayment = () => {
    paymentReceipts.set("former-player", { amount: 25_00, currency: "USD", paidAt: paymentTime, voidedAt: null });
  };
  let cachedCaseyReceipt;
  window.cacheTestPayment = () => { cachedCaseyReceipt = { ...paymentReceipts.get("casey") }; };
  export async function getDocFromServer(ref) {
    if (ref.feeSettings) {
      if (window.testFeeServerUnavailable) throw new Error("Unavailable");
      return { data: () => entryFee, metadata: { fromCache: false, hasPendingWrites: false } };
    }
    if (ref.paymentUid !== auth.currentUser?.uid || window.testReceiptServerUnavailable) throw new Error("Unavailable");
    return { data: () => paymentReceipts.get(ref.paymentUid), metadata: { hasPendingWrites: false } };
  }
  let chatSettingsListener;
  let chatMessageListener;
  let chatId = 0;
  const chatMetadata = { fromCache: false, hasPendingWrites: false };
  function chatDocs() {
    return [...chat].reverse().map(([chatMessage, message]) => ({
      id: chatMessage, ref: { chatMessage }, metadata: chatMetadata,
      data: () => ({ ...message, createdAt: { toDate: () => new Date(0) } }),
    }));
  }
  window.addTestChatMessages = (count) => {
    for (let i = 0; i < count; i++) chat.set(String(++chatId), { host: true, text: "Chat update " + chatId });
    chatMessageListener?.({ metadata: chatMetadata, docs: chatDocs() });
  };
  window.linkTestFinalPlayer = () => {
    const player = event.matches.find((match) => match.table === 1 && match.winner === null).a;
    event.playerUids = event.players.map((_, i) => i === player ? "record-player" : null);
  };
  window.readTestOverlay = (token) => overlays.get(token);
  export const isConfigured = true;
  const checkInCode = "BCDEFGHJKLMN";
  const registration = {
    name: "Check-in test", registrationCode: checkInCode, names: [], format: "swiss",
    draft: true, settings: {}, inviteOnly: false,
  };
  const checkInLobby = { ownerUid: "host", open: true, name: registration.name, count: 1 };
  const checkInPlayer = { name: "Casey" };
  const roster = new Map([["casey", checkInPlayer]]);
  let publicEvent;
  let ballotDraw;
  window.enableTestPublicListing = () => { registration.inviteOnly = checkInLobby.inviteOnly = true; };
  let rosterListener;
  let registrationListener;
  let waitlistListener;
  window.setTestBallotPhase = (phase) => { checkInLobby.ballotPhase = phase; };
  window.setTestPromotionPaused = (paused) => { checkInLobby.signupPaused = paused; if (!paused) registrationListener?.(); };
  window.setTestRegistrationCount = (count) => {
    checkInLobby.count = count;
    registrationListener?.();
  };
  let staffListener;
  export const auth = { currentUser: { uid: "host" } };
  export const db = {};
  export const collection = (...path) => path.at(-1) === "players" && path[0]?.checkInLobby
    ? "check-in-roster" : path[1] === "checkInAssignments" ? { staffInboxFor: path[2] }
    : path[1] === "tournamentWaitlists" ? { waitlistInboxFor: path[2] }
    : path[1] === "hostedPlayerRecords" ? { recordsFor: path[2] } : path.at(-1);
  export const where = (...args) => args;
  export const limit = () => {};
  export const startAfter = (record) => record?.recordIndex;
  export const doc = (...path) => ({
    id: path[0] === "chatMessages" ? String(++chatId) : path.at(-1) === "ABCDEFGHJKLM" ? path.at(-1) : "new-tournament",
    judgePath: path[1] === "judgeAssignments" ? path.at(-1) : undefined,
    checkInLobby: path[1] === "tournamentInvites" && path.at(-1) === checkInCode,
    checkInPlayer: (path[0] === "check-in-roster" || (path[0]?.checkInLobby && path[1] === "players")) && path.at(-1),
    chatSettings: path[1] === "chatSettings",
    feeSettings: path[1] === "entryFees",
    paymentUid: path[1] === "paymentReceipts" && path[2],
    chatMessage: path[0] === "chatMessages" ? String(chatId) : null,
    pass: path[1] === "checkInPasses" ? path.at(-1) : null,
    staff: path[0] === "checkInStaff" ? path.at(-1) : null,
    staffInboxFor: path[0]?.staffInboxFor,
    waitUid: path[0] === "waitlist" && path.at(-1),
    waitlistInboxFor: path[0]?.waitlistInboxFor,
    playerCard: path[1] === "playerCards",
    publicCode: path[0] === "publicTournamentEvents" ? path.at(-1) : null,
    ballotDraw: path[1] === "ballot",
    venueOwner: path[1] === "users" && path[3] === "hostedTournaments" ? path[2] : null,
    overlayToken: path[1] === "streamOverlays" ? path[2] : null,
    recordUid: path[1] === "hostedPlayerRecords" ? path[2] : null,
    gameLog: path[1] === "gameLogs" ? path[2] : undefined,
    auditEntry: path[0] === "entries",
  });
  export const orderBy = () => {};
  export const query = (source, filter, cursor, ...rest) => {
    if (source === "check-in-roster") return filter?.[0] === "checkInPass" ? { pass: filter[2] } : source;
    if (source?.recordsFor) return { ...source, offset: cursor === undefined ? 0 : cursor + 1 };
    if (source === "publicTournamentEvents") {
      const dateBounds = [filter, cursor, ...rest].filter((bound) => bound?.[0] === "date");
      return { publicEvents: true, fromDate: dateBounds.find((bound) => bound[1] === ">=")?.[2],
        throughDate: dateBounds.find((bound) => bound[1] === "<=")?.[2] };
    }
    return ["bladerDirectory", "waitlist", "chatMessages", "entries"].includes(source) ? source : undefined;
  };
  const lobby = { open: false, lineupPhase: "qualifying" };
  const player = { lineup: [] };
  window.setTestLineupRules = (rules) => { lobby.deckRules = rules; };
  window.unlockTestLineup = () => { lobby.lineupPhase = "qualifying"; };
  window.lockTestLineup = () => { lobby.lineupPhase = "locked"; };
  export const getDoc = async (ref) => ({
    metadata: { fromCache: (window.showArchivedWaitlist && ref.id === "ABCDEFGHJKLM") || (window.testWaitlistsCached && ref.checkInLobby) || ref.paymentUid === "casey" && Boolean(cachedCaseyReceipt), hasPendingWrites: false },
    exists: () => {
      if (ref.publicCode) return Boolean(publicEvent);
      if (ref.ballotDraw) return Boolean(ballotDraw);
      if (ref.checkInPlayer) return roster.has(ref.checkInPlayer);
      if (ref.waitUid) return waitlist.has(ref.waitUid);
      return !ref.pass || passes.has(ref.pass);
    },
    data: () => {
      if (window.showArchivedWaitlist && ref.id === "ABCDEFGHJKLM") return undefined;
      if (ref.chatSettings) return chatMode ? { mode: chatMode } : undefined;
      if (ref.feeSettings) return entryFee;
      if (ref.paymentUid) {
        if (ref.paymentUid === "casey" && auth.currentUser?.uid === "casey" && cachedCaseyReceipt) return cachedCaseyReceipt;
        return paymentReceipts.get(ref.paymentUid);
      }
      if (ref.pass) {
        if (!["host", "casey"].includes(auth.currentUser.uid) && !staff.has(auth.currentUser.uid)) {
          throw Object.assign(new Error("Access denied"), { code: "permission-denied" });
        }
        return passes.get(ref.pass);
      }
      if (ref.checkInLobby) return window.testRegistrationUnavailable ? undefined : checkInLobby;
      if (ref.checkInPlayer) return roster.get(ref.checkInPlayer);
      if (ref.waitUid) return waitlist.get(ref.waitUid);
      if (ref.playerCard) return undefined;
      if (ref.publicCode) return publicEvent;
      if (ref.ballotDraw) {
        if (ballotDraw && window.failNextBallotOrderRead) {
          window.failNextBallotOrderRead = false;
          throw new Error("Draw order unavailable");
        }
        return ballotDraw;
      }
      return ref.judgePath ? assignments.get(ref.judgePath) : ref.id === "ABCDEFGHJKLM" ? lobby : player;
    },
  });
  const rosterDoc = { id: "casey", ref: doc("check-in-roster", "casey"), data: () => checkInPlayer };
  const rosterDocs = () => [...roster].map(([id, data]) => ({ id, ref: doc("check-in-roster", id), data: () => data }));
  const waitlistDocs = () => [...waitlist].map(([id, data]) => ({ id, ref: doc("waitlist", id), data: () => data }));
  function recordDocs({ recordsFor, offset }) {
    const records = hostedRecords.get(recordsFor);
    return (records ? [].concat(records) : []).slice(offset, offset + 20)
      .map((record, index) => ({ recordIndex: offset + index, data: () => record }));
  }
  export const getDocs = async (source) => window.testImportRefreshFailure
    ? Promise.reject(new Error("Test refresh failed"))
    : source?.publicEvents
    ? window.testPublicEventsUnavailable ? Promise.reject(new Error("Events unavailable"))
    : { metadata: { fromCache: Boolean(window.testPublicEventsCached) }, docs: publicEvent && (!source.fromDate || publicEvent.date >= source.fromDate)
        && (!source.throughDate || publicEvent.date <= source.throughDate) ? [{ id: checkInCode, data: () => publicEvent }] : [] }
    : source === "check-in-roster"
    ? { docs: rosterDocs() }
    : source === "paymentReceipts"
    ? { docs: [...paymentReceipts].map(([id, value]) => ({ id, data: () => value })) }
    : source?.staffInboxFor
    ? { docs: staffInbox.has(source.staffInboxFor)
        ? [{ id: checkInCode, data: () => staffInbox.get(source.staffInboxFor) },
          { id: "BCDEFGHJKLMN", data: () => ({ eventName: "Arena test" }) }] : [] }
    : source?.recordsFor
    ? { docs: recordDocs(source), metadata: { fromCache: Boolean(window.testRecordsFromCache) } }
    : source === "gameLogs"
    ? window.failNextStatsLoad
      ? (window.failNextStatsLoad = false, Promise.reject(new Error("Stats unavailable")))
      : { metadata: { fromCache: Boolean(window.testStatsFromCache) }, docs: [...gameLogs.values()].map((value) => ({ data: () => value })) }
    : source === "entries"
    ? { metadata: { fromCache: Boolean(window.testAuditCached) }, docs: auditLog.toReversed().map((value) => ({ data: () => value })) }
    : source?.waitlistInboxFor
    ? (await window.testWaitlistRefresh, { metadata: { fromCache: Boolean(window.testWaitlistsCached) }, docs: waitlistInbox.has(source.waitlistInboxFor)
        ? [
          ...(window.showArchivedWaitlist ? [{ id: "ABCDEFGHJKLM", data: () => ({ name: "Archived Open" }) }] : []),
          { id: checkInCode, data: () => waitlistInbox.get(source.waitlistInboxFor) },
        ] : [] })
    : source === "waitlist"
    ? { docs: waitlistDocs() }
    : source?.pass
    ? { docs: source.pass === checkInPlayer.checkInPass ? [rosterDoc] : [] }
    : source === "stadiums"
    ? { docs: [...assignments].map(([judgePath, data]) => ({ ref: { judgePath }, data: () => data })) }
    : ({ docs: source === "bladerDirectory" ? []
    : [{ id: "ABCDEFGHJKLM", data: () => ({ name: "Joined Open" }) }] });
  export async function runTransaction(_, callback) {
    if (window.pauseCheckInTransaction) {
      await new Promise((resolve) => { window.resumeCheckInTransaction = resolve; });
    }
    const draft = structuredClone(event);
    const result = await callback({
      set(ref, value) {
        if (ref.judgePath) assignments.set(ref.judgePath, value);
        if (ref.pass) passes.set(ref.pass, value);
        if (ref.publicCode) publicEvent = value;
        if (ref.ballotDraw) ballotDraw = value;
        if (ref.overlayToken) overlays.set(ref.overlayToken, value);
        if (ref.recordUid) hostedRecords.set(ref.recordUid, value);
        if (ref.gameLog !== undefined) gameLogs.set(ref.gameLog, value);
        if (ref.auditEntry) auditLog.push({ ...value, at: { toDate: () => new Date("2026-05-08T12:00:00Z") } });
        if (ref.chatMessage) chat.set(ref.chatMessage, value);
        if (ref.paymentUid) paymentReceipts.set(ref.paymentUid, { ...value, paidAt: paymentTime });
        if (ref.waitUid) waitlist.set(ref.waitUid, value);
        if (ref.waitlistInboxFor) waitlistInbox.set(ref.waitlistInboxFor, value);
        if (ref.checkInPlayer) roster.set(ref.checkInPlayer, value);
      },
      delete(ref) {
        if (ref.judgePath) assignments.delete(ref.judgePath);
        if (ref.waitUid) waitlist.delete(ref.waitUid);
        if (ref.waitlistInboxFor) waitlistInbox.delete(ref.waitlistInboxFor);
        if (ref.checkInPlayer) roster.delete(ref.checkInPlayer);
        if (ref.pass) passes.delete(ref.pass);
        if (ref.overlayToken) overlays.delete(ref.overlayToken);
      },
      get: async (ref) => ref.checkInLobby && window.testStaleBallotPhase
        ? { data: () => ({ ...checkInLobby, ballotPhase: "closed" }) }
        : ref.checkInLobby && window.testRosterGrew
        ? { data: () => ({ ...checkInLobby, count: 3 }) }
        : ref.feeSettings || ref.paymentUid || ref.chatSettings || ref.ballotDraw || ref.playerCard || ref.waitUid || ref.publicCode || ref.pass || ref.checkInPlayer || ref.checkInLobby || ref.judgePath || ref.id === "ABCDEFGHJKLM"
        ? getDoc(ref) : ({ exists: () => true, data: () => draft }),
      update(ref, updated) {
        if (ref.paymentUid) {
          Object.assign(paymentReceipts.get(ref.paymentUid), updated, { voidedAt: paymentTime });
        } else if (ref.checkInPlayer) {
          Object.assign(checkInPlayer, updated);
          if (updated.checkedInAt) checkInPlayer.checkedInAt = paymentTime;
          rosterListener?.({ docs: rosterDocs() });
        } else if (ref.pass) {
          Object.assign(passes.get(ref.pass), updated);
        } else if (ref.publicCode) {
          Object.assign(publicEvent, updated);
        } else if (ref.ballotDraw) {
          Object.assign(ballotDraw, updated);
        } else if (ref.checkInLobby) {
          Object.assign(checkInLobby, updated);
          registrationListener?.();
        } else {
          Object.assign(ref.judgePath ? assignments.get(ref.judgePath) : updated.lineup ? player : event, updated);
        }
      },
    });
    waitlistListener?.({ docs: waitlistDocs() });
    rosterListener?.({ docs: rosterDocs() });
    chatMessageListener?.({ metadata: chatMetadata, docs: chatDocs() });
    if (!rosterListener) window.refreshTournament();
    return result;
  }
  export const serverTimestamp = () => "test-timestamp";
  export const setDoc = async (ref, data) => {
    if (ref.feeSettings) entryFee = data;
    if (ref.chatSettings) {
      chatMode = data.mode;
      chatSettingsListener?.();
    }
  };
  export const deleteDoc = async (ref) => {
    if (ref.publicCode) publicEvent = undefined;
    if (ref.chatMessage) {
      chat.delete(ref.chatMessage);
      chatMessageListener?.({ metadata: chatMetadata, docs: chatDocs() });
    }
  };
  export const updateDoc = async (ref, updated) => {
    if (ref.checkInPlayer) {
      Object.assign(checkInPlayer, updated);
      rosterListener?.({ docs: [rosterDoc] });
    }
  };
  export const writeBatch = () => ({
    set(ref, data) {
      if (data.draft) window.createdTournament = data;
      if (ref.staff) staff.set(ref.staff, data);
      if (ref.staffInboxFor) staffInbox.set(ref.staffInboxFor, data);
    },
    delete(ref) {
      if (ref.staff) staff.delete(ref.staff);
      if (ref.staffInboxFor) staffInbox.delete(ref.staffInboxFor);
    },
    async commit() {
      if (window.testBatchCommit) await window.testBatchCommit();
      staffListener?.();
    },
  });
  export function onSnapshot(source, callback, venueCallback, onError) {
    if (source?.chatSettings) {
      if (window.failNextChatConnection) {
        window.failNextChatConnection = false;
        queueMicrotask(() => onError());
        return () => {};
      }
      if (!["host", "casey"].includes(auth.currentUser.uid)) {
        onError();
        return () => {};
      }
      chatSettingsListener = () => venueCallback({ metadata: chatMetadata, data: () => chatMode ? { mode: chatMode } : undefined });
      chatSettingsListener();
      return () => { chatSettingsListener = undefined; };
    }
    if (source === "chatMessages") {
      chatMessageListener = venueCallback;
      chatMessageListener({ metadata: chatMetadata, docs: chatDocs() });
      return () => { chatMessageListener = undefined; };
    }
    if (source?.overlayToken) {
      window.failTestOverlay = () => {
        window.publishTestOverlay = undefined;
        onError({ code: "unavailable" });
      };
      window.publishTestOverlay = (data, fromCache = false, hasPendingWrites = false) =>
        venueCallback({ metadata: { fromCache, hasPendingWrites }, data: () => data });
      return () => {};
    }
    if (source?.venueOwner) {
      window.failTestVenue = () => onError();
      window.publishTestVenue = (data, fromCache = false) => {
        venueCallback({
          metadata: { fromCache, hasPendingWrites: false },
          data: () => source.venueOwner === "host" ? data : undefined,
        });
      };
      return () => { window.publishTestVenue = undefined; };
    }
    if (source === "waitlist") {
      waitlistListener = callback;
      callback({ docs: waitlistDocs() });
      return () => { waitlistListener = undefined; };
    }
    if (source?.checkInLobby) {
      registrationListener = () => callback({ data: () => checkInLobby });
      registrationListener();
      return () => { registrationListener = undefined; };
    }
    if (source === "checkInStaff") {
      if (window.failNextStaffRead) {
        window.failNextStaffRead = false;
        queueMicrotask(() => venueCallback());
        return () => {};
      }
      staffListener = () => callback({ docs: [...staff].map(([id, data]) => ({ id, data: () => data })) });
      staffListener();
      return () => { staffListener = undefined; };
    }
    if (source === "tournamentEntries") {
      getDocs().then(callback);
      return () => {};
    }

    if (source === "check-in-roster") {
      rosterListener = callback;
      callback({ docs: rosterDocs() });
      return () => { rosterListener = undefined; };
    }
    window.refreshTournament = () => callback({ docs: [
      { id: "open", data: () => event }, { id: "registration", data: () => registration },
    ] });
    window.refreshTournament();
    return () => {};
  }
  export const onAuthStateChanged = (_, callback) => queueMicrotask(() => callback(null));
  export const addDoc = (...args) => window.testAddDoc?.(...args);
  export const arrayUnion = () => {};
  export const arrayRemove = () => {};
  export const createUserWithEmailAndPassword = () => {};
  export const signInWithEmailAndPassword = async () => {
    await window.testSignInPause;
    throw Object.assign(new Error("Invalid credentials"), { code: "auth/invalid-credential" });
  };
  export const signOut = () => {};
  export const updateProfile = () => {};
  export const sendPasswordResetEmail = async () => {
    await window.testResetPause;
    if (window.testResetFailure) {
      window.testResetFailure = false;
      throw Object.assign(new Error("Reset network failure"), { code: "auth/network-request-failed" });
    }
  };
  export const waitForPendingWrites = () => {};
  `;

const browser = await chromium.launch();
try {
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 850 } });
    const page = await context.newPage();
    try {
      await page.addInitScript(() => {
        window.calls = [];
        Object.defineProperty(window.speechSynthesis, "speak", {
          value: (utterance) => window.calls.push(utterance.text),
        });
      });
      await page.route("https://layout.test/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (/^\/(favicon\.ico|manifest\.webmanifest|icons\/|sw\.js)/.test(path)) return route.fulfill({ status: 204 });
        const contentType = path === "/" || path.endsWith(".html") ? "text/html" : path.endsWith(".css") ? "text/css" : path.endsWith(".json") ? "application/json" : "text/javascript";
        const body = path === "/" ? html : path === "/js/firebase.js" ? firebase : await readFile(new URL(path.slice(1), root));
        const script = path === "/js/app.js" ? body + "\nwindow.openTestChallongeImport = challongeImport;" : body;
        await route.fulfill({ body: script, contentType });
      });
      if (width !== 1440) {
        await page.goto("https://layout.test/index.html");
        const landing = page.locator("#landing");
        const signIn = page.locator("#auth-view");
        const language = signIn.getByRole("combobox");
        await landing.getByRole("combobox").selectOption("fil");
        await landing.getByRole("button", { name: "Magsimula nang libre" }).click();
        assert.equal(await language.inputValue(), "fil");
        assert.equal(await signIn.locator("#auth-submit-label").textContent(), "Gumawa ng account");
        assert.equal(await page.locator('[data-view="hosted"]').getAttribute("lang"), "fil");
        await signIn.getByRole("textbox", { name: "Email" }).fill("blader@example.test");
        await language.selectOption("en");
        assert.equal(await signIn.locator("#auth-submit-label").textContent(), "Create account");
        assert.equal(await signIn.getByRole("textbox", { name: "Email" }).inputValue(), "blader@example.test");
        await signIn.locator('[data-mode="signin"]').click();
        await language.selectOption("fil");
        assert.equal(await signIn.locator("#auth-submit-label").textContent(), "Mag-sign in");
        const passwordInput = signIn.locator("#auth-password");
        await passwordInput.fill("example-password");
        await signIn.getByRole("button", { name: "Ipakita ang password" }).press("Enter");
        assert.equal(await passwordInput.getAttribute("type"), "text");
        await signIn.getByRole("button", { name: "Itago ang password" }).waitFor();
        await page.evaluate(() => {
          Object.defineProperty(document, "hidden", { configurable: true, value: true });
          try { document.dispatchEvent(new Event("visibilitychange")); }
          finally { delete document.hidden; }
        });
        assert.equal(await passwordInput.getAttribute("type"), "password");
        assert.equal(await passwordInput.inputValue(), "example-password");
        await signIn.getByRole("button", { name: "Ipakita ang password" }).press("Enter");

        await page.evaluate(() => {
          window.testSignInPause = new Promise((resolve) => { window.finishTestSignIn = resolve; });
        });
        await signIn.locator("#auth-submit").click();
        assert.equal(await signIn.locator('[data-mode="signup"]').isDisabled(), true);
        await page.evaluate(() => window.finishTestSignIn());
        const signInError = signIn.getByText("Mali ang email o password.", { exact: true });
        await signInError.waitFor();
        assert.equal(await signIn.locator('[data-mode="signup"]').isEnabled(), true);
        assert.equal(await passwordInput.getAttribute("type"), "password");
        assert.equal(await signInError.getAttribute("lang"), "fil");
        await passwordInput.fill("corrected-example");
        assert.equal(await signIn.locator("#auth-error").isHidden(), true);
        await signIn.getByRole("button", { name: "Nakalimutan ang password?" }).click();
        await page.getByRole("heading", { name: "I-reset ang password" }).waitFor();
        assert.equal(await page.getByRole("dialog").getByRole("textbox", { name: "Email", exact: true }).inputValue(), "blader@example.test");
        await page.evaluate(() => { window.testResetFailure = true; });
        await page.getByRole("button", { name: "Ipadala ang link sa pag-reset" }).click();
        const resetDialog = page.getByRole("dialog");
        const resetError = resetDialog.getByRole("alert");
        await resetError.waitFor();
        assert.equal(await resetError.evaluate((error) => error === document.activeElement), true);
        await resetDialog.getByRole("textbox", { name: "Email", exact: true }).fill("blader@other.test");
        assert.equal(await resetError.isHidden(), true);
        await resetDialog.getByRole("textbox", { name: "Email", exact: true }).fill("blader@example.test");
        await page.getByRole("button", { name: "Ipadala ang link sa pag-reset" }).click();
        await page.getByRole("heading", { name: "Tingnan ang email mo" }).waitFor();
        const resetConfirmation = page.getByText(/Kung may account para sa blader@example.test/);
        assert.equal(await resetConfirmation.evaluate((message) => message === document.activeElement), true);
        await page.getByRole("button", { name: "Bumalik sa pag-sign in" }).click();
        assert.equal(await page.evaluate(() => document.activeElement.id), "auth-password");
        await signIn.getByRole("button", { name: "Nakalimutan ang password?" }).click();
        await page.evaluate(() => {
          window.testResetPause = new Promise((resolve) => { window.finishTestReset = resolve; });
        });
        const resetSubmit = page.getByRole("button", { name: "Ipadala ang link sa pag-reset" });
        const resetForm = page.locator("#modal-body form");
        await resetSubmit.click();
        const pendingReset = page.getByRole("button", { name: "Ipinapadala ang link sa pag-reset…" });
        assert.equal(await pendingReset.isDisabled(), true);
        await page.keyboard.press("Escape");
        assert.equal(await page.evaluate(() => document.activeElement.id), "auth-reset");
        await page.evaluate(() => window.finishTestReset());
        await page.waitForFunction(() => !document.querySelector("#modal-body form button[type=submit]")?.disabled);
        assert.equal(await resetForm.count(), 1);
        assert.equal(await page.locator("#modal").isHidden(), true);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
        await page.reload();
        await landing.getByRole("button", { name: "Mag-sign in", exact: true }).waitFor();
        assert.equal(await landing.getByRole("combobox").inputValue(), "fil");
        await landing.getByRole("button", { name: "Maghanap ng mga pampublikong event" }).click();
        const heading = page.getByRole("heading", { name: "Maghanap ng mga pampublikong event" });
        await heading.waitFor();
        assert.equal(await heading.getAttribute("lang"), "fil");
        await page.getByText("Walang nakalistang pampublikong event.").waitFor();
        await page.getByRole("button", { name: "Susunod na 7 araw" }).click();
        const fromDate = await page.locator("[data-from-date]").inputValue();
        const throughDate = await page.locator("[data-through-date]").inputValue();
        assert.equal(Date.parse(throughDate) - Date.parse(fromDate), 6 * 24 * 60 * 60 * 1000);
        await page.getByRole("button", { name: "Close", exact: true }).click();
        await landing.getByRole("combobox").selectOption("en");
        const filipinoImport = width === 390;
        if (filipinoImport) await landing.getByRole("combobox").selectOption("fil");
        await page.evaluate(() => window.openTestChallongeImport());
        const importHeading = page.getByRole("heading", { name: filipinoImport ? "Mag-import mula sa Challonge" : "Import from Challonge" });
        await importHeading.waitFor();
        assert.equal(await importHeading.getAttribute("lang"), filipinoImport ? "fil" : "en");
        const linkDraft = page.locator("#ch-url");
        await linkDraft.press("Enter");
        assert.equal(await linkDraft.getAttribute("aria-invalid"), "true");
        assert.equal(await linkDraft.evaluate((field) => field === document.activeElement), true);
        await linkDraft.fill("https://challonge.com/saved_bracket");
        assert.equal(await linkDraft.getAttribute("aria-invalid"), null);
        assert.equal(await page.locator("#ch-error").isHidden(), true);
        const bracketApi = "https://api.challonge.com/**";
        await page.route(bracketApi, (route) => route.fulfill({
          contentType: "text/html",
          headers: { "access-control-allow-origin": "*" },
          body: "<html>Unavailable</html>",
        }));
        await linkDraft.press("Enter");
        await page.getByText(filipinoImport
          ? "Hindi mabasa ang tugon ng Challonge. Subukan muli o mag-import ng naka-save na JSON file."
          : "Challonge returned an unreadable response. Try again or import a saved JSON file.", { exact: true }).waitFor();
        await page.unroute(bracketApi);
        let errorHiddenDuringRetry;
        await page.route(bracketApi, async (route) => {
          errorHiddenDuringRetry = await page.locator("#ch-error").isHidden();
          await route.fulfill({
            status: 404,
            headers: { "access-control-allow-origin": "*" },
            body: "",
          });
        });
        await linkDraft.press("Enter");
        await page.getByText(filipinoImport ? "Hindi makita ang torneo. Suriin ang link." : "Couldn't find that tournament — check the link.", { exact: true }).waitFor();
        assert.equal(errorHiddenDuringRetry, true);
        assert.equal(await linkDraft.getAttribute("aria-invalid"), "true");
        assert.equal(await linkDraft.evaluate((field) => field === document.activeElement), true);
        await page.unroute(bracketApi);
        await page.route(bracketApi, (route) => route.fulfill({
          status: 401,
          headers: { "access-control-allow-origin": "*" },
          body: "",
        }));
        await linkDraft.press("Enter");
        await page.locator("#ch-key[aria-invalid=true]").waitFor();
        assert.equal(await page.locator("#ch-key").evaluate((field) => field === document.activeElement), true);
        await page.unroute(bracketApi);
        await page.route(bracketApi, (route) => route.fulfill({
          status: 429,
          headers: { "access-control-allow-origin": "*" },
          body: "",
        }));
        await linkDraft.press("Enter");
        await page.getByText(filipinoImport
          ? "Nililimitahan ng Challonge ang mga request. Subukan muli mamaya o mag-import ng naka-save na JSON file."
          : "Challonge is limiting requests. Try again later or import a saved JSON file.", { exact: true }).waitFor();
        await page.unroute(bracketApi);
        await page.getByLabel(filipinoImport ? "Key ng API" : "API key", { exact: true }).fill("fixture-key");
        await page.getByRole("button", { name: filipinoImport ? "Mag-import ng naka-save na JSON" : "Import saved JSON" }).click();
        const savedChallonge = page.getByLabel(filipinoImport ? "Naka-save na .json file" : "Saved .json file");
        await savedChallonge.setInputFiles({ name: "broken.json", mimeType: "application/json", buffer: Buffer.from("{") });
        await page.getByText(filipinoImport ? "Hindi wastong JSON ang file na iyon." : "That file isn’t valid JSON.", { exact: true }).waitFor();
        assert.equal(await savedChallonge.getAttribute("aria-invalid"), "true");
        assert.equal(await savedChallonge.evaluate((field) => field === document.activeElement), true);
        await savedChallonge.setInputFiles({ name: "empty.json", mimeType: "application/json", buffer: Buffer.from("{}") });
        await page.locator("#ch-error").waitFor();
        assert.equal(await savedChallonge.getAttribute("aria-invalid"), "true");
        assert.equal(await savedChallonge.evaluate((field) => field === document.activeElement), true);
        const savedTournament = { tournament: { name: "Saved bracket", tournament_type: "round robin", participants: [{ participant: { id: 1, name: "Casey" } }, { participant: { id: 2, name: "Avery" } }] } };
        await savedChallonge.setInputFiles({ name: "bracket.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(savedTournament)) });
        const participant = page.getByRole("combobox", { name: filipinoImport ? "Alin ang pangalan mo?" : "Which one were you?" });
        const participantSearch = page.getByRole("searchbox", { name: filipinoImport ? "Hanapin ang kalahok ayon sa pangalan" : "Find a participant by name" });
        assert.equal(await participantSearch.evaluate((field) => field === document.activeElement), true);
        await participantSearch.fill("zzzz");
        await page.getByText(filipinoImport ? "Walang tumugmang kalahok." : "No matching participants.", { exact: true }).waitFor();
        await participantSearch.fill("Cáse");
        assert.deepEqual(await participant.locator("option[value]:not([value=''])").allTextContents(), ["Casey"]);
        const continueImport = page.getByRole("button", { name: filipinoImport ? "Magpatuloy" : "Continue", exact: true });
        await continueImport.click();
        assert.equal(await participant.getAttribute("aria-invalid"), "true");
        assert.equal(await participant.evaluate((field) => field === document.activeElement), true);
        await participant.selectOption("1");
        assert.equal(await participant.getAttribute("aria-invalid"), null);
        assert.equal(await page.locator("#ch-error").isHidden(), true);
        await continueImport.click();
        await page.getByText(filipinoImport ? /Lahat laban sa lahat/ : /Round robin/).waitFor();
        const previewSummary = page.getByText("Saved bracket · Casey", { exact: true });
        assert.equal(await previewSummary.evaluate((summary) => summary === document.activeElement), true);
        await page.getByText(filipinoImport ? "Walang natapos na laban para sa manlalarong ito." : "No completed matches found for this player.", { exact: true }).waitFor();
        await page.getByRole("button", { name: filipinoImport ? "I-import ang torneo lamang" : "Import tournament only", exact: true }).waitFor();
        const importBack = page.getByRole("button", { name: filipinoImport ? "Bumalik" : "Back", exact: true });
        await importBack.click();
        assert.equal(await participantSearch.inputValue(), "Cáse");
        assert.deepEqual(await participant.locator("option[value]:not([value=''])").allTextContents(), ["Casey"]);
        assert.equal(await participant.inputValue(), "1");
        assert.equal(await participant.evaluate((field) => field === document.activeElement), true);
        await importBack.click();
        savedTournament.tournament.participants[0].participant.final_rank = 1;
        savedTournament.tournament.matches = [
          { id: 1, player1_id: 1, player2_id: 2, winner_id: 1, state: "complete", scores_csv: "3-1", completed_at: "2026-05-08T13:00:00Z" },
          { id: 2, player1_id: 1, player2_id: 2, state: "open" },
        ];
        await savedChallonge.setInputFiles({ name: "bracket.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(savedTournament)) });
        await participant.selectOption("1");
        await continueImport.click();
        await page.getByText(filipinoImport ? "Mga laban na ii-import: 1" : "Matches to import: 1", { exact: true }).waitFor();
        await page.locator(".ch-match-list").getByText(filipinoImport ? "Panalo" : "Won", { exact: true }).waitFor();
        await page.getByText(filipinoImport ? /Puwesto 1/ : /Place 1/).waitFor();
        await page.getByText(filipinoImport ? /1 panalo, 0 talo/ : /1 won, 0 lost/).waitFor();
        const matchDate = await page.evaluate((locale) => new Date("2026-05-08T00:00:00").toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" }), filipinoImport ? "fil" : "en");
        await page.locator(".ch-match-list").getByText("· " + matchDate, { exact: true }).waitFor();
        await page.evaluate(() => {
          window.testAddDoc = () => new Promise((_, reject) => {
            window.rejectTestImport = () => {
              delete window.testAddDoc;
              reject(new Error("Test import failed"));
            };
          });
        });
        await page.locator("#ch-import").click();
        assert.equal(await importBack.isDisabled(), true);
        await page.evaluate(() => window.rejectTestImport());
        await page.getByRole("alert").filter({ hasText: filipinoImport
          ? "Hindi natapos ang pag-import. Tingnan ang iyong mga naka-save na torneo bago subukang muli."
          : "Could not finish the import. Check your saved tournaments before trying again." }).waitFor();
        assert.equal(await importBack.isDisabled(), false);
        assert.equal(await page.locator("#ch-error").evaluate((error) => error === document.activeElement), true);
        await page.evaluate(() => {
          window.testImportCreates = 0;
          window.testImportBatches = 0;
          window.testAddDoc = () => ({ id: String(++window.testImportCreates) });
          window.testBatchCommit = () => new Promise((_, reject) => {
            window.testImportBatches++;
            window.rejectTestBatch = () => reject(new Error("Test match batch failed"));
          });
        });
        for (const attempt of [1, 2]) {
          await page.locator("#ch-import").click();
          await page.waitForFunction((count) => window.testImportBatches === count, attempt);
          if (attempt === 2) {
            await page.getByRole("button", { name: filipinoImport ? "Sine-save ang mga laban…" : "Saving matches…" }).waitFor();
          }
          await page.evaluate(() => window.rejectTestBatch());
          await page.getByRole("alert").filter({ hasText: filipinoImport
            ? "Na-save ang torneo. Subukan muli rito para ma-save ang mga laban nito."
            : "The tournament was saved. Retry here to finish saving its matches." }).waitFor();
          await page.getByRole("button", { name: filipinoImport ? "Subukang i-save muli ang mga laban" : "Retry saving matches" }).waitFor();
        }
        await page.evaluate(() => {
          window.testBatchCommit = () => { window.testImportBatches++; };
          window.testImportRefreshFailure = true;
        });
        await page.locator("#ch-import").click();
        const refreshImport = page.getByRole("button", {
          name: filipinoImport ? "I-refresh ang listahan ng mga torneo" : "Refresh tournament list",
        });
        await refreshImport.waitFor();
        await refreshImport.click();
        await refreshImport.waitFor();
        assert.equal(await page.evaluate(() => window.testImportBatches), 3);
        assert.equal(await page.evaluate(() => window.testImportCreates), 1);
        await page.evaluate(() => {
          delete window.testAddDoc;
          delete window.testBatchCommit;
          delete window.testImportRefreshFailure;
        });
        await importBack.click();
        await importBack.click();
        assert.equal(await savedChallonge.inputValue(), "");
        assert.equal(await savedChallonge.evaluate((field) => field === document.activeElement), true);
        await importBack.click();
        assert.equal(await linkDraft.inputValue(), "https://challonge.com/saved_bracket");
        assert.equal(await page.locator("#ch-key").inputValue(), "");
        await page.getByRole("button", { name: "Close", exact: true }).click();
        if (filipinoImport) await landing.getByRole("combobox").selectOption("en");
        console.log(`Filipino preference, sign-in modes, and reload passed at ${width}px.`);
      }
      await page.goto("https://layout.test/");
      const friendMatches = await page.evaluate(async () => {
        const { findBladers } = await import("/js/tournament-registration.js");
        return findBladers(" 1004 ", {
          "older-account": { bladerName: "1004", region: "Manila" },
          "another-account": { bladerName: "Other" },
        });
      });
      assert.deepEqual(friendMatches.filter(({ name }) => name === "1004"),
        [{ uid: "older-account", name: "1004", region: "Manila" }]);
      const modal = page.locator("#modal");
      const openLineups = page.getByRole("button", { name: "My tournament lineups" });
      await openLineups.click();
      await modal.getByRole("combobox", { name: /Copy from a saved deck/ }).selectOption({ label: "Tournament deck" });
      await modal.getByRole("button", { name: "Save lineup" }).click();
      await modal.getByText("Lineup saved.").waitFor();
      await page.evaluate(() => window.lockTestLineup());
      await openLineups.click();
      await modal.getByText("This tournament uses flexible lineups. Use one combo per line.").waitFor();
      await modal.getByText("This lineup is locked for the rest of the tournament.").waitFor();
      assert.equal(await modal.getByRole("textbox", { name: /Combos/ }).inputValue(), "Dran Sword 3-60 Flat");
      assert.equal(await modal.getByRole("button", { name: "Save lineup" }).count(), 0);
      assert.equal(await modal.getAttribute("data-title"), "My tournament lineups");
      await page.evaluate(async () => {
        const { initLanguage } = await import("/js/language.js");
        localStorage.setItem("bbx-language", "fil");
        initLanguage();
        window.unlockTestLineup();
        window.setTestLineupRules({ size: 3, repeats: false, allowed: ["Dran Sword", "Ball"] });
      });
      const filipinoLineupButton = page.getByRole("button", { name: "Mga lineup ko sa torneo" });
      assert.equal(await filipinoLineupButton.getAttribute("lang"), "fil");
      await filipinoLineupButton.click();
      await modal.getByText("3 Bey bawat manlalaro. Bawal ulitin ang mga part. Mga puwedeng gamitin na part: Dran Sword, Ball. Paghiwalayin ang mga part gamit ang ·.").waitFor();
      const combos = modal.getByRole("textbox", { name: /Mga combo/ });
      const saveLineup = modal.getByRole("button", { name: "I-save ang lineup" });
      await combos.fill("A\nB\nC\nD\nE\nF");
      await saveLineup.click();
      await modal.getByText("Maglagay ng isa hanggang limang combo na may hanggang 160 character bawat isa.").waitFor();
      await combos.fill("Dran Sword 3-60 Ball");
      await saveLineup.click();
      await modal.getByText("Maglagay ng eksaktong 3 Bey sa bawat deck.").waitFor();
      await page.evaluate(() => window.lockTestLineup());
      await saveLineup.click();
      await modal.getByText("Naka-lock na ang deck at mga combo para sa torneyong ito.").waitFor();
      await page.evaluate(async () => {
        const { initLanguage } = await import("/js/language.js");
        localStorage.setItem("bbx-language", "en");
        initLanguage();
        window.setTestLineupRules(undefined);
      });
      await page.getByRole("button", { name: "+ Create tournament", exact: true }).click();
      await modal.getByLabel("Tournament name").fill("Test Open");
      assert.equal(await modal.getByLabel("Top Cut points to win").isVisible(), false);
      await modal.getByRole("combobox", { name: /^Format/ }).selectOption("swiss-cut");
      await modal.getByLabel("Swiss points to win").fill("4");
      await modal.getByLabel("Top Cut points to win").fill("5");
      await modal.getByLabel("Final points to win").fill("7");
      await modal.getByLabel("Beys per player").fill("2");
      await modal.getByRole("checkbox", { name: "Allow repeating parts in a deck" }).check();
      await modal.getByLabel(/Allowed parts/).fill("Dran Sword\nBall");
      await modal.getByRole("button", { name: "Create tournament", exact: true }).click();
      await page.waitForFunction(() => !document.querySelector("#modal").children.length);
      const settings = await page.evaluate(() => window.createdTournament.settings);
      assert.deepEqual([settings.target, settings.cutTarget, settings.finalTarget], [4, 5, 7]);
      assert.deepEqual(settings.deckRules, { size: 2, repeats: true, allowed: ["Dran Sword", "Ball"] });
      await page.evaluate(() => window.showTournamentDirectory("missing name"));
      await page.getByText("No hosted tournaments match that search.").waitFor();
      await page.evaluate(() => window.showTournamentDirectory("joined"));
      const joined = page.getByRole("region", { name: "Joined tournaments" });
      await joined.getByRole("heading", { name: "Joined Open" }).waitFor();
      await joined.getByRole("button", { name: "View lineup" }).click();
      assert.equal(await modal.getByRole("combobox", { name: /Tournament/ }).inputValue(), "ABCDEFGHJKLM");
      await page.evaluate(() => document.querySelector("#modal").replaceChildren());
      await page.evaluate(() => window.showTournamentDirectory("championship"));
      const hosted = page.getByRole("region", { name: "Hosted tournaments" });
      await hosted.getByRole("heading", { name: "Championship" }).waitFor();
      await hosted.getByRole("button", { name: "Open", exact: true }).click();
      await page.getByRole("heading", { name: "Championship", level: 1 }).waitFor();
      if (width === 390) {
        const setHandoffLanguage = (value) => page.evaluate(async (locale) => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", locale);
          initLanguage();
        }, value);
        await setHandoffLanguage("fil");
        await page.evaluate(() => window.setTestGuestDeckRules({ size: 3, repeats: true, allowed: [] }));
        const hostDeckRules = page.locator("#host-details");
        await hostDeckRules.getByRole("heading", { name: "Mga tuntunin sa deck at estadistika" }).waitFor();
        const rules = hostDeckRules.getByText("3 Bey bawat manlalaro. Puwedeng ulitin ang mga part. Puwedeng gamitin ang lahat ng part. Paghiwalayin ang mga part gamit ang ·.");
        assert.equal(await rules.getAttribute("lang"), "fil");
        await page.getByRole("button", { name: "Mga lineup ng bisita" }).click();
        assert.equal(await modal.getAttribute("data-title"), "Mga lineup ng bisita");
        await modal.getByRole("combobox", { name: "Bisita" }).waitFor();
        await modal.getByText("Naka-lock na ang lineup na ito.", { exact: true }).waitFor();
        assert.equal(await modal.getByRole("button", { name: "I-save ang lineup ng bisita" }).isDisabled(), true);
        await page.evaluate(() => window.setTestGuestDeckRules(undefined));
        await page.evaluate(() => { window.failNextStatsLoad = true; });
        await page.getByRole("button", { name: "Estadistika ng mga manlalaro at Bey" }).click();
        assert.equal(await modal.getAttribute("data-title"), "Estadistika ng mga manlalaro at Bey");
        await modal.getByRole("status").getByText("Hindi ma-load ang estadistika ng torneo.").waitFor();
        await modal.getByRole("button", { name: "Subukan muli", exact: true }).click();
        await modal.getByText("Wala pang naitalang resulta ng Beyblade.", { exact: true }).first().waitFor();
        await modal.getByText(/Mga laban .*Mga game .*Mga puntos/).first().waitFor();
        assert.equal(await modal.getByText(/Mga game 0–0 \(/).count(), 0);
        const statsSearch = modal.getByRole("searchbox", { name: "Maghanap ng manlalaro o combo" });
        await modal.getByRole("status").getByText("Ipinapakita ang 8 sa 8 manlalaro.").waitFor();
        const statsSort = modal.getByRole("combobox", { name: "Ayusin ang listahan ng manlalaro" });
        await statsSort.selectOption("wins");
        const winCounts = (await modal.getByText(/Mga laban .*Mga game .*Mga puntos/).allTextContents())
          .map((text) => Number(text.match(/Mga laban (\d+)/)[1]));
        assert.deepEqual(winCounts, [...winCounts].sort((a, b) => b - a));
        await statsSort.selectOption("name");
        assert.deepEqual(await modal.getByRole("heading", { level: 3 }).allTextContents(), names);
        const trackedOnly = modal.getByRole("checkbox", { name: "Mga manlalarong may naitalang combo lamang" });
        await trackedOnly.check();
        await modal.getByRole("status").getByText("Walang tumugmang manlalaro na may naitalang combo sa mga resultang ito.").waitFor();
        assert.equal(await modal.getByRole("heading", { level: 3 }).count(), 0);
        await trackedOnly.uncheck();
        await modal.getByRole("status").getByText("Ipinapakita ang 8 sa 8 manlalaro.").waitFor();
        await statsSearch.fill(" ÁLICE ");
        await modal.getByRole("status").getByText("Ipinapakita ang 1 sa 8 manlalaro.").waitFor();
        assert.equal(await modal.getByRole("heading", { name: "Alice", exact: true }).isVisible(), true);
        assert.equal(await modal.getByRole("heading", { name: "Bea", exact: true }).isVisible(), false);
        await statsSearch.fill("missing player");
        await modal.getByText("Walang manlalaro o naitalang combo na tumugma sa paghahanap.").waitFor();
        await statsSearch.clear();
        await modal.getByRole("status").getByText("Ipinapakita ang 8 sa 8 manlalaro.").waitFor();
        assert.equal(await modal.getByRole("heading", { name: "Bea", exact: true }).isVisible(), true);
        await page.evaluate(() => { window.testStatsFromCache = true; });
        await page.getByRole("button", { name: "Estadistika ng mga manlalaro at Bey" }).click();
        await modal.getByText("Mula sa device na ito ang mga rekord ng game at Beyblade at maaaring kulang ang mga ito.").waitFor();
        await modal.getByText("Walang resulta ng Beyblade na naka-save sa device na ito.").first().waitFor();
        await statsSearch.fill("Alice");
        await statsSort.selectOption("wins");
        const refreshStats = modal.getByRole("button", { name: "I-refresh ang mga rekord ng game" });
        await page.evaluate(() => { window.failNextStatsLoad = true; });
        await refreshStats.click();
        await modal.getByText("Hindi ma-refresh ang mga rekord ng game. Ipinapakita ang mga naka-save na resulta.").waitFor();
        assert.equal(await modal.getByRole("heading", { name: "Alice", exact: true }).isVisible(), true);
        await page.evaluate(() => { window.testStatsFromCache = false; });
        await refreshStats.click();
        await modal.getByText("Wala pang naitalang resulta ng Beyblade.", { exact: true }).filter({ visible: true }).waitFor();
        assert.equal(await statsSearch.inputValue(), "Alice");
        assert.equal(await statsSort.inputValue(), "wins");
        await modal.getByRole("status").getByText("Ipinapakita ang 1 sa 8 manlalaro.").waitFor();
        await page.evaluate(() => window.seedStatsCombo());
        await page.getByRole("button", { name: "Estadistika ng mga manlalaro at Bey" }).click();
        await statsSort.selectOption({ label: "Pinakamaraming naitalang game" });
        const firstStats = modal.locator("[data-player-stats]").first();
        await firstStats.getByRole("list", { name: "Mga rekord ng Beyblade" }).waitFor();
        await statsSort.selectOption({ label: "Pinakamataas na porsiyento ng panalo sa naitalang game" });
        const rankedStats = modal.locator("[data-player-stats]");
        await rankedStats.nth(0).getByText(/66\.7% panalo/).first().waitFor();
        await rankedStats.nth(1).getByText(/33\.3% panalo/).waitFor();
        await rankedStats.last().getByText(/Mga game 0–0/).waitFor();
        await statsSearch.fill("  WIZARD ROD   5-60 BALL  ");
        await modal.getByRole("status").getByText("Ipinapakita ang 1 sa 8 manlalaro.").waitFor();
        const matchedPlayer = await modal.getByRole("heading", { level: 3 }).textContent();
        await statsSearch.fill(`Ball ${matchedPlayer} Wizard`);
        await modal.getByRole("status").getByText("Ipinapakita ang 1 sa 8 manlalaro.").waitFor();
        await statsSearch.fill("Ball missing player");
        await modal.getByText("Walang manlalaro o naitalang combo na tumugma sa paghahanap.").waitFor();
        await statsSearch.fill("Wizard Rod");
        await modal.getByText(/Mga game 2–1 \(66\.7% panalo\)/).waitFor();
        const beyRecords = modal.getByRole("list", { name: "Mga rekord ng Beyblade" });
        await beyRecords.waitFor();
        assert.deepEqual(await beyRecords.locator("strong").allTextContents(),
          ["Wizard Rod · 5-60 · Ball", "Dran Sword · 3-60 · Flat"]);
        assert.match(await beyRecords.getByRole("listitem").filter({ hasText: "Wizard Rod" }).textContent(), /2 naitalang game · 50% panalo/);
        assert.match(await beyRecords.getByRole("listitem").filter({ hasText: "Dran Sword" }).textContent(), /1 naitalang game · 100% panalo/);
        await modal.getByText("May naitalang combo para sa 1 sa 8 manlalaro sa mga na-load na rekord ng game.").waitFor();
        await trackedOnly.check();
        await modal.getByRole("status").getByText("Ipinapakita ang 1 sa 8 manlalaro.").waitFor();
        await statsSort.selectOption("wins");
        const clearStats = modal.getByRole("button", { name: "I-clear ang mga filter ng estadistika" });
        await clearStats.click();
        await modal.getByRole("status").getByText("Ipinapakita ang 8 sa 8 manlalaro.").waitFor();
        assert.equal(await statsSearch.inputValue(), "");
        assert.equal(await trackedOnly.isChecked(), false);
        assert.equal(await statsSort.inputValue(), "wins");
        assert.equal(await clearStats.isDisabled(), true);
        assert.equal(await statsSearch.evaluate((input) => input === document.activeElement), true);
        await page.evaluate(() => window.clearStatsCombo());
        const venueLink = page.getByRole("link", { name: "Buksan ang display ng venue" });
        assert.equal(await venueLink.getAttribute("href"), "?venue=open");
        await page.getByRole("button", { name: "Ihanda para sa Challonge" }).click();
        const roster = modal.getByRole("textbox", { name: "Roster para sa sabayang pagdagdag" });
        await modal.getByRole("button", { name: "Kopyahin ang mga display name" }).waitFor();
        assert.deepEqual((await roster.inputValue()).split("\n"), names);
        await modal.getByText(`${names.length} na display name`, { exact: true }).waitFor();
        const [rosterDownload] = await Promise.all([
          page.waitForEvent("download"),
          modal.getByRole("button", { name: "I-download ang roster bilang text" }).click(),
        ]);
        assert.equal(rosterDownload.suggestedFilename(), "bbx-challonge-roster.txt");
        assert.equal(await readFile(await rosterDownload.path(), "utf8"), names.join("\n"));
        await modal.getByText(/Suriin ang mga pangalan/).waitFor();
        const link = modal.getByRole("textbox", { name: "URL ng bracket sa Challonge" });
        const save = modal.getByRole("button", { name: "I-save ang link ng bracket" });
        await link.fill("https://challonge.com.example/fake");
        await save.click();
        await modal.getByText(/Maglagay ng URL ng bracket sa Challonge/).waitFor();
        await link.fill("https://arcade.challonge.com/spring_open?example=discard");
        await save.click();
        await modal.getByText("Na-save na ang link ng bracket.").waitFor();
        const bracketLink = modal.getByRole("link", { name: "Buksan ang bracket sa Challonge" });
        assert.equal(await bracketLink.getAttribute("href"), "https://arcade.challonge.com/spring_open");
        await page.evaluate(() => {
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
            writeText: async (url) => { window.copiedBracketUrl = url; },
          } });
        });
        await modal.getByRole("button", { name: "Kopyahin ang link ng bracket", exact: true }).click();
        await modal.getByText("Nakopya ang link ng bracket.", { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.copiedBracketUrl), "https://arcade.challonge.com/spring_open");
        await page.evaluate(() => { delete navigator.clipboard; });
        await page.evaluate(() => window.closeTestModal());
        await page.getByRole("button", { name: "Ihanda para sa Challonge" }).click();
        assert.equal(await link.inputValue(), "https://arcade.challonge.com/spring_open");
        await link.fill("");
        await save.click();
        await modal.getByText("Naalis na ang link ng bracket.").waitFor();
        assert.equal(await bracketLink.isVisible(), false);
        await page.evaluate(() => window.closeTestModal());
        await setHandoffLanguage("en");
      }
      const venue = page.getByRole("link", { name: "Open venue display" });
      assert.equal(await venue.getAttribute("href"), "?venue=open");
      assert.equal(await venue.getAttribute("target"), "_blank");
      const sections = page.getByRole("navigation", { name: "Tournament sections" });
      await sections.getByRole("button", { name: "Queue", exact: true }).click();
      assert.equal(await page.evaluate(() => document.activeElement.id), "host-queue");
      const { stadiums, queuePanel } = await page.evaluate(() => {
        const rect = (id) => {
          const box = document.getElementById(id).getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
        };
        return { stadiums: rect("host-stadiums"), queuePanel: rect("host-queue") };
      });
      if (width >= 920) assert.ok(queuePanel.left >= stadiums.right && queuePanel.top === stadiums.top);
      else assert.ok(queuePanel.left === stadiums.left && queuePanel.top >= stadiums.bottom);
      const round = page.getByRole("combobox", { name: "Bracket round" });
      const visibleRound = page.locator("[data-round]:visible");
      assert.equal(await round.inputValue(), "cut-1");
      assert.equal(await visibleRound.count(), 1);
      assert.match(await visibleRound.innerText(), /Top Cut/i);
      assert.equal(await page.getByRole("button", { name: "Next round" }).isDisabled(), true);

      await round.selectOption("qualifying-1");
      assert.match(await visibleRound.innerText(), /Swiss · Round 1/i);
      assert.equal(await visibleRound.locator(".host-match .is-winner").count(), 4);
      assert.equal(await visibleRound.locator(".host-match-points").count(), 8);
      await page.getByRole("button", { name: "Next round" }).click();
      assert.equal(await round.inputValue(), "qualifying-2");
      await page.evaluate(() => window.refreshTournament());
      assert.equal(await round.inputValue(), "qualifying-2");
      await page.getByRole("button", { name: "Previous round" }).click();
      assert.equal(await round.inputValue(), "qualifying-1");

      const sizing = await page.evaluate(() => {
        const bracket = document.querySelector(".host-bracket");
        const standings = document.querySelector(".host-table-scroll");
        return {
          pageWidth: document.documentElement.scrollWidth,
          viewport: document.documentElement.clientWidth,
          bracketWidth: bracket.getBoundingClientRect().right,
          tableScrolls: standings.scrollWidth > standings.clientWidth,
        };
      });
      assert.equal(sizing.pageWidth, sizing.viewport, `No page overflow at ${width}px`);
      assert.ok(sizing.bracketWidth <= sizing.viewport, `Bracket fits at ${width}px`);
      assert.equal(sizing.tableScrolls, width < 700);
      assert.match(await page.locator(".host-event-head").innerText(), /First to 5 points/);
      await page.getByRole("checkbox", { name: "Voice calls on this device" }).check();
      const stadium = page.getByRole("article", { name: "Stadium 1" });
      await stadium.getByText("Available", { exact: true }).waitFor();
      let overlayUrl;
      let filipinoOverlayUrl;
      let overlayToken;
      let finalOverlay;
      const overlaySettings = page.getByRole("button", { name: "Stream overlay", exact: true });
      if (width === 1440) {
        await overlaySettings.click();
        await modal.getByRole("button", { name: "Enable overlay" }).press("Enter");
        const overlayReady = modal.getByText("The browser source is ready.", { exact: true });
        await overlayReady.waitFor();
        assert.equal(await overlayReady.evaluate((status) => status === document.activeElement), true);
        await modal.getByText("The browser source is ready.").waitFor();
        overlayUrl = await modal.getByRole("textbox", { name: "Browser source URL" }).inputValue();
        overlayToken = new URL(overlayUrl).hash.slice(1);
        assert.match(overlayToken, /^[a-f0-9]{32}$/);
        await page.evaluate(() => {
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
            writeText: async () => { throw new Error("Clipboard unavailable"); },
          } });
        });
        await modal.getByRole("button", { name: "Copy URL" }).click();
        await modal.getByText("Copy the browser source URL manually.", { exact: true }).waitFor();
        const sourceUrl = modal.getByRole("textbox", { name: "Browser source URL" });
        assert.equal(await sourceUrl.evaluate((field) =>
          document.activeElement === field && field.selectionEnd - field.selectionStart === field.value.length), true);
        await page.evaluate(() => { delete navigator.clipboard; });
        const oldOverlayToken = overlayToken;
        page.once("dialog", (dialog) => dialog.accept());
        await modal.getByRole("button", { name: "Replace overlay URL" }).click();
        await modal.getByText("Overlay URL replaced. The previous URL no longer works.", { exact: true }).waitFor();
        overlayUrl = await modal.getByRole("textbox", { name: "Browser source URL" }).inputValue();
        overlayToken = new URL(overlayUrl).hash.slice(1);
        assert.match(overlayToken, /^[a-f0-9]{32}$/);
        assert.notEqual(overlayToken, oldOverlayToken);
        assert.equal(await page.evaluate((token) => window.readTestOverlay(token), oldOverlayToken), undefined);
        await modal.getByRole("combobox", { name: "Overlay language" }).selectOption("fil");
        filipinoOverlayUrl = await modal.getByRole("textbox", { name: "Browser source URL" }).inputValue();
        const preview = modal.getByRole("link", { name: "Open overlay preview" });
        assert.equal(await preview.getAttribute("href"), filipinoOverlayUrl);
        assert.equal(await preview.getAttribute("target"), "_blank");
        const filipinoSource = new URL(filipinoOverlayUrl);
        assert.equal(filipinoSource.searchParams.get("lang"), "fil");
        assert.equal(filipinoSource.hash.slice(1), overlayToken);
        assert.equal(new URL(overlayUrl).search, "");
        assert.equal((await page.evaluate((token) => window.readTestOverlay(token), overlayToken)).state, "idle");
        await page.evaluate(() => window.closeTestModal());
      }
      await stadium.getByRole("button", { name: "Call next match to Stadium 1" }).click();
      await stadium.getByText("Called", { exact: true }).waitFor();
      await stadium.getByRole("button", { name: "Score match" }).waitFor();
      if (overlayToken) {
        const live = await page.evaluate((token) => window.readTestOverlay(token), overlayToken);
        assert.equal(live.state, "called");
        assert.equal(live.bScore, null);
        assert.deepEqual(Object.keys(live).sort(), ["bName", "bScore", "stadium", "state", "xName", "xScore"]);
      }
      await page.waitForFunction(() => window.calls.length === 1);
      const first = await page.evaluate(() => window.calls[0]);
      assert.match(first, /^.+ and .+, please report to Stadium 1\.$/);
      await page.getByRole("button", { name: "Announce again" }).click();
      assert.deepEqual(await page.evaluate(() => window.calls), [first, first]);
      await stadium.getByRole("button", { name: "Return to queue" }).click();
      await stadium.getByText("Available", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Call match", exact: true }).first().click();
      await stadium.getByText("Called", { exact: true }).waitFor();
      await page.getByRole("checkbox", { name: "Automatically call next matches" }).check();
      const stadiumTwo = page.getByRole("article", { name: "Stadium 2" });
      await stadiumTwo.getByText("Called", { exact: true }).waitFor();
      await page.getByText("No matches waiting to be called.").waitFor();
      for (const station of [stadium, stadiumTwo]) {
        await station.getByRole("button", { name: "Score match" }).click();
        const combos = modal.getByRole("textbox", { name: "Combo used for this game" });
        await combos.nth(0).fill("Wizard Rod · 5-60 · Ball");
        await combos.nth(1).fill("Dran Sword · 3-60 · Flat");
        await modal.getByRole("button", { name: "Extreme +3", exact: true }).first().click();
        await modal.getByRole("button", { name: "Burst +2", exact: true }).first().click();
        await modal.getByRole("button", { name: "Save result" }).click();
        await page.waitForFunction(() => !document.querySelector("#modal").children.length);
      }
      await stadium.getByText("Called", { exact: true }).waitFor();
      assert.match(await page.locator(".host-event-head").innerText(), /First to 7 points/);
      await stadium.getByRole("button", { name: "Assign judge" }).click();
      await modal.getByRole("textbox", { name: "Judge’s blader name" }).fill("Judge Test");
      await modal.getByRole("button", { name: "Search players" }).click();
      await modal.getByRole("button", { name: /Judge Test · Manila/ }).click();
      await stadium.getByText("Scoring judge: Judge Test").waitFor();
      await page.evaluate(() => window.switchTestAccount("judge-account"));
      await page.getByRole("button", { name: "My judging assignments" }).click();
      await modal.getByRole("button", { name: "Score match" }).click();
      const judgeCombos = modal.getByRole("textbox", { name: "Combo used for this game" });
      await judgeCombos.nth(0).fill("Wizard Rod · 5-60 · Ball");
      await judgeCombos.nth(1).fill("Dran Sword · 3-60 · Flat");
      await modal.getByRole("button", { name: "Extreme +3", exact: true }).first().click();
      await modal.getByRole("button", { name: "Burst +2", exact: true }).first().click();
      await modal.getByRole("button", { name: "Burst +2", exact: true }).first().click();
      await modal.getByRole("button", { name: "Submit to host" }).click();
      await page.waitForFunction(() => !document.querySelector("#modal").children.length);
      await page.evaluate(() => {
        window.linkTestFinalPlayer();
        window.switchTestAccount("host", "open");
      });
      await stadium.getByRole("button", { name: "Review / score" }).click();
      await modal.getByText("Review the judge’s submitted score before saving.").waitFor();
      await modal.getByRole("button", { name: "Save result" }).click();
      await page.getByRole("heading", { name: "Champion", exact: true }).waitFor();
      if (overlayToken) {
        finalOverlay = await page.evaluate((token) => window.readTestOverlay(token), overlayToken);
        assert.equal(finalOverlay.state, "final");
        assert.equal(Math.max(finalOverlay.bScore, finalOverlay.xScore), 7);
        await overlaySettings.click();
        await modal.getByRole("button", { name: "Disable overlay" }).click();
        await modal.getByText("Overlay disabled.", { exact: false }).waitFor();
        assert.equal(await page.evaluate((token) => window.readTestOverlay(token), overlayToken), undefined);
        await page.evaluate(() => window.closeTestModal());
      }
      await page.getByText("Player records shared with participants.", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Tournament audit log" }).click();
      const audit = modal.getByRole("article");
      await audit.getByRole("heading", { name: /Tournament completed/ }).waitFor();
      assert.match(await audit.first().innerText(), /Final result saved · Tournament completed/i);
      assert.match(await audit.first().innerText(), /Match \d+ · Stadium 1/);
      const auditTime = audit.first().locator("time");
      assert.equal(await auditTime.getAttribute("datetime"), "2026-05-08T12:00:00.000Z");
      assert.equal(await auditTime.textContent(), await page.evaluate(() =>
        new Date("2026-05-08T12:00:00Z").toLocaleString(undefined, { dateStyle: "medium", timeStyle: "long" })));
      await audit.getByRole("heading", { name: "Judge assigned", exact: true }).waitFor();
      await audit.getByRole("heading", { name: "Match returned to the queue", exact: true }).waitFor();
      await audit.getByRole("heading", { name: "Automatic match calls enabled", exact: true }).waitFor();
      assert.ok(await audit.getByRole("heading", { name: "Match called", exact: true }).count() > 1);
      const auditFilter = modal.getByRole("combobox", { name: "Filter loaded activity" });
      const auditMatchFilter = modal.getByRole("spinbutton", { name: "Match number in loaded activity" });
      const completedMatch = await audit.first().getAttribute("data-match");
      await auditMatchFilter.fill(completedMatch);
      assert.ok(await audit.count() > 0);
      assert.deepEqual(await audit.evaluateAll((cards) => [...new Set(cards.map((card) => card.dataset.match))]), [completedMatch]);
      const auditStadiumFilter = modal.getByRole("spinbutton", { name: "Stadium number in loaded activity" });
      await auditStadiumFilter.fill("1");
      assert.deepEqual(await audit.evaluateAll((cards) => [...new Set(cards.map((card) => card.dataset.stadium))]), ["1"]);
      await auditStadiumFilter.fill("99");
      await modal.getByText("No loaded activity matches this filter.").waitFor();
      const clearAuditFilters = modal.getByRole("button", { name: "Clear audit filters" });
      await clearAuditFilters.click();
      assert.deepEqual(await Promise.all([auditFilter, auditMatchFilter, auditStadiumFilter].map((field) => field.inputValue())), ["", "", ""]);
      assert.ok(await audit.count() > 1);
      assert.equal(await auditFilter.evaluate((field) => document.activeElement === field), true);
      const auditDay = modal.getByLabel("Date of loaded activity");
      const completedDay = await audit.first().getAttribute("data-day");
      await auditDay.fill(completedDay);
      await audit.getByRole("heading", { name: /Tournament completed/ }).waitFor();
      await auditDay.fill("2000-01-01");
      await modal.getByText("No loaded activity matches this filter.").waitFor();
      await clearAuditFilters.click();
      assert.equal(await auditDay.inputValue(), "");
      const loadedAuditCount = await audit.count();
      await auditFilter.selectOption("judge-assigned");
      await modal.getByText(`Showing 1 of ${loadedAuditCount} loaded entries.`, { exact: true }).waitFor();
      const refreshAudit = modal.getByRole("button", { name: "Refresh audit activity" });
      await page.evaluate(() => { window.testAuditCached = true; });
      await refreshAudit.press("Enter");
      await modal.getByText("Loaded saved audit activity.", { exact: true }).waitFor();
      const cachedAudit = modal.locator("[data-audit-cached]");
      await cachedAudit.waitFor();
      await page.evaluate(() => { window.testAuditCached = false; });
      await refreshAudit.press("Enter");
      const auditRefreshed = modal.getByText("Audit activity refreshed.", { exact: true });
      await auditRefreshed.waitFor();
      assert.equal(await cachedAudit.isVisible(), false);
      assert.equal(await auditRefreshed.evaluate((status) => status === document.activeElement), true);
      assert.equal(await auditFilter.inputValue(), "judge-assigned");
      await modal.getByText(`Showing 1 of ${loadedAuditCount} loaded entries.`, { exact: true }).waitFor();
      await audit.getByRole("heading", { name: "Judge assigned", exact: true }).waitFor();
      assert.equal(await audit.getByRole("heading", { name: "Match called", exact: true }).count(), 0);
      const absentAction = await auditFilter.evaluate((select) => {
        const loaded = new Set([...select.closest(".entry-form").querySelectorAll("[data-entries] article")].map((card) => card.dataset.action));
        return [...select.options].find((option) => option.value && !loaded.has(option.value)).value;
      });
      await auditFilter.selectOption(absentAction);
      await modal.getByText("No loaded activity matches this filter.").waitFor();
      assert.equal(await audit.count(), 0);
      await auditFilter.selectOption("");
      assert.ok(await audit.getByRole("heading", { name: "Match called", exact: true }).count() > 1);
      await page.evaluate(() => window.closeTestModal());
      if (width === 390) {
        const setLanguage = (locale) => page.evaluate(async (value) => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", value);
          initLanguage();
        }, locale);
        await setLanguage("fil");
        await page.getByRole("button", { name: "Talaan ng aktibidad ng torneo" }).click();
        const filipinoFilter = modal.getByRole("combobox", { name: "I-filter ang mga na-load na aktibidad" });
        await filipinoFilter.selectOption("judge-assigned");
        await audit.getByRole("heading", { name: "Nagtalaga ng hukom", exact: true }).waitFor();
        await filipinoFilter.selectOption(absentAction);
        await modal.getByText("Walang na-load na aktibidad na tugma sa filter na ito.").waitFor();
        await page.evaluate(() => window.closeTestModal());
        await setLanguage("en");
      }
      await page.evaluate(() => { window.failNextStatsLoad = true; });
      await page.getByRole("button", { name: "Tournament analytics", exact: true }).click();
      await modal.getByText("Could not load tournament analytics.", { exact: true }).waitFor();
      await modal.getByRole("button", { name: "Retry loading analytics" }).press("Enter");
      const analyticsSummary = modal.getByRole("heading", { name: "Event summary" });
      await analyticsSummary.waitFor();
      assert.equal(await analyticsSummary.evaluate((heading) => heading === document.activeElement), true);
      await modal.getByRole("heading", { name: "Finish breakdown" }).waitFor();
      await modal.getByRole("heading", { name: "Stadium usage" }).waitFor();
      await modal.getByText(/^Stadiums recorded for [1-9]\d* of [1-9]\d* played matches\.$/).waitFor();
      await modal.getByRole("region", { name: "Round totals" }).getByRole("rowheader", { name: "Top Cut · Round 2" }).waitFor();
      assert.match(await modal.innerText(), /Game logs cover 3 of \d+ played matches\./);
      assert.match(await modal.innerText(), /Games logged\n7/);
      const roundTotals = modal.getByRole("table").filter({ has: page.getByRole("columnheader", { name: "Played matches with logs" }) });
      await roundTotals.getByRole("columnheader", { name: "Played matches with logs" }).waitFor();
      assert.ok((await roundTotals.locator("tbody tr td:nth-child(4)").allTextContents()).some((value) => /^[1-9]\d* \/ [1-9]\d*$/.test(value)));
      assert.match(await modal.innerText(), /Duration\nUnavailable/);
      if (width === 390) {
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          modal.getByRole("button", { name: "Download analytics CSV" }).click(),
        ]);
        assert.equal(download.suggestedFilename(), "bbx-tournament-analytics.csv");
        const csv = await readFile(await download.path(), "utf8");
        const rows = csv.trimEnd().split("\r\n").map((row) => row.split(","));
        const report = rows.find((row) => row[0] === "Tournament");
        assert.equal(report[8], "3");
        assert.equal(report[9], "7");
        assert.equal(rows[0].at(-1), "Tournament duration (seconds)");
        assert.equal(report.at(-1), "");
        assert.ok(rows.some((row) => row[0] === "Round" && row[1] === "Top Cut" && row[2] === "2"));
        assert.ok(rows.some((row) => row[0] === "Stadium" && row[3] === "1"));
        for (const name of names) assert.ok(!csv.includes(name));
        const cachedAnalytics = modal.getByText("Game logs came from this device", { exact: false });
        assert.equal(await cachedAnalytics.count(), 0);
        await page.evaluate(() => {
          window.closeTestModal();
          window.testStatsFromCache = true;
        });
        await page.getByRole("button", { name: "Tournament analytics", exact: true }).click();
        await cachedAnalytics.waitFor();
        await modal.getByRole("button", { name: "Download analytics CSV" }).waitFor();
        await page.evaluate(() => { window.testStatsFromCache = false; });
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), true);
      await page.evaluate(() => window.closeTestModal());
      await page.evaluate(() => {
        window.switchTestAccount("record-player");
        window.openTestRecords();
      });
      await modal.getByRole("heading", { name: "Championship", exact: true }).waitFor();
      await modal.getByText("Champion", { exact: true }).waitFor();
      assert.match(await modal.innerText(), /Swiss \+ Top Cut · \d+ wins · \d+ losses/);
      const summary = modal.getByRole("region", { name: "Hosted record summary" });
      assert.equal(await summary.locator("[data-total]").textContent(), "1");
      assert.equal(await summary.locator("[data-titles]").textContent(), "1");
      if (width === 390) {
        const initial = await page.evaluate(() => {
          const current = window.seedTestRecordHistory();
          window.openTestRecords();
          return current;
        });
        const loadMore = modal.getByRole("button", { name: "Load more records" });
        await summary.waitFor();
        assert.equal(await summary.locator("[data-total]").textContent(), "20");
        assert.equal(await summary.locator("[data-titles]").textContent(), "1");
        assert.equal(await summary.locator("[data-match-record]").textContent(), `${initial.wins + 19} wins · ${initial.losses + 19} losses`);
        const titlesOnly = modal.getByRole("checkbox", { name: "Show titles only" });
        await titlesOnly.check();
        assert.equal(await modal.getByRole("article").count(), 1);
        assert.equal(await modal.locator("[data-records-cached]").isVisible(), false);
        await page.evaluate(() => { window.testRecordsFromCache = true; });
        await loadMore.click();
        await modal.locator("[data-records-cached]").waitFor();
        await page.evaluate(() => { window.testRecordsFromCache = false; });
        await modal.getByRole("heading", { name: "Previous event 20", exact: true }).waitFor();
        const shared = modal.getByRole("article").filter({ has: page.getByRole("heading", { name: "Previous event 20", exact: true }) }).locator("time");
        await shared.locator("..").getByText(/Match win rate 50%/).waitFor();
        assert.equal(await shared.getAttribute("datetime"), "2027-01-16T12:00:00.000Z");
        assert.match(await shared.textContent(), /^Shared /);
        assert.equal(await modal.getByRole("article").count(), 2);
        await titlesOnly.uncheck();
        assert.equal(await modal.getByRole("article").count(), 21);
        const recordSearch = modal.getByRole("searchbox", { name: "Search loaded tournaments by name" });
        await recordSearch.fill("  ÉVENT 20  ");
        await modal.getByText("1 matching loaded record.", { exact: true }).waitFor();
        assert.equal(await modal.getByRole("article").count(), 1);
        await modal.getByRole("heading", { name: "Previous event 20", exact: true }).waitFor();
        const recordFormat = modal.locator("[data-record-format] select");
        await recordFormat.selectOption("double");
        await modal.getByText("No loaded tournament records match.", { exact: true }).waitFor();
        await recordFormat.selectOption("");
        await recordSearch.fill("");
        const recordsFrom = modal.getByLabel("Records shared on or after");
        await recordsFrom.fill("2099-12-31");
        await modal.getByText("No loaded tournament records match.", { exact: true }).waitFor();
        await recordsFrom.fill("2027-01-15");
        await modal.getByRole("heading", { name: "Previous event 20", exact: true }).waitFor();
        const recordsThrough = modal.getByLabel("Records shared on or before");
        await recordsThrough.fill("2027-01-14");
        await modal.getByText("Choose an end date on or after the start date.", { exact: true }).waitFor();
        await recordsThrough.fill("2027-01-16");
        await modal.getByRole("heading", { name: "Previous event 20", exact: true }).waitFor();
        await recordsFrom.fill("");
        await recordsThrough.fill("");
        await recordSearch.fill("missing event");
        await modal.getByText("No loaded tournament records match.").waitFor();
        await titlesOnly.check();
        await modal.getByRole("button", { name: "Clear history filters" }).click();
        assert.equal(await recordSearch.inputValue(), "");
        assert.equal(await titlesOnly.isChecked(), false);
        assert.equal(await modal.getByRole("article").count(), 21);
        const wins = initial.wins + 20;
        const losses = initial.losses + 20;
        assert.equal(await summary.locator("[data-total]").textContent(), "21");
        assert.equal(await summary.locator("[data-titles]").textContent(), "2");
        assert.equal(await summary.locator("[data-match-record]").textContent(), `${wins} wins · ${losses} losses`);
        assert.equal(await summary.locator("[data-rate]").textContent(), `${Math.round(100 * wins / (wins + losses))}%`);
        assert.equal(await loadMore.count(), 0);
        await recordSearch.fill("missing event");
        await modal.getByRole("button", { name: "Refresh records" }).press("Enter");
        await modal.getByText("Tournament records refreshed.", { exact: true }).waitFor();
        assert.equal(await recordSearch.inputValue(), "missing event");
        assert.equal(await summary.locator("[data-total]").textContent(), "20");
        assert.equal(await modal.locator("[data-records-cached]").isVisible(), false);
      }
      await page.evaluate(() => {
        window.switchTestAccount("judge-account");
        window.openTestRecords();
      });
      await modal.getByText("You have no completed hosted tournament records yet.", { exact: true }).waitFor();
      assert.equal(await summary.count(), 0);
      await page.evaluate(() => window.closeTestModal());
      console.log(`Hosted tournament layout and match calls passed at ${width}px.`);
      if (width === 390) {
        await page.evaluate(() => window.switchTestAccount("host", "registration"));
        const fees = page.getByRole("button", { name: "Entry fees", exact: true });
        await fees.click();
        await modal.getByRole("spinbutton", { name: "Fee amount (0 for free)" }).fill("150.50");
        await modal.getByRole("button", { name: "Save entry fee" }).press("Enter");
        const savedFeeStatus = modal.getByText("Entry fee saved.", { exact: true });
        await savedFeeStatus.waitFor();
        assert.equal(await savedFeeStatus.evaluate((status) => status === document.activeElement), true);
        const paymentSummary = modal.getByRole("region", { name: "Payment summary" });
        await paymentSummary.getByText("1 roster payment pending", { exact: true }).waitFor();
        const paymentFilter = modal.getByRole("combobox", { name: "Filter roster by payment" });
        await paymentFilter.selectOption("confirmed");
        await modal.getByText("No roster players match this filter.").waitFor();
        await modal.getByRole("button", { name: "Record payment for Casey" }).waitFor({ state: "hidden" });
        await paymentFilter.selectOption("pending");
        const feeAmount = modal.getByRole("spinbutton", { name: "Fee amount (0 for free)" });
        await feeAmount.fill("175");
        const refreshPayments = modal.getByRole("button", { name: "Refresh payments" });
        await refreshPayments.click();
        await modal.getByRole("button", { name: "Record payment for Casey" }).waitFor();
        assert.equal(await paymentFilter.inputValue(), "pending");
        assert.equal(await feeAmount.inputValue(), "175");
        await feeAmount.fill("150.50");
        const paymentSearch = modal.getByRole("searchbox", { name: "Search players by name" });
        await paymentSearch.fill("not on this roster");
        await modal.getByText("No roster players match this filter.").waitFor();
        await modal.getByRole("button", { name: "Clear payment filters" }).click();
        assert.equal(await paymentSearch.inputValue(), "");
        assert.equal(await paymentFilter.inputValue(), "");
        assert.equal(await paymentSearch.evaluate((field) => field === document.activeElement), true);
        await paymentFilter.selectOption("pending");
        await paymentSearch.fill("  CÁSE  ");
        await modal.getByText(/^Showing 1 of [0-9]+ roster players[.]$/).waitFor();
        await modal.getByRole("button", { name: "Record payment for Casey" }).waitFor();
        page.once("dialog", (dialog) => dialog.accept());
        await modal.getByRole("button", { name: "Record payment for Casey" }).press("Enter");
        const recordedPayment = modal.getByText("Payment recorded.", { exact: true });
        await recordedPayment.waitFor();
        assert.equal(await recordedPayment.evaluate((status) => status === document.activeElement), true);
        await modal.getByText("No roster players match this filter.").waitFor();
        await paymentFilter.selectOption("confirmed");
        await modal.getByText(/Payment recorded · PHP\s+150\.50/).waitFor();
        const paymentTime = modal.locator("[data-payments] time");
        assert.equal(await paymentTime.getAttribute("datetime"), "1970-01-01T00:00:00.000Z");
        assert.match(await paymentTime.textContent(), /^Recorded /);
        await paymentSummary.getByText(/PHP\s+150\.50/).waitFor();
        await paymentSummary.getByText("0 roster payments pending", { exact: true }).waitFor();
        await page.evaluate(() => {
          window.switchTestAccount("casey");
          window.openTestPayment();
        });
        await modal.getByText(/Host confirmed PHP\s+150\.50 received at the venue/).waitFor();
        const refreshPaymentStatus = modal.getByRole("button", { name: "Refresh payment status" });
        await page.evaluate(() => { window.testFeeServerUnavailable = true; });
        await refreshPaymentStatus.click();
        await modal.getByText("Could not verify the payment. Check your connection and try again.").waitFor();
        await page.evaluate(() => { window.testFeeServerUnavailable = false; });
        await refreshPaymentStatus.press("Enter");
        const verifiedPaymentStatus = modal.getByText("Payment status refreshed.", { exact: true });
        await verifiedPaymentStatus.waitFor();
        assert.equal(await verifiedPaymentStatus.evaluate((status) => status === document.activeElement), true);
        const downloadPayment = modal.getByRole("button", { name: "Download payment confirmation" });
        let downloads = 0;
        page.on("download", () => { downloads++; });
        const [receipt] = await Promise.all([page.waitForEvent("download"), downloadPayment.press("Enter")]);
        const receiptReady = modal.getByText("Payment confirmation file is ready.", { exact: true });
        await receiptReady.waitFor();
        assert.equal(await receiptReady.evaluate((status) => status === document.activeElement), true);
        assert.equal(receipt.suggestedFilename(), "bbx-payment-confirmation.txt");
        assert.equal(await modal.getAttribute("data-title"), "Entry fee · Check-in test");
        const receiptText = await readFile(await receipt.path(), "utf8");
        assert.match(receiptText, /^Beyblade X Journey · Payment confirmation\nEvent: Check-in test\nAmount received: PHP\s+150\.50\nRecorded at \(UTC\): 1970-01-01T00:00:00\.000Z\nThe tournament host confirmed payment received at the venue\.\n$/u);
        await page.evaluate(() => { window.testReceiptServerUnavailable = true; });
        await downloadPayment.click();
        await modal.getByText("Could not verify the payment. Check your connection and try again.").waitFor();
        assert.equal(downloads, 1);
        const setPaymentLanguage = (value) => page.evaluate(async (locale) => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", locale);
          initLanguage();
          window.openTestPayment();
        }, value);
        await page.evaluate(() => { window.testReceiptServerUnavailable = false; });
        await setPaymentLanguage("fil");
        await modal.getByText(/Kinumpirma ng host na natanggap sa venue ang PHP\s+150\.50/).waitFor();
        const [filipinoReceipt] = await Promise.all([
          page.waitForEvent("download"),
          modal.getByRole("button", { name: "I-download ang kumpirmasyon ng bayad" }).click(),
        ]);
        const filipinoText = await readFile(await filipinoReceipt.path(), "utf8");
        assert.match(filipinoText, /Kumpirmasyon ng bayad\nEvent: Check-in test\nHalagang natanggap: PHP\s+150\.50\nNaitala noong \(UTC\): 1970-01-01T00:00:00\.000Z/u);
        await page.evaluate(() => {
          window.testReceiptServerUnavailable = false;
          window.cacheTestPayment();
          window.addTestPreviousPayment();
          window.switchTestAccount("host", "registration");
        });
        await page.getByRole("button", { name: "Mga bayad sa pagsali", exact: true }).click();
        const filipinoSummary = modal.getByRole("region", { name: "Buod ng mga bayad" });
        await filipinoSummary.getByText(/USD\s+25\.00/).waitFor();
        await filipinoSummary.getByText(/PHP\s+150\.50/).waitFor();
        await filipinoSummary.getByText("2 kumpirmadong bayad", { exact: true }).waitFor();
        await filipinoSummary.getByText(/mga player na inalis sa roster/).waitFor();
        page.once("dialog", async (dialog) => {
          assert.equal(dialog.message(), "Kanselahin ang tala ng bayad ni Casey?");
          await dialog.accept();
        });
        await modal.getByRole("button", { name: "Kanselahin ang tala ng bayad ni Casey" }).click();
        await modal.getByText("Kinansela na ang tala ng bayad.", { exact: true }).waitFor();
        await filipinoSummary.getByText("1 kumpirmadong bayad", { exact: true }).waitFor();
        await filipinoSummary.getByText("1 bayad ang nakabinbin sa roster", { exact: true }).waitFor();
        assert.equal(await filipinoSummary.getByText(/PHP\s+150\.50/).count(), 0);
        const filipinoPaymentFilter = modal.getByRole("combobox", { name: "I-filter ang roster ayon sa bayad" });
        await filipinoPaymentFilter.selectOption({ label: "Mga kinanselang tala ng bayad" });
        assert.deepEqual(await modal.locator("[data-payments]").getByRole("heading").allTextContents(), ["Casey"]);
        await page.evaluate(async () => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", "en");
          initLanguage();
          window.switchTestAccount("casey");
          window.openTestPayment();
        });
        await modal.getByText(/Host confirmed PHP\s+150\.50 received at the venue/).waitFor();
        const cachedNote = modal.getByText("Showing saved payment status. Refresh to verify it.", { exact: true });
        await cachedNote.waitFor();
        await downloadPayment.click();
        await modal.getByText(/The host voided this payment record/).waitFor();
        await cachedNote.waitFor({ state: "hidden" });
        const voidDate = modal.locator("time[data-payment-void-date]");
        await voidDate.waitFor();
        assert.equal(await voidDate.getAttribute("datetime"), "1970-01-01T00:00:00.000Z");
        assert.equal(await downloadPayment.count(), 0);
        assert.equal(downloads, 2);
        await page.evaluate(() => {
          window.switchTestAccount("avery");
          window.openTestPayment();
        });
        await modal.getByText(/Payment has not been recorded/).waitFor();
        assert.equal(await downloadPayment.count(), 0);
        console.log("Private payment confirmation, unavailable server, and cached voided receipt passed.");
        await page.evaluate(() => {
          window.closeTestModal();
          window.switchTestAccount("host", "registration");
        });
        const setChatLanguage = (value) => page.evaluate(async (locale) => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", locale);
          initLanguage();
        }, value);
        await setChatLanguage("fil");
        await page.getByRole("button", { name: "Chat ng event", exact: true }).click();
        await modal.getByText("Naka-off ang chat ng event.").waitFor();
        const filipinoModes = modal.getByRole("combobox", { name: "Mode ng chat" });
        assert.equal(await filipinoModes.locator("option[value=announcements]").textContent(), "Mga anunsyo lang");
        await setChatLanguage("en");
        const openChat = page.getByRole("button", { name: "Event chat", exact: true });
        await openChat.click();
        await modal.getByText("Event chat is off.").waitFor();
        const chatMode = modal.getByRole("combobox", { name: "Chat mode" });
        const saveMode = modal.getByRole("button", { name: "Save chat mode" });
        const chatMessage = modal.getByRole("textbox", { name: "Message" });
        const sendChat = modal.getByRole("button", { name: "Send message" });
        await chatMode.selectOption("announcements");
        await saveMode.click();
        await chatMessage.fill("   ");
        assert.equal(await sendChat.isDisabled(), true);
        await chatMessage.fill("Check in at the desk.");
        await modal.getByText("Characters remaining: 479", { exact: true }).waitFor();
        await chatMessage.press("Enter");
        assert.equal(await chatMessage.inputValue(), "Check in at the desk.\n");
        await chatMessage.press("Control+Enter");
        await modal.getByText("Check in at the desk.", { exact: true }).waitFor();
        await modal.getByText("Message sent.", { exact: true }).waitFor();
        assert.equal(await chatMessage.evaluate((field) => field === document.activeElement), true);
        const messageTime = modal.getByRole("article").filter({ hasText: "Check in at the desk." }).locator("time");
        assert.equal(await messageTime.getAttribute("datetime"), "1970-01-01T00:00:00.000Z");
        assert.equal(await messageTime.getAttribute("title"), await page.evaluate(() =>
          new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "long" }).format(new Date(0))));
        await modal.getByText("Characters remaining: 500", { exact: true }).waitFor();
        assert.equal(await sendChat.isDisabled(), true);
        await page.evaluate(() => {
          window.switchTestAccount("casey");
          window.failNextChatConnection = true;
          window.openTestChat();
        });
        await modal.getByRole("button", { name: "Retry chat connection" }).press("Enter");
        assert.equal(await modal.locator("[data-chat-status]").evaluate((status) => status === document.activeElement), true);
        await modal.getByText("Check in at the desk.", { exact: true }).waitFor();
        assert.equal(await modal.getAttribute("data-title"), "Event chat · Check-in test");
        assert.equal(await sendChat.isVisible(), false);
        await page.evaluate(() => window.switchTestAccount("host", "registration"));
        await openChat.click();
        await chatMode.selectOption("conversation");
        await saveMode.click();
        await modal.getByText("Chat mode saved.").waitFor();
        await page.evaluate(() => {
          window.switchTestAccount("casey");
          window.openTestChat();
        });
        await setChatLanguage("fil");
        await page.evaluate(() => window.openTestChat());
        await modal.getByRole("log", { name: "Kamakailang mga mensahe" }).waitFor();
        await modal.getByText("Host · Tagapag-organisa", { exact: true }).waitFor();
        await modal.getByRole("textbox", { name: "Mensahe" }).fill("<strong>Ready</strong>");
        await modal.getByRole("button", { name: "Ipadala ang mensahe" }).click();
        await modal.getByText("<strong>Ready</strong>", { exact: true }).waitFor();
        await setChatLanguage("en");
        await page.evaluate(() => window.switchTestAccount("host", "registration"));
        await openChat.click();
        const reply = modal.getByRole("article").filter({ hasText: "<strong>Ready</strong>" });
        page.once("dialog", (dialog) => dialog.accept());
        await reply.getByRole("button", { name: "Remove message" }).press("Enter");
        const removalFeedback = modal.getByText("Message removed.", { exact: true });
        await removalFeedback.waitFor();
        assert.equal(await removalFeedback.evaluate((status) => status === document.activeElement), true);
        await reply.waitFor({ state: "detached" });
        const chatHistory = modal.getByRole("log", { name: "Recent messages" });
        await page.evaluate(() => window.addTestChatMessages(12));
        const remaining = () => chatHistory.evaluate((log) => log.scrollHeight - log.clientHeight - log.scrollTop);
        assert.ok(await remaining() <= 1);
        const readingPosition = await chatHistory.evaluate((log) => {
          log.scrollTop = 50;
          return log.scrollTop;
        });
        await page.evaluate(() => window.addTestChatMessages(1));
        assert.ok(Math.abs(await chatHistory.evaluate((log) => log.scrollTop) - readingPosition) <= 1);
        const jumpToLatest = modal.getByRole("button", { name: "Jump to latest messages" });
        await jumpToLatest.click();
        assert.ok(await remaining() <= 1);
        assert.equal(await chatHistory.evaluate((log) => document.activeElement === log), true);
        await jumpToLatest.waitFor({ state: "hidden" });
        await page.evaluate(() => window.addTestChatMessages(1));
        assert.ok(await remaining() <= 1);
        await page.evaluate(() => {
          window.switchTestAccount("judge-account");
          window.openTestChat();
        });
        await modal.getByText("Event chat is unavailable.").waitFor();
        assert.equal(await modal.getByText("Check in at the desk.").count(), 0);
        await page.evaluate(() => window.closeTestModal());
        console.log("Private event chat modes, plain text messages, and moderation passed.");
        await page.evaluate(() => window.switchTestAccount("casey", "registration"));
        await page.evaluate(() => window.openTestPass());
        assert.match(await modal.getAttribute("data-title"), / · Check-in test$/);
        const image = modal.getByRole("img", { name: "Your tournament check-in QR code" });
        await image.waitFor();
        const passCode = await modal.getByRole("textbox", { name: "Check-in code" }).inputValue();
        assert.match(passCode, /^[A-HJ-NP-Z2-9]{16}$/);
        await modal.getByRole("button", { name: "Refresh check-in status" }).press("Enter");
        const refreshedPass = modal.getByRole("textbox", { name: "Check-in code" });
        await refreshedPass.waitFor();
        assert.equal(await refreshedPass.inputValue(), passCode);
        assert.equal(await modal.locator("[data-status]").evaluate((status) => status === document.activeElement), true);
        await image.waitFor();
        assert.equal(await modal.getByRole("textbox", { name: "Check-in code" }).inputValue(), passCode);
        await page.evaluate(() => {
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
            writeText: async (value) => { window.copiedCheckInCode = value; },
          } });
        });
        await modal.getByRole("button", { name: "Copy check-in code" }).click();
        await modal.getByText("Check-in code copied.", { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.copiedCheckInCode), passCode);
        await page.evaluate(() => {
          navigator.clipboard.writeText = async () => { throw new Error("Clipboard unavailable"); };
        });
        await modal.getByRole("button", { name: "Copy check-in code" }).click();
        await modal.getByText("Check-in code selected. Copy it to your clipboard.", { exact: true }).waitFor();
        assert.equal(await modal.getByRole("textbox", { name: "Check-in code" }).evaluate((input) =>
          input.value.slice(input.selectionStart, input.selectionEnd)), passCode);
        await page.evaluate(() => { delete navigator.clipboard; });
        const qr = await image.getAttribute("src");
        await page.evaluate(async () => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", "fil");
          initLanguage();
          window.openTestPass();
        });
        const filipinoQr = modal.getByRole("img", { name: "Ang iyong QR code para sa check-in sa torneo" });
        await filipinoQr.waitFor();
        await modal.getByText("Ipakita ang pass na ito sa check-in desk.").waitFor();
        const filipinoCode = modal.getByRole("textbox", { name: "Code para sa check-in" });
        assert.equal(await filipinoCode.inputValue(), passCode);
        assert.equal(await filipinoQr.getAttribute("src"), qr);
        assert.equal(await filipinoQr.locator("..").getAttribute("lang"), "fil");
        await page.evaluate(async () => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", "en");
          initLanguage();
          document.querySelector("#modal").replaceChildren();
          window.switchTestAccount("host", "registration");
        });
        await page.getByText("Check in with a pass", { exact: true }).click();
        await page.evaluate(() => {
          navigator.mediaDevices.getUserMedia = async () => { throw new Error("Permission denied"); };
        });
        const scan = page.getByRole("button", { name: "Scan QR pass" });
        const field = page.getByRole("textbox", { name: "Check-in code" });
        const checkIn = page.getByRole("button", { name: "Check in", exact: true });
        await scan.click();
        const cameraUnavailable = page.getByText("Camera unavailable. Enter the check-in code below.");
        await cameraUnavailable.waitFor();
        assert.equal(await field.evaluate((input) => document.activeElement === input), true);
        await page.evaluate(() => {
          navigator.mediaDevices.getUserMedia = async () => {
            const canvas = document.createElement("canvas");
            canvas.getContext("2d").fillRect(0, 0, 30, 30);
            const stream = canvas.captureStream();
            window.testCameraTrack = stream.getVideoTracks()[0];
            return stream;
          };
        });
        await scan.click();
        const preview = page.locator("video.check-in-preview");
        await preview.waitFor();
        await page.evaluate(() => {
          // stop() alone does not emit the event fired on a device disconnect.
          window.testCameraTrack.stop();
          window.testCameraTrack.dispatchEvent(new Event("ended"));
        });
        await cameraUnavailable.waitFor();
        assert.equal(await field.evaluate((input) => document.activeElement === input), true);
        await scan.waitFor();
        await preview.waitFor({ state: "hidden" });
        await field.fill("ABCDEFGHJKLMNPQR" === passCode ? "BCDEFGHJKLMNPQRS" : "ABCDEFGHJKLMNPQR");
        await checkIn.click();
        await page.getByText("This pass does not identify a player in this tournament.").waitFor();
        await page.evaluate((src) => {
          navigator.mediaDevices.getUserMedia = async () => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 320;
            const context = canvas.getContext("2d");
            const qrImage = new Image();
            qrImage.src = src;
            await qrImage.decode();
            const paint = () => context.drawImage(qrImage, 0, 0, 320, 320);
            paint();
            const stream = canvas.captureStream(15);
            window.testCameraTrack = stream.getVideoTracks()[0];
            const repaint = setInterval(() => {
              if (window.testCameraTrack.readyState === "ended") clearInterval(repaint);
              else paint();
            }, 65);
            return stream;
          };
        }, qr);
        await scan.press("Enter");
        await page.getByText("Casey checked in.", { exact: true }).waitFor();
        assert.equal(await scan.evaluate((button) => button === document.activeElement), true);
        assert.equal(await page.evaluate(() => window.testCameraTrack.readyState), "ended");
        const row = page.getByRole("checkbox", { name: "Check in Casey" });
        const rosterTime = page.locator('[data-roster-name="Casey"] time');
        await rosterTime.waitFor();
        assert.equal(await rosterTime.getAttribute("datetime"), "1970-01-01T00:00:00.000Z");
        assert.equal(await row.isChecked(), true);
        await field.fill(passCode.toLowerCase());
        await checkIn.click();
        await page.getByText("Casey is already checked in.", { exact: true }).waitFor();
        const rosterSearch = page.getByRole("searchbox", { name: "Find a player on the roster" });
        const attendanceFilter = page.getByRole("combobox", { name: "Check-in status" });
        await page.getByRole("button", { name: "Review pending check-ins" }).waitFor({ state: "hidden" });
        await rosterSearch.fill("unknown blader");
        await page.getByText("No players match these filters.").waitFor();
        await rosterSearch.fill("cÁs");
        await attendanceFilter.selectOption("present");
        await page.getByText(/^Showing 1 of [0-9]+ roster players\.$/).waitFor();
        assert.equal(await row.isChecked(), true);
        await row.click();
        await row.waitFor({ state: "hidden" });
        await page.getByRole("button", { name: "Review pending check-ins" }).press("Enter");
        assert.equal(await attendanceFilter.inputValue(), "pending");
        assert.equal(await rosterSearch.inputValue(), "");
        assert.equal(await attendanceFilter.evaluate((field) => field === document.activeElement), true);
        assert.equal(await row.isChecked(), false);
        await field.fill(passCode);
        await checkIn.click();
        await page.getByText("Casey checked in.", { exact: true }).waitFor();
        await row.waitFor({ state: "hidden" });
        await page.getByRole("button", { name: "Clear roster filters" }).click();
        assert.equal(await attendanceFilter.inputValue(), "");
        assert.equal(await rosterSearch.inputValue(), "");
        assert.equal(await rosterSearch.evaluate((input) => document.activeElement === input), true);
        assert.equal(await row.isChecked(), true);
        await page.evaluate(() => {
          window.switchTestAccount("casey", "registration");
          window.openTestPass();
        });
        await modal.getByText("You’re checked in.", { exact: true }).waitFor();
        await page.evaluate(async () => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", "fil");
          initLanguage();
          window.openTestPass();
        });
        await modal.getByText("Nakapag-check in ka na.", { exact: true }).waitFor();
        const checkedInTime = modal.locator("time[data-check-in-time]");
        await checkedInTime.waitFor();
        assert.equal(await checkedInTime.getAttribute("datetime"), "1970-01-01T00:00:00.000Z");
        assert.match(await checkedInTime.textContent(), /^Oras ng check-in:/);
        assert.equal(await filipinoQr.count(), 0);
        assert.equal(await filipinoCode.count(), 0);
        await page.evaluate(async () => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", "en");
          initLanguage();
        });
        console.log("QR scan, typed code, duplicate handling, and player status in English and Filipino passed.");

        await page.evaluate(() => {
          window.closeTestModal();
          window.switchTestAccount("host", "registration");
        });
        const setDeskLanguage = (value) => page.evaluate(async (locale) => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", locale);
          initLanguage();
        }, value);
        await setDeskLanguage("fil");
        await page.evaluate(() => window.switchTestAccount("host", "registration"));
        const filipinoRow = page.getByRole("checkbox", { name: "I-check in si Casey" });
        await filipinoRow.uncheck();
        page.once("dialog", async (dialog) => {
          assert.equal(dialog.message(), "Alisin si Casey sa roster at bakantehin ang puwesto niya?");
          await dialog.dismiss();
        });
        await page.getByRole("button", { name: "Alisin si Casey", exact: true }).click();
        await filipinoRow.waitFor();
        await page.evaluate(() => { window.failNextStaffRead = true; });
        await page.getByRole("button", { name: "Pamahalaan ang check-in staff" }).click();
        await modal.getByText("Hindi ma-load ang check-in staff.", { exact: true }).waitFor();
        await modal.getByRole("button", { name: "Subukang i-load muli ang check-in staff" }).press("Enter");
        await modal.getByText("Wala pang nakatalagang check-in staff.", { exact: true }).waitFor();
        await modal.getByRole("textbox", { name: "Pangalan ng blader na itatalagang staff" }).fill("Judge");
        await modal.getByRole("button", { name: "Maghanap ng staff" }).click();
        await modal.getByRole("button", { name: "Italaga si Judge Test" }).click();
        await modal.getByRole("button", { name: "Alisin si Judge Test" }).waitFor();
        await modal.getByText(/Naitalaga na ang staff/).waitFor();
        await modal.getByText("1 staff ang nakatalaga sa check-in.", { exact: true }).waitFor();
        assert.equal(await modal.getByRole("button", { name: "Italaga si Judge Test" }).count(), 0);
        await page.evaluate(() => {
          window.closeTestModal();
          window.switchTestAccount("judge-account");
        });
        await page.getByRole("button", { name: "Mga nakaatas sa akin na check-in" }).click();
        const assignmentButtons = modal.locator("[data-assignments]").getByRole("button");
        await assignmentButtons.first().waitFor();
        assert.deepEqual(await assignmentButtons.allTextContents(), ["Arena test", "Check-in test"]);
        const assignmentSearch = modal.getByRole("searchbox", { name: "Hanapin ang nakaatas na torneo" });
        await assignmentSearch.fill("ÁRENA");
        assert.deepEqual(await assignmentButtons.allTextContents(), ["Arena test"]);
        await assignmentSearch.fill("no such event");
        await modal.getByText("Walang nakaatas na torneo na tumutugma.", { exact: true }).waitFor();
        await assignmentSearch.fill("");
        await modal.getByRole("button", { name: "Check-in test" }).click();
        await modal.getByRole("button", { name: "I-scan ang QR pass" }).click();
        await modal.getByText("Na-check in na si Casey.", { exact: true }).waitFor();
        const staffField = modal.getByRole("textbox", { name: "Code para sa check-in" });
        const staffSubmit = modal.getByRole("button", { name: "Mag-check in", exact: true });
        await staffField.fill("ABC");
        await staffSubmit.click();
        await modal.getByText("Ilagay ang 16-character na check-in code.", { exact: true }).waitFor();
        assert.equal(await staffField.evaluate((field) => document.activeElement === field), true);
        assert.equal(await staffField.evaluate((field) => field.selectionEnd - field.selectionStart), 3);
        await staffField.fill("");
        await staffField.focus();
        await page.keyboard.insertText(`  bbx-check-in:${passCode.toLowerCase()}  `);
        assert.equal(await staffField.inputValue(), `  bbx-check-in:${passCode.toLowerCase()}  `);
        await page.evaluate(() => { window.pauseCheckInTransaction = true; });
        await staffSubmit.click();
        await page.waitForFunction(() => typeof window.resumeCheckInTransaction === "function");
        assert.equal(await staffField.evaluate((field) => field.readOnly), true);
        await page.evaluate(() => {
          window.pauseCheckInTransaction = false;
          window.resumeCheckInTransaction();
        });
        await modal.getByText("Nakapag-check in na si Casey.", { exact: true }).waitFor();
        assert.equal(await staffField.evaluate((field) => document.activeElement === field), true);
        assert.equal(await staffField.inputValue(), "");
        assert.equal(await staffField.isEditable(), true);
        await modal.getByRole("button", { name: "Bumalik sa mga nakaatas na check-in" }).click();
        await modal.getByRole("button", { name: "I-refresh ang mga nakaatas na check-in" }).click();
        await modal.getByRole("button", { name: "Check-in test" }).click();
        await staffField.waitFor();
        await page.evaluate(() => {
          window.closeTestModal();
          window.switchTestAccount("host", "registration");
        });
        assert.equal(await filipinoRow.isChecked(), true);
        await page.getByRole("button", { name: "Pamahalaan ang check-in staff" }).click();
        await modal.getByRole("button", { name: "Alisin si Judge Test" }).click();
        await modal.getByText("Naalis na ang access ng staff.").waitFor();
        await modal.getByText("Wala pang nakatalagang check-in staff.", { exact: true }).waitFor();
        await page.evaluate(() => {
          window.closeTestModal();
          window.switchTestAccount("judge-account");
        });
        await page.getByRole("button", { name: "Mga nakaatas sa akin na check-in" }).click();
        await modal.getByText("Walang nakaatas na check-in.").waitFor();
        await setDeskLanguage("en");
        console.log("Staff assignment, QR scan, duplicate handling, and removal passed.");
      }
      if (width !== 1440) {
        await page.evaluate(() => {
          window.closeTestModal();
          window.enableTestPublicListing();
          window.switchTestAccount("host", "registration");
        });
        await page.evaluate(() => {
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
            writeText: async () => { throw new Error("Clipboard unavailable"); },
          } });
        });
        await page.getByRole("button", { name: "Copy code", exact: true }).click();
        const inviteCodeField = page.getByRole("textbox", { name: "Invite code", exact: true });
        assert.equal(await inviteCodeField.evaluate((field) => document.activeElement === field && field.selectionEnd === field.value.length), true);
        await page.evaluate(() => { delete navigator.clipboard; });
        await page.getByRole("button", { name: "Public event listing" }).click();
        await modal.getByText("The event is unlisted.", { exact: true }).waitFor();
        await modal.getByRole("textbox", { name: "Venue" }).fill("Bay Hall, Manila");
        await modal.getByLabel("Event date").fill("2027-01-16");
        await modal.getByRole("button", { name: "Publish event" }).click();
        await modal.getByText("The event is listed publicly.", { exact: true }).waitFor();
        await page.evaluate(async () => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", "fil");
          initLanguage();
          window.openTestPublicEvents(false);
        });
        const filipinoLink = modal.getByRole("link", { name: "Mag-sign in para sumali sa Check-in test" });
        await filipinoLink.waitFor();
        const publicDate = modal.getByRole("article").filter({ hasText: "Check-in test" }).locator("time");
        assert.equal(await publicDate.getAttribute("datetime"), "2027-01-16");
        assert.equal(await publicDate.textContent(), await page.evaluate(() =>
          new Date("2027-01-16T00:00:00Z").toLocaleDateString("fil-PH", {
            weekday: "short", year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
          })));
        const venueMap = modal.getByRole("link", { name: "Hanapin sa mapa ang venue ng Check-in test" });
        const venueUrl = new URL(await venueMap.getAttribute("href"));
        assert.equal(venueUrl.origin, "https://www.google.com");
        assert.deepEqual([...venueUrl.searchParams], [["api", "1"], ["query", "Bay Hall, Manila"]]);
        if (width === 390) {
          await page.evaluate(() => {
            Object.defineProperty(navigator, "clipboard", {
              configurable: true,
              value: { writeText: async (link) => { window.testPublicRegistrationLink = link; } },
            });
          });
          await modal.getByRole("button", { name: "Kopyahin ang link ng pagpaparehistro para sa Check-in test" }).click();
          await modal.getByText("Nakopya ang link ng pagpaparehistro.", { exact: true }).waitFor();
          assert.equal(await page.evaluate(() => window.testPublicRegistrationLink), await filipinoLink.evaluate((link) => link.href));
          await page.evaluate(() => {
            navigator.clipboard.writeText = () => new Promise((resolve, reject) => {
              window.rejectPublicLinkCopy = reject;
            });
          });
          const copyLink = modal.getByRole("button", { name: "Kopyahin ang link ng pagpaparehistro para sa Check-in test" });
          await copyLink.click();
          const publicSearch = modal.getByRole("searchbox");
          await publicSearch.focus();
          await page.evaluate(() => window.rejectPublicLinkCopy());
          const manualLink = modal.getByRole("textbox", { name: "Link ng pagpaparehistro", exact: true });
          await manualLink.waitFor();
          assert.equal(await manualLink.inputValue(), await filipinoLink.evaluate((link) => link.href));
          assert.equal(await publicSearch.evaluate((field) => document.activeElement === field), true);
          await page.evaluate(() => { delete navigator.clipboard; });
        }
        await modal.getByText("Ipinapakita ang 1 pampublikong event.", { exact: true }).waitFor();
        const formatFilter = modal.getByLabel("Format ng torneo");
        await formatFilter.selectOption("double");
        await filipinoLink.waitFor({ state: "hidden" });
        await formatFilter.selectOption("swiss");
        await filipinoLink.waitFor();
        await formatFilter.selectOption("");
        const fromDate = modal.getByLabel("Mula sa petsa");
        await modal.getByRole("button", { name: "Itakda sa ngayon ang petsa ng pagsisimula" }).click();
        const expectedToday = await page.evaluate(() => new Date().toLocaleDateString("sv-SE"));
        assert.equal(await fromDate.inputValue(), expectedToday);
        await fromDate.fill("2027-01-17");
        await modal.getByText("Walang nakalistang pampublikong event sa petsang ito o pagkatapos nito.").waitFor();
        assert.equal(await filipinoLink.count(), 0);
        await fromDate.fill("2027-01-16");
        await filipinoLink.waitFor();
        await fromDate.fill("");
        await filipinoLink.waitFor();
        const throughDate = modal.getByLabel("Hanggang sa petsa");
        await throughDate.fill("2027-01-15");
        await modal.getByText("Walang nakalistang pampublikong event sa saklaw ng mga petsang ito.").waitFor();
        await fromDate.fill("2027-01-16");
        await modal.getByText(/Pumili ng petsa ng pagtatapos/).waitFor();
        await throughDate.fill("2027-01-16");
        await filipinoLink.waitFor();
        await formatFilter.selectOption("double");
        const discoverySearch = modal.getByRole("searchbox");
        await discoverySearch.fill("no matching event");
        const clearDiscovery = modal.getByRole("button", { name: "I-clear ang mga filter" });
        await clearDiscovery.click();
        await filipinoLink.waitFor();
        assert.deepEqual(await Promise.all([fromDate, throughDate, formatFilter, discoverySearch].map((field) => field.inputValue())), ["", "", "", ""]);
        assert.equal(await clearDiscovery.isVisible(), false);
        if (width === 390) {
          const [download] = await Promise.all([
            page.waitForEvent("download"),
            modal.getByRole("button", { name: "I-download ang Check-in test para sa kalendaryo" }).click(),
          ]);
          assert.equal(download.suggestedFilename(), "bbx-tournament.ics");
          const eventFile = await readFile(await download.path(), "utf8");
          assert.ok(eventFile.includes("DTSTART;VALUE=DATE:20270116\r\n"));
          assert.ok(eventFile.includes("LOCATION:Bay Hall\\, Manila\r\n"));
          assert.ok(eventFile.includes("SUMMARY:Check-in test\r\n"));
          const unfolded = eventFile.replace(/\r\n[ \t]/g, "");
          assert.ok(unfolded.includes(`URL:${await filipinoLink.evaluate((link) => link.href)}\r\n`));
          assert.ok(!unfolded.split("\r\n").some((line) => !line.startsWith("URL:") && line.includes("BCDEFGHJKLMN")));
          const [repeatCalendar] = await Promise.all([
            page.waitForEvent("download"),
            modal.getByRole("button", { name: "I-download ang Check-in test para sa kalendaryo" }).click(),
          ]);
          const repeatFile = await readFile(await repeatCalendar.path(), "utf8");
          const uid = eventFile.match(/^UID:[a-f0-9]{32}$/m)?.[0];
          assert.ok(uid);
          assert.equal(repeatFile.match(/^UID:[a-f0-9]{32}$/m)?.[0], uid);
        }
        assert.equal(new URL(await filipinoLink.getAttribute("href")).searchParams.get("tournament"), "BCDEFGHJKLMN");
        const filipinoSearch = modal.getByRole("searchbox", { name: "Maghanap ayon sa pangalan, lugar, petsa, o format" });
        await filipinoSearch.fill("quezon");
        await modal.getByText("Walang pampublikong event na tugma sa iyong paghahanap.").waitFor();
        await filipinoSearch.fill("manila");
        await filipinoLink.waitFor();
        await page.evaluate(() => window.openTestPublicEvents(true));
        await modal.getByRole("button", { name: "Sumali sa Check-in test" }).click();
        await modal.getByText("Magparehistro sa Check-in test gamit ang account na naka-sign in.").waitFor();
        const joinButton = modal.getByRole("button", { name: "Sumali sa torneo" });
        await joinButton.waitFor();
        assert.equal(await joinButton.locator("xpath=ancestor::form").getAttribute("lang"), "fil");
        if (width === 390) await modal.getByText(/Bayad sa pagsali: PHP\s+150\.50 · Magbayad sa venue/).waitFor();
        await page.evaluate(async () => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", "en");
          initLanguage();
          window.openTestPublicEvents(false);
        });
        const eventLink = modal.getByRole("link", { name: "Sign in to join Check-in test" });
        await eventLink.waitFor();
        assert.equal(new URL(await eventLink.getAttribute("href")).searchParams.get("tournament"), "BCDEFGHJKLMN");
        await modal.getByRole("searchbox").fill("quezon");
        await modal.getByText("No public events match your search.", { exact: true }).waitFor();
        await modal.getByRole("searchbox").fill("Mánilá   check-in Saturday 2027-01-16");
        const refreshEvents = modal.getByRole("button", { name: "Refresh events", exact: true });
        await page.evaluate(() => { window.testPublicEventsUnavailable = true; });
        await refreshEvents.click();
        await modal.getByText("Could not refresh events. The displayed results may be out of date.", { exact: true }).waitFor();
        await eventLink.waitFor();
        await page.evaluate(() => {
          window.testPublicEventsUnavailable = false;
          window.testPublicEventsCached = true;
        });
        await refreshEvents.click();
        const cachedEvents = modal.locator("[data-cached-events]");
        await cachedEvents.waitFor();
        await page.evaluate(() => { window.testPublicEventsCached = false; });
        await refreshEvents.click();
        await cachedEvents.waitFor({ state: "hidden" });
        assert.equal(await modal.getByRole("searchbox").inputValue(), "Mánilá   check-in Saturday 2027-01-16");
        await eventLink.waitFor();
        await page.evaluate(() => window.openTestPublicEvents(true));
        await modal.getByRole("button", { name: "Join Check-in test" }).click();
        await modal.getByText("Register for Check-in test with your signed-in account.", { exact: true }).waitFor();
        if (width === 390) await modal.getByText(/Entry fee: PHP\s+150\.50 · Pay at the venue/).waitFor();
        const settings = page.getByRole("button", { name: "Registration settings", exact: true });
        await settings.click();
        const limit = modal.getByRole("spinbutton", { name: "Player limit" });
        await limit.fill("4");
        await modal.getByText("3 open spots at this limit.", { exact: true }).waitFor();
        await limit.fill("2");
        await modal.getByText("1 open spot at this limit.", { exact: true }).waitFor();
        await modal.getByRole("checkbox", { name: "Pause new registrations" }).check();
        const saveSettings = modal.getByRole("button", { name: "Save registration settings" });
        await page.evaluate(() => { window.testRosterGrew = true; });
        await saveSettings.press("Enter");
        await modal.getByText("There are already 3 players on the roster.", { exact: true }).waitFor();
        await page.evaluate(() => { window.testRosterGrew = false; });
        await saveSettings.press("Enter");
        await page.getByText("Registration is paused.", { exact: true }).waitFor();
        await page.getByRole("heading", { name: "Players (1/2)" }).waitFor();
        assert.equal(await settings.evaluate((button) => button === document.activeElement), true);
        assert.equal(await page.getByRole("button", { name: "Search players" }).isVisible(), false);
        assert.equal(await page.getByRole("checkbox", { name: "Check in Casey" }).isEnabled(), true);
        await page.evaluate(() => window.openTestPublicEvents(false));
        await modal.getByText("Registration paused", { exact: true }).waitFor();
        const hidePaused = modal.getByRole("checkbox", { name: "Hide paused registrations and closed ballots" });
        await hidePaused.check();
        await modal.getByText("No public events match your search.", { exact: true }).waitFor();
        await modal.getByRole("button", { name: "Clear filters", exact: true }).click();
        await modal.getByText("Registration paused", { exact: true }).waitFor();
        assert.equal(await hidePaused.isChecked(), false);
        assert.equal(await eventLink.count(), 0);
        await settings.click();
        await modal.getByRole("checkbox", { name: "Pause new registrations" }).uncheck();
        await modal.getByRole("button", { name: "Save registration settings" }).click();
        await page.getByText("Registration is open.", { exact: true }).waitFor();
        await page.evaluate(() => window.setTestRegistrationCount(2));
        await page.getByText("This tournament is full.", { exact: true }).waitFor();
        await page.evaluate(() => window.openTestPublicEvents(true));
        await modal.getByRole("button", { name: "Join Check-in test" }).click();
        await modal.getByText("Check-in test · This tournament is full.", { exact: true }).waitFor();
        assert.equal(await modal.getByRole("button", { name: "Join tournament" }).isDisabled(), true);
        await page.evaluate(() => {
          window.switchTestAccount("casey");
          window.openTestPublicEvents(true);
        });
        await modal.getByRole("button", { name: "Join Check-in test" }).click();
        await modal.getByText("You’re already registered for Check-in test.", { exact: true }).waitFor();
        await page.evaluate(() => {
          window.closeTestModal();
          window.switchTestAccount("host", "registration");
        });
        await settings.click();
        await modal.getByRole("checkbox", { name: "Allow new waitlist entries" }).check();
        await modal.getByRole("button", { name: "Save registration settings" }).click();
        await page.getByRole("heading", { name: "Waitlist (0)", exact: true }).waitFor();
        await page.evaluate(() => window.switchTestAccount("avery"));
        if (width === 390) {
          await page.evaluate(async () => {
            const { initLanguage } = await import("/js/language.js");
            localStorage.setItem("bbx-language", "fil");
            initLanguage();
            window.openTestPublicEvents(true);
          });
          await page.evaluate(() => { window.testRegistrationUnavailable = true; });
          await modal.getByRole("button", { name: "Sumali sa Check-in test" }).click();
          const retryInvite = modal.getByRole("button", { name: "Subukang muli ang imbitasyon" });
          await retryInvite.waitFor();
          await page.evaluate(() => { window.testRegistrationUnavailable = false; });
          await retryInvite.click();
          await modal.getByText("Check-in test · Puno na ang torneo.").waitFor();
          assert.equal(await retryInvite.isVisible(), false);
          const joinWaitlistButton = modal.getByRole("button", { name: "Sumali sa waitlist", exact: true });
          assert.equal(await joinWaitlistButton.evaluate((button) => button === document.activeElement), true);
          await page.evaluate(() => window.setTestBallotPhase("collecting"));
          await joinWaitlistButton.click();
          await modal.getByRole("alert").getByText("Hindi available ang waitlist.").waitFor();
          await page.evaluate(() => {
            window.setTestBallotPhase(undefined);
            window.testRegistrationUnavailable = true;
          });
          await joinWaitlistButton.click();
          await modal.getByRole("alert").getByText("Hindi available ang status ng rehistrasyon. I-refresh para subukan muli.").waitFor();
          await retryInvite.waitFor();
          await page.evaluate(() => { window.testRegistrationUnavailable = false; });
          await retryInvite.click();
          await modal.getByText("Check-in test · Puno na ang torneo.").waitFor();
          assert.equal(await modal.getByRole("alert").isVisible(), false);
          await joinWaitlistButton.click();
          await modal.getByText("Nasa waitlist ka na para sa Check-in test.", { exact: true }).waitFor();
          await modal.getByRole("button", { name: "Mga waitlist at bunutan ko" }).click();
          await modal.getByText("Nasa waitlist ka", { exact: true }).waitFor();
          page.once("dialog", async (dialog) => {
            assert.equal(dialog.message(), "Umalis sa waitlist para sa Check-in test?");
            await dialog.accept();
          });
          await modal.getByRole("button", { name: "Umalis sa waitlist para sa Check-in test" }).click();
          await modal.getByText("Wala kang entry sa waitlist o bunutan.", { exact: true }).waitFor();
          const withdrawalFeedback = modal.locator("[data-waitlist-action]");
          assert.equal(await withdrawalFeedback.evaluate((status) => status === document.activeElement), true);
          await page.evaluate(async () => {
            const { initLanguage } = await import("/js/language.js");
            localStorage.setItem("bbx-language", "en");
            initLanguage();
          });
        }
        const joinWaitlist = async () => {
          await page.evaluate(() => window.openTestPublicEvents(true));
          await modal.getByRole("button", { name: "Join Check-in test" }).click();
          await modal.getByRole("button", { name: "Join waitlist", exact: true }).click();
          await modal.getByText("You joined the waitlist for Check-in test.", { exact: true }).waitFor();
        };
        await joinWaitlist();
        await page.evaluate(() => window.openTestPublicEvents(true));
        await modal.getByRole("button", { name: "Join Check-in test" }).click();
        await modal.getByText("You’re on the waitlist for Check-in test.", { exact: true }).waitFor();
        await page.evaluate(() => {
          window.showArchivedWaitlist = true;
          window.testWaitlistsCached = true;
        });
        await modal.getByRole("button", { name: "My waitlists and ballots", exact: true }).click();
        const invitationEntry = modal.getByRole("heading", { name: "Check-in test", exact: true });
        await invitationEntry.waitFor();
        assert.equal(await invitationEntry.evaluate((heading) => heading === document.activeElement), true);
        await modal.getByText("Waitlisted", { exact: true }).waitFor();
        await modal.getByText("Waitlist entry · Waitlisted", { exact: true }).waitFor();
        await modal.getByText("Showing saved waitlist and ballot status. Refresh to check for updates.").waitFor();
        assert.equal(await modal.locator("[data-waitlist-checked]").isVisible(), false);
        const cachedWaitlist = modal.getByRole("article").filter({ hasText: "Check-in test" });
        await cachedWaitlist.getByText("Saved registration status", { exact: true }).waitFor();
        await page.evaluate(() => { window.testWaitlistsCached = false; });
        assert.deepEqual(await modal.getByRole("heading", { level: 3 }).allTextContents(), ["Check-in test", "Archived Open"]);
        const archivedWaitlist = modal.getByRole("article").filter({ hasText: "Archived Open" });
        await archivedWaitlist.getByText("Registration status is unavailable. Refresh to try again.").waitFor();
        assert.equal(await archivedWaitlist.getByRole("button").count(), 0);
        const waitlistSearch = modal.getByRole("searchbox", { name: "Find a tournament" });
        const openWaitlistsOnly = modal.getByRole("checkbox", { name: "Open registrations only" });
        await modal.getByText("Showing 2 of 2 entries.", { exact: true }).waitFor();
        await openWaitlistsOnly.check();
        await modal.getByText("Showing 1 of 2 entries.", { exact: true }).waitFor();
        assert.deepEqual(await modal.getByRole("heading", { level: 3 }).allTextContents(), ["Check-in test"]);
        await openWaitlistsOnly.uncheck();
        await waitlistSearch.fill("  OPEN   ÁRCHIVED ");
        assert.deepEqual(await modal.getByRole("heading", { level: 3 }).allTextContents(), ["Archived Open"]);
        await waitlistSearch.fill("archived missing");
        await modal.getByText("No waitlist or ballot entries match your search.").waitFor();
        await openWaitlistsOnly.check();
        const clearWaitlist = modal.getByRole("button", { name: "Clear waitlist filters" });
        await clearWaitlist.click();
        await modal.getByText("Showing 2 of 2 entries.", { exact: true }).waitFor();
        assert.equal(await waitlistSearch.inputValue(), "");
        assert.equal(await openWaitlistsOnly.isChecked(), false);
        assert.equal(await clearWaitlist.isDisabled(), true);
        assert.equal(await waitlistSearch.evaluate((input) => input === document.activeElement), true);
        await modal.getByRole("heading", { name: "Check-in test" }).waitFor();
        await page.evaluate(() => { window.showArchivedWaitlist = false; });
        await page.evaluate(() => {
          window.testWaitlistRefresh = Promise.reject(new Error("Read unavailable"));
          window.testWaitlistRefresh.catch(() => {});
        });
        await modal.getByRole("button", { name: "Refresh waitlist status" }).click();
        await modal.getByText("Could not refresh. Showing previously loaded entries.").waitFor();
        const refreshWaitlists = modal.getByRole("button", { name: "Refresh waitlist status" });
        assert.equal(await refreshWaitlists.evaluate((button) => button === document.activeElement), true);
        await modal.getByRole("heading", { name: "Check-in test" }).waitFor();
        await page.evaluate(() => {
          window.testWaitlistRefresh = new Promise((resolve) => { window.finishWaitlistRefresh = resolve; });
        });
        await modal.getByRole("button", { name: "Refresh waitlist status" }).click();
        await waitlistSearch.fill("Check-in");
        await page.evaluate(() => {
          window.finishWaitlistRefresh();
          window.testWaitlistRefresh = undefined;
        });
        await modal.getByText("Showing 1 of 1 entries.", { exact: true }).waitFor();
        const lastChecked = modal.locator("[data-waitlist-checked] time");
        await lastChecked.waitFor();
        assert.match(await lastChecked.textContent(), /^Last checked /);
        assert.ok(Number.isFinite(Date.parse(await lastChecked.getAttribute("datetime"))));
        assert.equal(await cachedWaitlist.getByText("Saved registration status", { exact: true }).count(), 0);
        assert.equal(await waitlistSearch.inputValue(), "Check-in");
        assert.equal(await waitlistSearch.evaluate((input) => input === document.activeElement), true);
        await modal.getByText("Waitlisted", { exact: true }).waitFor();
        const leave = modal.getByRole("button", { name: "Leave waitlist" });
        page.once("dialog", async (dialog) => {
          assert.equal(dialog.message(), "Leave the waitlist for Check-in test?");
          await dialog.dismiss();
        });
        await leave.click();
        await modal.getByText("Waitlisted", { exact: true }).waitFor();
        page.once("dialog", (dialog) => dialog.accept());
        await leave.click();
        await modal.getByText("You have no waitlist or ballot entries.").waitFor();
        await modal.getByText("You left the waitlist for Check-in test.", { exact: true }).waitFor();
        await joinWaitlist();
        await page.evaluate(() => {
          window.closeTestModal();
          window.switchTestAccount("host", "registration");
        });
        const promote = page.getByRole("button", { name: "Promote next player" });
        await page.getByRole("heading", { name: "Waitlist (1)", exact: true }).waitFor();
        await page.getByText("Avery", { exact: true }).waitFor();
        assert.equal(await promote.isDisabled(), true);
        page.once("dialog", (dialog) => dialog.accept());
        await page.getByRole("button", { name: "Remove Casey" }).click();
        await page.getByText("Open spots are reserved for the waitlist.", { exact: true }).waitFor();
        await page.locator("[data-queue-open-spots]").filter({ hasText: /^1 open spot$/ }).waitFor();
        const nextInQueue = page.locator("[data-waitlist-players] li").first();
        await nextInQueue.getByText("· Next to promote", { exact: true }).waitFor();
        assert.match(await nextInQueue.textContent(), /^Avery /);
        await page.evaluate(() => {
          window.switchTestAccount("avery");
          window.openTestWaitlists();
        });
        await modal.getByText("Waitlisted. A spot is open and the host can move the next player to the roster.", { exact: true }).waitFor();
        await page.evaluate(() => {
          window.closeTestModal();
          window.switchTestAccount("host", "registration");
        });
        await page.evaluate(async () => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", "fil");
          initLanguage();
          window.setTestPromotionPaused(true);
        });
        await page.locator("[data-promote]").click();
        await page.getByText("Ipagpatuloy ang rehistrasyon bago ilipat ang manlalaro sa roster.").waitFor();
        await page.evaluate(async () => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", "en");
          initLanguage();
          window.setTestPromotionPaused(false);
        });
        await page.evaluate(() => {
          window.resumeCheckInTransaction = undefined;
          window.pauseCheckInTransaction = true;
        });
        await page.locator("[data-promote]").click();
        const promotionProgress = page.getByText("Moving the next player to the roster…", { exact: true });
        await promotionProgress.waitFor();
        assert.equal(await promotionProgress.evaluate((status) => status === document.activeElement), true);
        assert.equal(await page.locator("[data-promote]").isDisabled(), true);
        await page.waitForFunction(() => typeof window.resumeCheckInTransaction === "function");
        await page.evaluate(() => {
          window.pauseCheckInTransaction = false;
          window.resumeCheckInTransaction();
        });
        await page.getByRole("checkbox", { name: "Check in Avery" }).waitFor();
        await promotionProgress.waitFor({ state: "hidden" });
        await page.getByText("No players are waiting.", { exact: true }).waitFor();
        await page.getByRole("heading", { name: "Waitlist (0)", exact: true }).waitFor();
        if (width === 390) {
          await settings.click();
          await modal.getByRole("spinbutton", { name: "Player limit" }).fill("3");
          await modal.getByRole("button", { name: "Save registration settings" }).click();
          page.once("dialog", (dialog) => dialog.accept());
          await page.getByRole("button", { name: "Open ballot entries" }).click();
          await page.getByText("Ballot entries are open.", { exact: true }).waitFor();
          await page.getByRole("heading", { name: "Ballot entries (0)", exact: true }).waitFor();
          for (const applicant of ["baker", "drew"]) {
            await page.evaluate((uid) => {
              window.switchTestAccount(uid);
              window.openTestPublicEvents(true);
            }, applicant);
            await modal.getByRole("button", { name: "Enter ballot Check-in test" }).click();
            await modal.getByRole("button", { name: "Enter ballot", exact: true }).click();
            await modal.getByText("You entered the ballot for Check-in test.").waitFor();
          }
          await page.evaluate(() => window.openTestWaitlists());
          await modal.getByText("Ballot entered", { exact: true }).waitFor();
          await modal.getByText("Ballot entry · Ballot entered", { exact: true }).waitFor();
          const entryType = modal.getByRole("combobox", { name: "Entry type" });
          await entryType.selectOption("waitlist");
          await modal.getByText("No waitlist or ballot entries match your search.").waitFor();
          await entryType.selectOption("ballot");
          await modal.getByText("Ballot entered", { exact: true }).waitFor();
          await modal.getByRole("button", { name: "Clear waitlist filters" }).click();
          assert.equal(await entryType.inputValue(), "");
          await page.evaluate(async () => {
            const { initLanguage } = await import("/js/language.js");
            localStorage.setItem("bbx-language", "fil");
            initLanguage();
            window.openTestWaitlists();
          });
          await modal.getByText("Nakasali ka na sa bunutan", { exact: true }).waitFor();
          const withdrawBallot = modal.getByRole("button", { name: "Bawiin ang entry sa bunutan para sa Check-in test" });
          await withdrawBallot.waitFor();
          await page.evaluate(() => window.setTestBallotPhase("closed"));
          page.once("dialog", (dialog) => dialog.accept());
          await withdrawBallot.click();
          await modal.getByRole("status").getByText("Naka-lock ang mga entry hanggang sa bunutan.").waitFor();
          await modal.getByText("Sarado na ang pagsali sa bunutan. Hinihintay ang bunutan.", { exact: true }).waitFor();
          assert.equal(await withdrawBallot.count(), 0);
          await page.evaluate(() => window.setTestBallotPhase("collecting"));
          await page.evaluate(async () => {
            const { initLanguage } = await import("/js/language.js");
            localStorage.setItem("bbx-language", "en");
            initLanguage();
          });
          await page.evaluate(() => {
            window.closeTestModal();
            window.switchTestAccount("host", "registration");
          });
          const start = page.getByRole("button", { name: "Start tournament", exact: true });
          assert.equal(await start.isDisabled(), true);
          await page.evaluate(async () => {
            const { initLanguage } = await import("/js/language.js");
            localStorage.setItem("bbx-language", "fil");
            initLanguage();
            window.testStaleBallotPhase = true;
          });
          page.once("dialog", (dialog) => dialog.accept());
          await page.locator("[data-ballot-action]").click();
          await page.getByText("Nagbago ang status ng bunutan. I-refresh at subukan muli.").waitFor();
          await page.evaluate(async () => {
            const { initLanguage } = await import("/js/language.js");
            localStorage.setItem("bbx-language", "en");
            initLanguage();
            window.testStaleBallotPhase = false;
          });
          page.once("dialog", (dialog) => dialog.accept());
          await page.locator("[data-ballot-action]").click();
          await page.getByText("Entries locked. The ballot is ready to draw.").waitFor();
          assert.equal(await page.locator("[data-ballot-status]").evaluate((status) => status === document.activeElement), true);
          assert.equal(await start.isDisabled(), true);
          await page.evaluate(() => window.openTestPublicEvents(false));
          await modal.getByText("Ballot closed. Draw pending.", { exact: true }).waitFor();
          await page.evaluate(() => window.closeTestModal());
          page.once("dialog", (dialog) => dialog.accept());
          await page.evaluate(() => { window.failNextBallotOrderRead = true; });
          await page.getByRole("button", { name: "Draw ballot and fill spots" }).click();
          await page.getByText("Draw recorded. 1 player confirmed.", { exact: true }).waitFor();
          assert.equal(await page.getByRole("button", { name: "Draw ballot and fill spots" }).count(), 0);
          assert.equal(await page.getByRole("checkbox", { name: /Check in (Baker|Drew)/ }).count(), 1);
          await page.getByText("Could not load the draw order.", { exact: true }).waitFor();
          await page.getByRole("button", { name: "Retry loading draw order" }).press("Enter");
          await page.locator("[data-waitlist-players] > li").waitFor();
          assert.equal(await page.locator("[data-waitlist-heading]").evaluate((heading) => heading === document.activeElement), true);
          assert.equal(await page.locator("[data-waitlist-players] > li").count(), 1);
          assert.equal(await page.locator("[data-queue-next]").count(), 0);
          const reserve = (await page.locator("[data-waitlist-players] > li").textContent()).toLowerCase();
          await page.evaluate((uid) => {
            window.switchTestAccount(uid);
            window.openTestWaitlists();
          }, reserve);
          await modal.getByText("Ballot reserve", { exact: true }).waitFor();
          await page.evaluate(() => {
            window.closeTestModal();
            window.switchTestAccount("host", "registration");
          });
          page.once("dialog", (dialog) => dialog.accept());
          await page.getByRole("button", { name: "Remove Avery" }).click();
          await page.locator("[data-waitlist-players]").getByText("· Next to confirm", { exact: true }).waitFor();
          await page.getByText("1 reserve can be confirmed.", { exact: true }).waitFor();
          await page.getByRole("button", { name: "Confirm available ballot spots" }).click();
          await page.getByRole("checkbox", { name: /Check in (Baker|Drew)/ }).nth(1).waitFor();
          assert.equal(await page.locator("[data-waitlist-players] > li").count(), 0);
          assert.equal(await page.locator("[data-ballot-ready-count]").isVisible(), false);
          console.log("Ballot entry, one-time draw, private reserve, and promotion passed.");
        }
        await page.getByRole("button", { name: "Public event listing" }).click();
        await modal.getByRole("button", { name: "Remove listing" }).click();
        await modal.getByText("Public listing removed.", { exact: true }).waitFor();
        await page.evaluate(() => window.openTestPublicEvents(false));
        await modal.getByText("No public events are listed.", { exact: true }).waitFor();
        console.log(`Public discovery, registration controls, and waitlists passed at ${width}px.`);
      }
      if (width === 1440) {
        await page.evaluate(async () => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", "fil");
          initLanguage();
          const { bindMatchAlertControls, watchBackgroundMatchAlerts } = await import("/js/match-alerts.js");
          document.querySelector("#modal").innerHTML = '<button id="alert-toggle"></button><p id="alert-status"></p>';
          let visibility = "hidden";
          Object.defineProperty(document, "visibilityState", { get: () => visibility });
          window.showTestAlertPage = () => { visibility = "visible"; };
          window.hideTestAlertPage = () => { visibility = "hidden"; };
          window.testAlertMessages = [];
          window.testPermissionRequests = 0;
          const fakeNotifications = {
            permission: "default",
            requestPermission() {
              window.testPermissionRequests++;
              this.permission = "granted";
              return Promise.resolve("granted");
            },
          };
          Object.defineProperty(window, "Notification", { value: fakeNotifications });
          Object.defineProperty(navigator, "serviceWorker", { value: {
            getRegistration: async () => ({
              active: { postMessage: (message) => window.testAlertMessages.push(message) },
            }),
          } });
          bindMatchAlertControls(document.querySelector("#alert-toggle"), document.querySelector("#alert-status"), "test-player");
          const watch = () => watchBackgroundMatchAlerts("test-player", () => true);
          let receive = watch();
          window.restartTestMatchCalls = () => { receive = watch(); };
          const at = Date.now();
          window.emitTestMatchCalls = (ids, { fromCache = false, pending = "" } = {}) => receive({
            metadata: { fromCache },
            docs: ids.map((id) => ({
              id, metadata: { hasPendingWrites: id === pending },
              data: () => ({ createdAt: { toMillis: () => at }, eventName: "Private event", opponent: "Private opponent" }),
            })),
          });
          window.emitTestMatchCalls(["existing"]);
        });
        assert.equal(await page.evaluate(() => window.testPermissionRequests), 0);
        await modal.getByRole("button", { name: "I-on ang mga alerto sa laban" }).click();
        await modal.getByRole("button", { name: "I-off ang mga alerto sa laban" }).waitFor();
        const settingsTab = await page.context().newPage();
        try {
          await settingsTab.route("https://layout.test/alert-settings-test", (route) =>
            route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
          await settingsTab.goto("https://layout.test/alert-settings-test");
          await settingsTab.evaluate(() => localStorage.removeItem("bbx.matchAlerts.test-player"));
          await modal.getByRole("button", { name: "I-on ang mga alerto sa laban" }).waitFor();
          await settingsTab.evaluate(() => localStorage.setItem("bbx.matchAlerts.test-player", "enabled"));
          await modal.getByRole("button", { name: "I-off ang mga alerto sa laban" }).waitFor();
        } finally {
          await settingsTab.close();
        }
        const changeAlertPermission = (permission) => page.evaluate((value) => {
          Notification.permission = value;
          window.dispatchEvent(new Event("focus"));
        }, permission);
        await page.evaluate(() => {
          Notification.permission = "denied";
          window.showTestAlertPage();
          document.dispatchEvent(new Event("visibilitychange"));
          window.hideTestAlertPage();
        });
        await modal.getByText(/Payagan ang mga notification sa site settings/).waitFor();
        await modal.getByRole("button", { name: "I-off ang mga alerto sa laban" }).click();
        assert.equal(await page.evaluate(() => localStorage.getItem("bbx.matchAlerts.test-player")), null);
        assert.equal(await modal.getByRole("button", { name: "I-on ang mga alerto sa laban" }).isDisabled(), true);
        await changeAlertPermission("granted");
        await modal.getByRole("button", { name: "I-on ang mga alerto sa laban" }).click();
        await modal.getByRole("button", { name: "I-off ang mga alerto sa laban" }).waitFor();
        await page.evaluate(() => {
          window.restartTestMatchCalls();
          window.emitTestMatchCalls(["existing"]);
          window.emitTestMatchCalls(["existing", "cached"], { fromCache: true });
          window.emitTestMatchCalls(["existing", "pending"], { pending: "pending" });
        });
        assert.equal(await page.evaluate(() => window.testAlertMessages.length), 0);
        const confirmed = ["existing", "confirmed"];
        await page.evaluate((ids) => window.emitTestMatchCalls(ids), confirmed);
        await page.waitForFunction(() => window.testAlertMessages.length === 1);
        const [message] = await page.evaluate(() => window.testAlertMessages);
        assert.equal(message.type, "match-call-alerts");
        assert.equal(message.locale, "fil");
        assert.match(message.alerts[0].tag, /^[a-f0-9]{64}$/);
        assert.doesNotMatch(JSON.stringify(message), /test-player|confirmed|Private/);
        await page.evaluate((ids) => {
          window.showTestAlertPage();
          window.emitTestMatchCalls([...ids, "visible"]);
          window.hideTestAlertPage();
          window.emitTestMatchCalls([...ids, "visible"]);
        }, confirmed);
        await modal.getByRole("button", { name: "I-off ang mga alerto sa laban" }).click();
        await modal.getByRole("button", { name: "I-on ang mga alerto sa laban" }).waitFor();
        await page.evaluate((ids) => window.emitTestMatchCalls([...ids, "visible", "disabled"]), confirmed);
        assert.equal(await page.evaluate(() => window.testAlertMessages.length), 1);
        await page.evaluate(async () => {
          const { initLanguage } = await import("/js/language.js");
          localStorage.setItem("bbx-language", "en");
          initLanguage();
        });
        console.log("Match alert opt-in, background delivery, and suppression passed.");
      }
      const venueFilipino = width === 390;
      const setVenueLanguage = (value) => page.evaluate(async (locale) => {
        const { initLanguage } = await import("/js/language.js");
        localStorage.setItem("bbx-language", locale);
        initLanguage();
      }, value);
      if (venueFilipino) await setVenueLanguage("fil");
      const venueEvent = createTournament({
        name: "Arena & Circuit", format: "swiss", names, points: DEFAULT_POINTS, target: 4,
        rounds: 2, tables: 2,
      });
      venueEvent.guestLineups = { 0: ["PRIVATE LINEUP"] };
      venueEvent.playerUids = ["PRIVATE PLAYER UID"];
      venueEvent.judges = { 2: { name: "PRIVATE JUDGE" } };
      const [called] = queue(venueEvent);
      changeTable(venueEvent, called.id, 2, called.assignment, 1);
      await page.evaluate((data) => {
        window.openTestVenue("host");
        window.publishTestVenue(data, true);
      }, venueEvent);
      await page.getByText((venueFilipino ? "Naghihintay ng live na koneksyon…" : "Waiting for a live connection…")).waitFor();
      assert.equal(await page.getByRole("heading", { name: "Arena & Circuit" }).count(), 0);
      await page.evaluate((data) => window.publishTestVenue(data), venueEvent);
      const board = page.locator("main");
      await board.getByRole("heading", { name: "Arena & Circuit" }).waitFor();
      const venueStage = board.locator("[data-stage]");
      assert.equal(await venueStage.textContent(), venueFilipino ? "Yugto ng kwalipikasyon" : "Qualifying stage");
      const calledStadium = board.locator(".venue-stadium");
      await calledStadium.getByRole("heading", { name: "Stadium 2" }).waitFor();
      await calledStadium.getByText((venueFilipino ? "Unang maka-4" : "First to 4"), { exact: false }).waitFor();
      assert.equal(await board.locator(".venue-waiting li").count(), queue(venueEvent).length - 1);
      await board.getByRole("heading", { name: venueFilipino ? "Tinawag na para maglaro (1)" : "Called to play (1)", exact: true }).waitFor();
      if (!venueFilipino) {
        const fullscreen = board.locator("[data-fullscreen]");
        await fullscreen.evaluate((button) => {
          button.hidden = false;
          button.closest("main").requestFullscreen = async () => { throw new Error("Full screen blocked"); };
        });
        await fullscreen.click();
        await board.getByText("Could not change full-screen mode. Try again.", { exact: true }).waitFor();
        assert.equal(await fullscreen.isEnabled(), true);
      }
      const waitingTitle = venueFilipino ? "Susunod na mga laban" : "Up next";
      await board.getByRole("heading", { name: `${waitingTitle} (${queue(venueEvent).length - 1})`, exact: true }).waitFor();
      assert.doesNotMatch(await board.innerText(), /PRIVATE/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), true);
      const lastSynced = board.locator("[data-last-sync] time");
      await lastSynced.waitFor();
      const confirmedSyncTime = await lastSynced.getAttribute("datetime");
      assert.ok(Number.isFinite(Date.parse(confirmedSyncTime)));
      await page.evaluate((data) => window.publishTestVenue(data, true), venueEvent);
      assert.equal(await lastSynced.getAttribute("datetime"), confirmedSyncTime);
      await board.getByText((venueFilipino ? "Naghihintay na mag-sync · Ipinapakita ang huling kumpirmadong update." : "Waiting for sync · Showing the last confirmed update.")).waitFor();
      await calledStadium.getByRole("heading", { name: "Stadium 2" }).waitFor();
      const showStandings = board.locator("[data-standings]");
      const standingsLabel = venueFilipino ? "Ipakita ang ranggo" : "Show standings";
      const matchBoardLabel = venueFilipino ? "Ipakita ang board ng mga laban" : "Show match board";
      assert.equal(await showStandings.textContent(), standingsLabel);
      await showStandings.click();
      const pointsTable = board.locator(".venue-standings");
      await pointsTable.getByRole("columnheader", { name: venueFilipino ? "Puntos na nakuha" : "Points scored" }).waitFor();
      await pointsTable.getByRole("columnheader", { name: venueFilipino ? "Puntos ng kalaban" : "Points conceded" }).waitFor();
      const pointCells = await pointsTable.locator("tbody tr").first().getByRole("cell").allTextContents();
      const [scored, conceded, diff] = pointCells.slice(-3).map(Number);
      assert.equal(scored - conceded, diff);
      const standingsTable = board.getByRole("table");
      await standingsTable.waitFor();
      if (venueFilipino) {
        assert.equal(await board.getAttribute("lang"), "fil");
        await standingsTable.getByRole("columnheader", { name: "Agwat sa puntos" }).waitFor();
      }
      assert.equal(await showStandings.textContent(), matchBoardLabel);
      recordResult(venueEvent, called.id, called.assignment, [{ side: 0, finish: "burst" }, { side: 0, finish: "over" }]);
      await page.evaluate((data) => window.publishTestVenue(data), venueEvent);
      const firstStanding = standingsTable.getByRole("row").nth(1);
      assert.equal(await firstStanding.getByRole("rowheader").textContent(), venueEvent.players[called.winner]);
      assert.deepEqual(await firstStanding.getByRole("cell").allTextContents(), ["1", "1", "0", "4", "0", "4"]);
      assert.equal(await standingsTable.getByRole("rowheader").count(), names.length);
      assert.doesNotMatch(await board.innerText(), /PRIVATE/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), true);
      await page.evaluate((data) => window.publishTestVenue(data), { ...venueEvent, phase: "cut", cutSeeds: [0, 1] });
      await board.getByText(venueFilipino ? "Yugto ng eliminasyon" : "Top Cut", { exact: true }).waitFor();
      assert.equal(await standingsTable.getByRole("rowheader").count(), 2);
      await page.evaluate((data) => window.publishTestVenue(data), venueEvent);
      await showStandings.click();
      await board.getByText((venueFilipino ? "Wala pang laban na tinawag sa stadium." : "No matches are called to a stadium.")).waitFor();
      assert.equal(await standingsTable.count(), 0);
      await showStandings.click();
      await page.evaluate((data) => {
        window.openTestVenue("host");
        window.publishTestVenue(data);
      }, venueEvent);
      await standingsTable.waitFor();
      assert.equal(await showStandings.textContent(), matchBoardLabel);
      await showStandings.click();
      await board.getByText((venueFilipino ? "Wala pang laban na tinawag sa stadium." : "No matches are called to a stadium.")).waitFor();
      await page.evaluate((data) => {
        window.openTestVenue("host");
        window.publishTestVenue(data);
      }, venueEvent);
      await board.getByText((venueFilipino ? "Wala pang laban na tinawag sa stadium." : "No matches are called to a stadium.")).waitFor();
      assert.equal(await showStandings.textContent(), standingsLabel);
      await page.evaluate(() => window.failTestVenue());
      const reconnect = board.locator("[data-venue-retry]");
      await reconnect.waitFor();
      assert.equal(await lastSynced.isVisible(), false);
      assert.equal(await venueStage.isVisible(), false);
      assert.equal(await calledStadium.count(), 0);
      await reconnect.click();
      await page.evaluate((data) => window.publishTestVenue(data), venueEvent);
      await board.getByRole("heading", { name: "Arena & Circuit", exact: false }).waitFor();
      assert.equal(await reconnect.isVisible(), false);
      await page.evaluate(() => window.publishTestVenue(undefined));
      await board.getByText((venueFilipino ? "Hindi ma-access ang torneo." : "Tournament unavailable."), { exact: false }).waitFor();
      assert.equal(await standingsTable.count(), 0);
      assert.equal(await showStandings.isVisible(), false);
      await page.evaluate((data) => {
        window.openTestVenue("different-account");
        window.publishTestVenue(data);
      }, venueEvent);
      await board.getByText((venueFilipino ? "Hindi ma-access ang torneo." : "Tournament unavailable."), { exact: false }).waitFor();
      assert.doesNotMatch(await board.innerText(), /Arena & Circuit/);
      await page.evaluate(() => window.closeTestVenue());
      assert.equal(await board.textContent(), "");
      const busyVenue = createTournament({
        name: "Busy venue", format: "swiss",
        names: Array.from({ length: 20 }, (_, index) => `Player ${index + 1}`),
        points: DEFAULT_POINTS, target: 4, rounds: 2, tables: 2,
      });
      await page.evaluate((data) => {
        window.openTestVenue("host");
        window.publishTestVenue(data);
      }, busyVenue);
      const showFullQueue = board.locator("[data-full-queue]");
      await showFullQueue.waitFor();
      const waitingMatches = board.locator(".venue-waiting li");
      assert.equal(await waitingMatches.count(), 8);
      const firstWaitingNumber = queue(busyVenue)[0].id + 1;
      const matchNumberLabel = venueFilipino ? "Laban" : "Match";
      assert.ok((await waitingMatches.first().innerText()).includes(`${matchNumberLabel} ${firstWaitingNumber} ·`));
      await board.getByRole("heading", { name: `${waitingTitle} (${queue(busyVenue).length})`, exact: true }).waitFor();
      await showFullQueue.click();
      assert.equal(await waitingMatches.count(), queue(busyVenue).length);
      assert.equal(await showFullQueue.getAttribute("aria-expanded"), "true");
      await page.evaluate((data) => {
        window.closeTestVenue();
        window.openTestVenue("host");
        window.publishTestVenue(data);
      }, busyVenue);
      await showFullQueue.waitFor();
      assert.equal(await waitingMatches.count(), queue(busyVenue).length);
      assert.equal(await showFullQueue.getAttribute("aria-expanded"), "true");
      assert.equal(await showFullQueue.textContent(), venueFilipino ? "Magpakita ng mas kaunting laban" : "Show fewer matches");
      await showFullQueue.click();
      assert.equal(await waitingMatches.count(), 8);
      assert.equal(await showFullQueue.textContent(), venueFilipino ? "Ipakita ang buong pila" : "Show full queue");
      await page.evaluate(() => window.closeTestVenue());
      if (venueFilipino) await setVenueLanguage("en");
      console.log(`Private venue display, live updates, and layout passed at ${width}px.`);
      if (overlayUrl) {
        await page.goto(overlayUrl);
        await page.waitForFunction(() => typeof window.publishTestOverlay === "function");
        await page.evaluate((data) => window.publishTestOverlay(data, true), finalOverlay);
        const overlay = page.getByRole("main", { name: "Stadium scoreboard" });
        assert.equal(await overlay.isVisible(), false);
        await page.evaluate((data) => window.publishTestOverlay(data), finalOverlay);
        await overlay.getByText("Stadium 1 · Final score", { exact: true }).waitFor();
        await overlay.getByText("7", { exact: true }).waitFor();
        await page.evaluate((data) => window.publishTestOverlay(data, false, true), finalOverlay);
        assert.equal(await overlay.isVisible(), false);
        await page.evaluate((data) => window.publishTestOverlay(data), finalOverlay);
        await overlay.getByText("7", { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgba(0, 0, 0, 0)");
        await page.evaluate(() => window.failTestOverlay());
        await overlay.waitFor({ state: "hidden" });
        await page.waitForFunction(() => typeof window.publishTestOverlay === "function");
        await page.evaluate((data) => window.publishTestOverlay(data, true), finalOverlay);
        assert.equal(await overlay.isVisible(), false);
        await page.evaluate((data) => window.publishTestOverlay(data), finalOverlay);
        await overlay.getByText("Stadium 1 · Final score", { exact: true }).waitFor();
        await page.evaluate(() => window.publishTestOverlay(undefined));
        await overlay.waitFor({ state: "hidden" });
        assert.deepEqual(await page.locator("main [data-b-name], main [data-x-name], main [data-b-score], main [data-x-score]").allTextContents(),
          ["", "", "", ""]);
        await page.goto(filipinoOverlayUrl);
        await page.waitForFunction(() => typeof window.publishTestOverlay === "function");
        await page.evaluate((data) => window.publishTestOverlay(data), finalOverlay);
        const filipinoOverlay = page.getByRole("main", { name: "Scoreboard ng stadium" });
        await filipinoOverlay.getByText("Stadium 1 · Huling iskor", { exact: true }).waitFor();
        assert.equal(await page.locator("html").getAttribute("lang"), "fil");
        await page.evaluate(() => window.publishTestOverlay(undefined));
        await filipinoOverlay.waitFor({ state: "hidden" });
        console.log("Opt-in stream overlay, English and Filipino scores, transparency, and revocation passed.");
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
