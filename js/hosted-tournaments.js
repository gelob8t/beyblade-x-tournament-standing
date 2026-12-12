import { normalizeEventSearch } from "./event-search.js";
import { currentLanguage, localizedText, setLocalizedText } from "./language.js";
import {
  auth, db, collection, doc, getDoc, getDocs, onSnapshot, orderBy, query, runTransaction, serverTimestamp,
} from "./firebase.js";
import {
  HOSTED_COLLECTION, addAccount, findBladers, createRegistration, getInviteDetails, joinRegistration,
  startRegistration, watchRegistrations, watchTournamentRegistration, registrationUnavailable,
  saveRegistrationControls, lineupPhase, updateLineupPhase, readMatchLineups,
  normalizeInviteCode, joinWaitlist, leaveWaitlist, listMyWaitlists, watchWaitlist,
  promoteNextWaitlistedPlayer, removeRegisteredPlayer,
  advanceBallot, ballotAllowsStart, confirmDrawnPlayers, getBallotOrder,
  listMyTournamentEntries, watchMyTournamentEntries, setPlayerCheckIn, getMyLineup, saveMyLineup,
  readRegistrationRoster,
} from "./tournament-registration.js";
import { challongeBracketLink, challongeRosterText } from "./challonge.js";
import { mountPassCheckIn, openCheckInAssignments, openCheckInStaff, passCheckInFields } from "./check-in.js";
import { openPublicEventSettings } from "./public-events.js";
import { writeHostedPlayerRecords } from "./hosted-player-records.js";
import { openEventChat } from "./event-chat.js";
import { entryFeeNotice, openEntryFeeManager } from "./entry-fees.js";
import { tournamentAnalytics, tournamentAnalyticsCsv } from "./tournament-analytics.js";
import { openTournamentAudit, writeTournamentAudit } from "./tournament-audit.js";
import { streamProjection } from "./stream-projection.js";
import {
  FORMATS, DEFAULT_POINTS, FINISH_LABELS, standings, queue,
  MAX_STADIUMS, MAX_PLAYERS, OFFICIAL_ROLES, stadiums, configureStadiums, matchSides,
  changeTable, dispatchNextMatch, swapSides, tally, matchTarget, recordResult, validateTournamentLineup, tournamentGameStats, registeredPlayerNames,
} from "./tournament.js";

let unsubscribeRoster;
let unsubscribe;
let activeOwner;
let activeMain;
let events = [];
let currentId = null;
let loadError = "";
let loading = true;
let voiceCalls = false;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function watchHostedTournaments(owner, onChange, onError) {
  const source = query(collection(db, "users", owner, HOSTED_COLLECTION), orderBy("createdAt", "desc"));
  return onSnapshot(source, (snapshot) => {
    onChange(snapshot.docs.map((row) => ({ ...row.data(), id: row.id })));
  }, onError);
}

function hostedCards(rows) {
  return `<div class="card-list">${rows.map((event) => {
    const format = FORMATS[event.format] ?? event.format;
    const status = event.draft ? localizedText("eventListRegistration") : event.champion == null ? localizedText("eventListRunning") : localizedText("eventListComplete");
    const count = event.draft ? "" : ` · ${localizedText("eventListPlayers", event.players?.length ?? 0)}`;
    return `<article class="card">
      <div class="card-main">
        <h3>${esc(event.name || localizedText("eventListUntitled"))}</h3>
        <p class="muted">${esc(format)} · ${status}${count}</p>
      </div>
      <button type="button" class="btn btn-ghost" data-event="${esc(event.id)}">${localizedText("eventListOpen")}</button>
    </article>`;
  }).join("")}</div>`;
}

function bindHostedCards(container, onOpen) {
  for (const button of container.querySelectorAll("[data-event]")) {
    button.onclick = () => onOpen(button.dataset.event);
  }
}

export function mountHostedTournamentList(container, filter, onOpen) {
  container.lang = currentLanguage();
  container.innerHTML = `<p class="muted" role="status">${localizedText("eventListLoadingHosted")}</p>`;
  return watchHostedTournaments(auth.currentUser.uid, (items) => {
    const rows = filter ? items.filter((event) =>
      `${event.name ?? ""} ${FORMATS[event.format] ?? event.format ?? ""}`.toLowerCase().includes(filter)) : items;
    container.innerHTML = rows.length ? hostedCards(rows) : `<p class="muted">${items.length
      ? localizedText("eventListNoHostedMatches") : localizedText("eventListEmptyHosted")}</p>`;
    bindHostedCards(container, onOpen);
  }, () => {
    container.innerHTML = `<p class="muted" role="alert">${localizedText("eventListHostedFailed")}</p>`;
  });
}

export function mountJoinedTournamentList(container, filter, onOpen, onChat, onPayment) {
  container.lang = currentLanguage();
  container.innerHTML = `<p class="muted" role="status">${localizedText("eventListLoadingJoined")}</p>`;
  return watchMyTournamentEntries((entries) => {
    const rows = entries.filter(({ name }) => (name ?? "").toLowerCase().includes(filter));
    container.innerHTML = rows.length ? `<div class="card-list">${rows.map(({ name, code }) => `
      <article class="card check-in-event">
        <div class="card-main"><h3>${esc(name || localizedText("eventListUntitled"))}</h3></div>
        <div class="head-actions check-in-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-entry="${esc(code)}">${localizedText("eventListLineup")}</button>
          ${onChat ? `<button type="button" class="btn btn-ghost btn-sm" data-joined-chat="${esc(code)}">Event chat</button>` : ""}
          ${onPayment ? `<button type="button" class="btn btn-ghost btn-sm" data-joined-payment="${esc(code)}">Entry fee</button>` : ""}
        </div>
      </article>`).join("")}</div>` : `<p class="muted">${entries.length
      ? localizedText("eventListNoJoinedMatches") : localizedText("eventListEmptyJoined")}</p>`;
    for (const button of container.querySelectorAll("[data-entry]")) {
      button.onclick = () => onOpen(button.dataset.entry);
    }
    for (const button of container.querySelectorAll("[data-joined-chat]")) {
      setLocalizedText(button, "eventChat");
      const event = rows.find(({ code }) => code === button.dataset.joinedChat);
      button.onclick = () => onChat(event.code, event.name);
    }
    for (const button of container.querySelectorAll("[data-joined-payment]")) {
      setLocalizedText(button, "playerEntryFee");
      const event = rows.find(({ code }) => code === button.dataset.joinedPayment);
      button.onclick = () => onPayment(event.code, event.name);
    }
  }, () => {
    container.innerHTML = `<p class="muted" role="alert">${localizedText("eventListJoinedFailed")}</p>`;
  });
}

export function leaveHostedTournaments() {
  unsubscribeRoster?.();
  unsubscribeRoster = null;
  unsubscribe?.();
  unsubscribe = null;
  activeMain = null;
  events = [];
}

export function renderHostedTournaments(main, { modal, toast, decks = [], eventId, getFriendCards = () => ({}) }) {
  const owner = auth.currentUser.uid;
  if (activeOwner !== owner) {
    leaveHostedTournaments();
    activeOwner = owner;
    currentId = null;
  }
  if (activeMain === main) return;
  if (typeof eventId === "string") currentId = eventId;
  activeMain = main;
  loading = true;
  loadError = "";
  function draw() {
    if (activeMain !== main || activeOwner !== owner) return;
    unsubscribeRoster?.();
    unsubscribeRoster = null;
    const event = events.find(({ id }) => id === currentId);
    if (event?.draft) {
      unsubscribeRoster = renderRegistration(main, event, {
        back() { currentId = null; draw(); },
        modal, toast, getFriendCards,
      });
      return;
    }
    if (event) {
      renderEvent(main, event, {
        back() { currentId = null; draw(); },
        editGuests() { openGuestLineups(event, modal, mutate); },
        showStats() { openTournamentStats(owner, event, modal); },
        showAnalytics() { openTournamentAnalytics(owner, event, modal); },
        showAudit() { openTournamentAudit(modal, owner, event.id); },
        openChallonge() { openChallongeHandoff(modal, owner, event); },
        chat() { openEventChat(modal, event.registrationCode, event.name, true); },
        entryFees() { openEntryFeeManager(modal, event.registrationCode); },
        async publishRecords() {
          const ref = doc(db, "users", owner, HOSTED_COLLECTION, event.id);
          await runTransaction(db, async (transaction) => {
            const latest = (await transaction.get(ref)).data();
            if (!latest || latest.draft) throw new Error("Tournament unavailable.");
            if (writeHostedPlayerRecords(transaction, owner, event.id, latest)) {
              transaction.update(ref, { recordsPublishedAt: latest.recordsPublishedAt });
            }
          });
          toast(localizedText("hostRecordsShared"));
        },
        streamOverlay() { openStreamSettings(owner, event, modal); },
        editStadiums() { openStadiumSettings(event, modal, mutate, toast); },
        assignJudge(stadium) { openJudgeAssignment(event, stadium, modal, mutate, toast, getFriendCards); },
        async score(match) {
          let review;
          const judge = event.judges?.[match.table];
          if (judge) {
            try {
              const packet = (await getDoc(judgeAssignmentRef(judge.uid, owner, event.id, match.table))).data();
              if (packet?.match?.id === match.id && packet.match.assignment === match.assignment && packet.games) {
                review = packet.games;
              }
            } catch (error) {
              toast(error.message || "Could not load the judge submission.", "warn");
            }
          }
          let lineups;
          if (event.registrationCode) {
            try {
              const snap = await getDoc(doc(db, "users", owner, HOSTED_COLLECTION, event.id, "lineups", String(match.id)));
              lineups = snap.data();
            } catch (error) {
              toast(error.message || "Could not load match lineups.", "warn");
            }
          }
          if (event.deckRules && (!lineups?.a?.length || !lineups?.b?.length)) {
            toast("Could not load the locked match lineups. Reopen scoring to try again.", "err");
            return;
          }
          if (activeMain === main && currentId === event.id && auth.currentUser?.uid === owner) {
            openScorer(event, match, modal, lineups, {
              initialGames: review,
              async submit(games) {
                const autoDispatch = await mutate(event.id, (latest) => {
                  if (review && latest.judges?.[match.table]?.uid !== judge.uid) {
                    throw new Error("The assigned judge changed. Reopen scoring.");
                  }
                  recordResult(latest, match.id, match.assignment, games);
                }, { result: { matchId: match.id, games } });
                toast("Result saved.");
                if (autoDispatch) void dispatchAvailable(event.id);
              },
            });
          }
        },
        async setAutoDispatch(enabled) {
          await mutate(event.id, (latest) => { latest.autoDispatch = enabled; }, {
            audit: { action: enabled ? "auto-enabled" : "auto-disabled" },
          });
          if (enabled) await dispatchAvailable(event.id);
        },
        mutate,
        toast,
      });
      return;
    }
    main.innerHTML = `
      <div class="view-head"><h1>Host Tournaments</h1>
        <div class="head-actions host-queue-actions">
          <button type="button" class="btn btn-ghost" data-judge-assignments>My judging assignments</button>
          <button type="button" class="btn btn-ghost" data-check-in-assignments>My check-in assignments</button>
          <button type="button" class="btn btn-ghost" data-my-lineup data-i18n="playerLineupTitle" lang="${currentLanguage()}">${localizedText("playerLineupTitle")}</button>
          <button type="button" class="btn btn-ghost" data-join>Join tournament</button>
          <button type="button" class="btn btn-primary" data-create>+ Create tournament</button>
        </div>
      </div>
      ${loading ? '<p class="empty">Loading tournaments…</p>' : ""}
      ${loadError ? `<p class="empty" role="alert">${esc(loadError)}</p>` : ""}
      ${!loading && !loadError && !events.length ? '<p class="empty">No hosted tournaments yet.</p>' : ""}
      ${hostedCards(events)}`;
    main.querySelector("[data-judge-assignments]").onclick = () => openJudgeInbox(modal, toast);
    const checkInAssignments = main.querySelector("[data-check-in-assignments]");
    setLocalizedText(checkInAssignments, "checkInAssignments");
    checkInAssignments.onclick = () => openCheckInAssignments(modal);
    main.querySelector("[data-my-lineup]").onclick = () => openPlayerLineup(modal, decks);
    main.querySelector("[data-join]").onclick = () => openJoinTournament(modal);
    main.querySelector("[data-create]").onclick = () => openSetup(modal, toast, (id) => {
      if (activeMain !== main || auth.currentUser?.uid !== owner) return;
      currentId = id;
      draw();
    });
    bindHostedCards(main, (id) => { currentId = id; draw(); });
  }

  async function mutate(eventId, update, { manualCall, result, dispatch = false, audit } = {}) {
    if (auth.currentUser?.uid !== owner) throw new Error("Sign in again to update this tournament.");
    if (!navigator.onLine) throw new Error("Connect to the internet to update this tournament.");
    const ref = doc(db, "users", owner, HOSTED_COLLECTION, eventId);
    const outcome = await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(ref);
      if (!snap.exists()) throw new Error("Tournament unavailable.");
      const event = snap.data();
      const overlay = event.streamOverlay;
      const beforeOverlay = overlay && streamProjection(event, overlay.stadium, overlay.lastMatchId);
      const previousPhase = lineupPhase(event);
      const oldJudges = judgeAssignments(event);
      const previouslyCalled = queue(event).filter(({ table }) => table !== null).map((match) => ({ ...match }));
      const call = dispatch ? dispatchNextMatch(event) : null;
      if (dispatch && !call) return null;
      if (!dispatch) update(event);
      const calledMatch = call?.id ?? manualCall;
      if (event.deckRules && previousPhase === "qualifying" && event.phase === "cut") {
        // A qualifier with a bye may not have been called to a stadium yet.
        await Promise.all(queue(event).map((match) => readMatchLineups(transaction, event, match)));
      }
      const calledLineups = calledMatch !== undefined && event.registrationCode
        ? await readMatchLineups(transaction, event, event.matches[calledMatch]) : null;
      await syncJudgeAssignments(transaction, ref, owner, eventId, event, oldJudges, calledMatch, calledLineups);
      if (calledLineups) transaction.set(doc(ref, "lineups", String(calledMatch)), calledLineups);
      if (result) {
        transaction.set(doc(ref, "gameLogs", String(result.matchId)), result);
        if (event.champion != null && !event.completedAt) event.completedAt = serverTimestamp();
      }
      if (overlay) {
        if (result && event.matches[result.matchId]?.playedAtStadium === overlay.stadium) {
          overlay.lastMatchId = result.matchId;
        }
        const projection = streamProjection(event, overlay.stadium, overlay.lastMatchId);
        if (JSON.stringify(projection) !== JSON.stringify(beforeOverlay)) {
          transaction.set(doc(db, "streamOverlays", overlay.token), projection);
        }
      }
      if (result) writeHostedPlayerRecords(transaction, owner, eventId, event);
      transaction.update(ref, event);
      updateLineupPhase(transaction, event, previousPhase);
      let activity = audit;
      if (result) {
        const saved = event.matches[result.matchId];
        activity = {
          action: event.champion == null ? "result-saved" : "completed", match: saved.id + 1, stadium: saved.playedAtStadium,
        };
      } else if (calledMatch !== undefined) {
        const called = event.matches[calledMatch];
        activity = { action: "called", match: called.id + 1, stadium: called.table };
      }
      if (activity) writeTournamentAudit(transaction, owner, eventId, activity);
      const noticeRef = (uid, match) => doc(db, "matchCalls", uid, "items", `${owner}_${eventId}_${match.id}`);
      for (const previous of previouslyCalled) {
        const current = event.matches[previous.id];
        if (current?.table != null && current.winner == null) continue;
        for (const player of [previous.a, previous.b]) {
          const uid = event.playerUids?.[player];
          if (uid && uid !== owner) transaction.delete(noticeRef(uid, previous));
        }
      }
      if (calledMatch !== undefined) {
        const match = event.matches[calledMatch];
        for (const [player, opponent] of [[match.a, match.b], [match.b, match.a]]) {
          const uid = event.playerUids?.[player];
          if (!uid || uid === owner) continue;
          transaction.set(noticeRef(uid, match), {
            ownerUid: owner, eventId, matchId: match.id, stadium: match.table,
            eventName: event.name, opponent: event.players[opponent], round: match.round,
            createdAt: serverTimestamp(),
          });
        }
      }
      return call ? matchCall(event, event.matches[call.id], call.stadium) : event.autoDispatch;
    });
    return outcome;
  }

  async function dispatchAvailable(eventId) {
    for (let i = 0; i < MAX_STADIUMS; i++) {
      try {
        const message = await mutate(eventId, undefined, { dispatch: true });
        if (!message) return;
        toast(message);
        if (voiceCalls && window.speechSynthesis && window.SpeechSynthesisUtterance) speakCall(message, toast);
      } catch (error) {
        toast("Could not automatically call the next match: " + error.message, "warn");
        return;
      }
    }
  }

  draw();
  unsubscribe = watchHostedTournaments(owner, (items) => {
    events = items;
    loading = false;
    draw();
  }, () => {
    loading = false;
    loadError = "Could not load hosted tournaments.";
    draw();
  });
}

export function openPlayerLineup(modal, decks, selectedCode) {
  const form = document.createElement("form");
  form.className = "entry-form";
  form.lang = currentLanguage();
  const t = (key) => localizedText(key, undefined, form.lang);
  form.innerHTML = `
    <label class="field"><span>${t("playerLineupTournament")}</span><select name="entry" disabled></select></label>
    <div data-editor hidden>
      <label class="field"><span>${t("playerLineupCopyDeck")}</span><select name="deck">
        <option value="">${t("playerLineupChooseDeck")}</option>
        ${decks.map((deck, i) => deck.combos.length ? `<option value="${i}">${esc(deck.name || t("playerLineupUntitledDeck"))}</option>` : "").join("")}
      </select></label>
      <label class="field"><span>${t("playerLineupCombos")}</span>
        <textarea name="lineup" rows="5" placeholder="Blade · Ratchet · Bit" required></textarea>
      </label>
      <p class="muted" data-deck-rules></p>
      <div class="form-actions"><button class="btn btn-primary">${t("playerLineupSave")}</button></div>
    </div>
    <p class="muted" role="status" data-status>${t("playerLineupLoadingEvents")}</p>`;
  const { entry, deck, lineup } = form.elements;
  const editor = form.querySelector("[data-editor]");
  const status = form.querySelector("[data-status]");
  const button = form.querySelector("button");
  let request = 0;

  async function loadEntry() {
    const code = entry.value;
    const current = ++request;
    editor.hidden = true;
    status.textContent = t("playerLineupLoading");
    try {
      const data = await getMyLineup(code, form.lang);
      if (current !== request) return;
      lineup.value = data.lineup.join("\n");
      form.querySelector("[data-deck-rules]").textContent = deckRulesText(data.deckRules, form.lang);
      lineup.readOnly = !data.editable;
      deck.value = "";
      deck.closest("label").hidden = !data.editable || deck.options.length < 2;
      button.hidden = !data.editable;
      status.textContent = data.editable ? "" : t("playerLineupLocked");
      editor.hidden = false;
    } catch (error) {
      if (current === request) status.textContent = error.message;
    }
  }

  entry.onchange = loadEntry;
  deck.onchange = () => {
    if (deck.value !== "") lineup.value = decks[Number(deck.value)].combos.join("\n");
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const code = entry.value;
    button.disabled = true;
    entry.disabled = true;
    try {
      await saveMyLineup(code, lineup.value.split("\n").map((combo) => combo.trim()).filter(Boolean), form.lang);
      status.textContent = t("playerLineupSaved");
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
      entry.disabled = false;
    }
  };

  modal.open(t("playerLineupTitle"), form);
  listMyTournamentEntries().then((entries) => {
    if (!entries.length) {
      status.textContent = t("playerLineupEmpty");
      return;
    }
    entry.replaceChildren(...entries.map(({ name, code }) => new Option(name, code)));
    if (entries.some(({ code }) => code === selectedCode)) entry.value = selectedCode;
    entry.disabled = false;
    return loadEntry();
  }).catch((error) => { status.textContent = error.message; });
}

function numberField(name, label, value, max) {
  return `<label class="field"><span>${label}</span>
    <input type="number" name="${name}" value="${value}" min="1" max="${max}" step="1" required>
  </label>`;
}

function openSetup(modal, toast, onCreate) {
  const form = document.createElement("form");
  form.className = "entry-form";
  form.innerHTML = `
    <label class="field"><span>Tournament name</span><input name="name" required maxlength="100"></label>
    <label class="field"><span>Format</span><select name="format">
      ${Object.entries(FORMATS).map(([id, label]) => `<option value="${id}">${label}</option>`).join("")}
    </select></label>
    <label class="field"><span>Registration</span><select name="registration">
      <option value="host">Host adds players</option>
      <option value="invite">Players register with a link</option>
    </select></label>
    <label class="field"><span>Guest players without accounts (optional, one per line)</span>
      <textarea name="players" rows="4" maxlength="2624"></textarea>
    </label>
    <div class="host-fields">
      ${numberField("rounds", "Swiss rounds", 3, 32)}
      <label class="field"><span>Top Cut size</span><select name="cut">
        ${[2, 4, 8, 16].map((size) => `<option>${size}</option>`).join("")}
      </select></label>
      ${numberField("tables", "Number of stadiums", 1, MAX_STADIUMS)}
      ${numberField("target", "Points to win a match", 4, 99)}
      ${numberField("cutTarget", "Top Cut points to win", 4, 99)}
      ${numberField("finalTarget", "Final points to win", 4, 99)}
    </div>
    <fieldset class="host-fields"><legend>Deck rules</legend>
      ${numberField("deckSize", "Beys per player", 3, 5)}
      <label class="field field--check"><input type="checkbox" name="allowRepeats"><span>Allow repeating parts in a deck</span></label>
      <label class="field"><span>Allowed parts (optional, one exact name per line)</span>
        <textarea name="allowedParts" rows="3" maxlength="12000" placeholder="Leave blank to allow any part"></textarea>
      </label>
    </fieldset>
    <fieldset class="host-fields"><legend>Points per finish</legend>
      ${Object.keys(DEFAULT_POINTS).map((id) => numberField(id, FINISH_LABELS[id], DEFAULT_POINTS[id], 9)).join("")}
    </fieldset>
    <p class="muted" role="alert" data-error hidden></p>
    <div class="form-actions"><button class="btn btn-primary">Create tournament</button></div>`;

  const { format, rounds, cut, players, target, cutTarget, finalTarget } = form.elements;
  function updateOptions() {
    rounds.disabled = !format.value.startsWith("swiss");
    cut.disabled = !format.value.endsWith("-cut");
    rounds.closest("label").hidden = rounds.disabled;
    cut.closest("label").hidden = cut.disabled;
    for (const field of [cutTarget, finalTarget]) {
      field.disabled = cut.disabled;
      field.closest("label").hidden = field.disabled;
    }
    target.closest("label").querySelector("span").textContent = cut.disabled ? "Points to win a match"
      : format.value.startsWith("swiss") ? "Swiss points to win" : "Round Robin points to win";
  }
  format.onchange = updateOptions;
  updateOptions();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = form.querySelector("button");
    const error = form.querySelector("[data-error]");
    error.hidden = true;
    button.disabled = true;
    try {
      const data = new FormData(form);
      const allowed = [...new Set(data.get("allowedParts").split("\n").map((part) => part.trim()).filter(Boolean))];
      if (allowed.length > 200) throw new Error("Enter up to 200 allowed parts.");
      const settings = {
        deckRules: { size: Number(data.get("deckSize")), repeats: data.has("allowRepeats"), allowed },
        name: data.get("name"), format: format.value,
        rounds: Number(data.get("rounds")), cut: Number(data.get("cut")),
        target: Number(data.get("target")), tables: Number(data.get("tables")),
        ...(cut.disabled ? {} : { cutTarget: Number(cutTarget.value), finalTarget: Number(finalTarget.value) }),
        points: Object.fromEntries(Object.keys(DEFAULT_POINTS).map((id) => [id, Number(data.get(id))])),
      };
      const id = await createRegistration(settings, players.value.split("\n"), data.get("registration") === "invite");
      if (form.isConnected && !form.closest("[hidden]")) {
        modal.close();
        onCreate(id);
      }
      toast("Tournament created.");
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  };
  modal.open("Create tournament", form);
}

export function openJoinTournament(modal, inviteCode = "") {
  const form = document.createElement("form");
  form.className = "entry-form";
  form.lang = currentLanguage();
  form.innerHTML = `
    ${inviteCode ? `<p data-invite-name tabindex="-1">${localizedText("checkingTournamentInvite")}</p><p class="muted" data-fee hidden></p>` : `
      <label class="field"><span>${localizedText("tournamentInviteCode")}</span>
        <input name="code" maxlength="12" required autocomplete="off" autocapitalize="characters">
      </label>`}
    <p role="alert" class="muted" data-error hidden></p>
    <div class="form-actions"><button class="btn btn-primary">${localizedText("joinTournament")}</button>
      ${inviteCode ? `<button type="button" class="btn btn-ghost" data-invite-retry hidden>${localizedText("retryTournamentInvite")}</button>` : ""}</div>`;
  const retry = form.querySelector("[data-invite-retry]");
  const error = form.querySelector("[data-error]");
  let queue = "";
  let viewExistingEntry = false;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (viewExistingEntry) {
      openMyWaitlists(modal, inviteCode);
      return;
    }
    const button = form.querySelector("button");
    button.disabled = true;
    error.hidden = true;
    if (retry) retry.hidden = true;
    try {
      const code = inviteCode || form.elements.code.value;
      if (!inviteCode) {
        const normalized = normalizeInviteCode(code);
        if (!normalized) {
          error.textContent = localizedText("enterValidInvite");
          error.hidden = false;
          return;
        }
        openJoinTournament(modal, normalized);
        return;
      }
      const result = queue ? { name: await joinWaitlist(code, queue === "ballot", form.lang) } : await joinRegistration(code);
      if (inviteCode) {
        const url = new URL(location.href);
        if (url.searchParams.get("tournament") === inviteCode) {
          url.searchParams.delete("tournament");
          history.replaceState(history.state, "", url);
        }
      }
      if (!form.isConnected || form.closest("[hidden]")) return;
      const message = document.createElement("p");
      message.lang = form.lang;
      const resultLabel = queue === "ballot" ? "registrationEnteredBallot"
        : queue === "waitlist" ? "registrationEnteredWaitlist"
        : result.joined ? "registrationJoined" : "registrationAlreadyJoined";
      message.textContent = localizedText(resultLabel, result.name);
      if (!queue) {
        modal.open(localizedText("tournamentRegistration"), message);
        return;
      }
      const confirmation = document.createElement("div");
      confirmation.className = "entry-form";
      confirmation.lang = form.lang;
      const viewEntries = document.createElement("button");
      viewEntries.type = "button";
      viewEntries.className = "btn btn-ghost";
      viewEntries.textContent = localizedText("myWaitlists", undefined, form.lang);
      viewEntries.onclick = () => openMyWaitlists(modal, inviteCode);
      confirmation.append(message, viewEntries);
      modal.open(localizedText("tournamentRegistration"), confirmation);
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      if (retry) retry.hidden = false;
    } finally {
      button.disabled = false;
    }
  };
  modal.open(localizedText("joinTournament"), form);
  if (inviteCode) {
    const button = form.querySelector("button");
    const description = form.querySelector("[data-invite-name]");
    function loadInvitation({ restoreFocus = false } = {}) {
      viewExistingEntry = false;
      button.disabled = true;
      error.hidden = true;
      form.querySelector("[data-fee]").hidden = true;
      retry.hidden = true;
      description.textContent = localizedText("checkingTournamentInvite");
      if (restoreFocus) description.focus();
      getInviteDetails(inviteCode, localizedText).then(async ({ name, unavailable, alreadyJoined, waitlisted, canWaitlist, ballotPhase }) => {
        const fee = form.querySelector("[data-fee]");
        fee.textContent = await entryFeeNotice(normalizeInviteCode(inviteCode));
        fee.hidden = !fee.textContent;
        const ballot = ballotPhase === "collecting";
        viewExistingEntry = waitlisted && !alreadyJoined;
        queue = canWaitlist && !alreadyJoined ? (ballot ? "ballot" : "waitlist") : "";
        description.textContent = alreadyJoined ? localizedText("registrationAlreadyJoined", name)
          : waitlisted ? localizedText(ballotPhase ? "registrationViewBallot" : "registrationViewWaitlist", name)
          : unavailable ? `${name} · ${unavailable}`
          : localizedText("registrationWithAccount", name);
        button.textContent = localizedText(viewExistingEntry ? "myWaitlists" : queue ? (ballot ? "enterEventBallot" : "joinTournamentWaitlist") : "joinTournament");
        button.disabled = Boolean(unavailable && !alreadyJoined && !queue && !viewExistingEntry);
        if (restoreFocus && document.activeElement === description && !button.disabled) button.focus();
      }).catch((err) => {
        description.textContent = err.message;
        retry.hidden = false;
        if (restoreFocus && document.activeElement === description) retry.focus();
      });
    }
    retry.onclick = () => loadInvitation({ restoreFocus: true });
    loadInvitation();
  }
}

export function openMyWaitlists(modal, selectedCode) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const body = document.createElement("div");
  body.className = "entry-form";
  body.lang = currentLanguage();
  body.innerHTML = `<div data-waitlist-search hidden><label class="field"><span>${localizedText("waitlistSearch")}</span><input type="search"></label>
    <label class="field"><span>${localizedText("waitlistEntryType")}</span><select>
      <option value="">${localizedText("waitlistAllTypes")}</option>
      <option value="waitlist">${localizedText("waitlistOnlyType")}</option>
      <option value="ballot">${localizedText("ballotOnlyType")}</option>
    </select></label>
    <label class="field-check"><input type="checkbox"> ${localizedText("waitlistOpenOnly")}</label>
    <button type="button" class="btn btn-ghost" data-waitlist-clear disabled>${localizedText("waitlistClearFilters")}</button></div>
    <p class="muted small" data-waitlist-checked hidden><time></time></p>
    <p class="muted" data-waitlist-cache hidden>${localizedText("waitlistsCached")}</p>
    <p class="muted" data-waitlist-action role="status" tabindex="-1"></p><div data-waitlist-results aria-live="polite"></div>
    <div class="form-actions"><button type="button" class="btn btn-ghost" data-waitlist-refresh>${localizedText("refreshWaitlists")}</button></div>`;
  const results = body.querySelector("[data-waitlist-results]");
  const checked = body.querySelector("[data-waitlist-checked]");
  const checkedTime = checked.querySelector("time");
  const checkedFormat = new Intl.DateTimeFormat(body.lang, { dateStyle: "medium", timeStyle: "short" });
  const cacheNote = body.querySelector("[data-waitlist-cache]");
  const feedback = body.querySelector("[data-waitlist-action]");
  const refresh = body.querySelector("[data-waitlist-refresh]");
  const clear = body.querySelector("[data-waitlist-clear]");
  const searchField = body.querySelector("[data-waitlist-search]");
  const search = searchField.querySelector('input[type="search"]');
  const openOnly = searchField.querySelector('input[type="checkbox"]');
  const entryType = searchField.querySelector("select");
  let active = true;
  const isCurrent = () => active && auth.currentUser?.uid === uid;
  const updateClear = () => { clear.disabled = !search.value && !openOnly.checked && !entryType.value; };
  function resetFilters() {
    search.value = "";
    openOnly.checked = false;
    entryType.value = "";
    search.focus();
  }
  async function load({ retainEntries = false, focusCode, restoreRefreshFocus = false } = {}) {
    if (restoreRefreshFocus) {
      feedback.textContent = localizedText("loadingWaitlists", undefined, body.lang);
      feedback.focus();
    }
    refresh.disabled = true;
    const previousActions = retainEntries ? [...results.querySelectorAll("[data-leave-waitlist]")] : [];
    if (retainEntries) {
      previousActions.forEach((action) => { action.disabled = true; });
      feedback.textContent = localizedText("loadingWaitlists");
    } else {
      search.oninput = updateClear;
      openOnly.onchange = updateClear;
      entryType.onchange = updateClear;
      clear.onclick = () => {
        resetFilters();
        updateClear();
      };
      checked.hidden = true;
      cacheNote.hidden = true;
      results.textContent = localizedText("loadingWaitlists");
    }
    try {
      const { entries, fromCache } = await listMyWaitlists();
      if (!isCurrent()) return;
      if (retainEntries || restoreRefreshFocus) feedback.textContent = "";
      cacheNote.hidden = !fromCache;
      checked.hidden = fromCache || entries.some((entry) => entry.unavailable);
      if (!checked.hidden) {
        const now = new Date();
        checkedTime.dateTime = now.toISOString();
        checkedTime.textContent = localizedText("waitlistsLastChecked", checkedFormat.format(now), body.lang);
      }
      if (!entries.length) {
        searchField.hidden = true;
        results.textContent = localizedText(fromCache ? "emptyWaitlistsCached" : "emptyWaitlists");
        return;
      }
      const compareNames = new Intl.Collator(body.lang, { sensitivity: "base", numeric: true }).compare;
      entries.sort((a, b) => Number(Boolean(b.open)) - Number(Boolean(a.open)) || compareNames(a.name, b.name));
      const types = entries.map(({ ballotPhase, unavailable }) =>
        unavailable ? "" : ["collecting", "closed", "drawn"].includes(ballotPhase) ? "ballot" : "waitlist");
      results.innerHTML = `<p class="muted" data-waitlist-count></p><div class="card-list">${entries.map(({ name, open, ballotPhase, hasOpenSpot, unavailable, fromCache: statusFromCache }, index) => {
        const status = unavailable ? "waitlistStatusUnavailable" : !open ? "waitlistRegistrationClosed" : ballotPhase === "collecting" ? "ballotEntered"
          : ballotPhase === "closed" ? "eventBallotClosed"
          : ballotPhase === "drawn" ? (hasOpenSpot ? "ballotDrawAwaitingConfirmation" : "ballotReserve")
          : hasOpenSpot ? "waitlistSpotAwaitingPromotion" : "waitlisted";
        const ballot = ballotPhase === "collecting";
        const typeLabel = types[index] === "ballot" ? "ballotEntryLabel" : "waitlistEntryLabel";
        return `<article class="card public-event-card"><div class="card-main"><h3>${esc(name)}</h3>
          <p class="muted">${unavailable ? "" : `${localizedText(typeLabel)} · `}<span>${esc(localizedText(status))}</span></p>
          ${statusFromCache && !unavailable ? `<p class="muted small">${localizedText("waitlistSavedEventStatus")}</p>` : ""}</div>
          ${unavailable || ballotPhase === "closed" ? "" : `<button type="button" class="btn btn-ghost btn-sm" data-leave-waitlist="${index}"
            aria-label="${esc(localizedText(ballot ? "withdrawBallotFor" : "leaveWaitlistFor", name))}">${localizedText(ballot ? "withdrawBallot" : "leaveWaitlist")}</button>`}
        </article>`;
      }).join("")}</div>`;
      const cards = [...results.querySelectorAll("article")];
      const names = entries.map(({ name }) => normalizeEventSearch(name));
      const count = results.querySelector("[data-waitlist-count]");
      const filterEntries = () => {
        const terms = normalizeEventSearch(search.value).trim().split(/\s+/);
        updateClear();
        let visible = 0;
        cards.forEach((card, index) => {
          const { open } = entries[index];
          card.hidden = !terms.every((term) => names[index].includes(term)) || (openOnly.checked && !open)
            || (entryType.value && entryType.value !== types[index]);
          if (!card.hidden) visible++;
        });
        count.textContent = visible
          ? localizedText("waitlistSearchCount", visible, body.lang).replace("{total}", entries.length)
          : localizedText("waitlistSearchEmpty", undefined, body.lang);
      };
      searchField.hidden = false;
      search.oninput = filterEntries;
      openOnly.onchange = filterEntries;
      entryType.onchange = filterEntries;
      clear.onclick = () => {
        resetFilters();
        filterEntries();
      };
      filterEntries();
      const selectedIndex = focusCode ? entries.findIndex(({ code }) => code === focusCode) : -1;
      if (selectedIndex >= 0 && body.isConnected && !body.contains(document.activeElement)) {
        const heading = cards[selectedIndex].querySelector("h3");
        heading.tabIndex = -1;
        heading.focus();
      }
      const buttons = results.querySelectorAll("[data-leave-waitlist]");
      for (const button of buttons) {
        button.onclick = async () => {
          if (!isCurrent()) return;
          const { code, name, ballotPhase } = entries[Number(button.dataset.leaveWaitlist)];
          const confirmKey = ballotPhase === "collecting" ? "confirmWithdrawBallot" : "confirmLeaveWaitlist";
          if (!window.confirm(localizedText(confirmKey, name))) return;
          feedback.textContent = localizedText("waitlistWithdrawalSaving", undefined, body.lang);
          if (document.activeElement === button) feedback.focus();
          refresh.disabled = true;
          buttons.forEach((action) => { action.disabled = true; });
          try {
            await leaveWaitlist(code, body.lang);
            if (!isCurrent()) return;
            const resultKey = ballotPhase === "collecting" ? "ballotWithdrawalSucceeded" : "waitlistWithdrawalSucceeded";
            feedback.textContent = localizedText(resultKey, name);
            await load();
          } catch (error) {
            if (!isCurrent()) return;
            feedback.textContent = error.message || localizedText("leaveWaitlistFailed");
            if (error.code === "ballot-locked") {
              await load();
              return;
            }
            refresh.disabled = false;
            buttons.forEach((action) => { action.disabled = false; });
          }
        };
      }
    } catch {
      if (!isCurrent()) return;
      if (retainEntries) {
        feedback.textContent = localizedText("waitlistsRefreshFailed");
        previousActions.forEach((action) => { action.disabled = false; });
      } else {
        searchField.hidden = true;
        if (restoreRefreshFocus) feedback.textContent = "";
        results.textContent = localizedText("waitlistsLoadFailed");
      }
    } finally {
      refresh.disabled = false;
      if (restoreRefreshFocus && isCurrent() && document.activeElement === feedback) refresh.focus();
    }
  }
  refresh.onclick = () => {
    feedback.textContent = "";
    void load({
      retainEntries: Boolean(results.querySelector("[data-waitlist-count]")),
      restoreRefreshFocus: document.activeElement === refresh,
    });
  };
  modal.open(localizedText("myWaitlists"), body, () => { active = false; });
  void load({ focusCode: selectedCode });
}

function openRegistrationControls(modal, code, registration, minimum, toast, opener) {
  const form = document.createElement("form");
  form.lang = currentLanguage();
  form.className = "entry-form";
  const canSetWaitlist = registration.inviteOnly && !registration.ballotPhase;
  form.innerHTML = `
    <label class="field"><span>${localizedText("regSettingsLimit")}</span>
      <input type="number" name="capacity" min="${minimum}" max="${MAX_PLAYERS}" step="1" aria-describedby="registration-capacity-preview" required>
    </label>
    <p class="muted" id="registration-capacity-preview" role="status"></p>
    <label class="field field--check"><input type="checkbox" name="signupPaused"><span>${localizedText("regSettingsPause")}</span></label>
    ${canSetWaitlist ? `<label class="field field--check"><input type="checkbox" name="waitlistEnabled"><span>${localizedText("regSettingsWaitlist")}</span></label>` : ""}
    <p class="muted">${localizedText("regSettingsLimitNote")}</p>
    ${canSetWaitlist ? `<p class="muted">${localizedText("regSettingsWaitlistNote")}</p>` : ""}
    <p class="muted" role="alert" hidden></p>
    <div class="form-actions"><button class="btn btn-primary">${localizedText("regSettingsSave")}</button></div>`;
  const { capacity, signupPaused, waitlistEnabled } = form.elements;
  const error = form.querySelector("[role=alert]");
  const submit = form.querySelector("button");
  const preview = form.querySelector("#registration-capacity-preview");
  function updateCapacityPreview() {
    preview.hidden = !capacity.validity.valid;
    const spots = capacity.valueAsNumber - registration.count;
    preview.textContent = preview.hidden ? "" : localizedText(
      spots === 1 ? "regSettingsOneSpotPreview" : "regSettingsSpotsPreview", spots, form.lang);
  }
  capacity.value = registration.capacity ?? MAX_PLAYERS;
  capacity.oninput = updateCapacityPreview;
  updateCapacityPreview();
  signupPaused.checked = Boolean(registration.signupPaused);
  if (waitlistEnabled) waitlistEnabled.checked = Boolean(registration.waitlistEnabled);
  form.onsubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    error.hidden = true;
    try {
      await saveRegistrationControls(code, capacity.valueAsNumber, signupPaused.checked,
        Boolean(waitlistEnabled?.checked ?? registration.waitlistEnabled), form.lang);
      if (form.isConnected && !form.closest("[hidden]")) {
        modal.close();
        opener.focus();
      }
      toast(localizedText("regSettingsSaved"));
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message || localizedText("regSettingsFailed");
    } finally {
      submit.disabled = false;
    }
  };
  modal.open(localizedText("regSettingsTitle"), form);
}

function renderRegistration(main, event, { back, modal, toast, getFriendCards }) {
  main.innerHTML = `
    <div class="view-head"><div><h1>${esc(event.name)}</h1>
      <p class="muted">${FORMATS[event.format]} · Registration</p></div>
      <div class="head-actions">
        <button type="button" class="btn btn-ghost" data-event-chat>Event chat</button>
        <button type="button" class="btn btn-ghost" data-entry-fees>Entry fees</button>
        <button type="button" class="btn btn-ghost" data-audit-log data-i18n="auditTitle" lang="${currentLanguage()}">${localizedText("auditTitle")}</button>
        <button type="button" class="btn btn-ghost" data-challonge>Challonge handoff</button>
        <button type="button" class="btn btn-ghost" data-back>All hosted tournaments</button>
      </div>
    </div>
    <div class="host-layout">
      ${event.inviteOnly ? `<section class="panel entry-form"><h2>Registration links</h2>
        <label class="field"><span>${localizedText("hostInviteCode")}</span><input data-code readonly value="${esc(event.registrationCode)}"></label>
        <label class="field"><span>${localizedText("hostInviteLink")}</span><input data-link readonly></label>
        <div class="head-actions">
          <button type="button" class="btn btn-ghost" data-copy-code>${localizedText("hostInviteCopyCode")}</button>
          <button type="button" class="btn btn-ghost" data-copy-link>${localizedText("hostInviteCopyLink")}</button>
          <button type="button" class="btn btn-ghost" data-public-listing data-i18n="listingTitle" lang="${currentLanguage()}">${localizedText("listingTitle")}</button>
          <button type="button" class="btn btn-ghost" data-ballot-action disabled>Open ballot entries</button>
        </div>
        <p class="muted" data-ballot-status role="status" tabindex="-1" hidden></p>
      </section>` : ""}
      <section class="panel entry-form">
        <h2>Players <span data-count></span></h2>
        <p class="muted" data-registration-status role="status" lang="${currentLanguage()}">${localizedText("regSettingsLoading")}</p>
        <div class="form-actions"><button type="button" class="btn btn-ghost" data-registration-settings data-i18n="regSettingsTitle" lang="${currentLanguage()}" disabled>${localizedText("regSettingsTitle")}</button></div>
        <p data-roster-status class="muted">Loading roster…</p>
        <p class="muted" data-check-in-count></p>
        <details class="check-in-tools" data-pass-tools>
          <summary data-i18n="checkInWithPass">Check in with a pass</summary>
          ${passCheckInFields}
        </details>
        <div class="form-actions"><button type="button" class="btn btn-ghost" data-manage-staff>Manage check-in staff</button></div>
        <div class="filter-bar" data-roster-filters hidden>
          <label class="field"><span>${localizedText("manualRosterSearch")}</span><input type="search" data-roster-search></label>
          <label class="field"><span>${localizedText("manualRosterStatus")}</span>
            <select data-roster-attendance>
              <option value="">${localizedText("manualRosterAll")}</option>
              <option value="present">${localizedText("manualRosterPresent")}</option>
              <option value="pending">${localizedText("manualRosterPending")}</option>
            </select>
          </label>
        </div>
        <div class="form-actions" data-roster-clear hidden><button type="button" class="btn btn-ghost btn-sm">${localizedText("manualRosterClear")}</button></div>
        <p class="muted" data-roster-result-count role="status" hidden></p>
        <p class="muted" data-roster-no-results role="status" hidden>${localizedText("manualRosterEmpty")}</p>
        <ol data-roster></ol>
        <form class="entry-form" data-add-player>
          <label class="field"><span>Blader name</span>
            <input name="bladerName" minlength="2" maxlength="80" required autocomplete="off">
          </label>
          <div class="form-actions"><button class="btn btn-ghost">Search players</button></div>
          <div class="card-list" data-player-results aria-live="polite"></div>
        </form>
        <p role="alert" class="muted" data-error hidden></p>
        <div class="form-actions">
          <button type="button" class="btn btn-ghost" data-review-check-in hidden>${localizedText("manualRosterReviewPending")}</button>
          <button type="button" class="btn btn-primary" data-start disabled>Start tournament</button>
        </div>
      </section>
      ${event.inviteOnly ? `<section class="panel entry-form" data-waitlist hidden><h2 data-waitlist-heading>${localizedText("hostQueueWaitlist")}</h2>
        <p class="muted" data-waitlist-status role="status" tabindex="-1">${localizedText("hostQueueLoading")}</p>
        <button type="button" class="btn btn-ghost" data-waitlist-retry hidden>${localizedText("hostQueueRetryWaitlist")}</button>
        <p class="muted" data-queue-open-spots></p>
        <p class="muted" data-ballot-ready-count hidden></p>
        <ol data-waitlist-players></ol>
        <div data-order-retry hidden>
          <p class="muted" role="status">${localizedText("hostQueueOrderFailed")}</p>
          <button type="button" class="btn btn-ghost">${localizedText("hostQueueRetryOrder")}</button>
        </div>
        <div class="form-actions"><button type="button" class="btn btn-ghost" data-promote disabled>${localizedText("hostQueuePromote")}</button></div>
      </section>` : ""}
    </div>`;

  main.querySelector("[data-back]").onclick = back;
  const code = event.registrationCode;
  const chatButton = main.querySelector("[data-event-chat]");
  setLocalizedText(chatButton, "eventChat");
  chatButton.onclick = () => openEventChat(modal, code, event.name, true);
  const paymentButton = main.querySelector("[data-entry-fees]");
  setLocalizedText(paymentButton, "hostEntryFees");
  paymentButton.onclick = () => openEntryFeeManager(modal, code);
  main.querySelector("[data-audit-log]").onclick = () => openTournamentAudit(modal, auth.currentUser?.uid, event.id);
  const challongeButton = main.querySelector("[data-challonge]");
  setLocalizedText(challongeButton, "challongeHandoff");
  challongeButton.onclick = () => openChallongeHandoff(modal, auth.currentUser?.uid, event);
  if (event.inviteOnly) {
    const link = new URL(location.pathname, location.origin);
    link.searchParams.set("tournament", code);
    main.querySelector("[data-link]").value = link.href;
    const bindCopy = (button, input, message) => {
      const action = main.querySelector(button);
      action.onclick = async () => {
        const field = main.querySelector(input);
        try {
          await navigator.clipboard.writeText(field.value);
          if (action.isConnected) toast(localizedText(message));
        } catch {
          if (document.activeElement === action) {
            field.focus();
            field.select();
          }
        }
      };
    };
    bindCopy("[data-copy-code]", "[data-code]", "hostInviteCodeCopied");
    bindCopy("[data-copy-link]", "[data-link]", "hostInviteLinkCopied");
    main.querySelector("[data-public-listing]").onclick = () => openPublicEventSettings(modal, event);
  }

  const manageStaff = main.querySelector("[data-manage-staff]");
  setLocalizedText(manageStaff, "manageCheckInStaff");
  manageStaff.onclick = () => openCheckInStaff(modal, event, getFriendCards);
  const stopPassCheckIn = mountPassCheckIn(main.querySelector("[data-pass-tools]"), code);
  const roster = main.querySelector("[data-roster]");
  const rosterFilters = main.querySelector("[data-roster-filters]");
  const rosterSearch = rosterFilters.querySelector("[data-roster-search]");
  const attendance = rosterFilters.querySelector("[data-roster-attendance]");
  const clearRoster = main.querySelector("[data-roster-clear]");
  const rosterResultCount = main.querySelector("[data-roster-result-count]");
  const noRosterResults = main.querySelector("[data-roster-no-results]");

  function filterRoster() {
    const name = normalizeEventSearch(rosterSearch.value.trim());
    let visible = 0;
    for (const row of roster.children) {
      const matchesName = normalizeEventSearch(row.dataset.rosterName).includes(name);
      const matchesStatus = !attendance.value || row.dataset.attendance === attendance.value;
      row.hidden = !matchesName || !matchesStatus;
      if (!row.hidden) visible++;
    }
    clearRoster.hidden = rosterFilters.hidden || !(rosterSearch.value || attendance.value);
    noRosterResults.hidden = rosterFilters.hidden || visible > 0;
    rosterResultCount.hidden = rosterFilters.hidden || (!name && !attendance.value) || !visible;
    rosterResultCount.lang = currentLanguage();
    rosterResultCount.textContent = rosterResultCount.hidden ? "" :
      localizedText("manualRosterFilterCount", visible).replace("{total}", roster.childElementCount);
  }
  const reviewCheckIn = main.querySelector("[data-review-check-in]");
  reviewCheckIn.onclick = () => {
    rosterSearch.value = "";
    attendance.value = "pending";
    filterRoster();
    attendance.focus();
  };
  rosterSearch.oninput = attendance.onchange = filterRoster;
  clearRoster.querySelector("button").onclick = () => {
    rosterSearch.value = attendance.value = "";
    rosterSearch.focus();
    filterRoster();
  };
  const count = main.querySelector("[data-count]");
  const status = main.querySelector("[data-roster-status]");
  const start = main.querySelector("[data-start]");
  const form = main.querySelector("[data-add-player]");
  const registrationStatus = main.querySelector("[data-registration-status]");
  const settings = main.querySelector("[data-registration-settings]");
  const error = main.querySelector("[data-error]");
  const waitlistPanel = main.querySelector("[data-waitlist]");
  const ballotAction = main.querySelector("[data-ballot-action]");
  const ballotStatus = main.querySelector("[data-ballot-status]");
  const promote = waitlistPanel?.querySelector("[data-promote]");
  const waitlistStatus = waitlistPanel?.querySelector("[data-waitlist-status]");
  let currentRegistration;
  let waiting;
  let ballotOrder;
  const orderRetry = waitlistPanel?.querySelector("[data-order-retry]");
  let loadingOrder = false;
  let orderFailed = false;
  let ballotWorking = false;
  let promoting = false;
  let starting = false;
  let playerCount = 0;
  const needed = event.format.endsWith("-cut") ? event.settings.cut : 2;
  form.hidden = true;
  const ballotActions = {
    "": { label: localizedText("hostQueueOpen"), next: "collecting", confirm: localizedText("hostQueueConfirmOpen") },
    collecting: { label: localizedText("hostQueueClose"), next: "closed", confirm: localizedText("hostQueueConfirmClose") },
    closed: { label: localizedText("hostQueueDraw"), next: "drawn", confirm: localizedText("hostQueueConfirmDraw") },
  };
  function renderWaitlist() {
    if (!waitlistPanel || !currentRegistration) return;
    const { count, capacity = MAX_PLAYERS, signupPaused, waitlistEnabled, waitlistCount = 0, open, ballotPhase = "" } = currentRegistration;
    const drawn = ballotPhase === "drawn";
    const action = ballotActions[ballotPhase];
    ballotAction.hidden = !action;
    if (action) {
      ballotAction.textContent = action.label;
      ballotAction.disabled = !open || ballotWorking || (!ballotPhase && (waitlistCount > 0 || count >= capacity));
    }
    waitlistPanel.hidden = !ballotPhase && !waitlistEnabled && !waitlistCount;
    const openSpots = Math.max(0, capacity - count);
    waitlistPanel.querySelector("[data-queue-open-spots]").textContent =
      localizedText(openSpots === 1 ? "hostQueueOneOpenSpot" : "hostQueueOpenSpots", openSpots);
    const heading = drawn ? "hostQueueReserves" : ballotPhase ? "hostQueueEntries" : "hostQueueWaitlist";
    waitlistPanel.querySelector("[data-waitlist-heading]").textContent = `${localizedText(heading)} (${waitlistCount})`;
    orderRetry.hidden = !drawn || !orderFailed;
    if (drawn && !ballotOrder && !loadingOrder && !orderFailed) {
      loadingOrder = true;
      getBallotOrder(code).then((order) => {
        ballotOrder = order;
      }).catch(() => {
        orderFailed = true;
      }).finally(() => {
        loadingOrder = false;
        renderWaitlist();
      });
    }
    const entries = new Map((waiting ?? []).map((row) => [row.uid, row]));
    const ordered = drawn ? (ballotOrder ?? []).map((uid) => entries.get(uid)).filter(Boolean) : [...entries.values()];
    promote.hidden = Boolean(ballotPhase && !drawn);
    promote.textContent = drawn ? localizedText("hostQueueConfirmSpots") : localizedText("hostQueuePromote");
    promote.disabled = !open || signupPaused || count >= capacity || !waitlistCount || !waiting?.length || promoting || ballotWorking;
    const upcomingCount = promote.disabled ? 0 : drawn ? openSpots : 1;
    const ready = drawn ? Math.min(upcomingCount, ordered.length) : 0;
    const readyCount = waitlistPanel.querySelector("[data-ballot-ready-count]");
    readyCount.hidden = !ready;
    readyCount.textContent = ready ? localizedText(ready === 1 ? "hostQueueOneReadyReserve" : "hostQueueReadyReserves", ready) : "";
    const upcomingLabel = drawn ? "hostQueueNextReserve" : "hostQueueNextPlayer";
    waitlistPanel.querySelector("[data-waitlist-players]").innerHTML = ordered.map(({ name }, index) =>
      `<li>${esc(name)}${index < upcomingCount ? ` <span class="muted small" data-queue-next>· ${localizedText(upcomingLabel)}</span>` : ""}</li>`).join("");
  }
  if (orderRetry) orderRetry.querySelector("button").onclick = (event) => {
    if (document.activeElement === event.currentTarget) {
      const heading = waitlistPanel.querySelector("[data-waitlist-heading]");
      heading.tabIndex = -1;
      heading.focus();
    }
    orderFailed = false;
    renderWaitlist();
  };
  const stopRegistration = watchTournamentRegistration(code, (registration) => {
    currentRegistration = registration;
    const unavailable = registrationUnavailable(registration, localizedText);
    registrationStatus.textContent = unavailable || localizedText("hostRegistrationOpen");
    registrationStatus.lang = currentLanguage();
    settings.disabled = !registration?.open;
    form.hidden = Boolean(unavailable);
    count.textContent = registration ? `(${registration.count}/${registration.capacity ?? MAX_PLAYERS})` : "";
    if (registration) {
      settings.onclick = () => openRegistrationControls(modal, code, registration, Math.max(needed, registration.count), toast, settings);
    }
    renderWaitlist();
    renderStartButton();
  }, () => {
    registrationStatus.textContent = localizedText("regSettingsLoadFailed");
    registrationStatus.lang = currentLanguage();
    settings.disabled = true;
    form.hidden = true;
    if (promote) promote.disabled = true;
    waitlistPanel?.querySelectorAll("[data-queue-next]").forEach((label) => label.remove());
    if (waitlistPanel) waitlistPanel.querySelector("[data-ballot-ready-count]").hidden = true;
    if (ballotAction) ballotAction.disabled = true;
    currentRegistration = null;
    renderStartButton();
  });
  if (ballotAction) ballotAction.onclick = async () => {
    const action = ballotActions[currentRegistration?.ballotPhase ?? ""];
    if (!action || !window.confirm(action.confirm)) return;
    ballotWorking = true;
    ballotStatus.hidden = false;
    ballotStatus.textContent = action.next === "drawn" ? localizedText("hostQueueRecording") : localizedText("hostQueueUpdating");
    if (document.activeElement === ballotAction) ballotStatus.focus();
    renderWaitlist();
    renderStartButton();
    try {
      await advanceBallot(code, action.next, currentLanguage());
      if (action.next === "drawn") {
        const confirmed = await confirmDrawnPlayers(code, currentLanguage());
        ballotStatus.textContent = localizedText(confirmed === 1 ? "hostQueueDrawOne" : "hostQueueDrawMany", confirmed);
      } else {
        ballotStatus.textContent = action.next === "collecting" ? localizedText("hostQueueOpened") : localizedText("hostQueueLocked");
      }
    } catch (err) {
      ballotStatus.textContent = err.message || localizedText("hostQueueUpdateFailed");
    } finally {
      ballotWorking = false;
      renderWaitlist();
      renderStartButton();
    }
  };
  let stopWaitlist;
  const waitlistRetry = waitlistPanel?.querySelector("[data-waitlist-retry]");
  function connectWaitlist({ restoreFocus = false } = {}) {
    stopWaitlist?.();
    waitlistRetry.hidden = true;
    waitlistStatus.textContent = localizedText("hostQueueLoading");
    if (restoreFocus) waitlistStatus.focus();
    stopWaitlist = watchWaitlist(code, (players) => {
      waiting = players;
      waitlistStatus.textContent = players.length ? "" : currentRegistration?.ballotPhase
        ? localizedText("hostQueueEmptyBallot") : localizedText("hostQueueEmpty");
      renderWaitlist();
      if (restoreFocus && document.activeElement === waitlistStatus) {
        const heading = waitlistPanel.querySelector("[data-waitlist-heading]");
        heading.tabIndex = -1;
        heading.focus();
      }
    }, () => {
      waiting = null;
      promote.disabled = true;
      waitlistStatus.textContent = localizedText("hostQueueLoadFailed");
      waitlistRetry.hidden = false;
      renderWaitlist();
      if (restoreFocus && document.activeElement === waitlistStatus) waitlistRetry.focus();
    });
  }
  if (waitlistRetry) {
    waitlistRetry.onclick = () => connectWaitlist({ restoreFocus: document.activeElement === waitlistRetry });
    connectWaitlist();
  }
  if (promote) promote.onclick = async () => {
    const drawn = currentRegistration?.ballotPhase === "drawn";
    const progress = localizedText(drawn ? "hostQueueConfirming" : "hostQueuePromoting");
    waitlistStatus.textContent = progress;
    if (document.activeElement === promote) waitlistStatus.focus();
    promoting = true;
    renderWaitlist();
    renderStartButton();
    try {
      if (drawn) {
        const confirmed = await confirmDrawnPlayers(code, currentLanguage());
        toast(localizedText(confirmed === 1 ? "hostQueueSpot" : "hostQueueSpots", confirmed));
      } else {
        const name = await promoteNextWaitlistedPlayer(code, currentLanguage());
        toast(localizedText("hostQueueMoved", name));
      }
    } catch (err) {
      waitlistStatus.textContent = err.message || localizedText("hostQueuePromoteFailed");
    } finally {
      if (waitlistStatus.textContent === progress) waitlistStatus.textContent = "";
      promoting = false;
      renderWaitlist();
      renderStartButton();
      if (document.activeElement === waitlistStatus && !promote.disabled && !promote.hidden) promote.focus();
      else if (document.activeElement === waitlistStatus && !waitlistStatus.textContent) {
        const heading = waitlistPanel.querySelector("[data-waitlist-heading]");
        heading.tabIndex = -1;
        heading.focus();
      }
    }
  };
  function renderStartButton() {
    start.disabled = starting || ballotWorking || promoting || !currentRegistration?.open
      || !ballotAllowsStart(currentRegistration) || playerCount < needed;
  }
  const stop = watchRegistrations(code, (players) => {
    const names = [...event.names, ...players.map((player) => player.name)];
    roster.innerHTML = event.names.map((name) => `<li data-roster-name="${esc(name)}">${esc(name)} <span class="muted">${localizedText("manualRosterGuest")}</span></li>`).join("")
      + players.map((player, i) => {
        const date = player.checkedInAt?.toDate?.();
        const validDate = date instanceof Date && Number.isFinite(date.getTime());
        const time = validDate ? ` <time class="muted small" datetime="${date.toISOString()}">${esc(localizedText("playerCheckedInTime",
          date.toLocaleString(currentLanguage() === "fil" ? "fil-PH" : undefined, { dateStyle: "medium", timeStyle: "short" })))}</time>` : "";
        return `<li class="host-check-in-row" data-roster-name="${esc(player.name)}" data-attendance="${player.checkedInAt ? "present" : "pending"}">
        <span>${esc(player.name)}${time}</span>
        <label class="field field--check"><input type="checkbox" aria-label="${esc(localizedText("manualRosterAction", player.name))}" data-check-in="${i}" ${player.checkedInAt ? "checked" : ""}>
          <span>${localizedText("manualRosterPresent")}</span></label>
        <button type="button" class="btn btn-ghost btn-sm" data-remove-player="${i}" aria-label="${esc(localizedText("manualRosterRemovePlayer", player.name))}">${localizedText("manualRosterRemove")}</button>
        </li>`;
      }).join("");
    const checkedIn = players.filter(({ checkedInAt }) => checkedInAt).length;
    reviewCheckIn.hidden = checkedIn === players.length;
    main.querySelector("[data-check-in-count]").textContent =
      localizedText("manualRosterCount", checkedIn)
        .replace("{total}", players.length);
    for (const input of roster.querySelectorAll("[data-check-in]")) {
      input.onchange = async () => {
        const player = players[Number(input.dataset.checkIn)];
        input.disabled = true;
        error.hidden = true;
        try {
          await setPlayerCheckIn(code, player.uid, input.checked);
        } catch (err) {
          input.checked = Boolean(player.checkedInAt);
          error.textContent = err.message || localizedText("manualRosterFailed");
          error.hidden = false;
        } finally {
          input.disabled = false;
        }
      };
    }
    for (const button of roster.querySelectorAll("[data-remove-player]")) {
      button.onclick = async () => {
        const player = players[Number(button.dataset.removePlayer)];
        if (!window.confirm(localizedText("manualRosterConfirmRemove", player.name))) return;
        button.disabled = true;
        error.hidden = true;
        try {
          await removeRegisteredPlayer(code, player.uid);
          toast(localizedText("manualRosterRemoved", player.name));
        } catch (err) {
          error.textContent = err.message || localizedText("manualRosterRemoveFailed");
          error.hidden = false;
        } finally {
          button.disabled = false;
        }
      };
    }
    rosterFilters.hidden = names.length === 0;
    filterRoster();
    playerCount = names.length;
    status.textContent = playerCount < needed ? `Add at least ${needed} players to start.` : "";
    status.hidden = playerCount >= needed;
    renderStartButton();
  }, () => {
    status.hidden = false;
    status.textContent = "Could not load the roster.";
    playerCount = 0;
    renderStartButton();
  });

  const results = form.querySelector("[data-player-results]");
  const input = form.elements.bladerName;
  let searchVersion = 0;
  input.oninput = () => { searchVersion++; results.replaceChildren(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = form.querySelector("button");
    const version = ++searchVersion;
    button.disabled = true;
    error.hidden = true;
    results.textContent = "Searching…";
    try {
      const players = await findBladers(input.value, getFriendCards());
      if (version !== searchVersion || !form.isConnected) return;
      results.replaceChildren();
      if (!players.length) results.textContent = "No matching blader names.";
      for (const { name, uid, region } of players) {
        const card = document.createElement("article");
        card.className = "card";
        const label = document.createElement("div");
        label.className = "card-main";
        label.textContent = [name, region, `Account …${uid.slice(-6)}`].filter(Boolean).join(" · ");
        const add = document.createElement("button");
        add.type = "button";
        add.className = "btn btn-ghost";
        add.textContent = "Add player";
        add.setAttribute("aria-label", `Add ${label.textContent}`);
        add.onclick = async () => {
          add.disabled = true;
          error.hidden = true;
          try {
            const result = await addAccount(code, uid);
            add.textContent = "Added";
            toast(result.joined ? "Player added." : "That player is already registered.");
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
            add.disabled = false;
          }
        };
        card.append(label, add);
        results.append(card);
      }
    } catch (err) {
      if (version !== searchVersion || !form.isConnected) return;
      results.replaceChildren();
      error.textContent = err.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  };
  start.onclick = async () => {
    starting = true;
    renderStartButton();
    error.hidden = true;
    try {
      await startRegistration(event);
      toast("Tournament started.");
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    } finally {
      starting = false;
      renderStartButton();
    }
  };
  return () => {
    stopPassCheckIn();
    stopRegistration();
    stopWaitlist?.();
    stop();
  };
}

function stadiumLabel(stadium) {
  return `Stadium ${stadium.number}${stadium.name ? ` · ${OFFICIAL_ROLES[stadium.role]} ${stadium.name}` : ""}`;
}

function openStadiumSettings(event, modal, mutate, toast) {
  const original = stadiums(event);
  const settings = original.map((stadium) => ({ ...stadium }));
  const form = document.createElement("form");
  form.className = "entry-form";
  form.innerHTML = `
    ${numberField("count", "Number of stadiums", settings.length, MAX_STADIUMS)}
    <div class="host-stadium-fields" data-officials></div>
    <p class="muted" role="alert" data-error hidden></p>
    <div class="form-actions"><button class="btn btn-primary">Save stadiums</button></div>`;

  const count = form.elements.count;
  const rows = form.querySelector("[data-officials]");
  function draw() {
    if (!count.validity.valid) return;
    const total = Number(count.value);
    while (rows.children.length > total) rows.lastElementChild.remove();
    for (let index = rows.children.length; index < total; index++) {
      const stadium = settings[index] ??= { name: "", role: "referee" };
      const row = document.createElement("fieldset");
      row.className = "host-fields";
      row.innerHTML = `
        <legend>Stadium ${index + 1}</legend>
        <label class="field"><span>Role</span><select>
          ${Object.entries(OFFICIAL_ROLES).map(([value, label]) => `
            <option value="${value}" ${stadium.role === value ? "selected" : ""}>${label}</option>`).join("")}
        </select></label>
        <label class="field"><span>Official name (optional)</span>
          <input maxlength="80" value="${esc(stadium.name)}">
        </label>`;
      row.querySelector("select").onchange = (e) => { stadium.role = e.target.value; };
      row.querySelector("input").oninput = (e) => { stadium.name = e.target.value; };
      rows.append(row);
    }
  }

  count.oninput = draw;
  draw();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = form.querySelector("button");
    const error = form.querySelector("[data-error]");
    const saved = settings.slice(0, Number(count.value)).map((stadium) => ({ ...stadium }));
    button.disabled = true;
    error.hidden = true;
    try {
      await mutate(event.id, (latest) => {
        if (JSON.stringify(stadiums(latest)) !== JSON.stringify(original)) {
          throw new Error("Stadium settings have changed. Reopen settings to edit the latest assignments.");
        }
        configureStadiums(latest, saved);
        if (latest.judges) {
          for (const number of Object.keys(latest.judges)) {
            if (Number(number) > latest.tables) delete latest.judges[number];
          }
        }
      }, { audit: { action: "stadiums-edited" } });
      if (form.isConnected && !form.closest("[hidden]")) modal.close();
      toast("Stadiums saved.");
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  };
  modal.open("Edit stadiums", form);
}

function sidesLabel(event, match) {
  return matchSides(match).map(({ label, player }) => `${label} side: ${esc(event.players[player])}`).join(" · ");
}

function standingsTable(event, title, phase) {
  const swiss = phase === "qualifying" && event.format.startsWith("swiss");
  return `<section class="panel"><h2>${title}</h2>
    <div class="table-wrap host-table-scroll" tabindex="0" role="region" aria-label="${title}"><table class="host-table${swiss ? " host-table--swiss" : ""}">
      <thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">W</th>
        <th scope="col">L</th><th scope="col">Byes</th>${swiss ? '<th scope="col">Opponent wins</th>' : ""}
        <th scope="col">Point diff.</th></tr></thead>
      <tbody>${standings(event, phase).map((row, index) => `<tr><td>${index + 1}</td>
        <th scope="row">${esc(event.players[row.id])}</th>
        <td>${row.wins}</td><td>${row.losses}</td><td>${row.byes}</td>${swiss ? `<td>${row.strength}</td>` : ""}
        <td>${row.scored - row.conceded}</td></tr>`).join("")}</tbody>
    </table></div>
    ${phase === "qualifying" ? `<p class="muted">Ranked by wins, ${swiss ? "opponent wins, " : ""}point difference, points scored, then seed order.</p>` : ""}
  </section>`;
}

function bracket(event, queued, selectedRound) {
  const rounds = new Map();
  for (const match of event.matches) {
    const key = `${match.phase}-${match.round}`;
    if (!rounds.has(key)) {
      const label = `${match.phase === "cut" ? "Top Cut" : match.lane} · Round ${match.round}`;
      rounds.set(key, { key, label, matches: [] });
    }
    rounds.get(key).matches.push(match);
  }
  const items = [...rounds.values()];
  const current = queued[0] ?? event.matches.at(-1);
  const currentKey = current && `${current.phase}-${current.round}`;
  const active = items.find(({ key }) => key === (selectedRound ?? currentKey)) ?? items[0];
  const title = event.format === "robin" ? "Schedule" : "Bracket";
  if (!active) return `<section class="panel"><h2>${title}</h2><p class="muted">No matches scheduled.</p></section>`;
  const queuedIds = new Set(queued.map(({ id }) => id));
  return `<section class="panel host-bracket">
    <div class="host-section-head"><h2>${title}</h2>
      <div class="host-round-controls">
        <button type="button" class="btn btn-ghost" data-round-step="-1" aria-label="Previous round">‹</button>
        <select aria-label="Bracket round" data-round-select data-current-round="${currentKey ?? ""}" data-follow-current="${selectedRound === undefined}">
          ${items.map(({ key, label }) => `<option value="${key}" ${key === active.key ? "selected" : ""}>
            ${esc(label)}${key === currentKey && queued.length ? " (current)" : ""}
          </option>`).join("")}
        </select>
        <button type="button" class="btn btn-ghost" data-round-step="1" aria-label="Next round">›</button>
      </div>
    </div>
    ${items.map(({ key, label, matches }) => `<section class="host-round" data-round="${key}" ${key === active.key ? "" : "hidden"}>
      <h3>${esc(label)}</h3>
      <ul>${matches.map((match) => bracketMatch(event, match, queuedIds)).join("")}</ul>
    </section>`).join("")}
  </section>`;
}

function bracketMatch(event, match, queuedIds) {
  if (match.b === null) {
    return `<li class="host-match"><div class="host-match-player"><strong>${esc(event.players[match.a])}</strong></div>
      <small class="muted">Bye</small></li>`;
  }
  const finished = match.winner !== null;
  const showSides = finished || match.table !== null;
  const scores = [match.scoreA, match.scoreB];
  const players = showSides ? matchSides(match) : [{ player: match.a }, { player: match.b }];
  const status = finished ? `${esc(event.players[match.winner])} wins${match.playedAtStadium ? ` · Stadium ${match.playedAtStadium}` : ""}`
    : match.table !== null ? `Stadium ${match.table}` : queuedIds.has(match.id) ? "Queued" : "Upcoming";
  return `<li class="host-match">
    ${players.map(({ label, player, scoreIndex }) => `
      <div class="host-match-player${player === match.winner ? " is-winner" : ""}">
        ${label ? `<span class="host-side" aria-label="${label} side">${label}</span>` : ""}
        <strong>${esc(event.players[player])}</strong>
        ${finished ? `<span class="host-match-points">${scores[scoreIndex]}</span>` : ""}
      </div>`).join("")}
    <small class="muted">${status}</small>
  </li>`;
}

function bindBracket(main) {
  const select = main.querySelector("[data-round-select]");
  if (!select) return;
  const rounds = main.querySelectorAll("[data-round]");
  const previous = main.querySelector('[data-round-step="-1"]');
  const next = main.querySelector('[data-round-step="1"]');
  function showRound() {
    for (const round of rounds) round.hidden = round.dataset.round !== select.value;
    previous.disabled = select.selectedIndex === 0;
    next.disabled = select.selectedIndex === select.options.length - 1;
  }
  select.onchange = () => {
    select.dataset.followCurrent = String(select.value === select.dataset.currentRound);
    showRound();
  };
  for (const [button, direction] of [[previous, -1], [next, 1]]) {
    button.onclick = () => {
      select.selectedIndex += direction;
      select.onchange();
      if (button.disabled) select.focus();
    };
  }
  showRound();
}

function matchCall(event, match, stadium) {
  return `${event.players[match.a]} and ${event.players[match.b]}, please report to Stadium ${stadium}.`;
}

function speakCall(message, toast) {
  const announcement = new SpeechSynthesisUtterance(message);
  announcement.lang = "en";
  announcement.onerror = () => toast("Voice unavailable. Match call: " + message, "warn");
  try {
    window.speechSynthesis.speak(announcement);
  } catch {
    toast("Voice unavailable. Match call: " + message, "warn");
  }
}

function openStreamSettings(owner, event, modal) {
  const language = currentLanguage();
  const t = (key, value) => localizedText(key, value, language);
  const form = document.createElement("form");
  form.lang = language;
  form.className = "entry-form";
  form.innerHTML = `
    <p class="muted">${t("streamSettingsDisclosure")}</p>
    <label class="field"><span>${t("streamSettingsStadium")}</span><select name="stadium">
      ${stadiums(event).map(({ number }) => `<option value="${number}">${t("streamSettingsStadiumNumber", number)}</option>`).join("")}
    </select></label>
    <label class="field"><span>${t("streamSettingsLanguage")}</span><select name="overlayLanguage">
      <option value="en" lang="en">English</option>
      <option value="fil" lang="fil">Filipino</option>
    </select></label>
    <label class="field" data-url-field hidden><span>${t("streamSettingsUrl")}</span><input readonly data-stream-url></label>
    <p class="muted" role="status"></p>
    <div class="form-actions">
      <button class="btn btn-primary" data-publish>${t("streamSettingsEnable")}</button>
      <button type="button" class="btn btn-ghost" data-copy hidden>${t("streamSettingsCopy")}</button>
      <a class="btn btn-ghost" data-preview target="_blank" rel="noopener noreferrer" hidden>${t("streamSettingsPreview")}</a>
      <button type="button" class="btn btn-ghost" data-replace-link hidden>${t("streamSettingsRotate")}</button>
      <button type="button" class="btn btn-ghost" data-disable hidden>${t("streamSettingsDisable")}</button>
    </div>`;
  const status = form.querySelector("[role=status]");
  status.tabIndex = -1;
  const link = form.querySelector("[data-stream-url]");
  const publish = form.querySelector("[data-publish]");
  const copy = form.querySelector("[data-copy]");
  const preview = form.querySelector("[data-preview]");
  const rotate = form.querySelector("[data-replace-link]");
  const disable = form.querySelector("[data-disable]");
  const overlayLanguage = form.elements.overlayLanguage;
  overlayLanguage.value = language;
  let current = event.streamOverlay;

  function updateLink() {
    const url = new URL("./overlay.html", location.href);
    if (overlayLanguage.value === "fil") url.searchParams.set("lang", "fil");
    url.hash = current?.token ?? "";
    link.value = current ? url.href : "";
    preview.hidden = !current;
    if (current) preview.href = url.href;
    else preview.removeAttribute("href");
  }

  function showSettings() {
    publish.textContent = current ? t("streamSettingsSave") : t("streamSettingsEnable");
    copy.hidden = disable.hidden = rotate.hidden = form.querySelector("[data-url-field]").hidden = !current;
    updateLink();
    if (current && current.stadium <= event.tables) form.elements.stadium.value = current.stadium;
  }

  async function save(turnOff, replaceLink = false) {
    if (publish.disabled) return;
    const stadium = replaceLink ? current.stadium : Number(form.elements.stadium.value);
    const expectedToken = current?.token;
    const candidate = turnOff || (expectedToken && !replaceLink) ? null : [...crypto.getRandomValues(new Uint8Array(16))]
      .map((byte) => byte.toString(16).padStart(2, "0")).join("");
    status.textContent = t("streamSettingsUpdating");
    if ([publish, disable, rotate].includes(document.activeElement)) status.focus();
    publish.disabled = disable.disabled = rotate.disabled = copy.disabled = true;
    try {
      if (auth.currentUser?.uid !== owner) throw new Error(t("streamSettingsSignIn"));
      const ref = doc(db, "users", owner, HOSTED_COLLECTION, event.id);
      current = await runTransaction(db, async (transaction) => {
        const latest = (await transaction.get(ref)).data();
        if (!latest || latest.draft) throw new Error(t("streamSettingsUnavailable"));
        const existing = latest.streamOverlay;
        if (existing?.token !== expectedToken) throw new Error(t("streamSettingsChanged"));
        if (turnOff || replaceLink) {
          transaction.delete(doc(db, "streamOverlays", existing.token));
          transaction.delete(doc(db, "streamOverlayOwners", existing.token));
          if (turnOff) {
            transaction.update(ref, { streamOverlay: null });
            return null;
          }
        }
        if (stadium > latest.tables) throw new Error(t("streamSettingsMissingStadium"));
        const token = candidate ?? expectedToken;
        if (!existing || replaceLink) transaction.set(doc(db, "streamOverlayOwners", token), { uid: owner });
        const settings = existing?.stadium === stadium ? { ...existing, token } : { token, stadium };
        transaction.set(doc(db, "streamOverlays", token), streamProjection(latest, stadium, settings.lastMatchId));
        transaction.update(ref, { streamOverlay: settings });
        return settings;
      });
      showSettings();
      status.textContent = replaceLink ? t("streamSettingsRotated") : current ? t("streamSettingsReady") : t("streamSettingsDisabled");
    } catch (error) {
      status.textContent = error.message || t("streamSettingsFailed");
    } finally {
      publish.disabled = disable.disabled = rotate.disabled = copy.disabled = false;
    }
  }

  overlayLanguage.onchange = updateLink;
  form.onsubmit = (e) => { e.preventDefault(); void save(false); };
  disable.onclick = () => save(true);
  rotate.onclick = () => {
    if (current && window.confirm(t("streamSettingsRotateConfirm"))) void save(false, true);
  };
  copy.onclick = async () => {
    const url = link.value;
    const isCurrent = () => copy.isConnected && !copy.hidden && link.value === url;
    try {
      await navigator.clipboard.writeText(url);
      if (isCurrent()) status.textContent = t("streamSettingsCopied");
    } catch {
      if (!isCurrent()) return;
      status.textContent = t("streamSettingsCopyManually");
      if (document.activeElement === copy) {
        link.focus();
        link.select();
      }
    }
  };
  showSettings();
  modal.open(t("streamSettingsTitle"), form);
}

function renderEvent(main, event, { back, editStadiums, editGuests, showStats, showAnalytics, showAudit, openChallonge, chat, entryFees, publishRecords, streamOverlay, score, assignJudge, setAutoDispatch, mutate, toast }) {
  const existing = main.querySelector("[data-host-event]");
  const round = existing?.dataset.hostEvent === event.id
    ? existing.querySelector('[data-round-select][data-follow-current="false"]')?.value
    : undefined;
  const queued = queue(event);
  const assigned = new Map(queued.filter((match) => match.table !== null).map((match) => [match.table, match]));
  const waiting = queued.filter((match) => match.table === null);
  const stations = stadiums(event);
  const free = stations.filter(({ number }) => !assigned.has(number));
  const canSpeak = Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);
  const firstMatch = queued[0];
  const final = firstMatch?.phase === "cut" && firstMatch.round === Math.log2(event.cut);
  const phase = final ? "Final" : event.phase === "cut" ? "Top Cut" : event.phase === "elimination" ? "Elimination" : "Qualifying";
  main.innerHTML = `
    <header class="host-event-head host-console-header">
      <div class="host-console-title">
        <button type="button" class="btn btn-ghost btn-sm" data-back>‹ All hosted tournaments</button>
        <h1>${esc(event.name)}</h1>
        <p class="muted">${FORMATS[event.format]} · ${phase}${firstMatch ? ` · First to ${matchTarget(event, firstMatch)} points` : ""}</p>
      </div>
      <dl class="host-console-summary" aria-label="Tournament status">
        <div><dt>Players</dt><dd>${event.players.length}</dd></div>
        <div><dt>Called</dt><dd>${assigned.size}</dd></div>
        <div><dt>Stadiums free</dt><dd>${free.length}</dd></div>
        <div><dt>Waiting</dt><dd>${waiting.length}</dd></div>
      </dl>
    </header>
    <nav class="host-console-nav" aria-label="Tournament sections">
      <button type="button" class="btn btn-ghost btn-sm" data-host-section="host-stadiums">Stadiums</button>
      <button type="button" class="btn btn-ghost btn-sm" data-host-section="host-queue">Queue</button>
      <button type="button" class="btn btn-ghost btn-sm" data-host-section="host-standings">Standings</button>
      <button type="button" class="btn btn-ghost btn-sm" data-host-section="host-bracket">${event.format === "robin" ? "Schedule" : "Bracket"}</button>
      <button type="button" class="btn btn-ghost btn-sm" data-host-section="host-details">Deck rules &amp; stats</button>
      <a class="btn btn-ghost btn-sm" href="?venue=${encodeURIComponent(event.id)}" target="_blank" rel="noopener" data-i18n="venueOpenDisplay" lang="${currentLanguage()}">${localizedText("venueOpenDisplay")}</a>
      <button type="button" class="btn btn-ghost btn-sm" data-stream-overlay data-i18n="streamSettingsTitle" lang="${currentLanguage()}">${localizedText("streamSettingsTitle")}</button>
      ${event.registrationCode ? '<button type="button" class="btn btn-ghost btn-sm" data-event-chat>Event chat</button>' : ""}
      ${event.registrationCode ? '<button type="button" class="btn btn-ghost btn-sm" data-entry-fees>Entry fees</button>' : ""}
    </nav>
    <div class="host-layout" data-host-event="${esc(event.id)}">
      ${event.champion == null ? "" : `<section class="panel"><h2>Champion</h2><p>${esc(event.players[event.champion])}</p>
        ${event.recordsPublishedAt ? `<p class="muted" data-i18n="hostRecordsShared" lang="${currentLanguage()}">${localizedText("hostRecordsShared")}</p>`
          : event.playerUids?.some(Boolean) ? `<button type="button" class="btn btn-ghost" data-publish-records data-i18n="hostRecordsShare" lang="${currentLanguage()}">${localizedText("hostRecordsShare")}</button>` : ""}
      </section>`}
      <div class="host-console-live">
      <section class="panel host-console-target" id="host-stadiums" tabindex="-1" aria-labelledby="host-stadiums-title">
        <div class="host-section-head"><h2 id="host-stadiums-title">Live stadium board</h2>
          <div class="head-actions host-queue-actions">
            ${event.champion === null ? `<label class="field field--check">
              <input type="checkbox" data-auto-dispatch ${event.autoDispatch ? "checked" : ""}>
              <span>Automatically call next matches</span></label>` : ""}
            <button type="button" class="btn btn-ghost" data-edit-stadiums>Edit stadiums</button>
          </div>
        </div>
        <div class="host-stadium-board">${stations.map((stadium) => {
          const match = assigned.get(stadium.number);
          const judge = event.judges?.[stadium.number];
          return `<article class="host-stadium-card${match ? " is-called" : ""}" aria-label="Stadium ${stadium.number}">
            <div class="host-section-head"><h3>Stadium ${stadium.number}</h3>
              <span class="chip${match ? " chip--accent" : ""}">${match ? "Called" : "Available"}</span>
            </div>
            ${judge ? `<p class="muted">Scoring judge: ${esc(judge.name)}</p>` : stadium.name ? `<p class="muted">${esc(OFFICIAL_ROLES[stadium.role])} ${esc(stadium.name)}</p>` : ""}
            ${match ? `<p><strong>${sidesLabel(event, match)}</strong></p>
              <p class="muted">${esc(match.lane)} · Round ${match.round}</p>
              <div class="head-actions host-queue-actions">
              ${canSpeak ? `<button type="button" class="btn btn-ghost" data-announce="${match.id}">Announce again</button>` : ""}
              <button type="button" class="btn btn-ghost" data-swap="${match.id}">Swap sides</button>
              <button type="button" class="btn btn-ghost" data-release="${match.id}">Return to queue</button>
              <button type="button" class="btn btn-primary" data-score="${match.id}">${judge ? "Review / score" : "Score match"}</button>
            </div>` : waiting.length ? `
              <button type="button" class="btn btn-primary" data-call-next="${stadium.number}"
                aria-label="Call next match to Stadium ${stadium.number}">Call next match</button>` : ""}
            ${event.champion === null ? `<button type="button" class="btn btn-ghost" data-assign-judge="${stadium.number}">
              ${judge ? "Change judge" : "Assign judge"}</button>` : ""}
          </article>`;
        }).join("")}</div>
      </section>
      <section class="panel host-console-target host-console-queue" id="host-queue" tabindex="-1" aria-labelledby="host-queue-title">
        <div class="host-section-head"><h2 id="host-queue-title">Up next</h2>
          ${canSpeak ? `<label class="field field--check"><input type="checkbox" data-voice-calls ${voiceCalls ? "checked" : ""}>
            <span>Voice calls on this device</span></label>` : ""}
        </div>
        ${waiting.length ? waiting.map((match) => `
          <div class="host-queue-row">
            <div><strong>${esc(event.players[match.a])} vs ${esc(event.players[match.b])}</strong>
            <p class="muted">${esc(match.lane)} · Round ${match.round}</p></div>
            ${free.length ? `<form class="head-actions host-call" data-assign="${match.id}">
              <label class="field"><span>Stadium</span><select name="stadium">
                ${free.map((stadium) => `<option value="${stadium.number}">${esc(stadiumLabel(stadium))}</option>`).join("")}
              </select></label>
              <label class="field"><span>B side</span><select name="bSide">
                ${[match.a, match.b].map((player, index) => `<option value="${index}" ${index === (match.bSide ?? 0) ? "selected" : ""}>${esc(event.players[player])}</option>`).join("")}
              </select></label>
              <button class="btn btn-ghost">Call match</button>
            </form>` : '<span class="muted">Waiting for a stadium</span>'}
          </div>`).join("") : '<p class="muted">No matches waiting to be called.</p>'}
      </section>
      </div>
      <div class="host-console-target host-layout" id="host-standings" tabindex="-1">
        ${standingsTable(event, event.champion === null ? "Live standings" : "Final standings", event.phase)}
        ${event.phase === "cut" ? standingsTable(event, "Qualifying standings", "qualifying") : ""}
      </div>
      <div class="host-console-target" id="host-bracket" tabindex="-1">${bracket(event, queued, round)}</div>
      <section class="panel host-console-target" id="host-details" tabindex="-1">
        <div class="host-section-head"><h2 data-i18n="hostDeckRulesTitle" lang="${currentLanguage()}">${localizedText("hostDeckRulesTitle")}</h2>
          <div class="head-actions host-queue-actions">
            ${event.deckRules && event.players.some((_, index) => !event.playerUids?.[index])
              ? `<button type="button" class="btn btn-ghost" data-guest-lineups data-i18n="guestLineupTitle" lang="${currentLanguage()}">${localizedText("guestLineupTitle")}</button>` : ""}
            <button type="button" class="btn btn-ghost" data-tournament-stats data-i18n="hostBeyStatsTitle" lang="${currentLanguage()}">${localizedText("hostBeyStatsTitle")}</button>
            <button type="button" class="btn btn-ghost" data-tournament-analytics data-i18n="analyticsTitle" lang="${currentLanguage()}">${localizedText("analyticsTitle")}</button>
            <button type="button" class="btn btn-ghost" data-audit-log data-i18n="auditTitle" lang="${currentLanguage()}">${localizedText("auditTitle")}</button>
            <button type="button" class="btn btn-ghost" data-challonge>Challonge handoff</button>
          </div>
        </div>
        <p class="muted" lang="${currentLanguage()}">${esc(deckRulesText(event.deckRules, currentLanguage()))}</p>
      </section>
    </div>`;
  bindBracket(main);
  for (const button of main.querySelectorAll("[data-host-section]")) {
    button.onclick = () => {
      const section = main.querySelector(`#${button.dataset.hostSection}`);
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: "start" });
    };
  }
  const guestButton = main.querySelector("[data-guest-lineups]");
  if (guestButton) guestButton.onclick = editGuests;
  main.querySelector("[data-tournament-stats]").onclick = showStats;
  main.querySelector("[data-tournament-analytics]").onclick = showAnalytics;
  main.querySelector("[data-audit-log]").onclick = showAudit;
  const challongeButton = main.querySelector("[data-challonge]");
  setLocalizedText(challongeButton, "challongeHandoff");
  challongeButton.onclick = openChallonge;
  const recordsButton = main.querySelector("[data-publish-records]");
  if (recordsButton) recordsButton.onclick = async () => {
    recordsButton.disabled = true;
    try { await publishRecords(); }
    catch (error) { toast(error.message === "Tournament unavailable." ? localizedText("hostRecordsShareUnavailable")
      : localizedText("hostRecordsShareFailed"), "warn"); }
    finally { recordsButton.disabled = false; }
  };
  main.querySelector("[data-stream-overlay]").onclick = streamOverlay;
  const chatButton = main.querySelector("[data-event-chat]");
  if (chatButton) {
    setLocalizedText(chatButton, "eventChat");
    chatButton.onclick = chat;
  }
  const paymentButton = main.querySelector("[data-entry-fees]");
  if (paymentButton) {
    setLocalizedText(paymentButton, "hostEntryFees");
    paymentButton.onclick = entryFees;
  }
  main.querySelector("[data-back]").onclick = back;
  main.querySelector("[data-edit-stadiums]").onclick = editStadiums;
  for (const button of main.querySelectorAll("[data-assign-judge]")) {
    button.onclick = () => assignJudge(Number(button.dataset.assignJudge));
  }
  const auto = main.querySelector("[data-auto-dispatch]");
  if (auto) auto.onchange = async () => {
    auto.disabled = true;
    try {
      await setAutoDispatch(auto.checked);
    } catch (error) {
      auto.checked = Boolean(event.autoDispatch);
      toast(error.message, "err");
    } finally {
      auto.disabled = false;
    }
  };
  const voiceToggle = main.querySelector("[data-voice-calls]");
  if (voiceToggle) voiceToggle.onchange = () => { voiceCalls = voiceToggle.checked; };
  for (const button of main.querySelectorAll("[data-announce]")) {
    const match = queued.find(({ id }) => id === Number(button.dataset.announce));
    button.onclick = () => speakCall(matchCall(event, match, match.table), toast);
  }
  async function runQueueAction(button, update, options, onSuccess) {
    button.disabled = true;
    try {
      await mutate(event.id, update, options);
      onSuccess?.();
    } catch (error) {
      toast(error.message, "err");
    } finally {
      button.disabled = false;
    }
  }
  function callMatch(button, match, stadium, bSide) {
    return runQueueAction(button, (latest) =>
      changeTable(latest, match.id, stadium, match.assignment, bSide), { manualCall: match.id }, () => {
        const message = matchCall(event, match, stadium);
        toast(message);
        if (canSpeak && voiceCalls) speakCall(message, toast);
      });
  }
  for (const button of main.querySelectorAll("[data-call-next]")) {
    button.onclick = () => callMatch(button, waiting[0], Number(button.dataset.callNext), waiting[0].bSide ?? 0);
  }
  for (const form of main.querySelectorAll("[data-assign]")) {
    form.onsubmit = (e) => {
      e.preventDefault();
      const match = waiting.find(({ id }) => id === Number(form.dataset.assign));
      callMatch(form.querySelector("button"), match, Number(form.elements.stadium.value), Number(form.elements.bSide.value));
    };
  }
  for (const button of main.querySelectorAll("[data-release]")) {
    const match = queued.find(({ id }) => id === Number(button.dataset.release));
    button.onclick = () => runQueueAction(button, (latest) => changeTable(latest, match.id, null, match.assignment),
      { audit: { action: "returned", match: match.id + 1, stadium: match.table } });
  }
  for (const button of main.querySelectorAll("[data-swap]")) {
    const match = queued.find(({ id }) => id === Number(button.dataset.swap));
    button.onclick = () => runQueueAction(button, (latest) => swapSides(latest, match.id, match.assignment),
      { audit: { action: "sides-swapped", match: match.id + 1, stadium: match.table } });
  }
  for (const button of main.querySelectorAll("[data-score]")) {
    button.onclick = () => score(queued.find(({ id }) => id === Number(button.dataset.score)));
  }
}

function openScorer(event, match, modal, lineups, { initialGames, submit, judgeMode = false }) {
  const body = document.createElement("div");
  const games = validScoreGames(event, initialGames, match, lineups)
    ? initialGames.map(({ side, finish, combos }) => ({ side, finish, combos: [...combos] })) : [];
  const chosen = [...(games.at(-1)?.combos ?? ["", ""])];
  const target = matchTarget(event, match);
  const sides = matchSides(match);
  const stadium = stadiums(event)[match.table - 1];
  function draw() {
    const scores = tally(event, games, match);
    const complete = Math.max(...scores) >= target;
    body.innerHTML = `
      ${initialGames ? `<p class="muted">${games.length ? "Review the judge’s submitted score before saving." : "The judge’s submission could not be loaded. Enter the result below."}</p>` : ""}
      <p class="muted">${esc(stadiumLabel(stadium))} · First to ${target} points</p>
      <div class="host-score">${sides.map(({ label, player, scoreIndex }) => `
        <section class="panel"><h3>${label} side: ${esc(event.players[player])} <span aria-live="polite">${scores[scoreIndex]}</span></h3>
          <label class="field"><span>Combo used for this game</span>
            ${lineups?.[scoreIndex === 0 ? "a" : "b"]?.length ? `<select data-combo-side="${scoreIndex}">
              <option value="">Choose a combo</option>
              ${lineups[scoreIndex === 0 ? "a" : "b"].map((combo) => `<option value="${esc(combo)}" ${chosen[scoreIndex] === combo ? "selected" : ""}>${esc(combo)}</option>`).join("")}
            </select>` : `<input data-combo-side="${scoreIndex}" maxlength="160" value="${esc(chosen[scoreIndex])}" placeholder="Blade · Ratchet · Bit">`}
          </label>
          <div class="host-score-buttons">${Object.entries(event.points).map(([finish, points]) => `
            <button type="button" class="btn btn-ghost" data-side="${scoreIndex}" data-finish="${finish}" ${complete ? "disabled" : ""}>
              ${FINISH_LABELS[finish]} +${points}
            </button>`).join("")}</div>
        </section>`).join("")}
      </div>
      <p class="muted" data-error hidden role="alert"></p>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-undo ${games.length ? "" : "disabled"}>Undo last finish</button>
        <button type="button" class="btn btn-primary" data-save ${complete ? "" : "disabled"}>${judgeMode ? "Submit to host" : "Save result"}</button>
      </div>`;
    const error = body.querySelector("[data-error]");
    const comboInputs = [...body.querySelectorAll("[data-combo-side]")];
    for (const button of body.querySelectorAll("[data-finish]")) {
      button.onclick = () => {
        for (const input of comboInputs) chosen[Number(input.dataset.comboSide)] = input.value.trim();
        if (chosen.some((combo) => !combo)) {
          error.textContent = "Enter or choose the combo used by each player.";
          error.hidden = false;
          comboInputs.find((input) => !input.value.trim())?.focus();
          return;
        }
        games.push({ side: Number(button.dataset.side), finish: button.dataset.finish, combos: [...chosen] });
        draw();
        const nextButton = body.querySelector(`[data-side="${button.dataset.side}"][data-finish="${button.dataset.finish}"]:enabled`);
        (nextButton ?? body.querySelector("[data-save]")).focus();
      };
    }
    body.querySelector("[data-undo]").onclick = () => {
      games.pop();
      draw();
      (body.querySelector("[data-undo]:enabled") ?? body.querySelector("[data-finish]")).focus();
    };
    body.querySelector("[data-save]").onclick = async () => {
      for (const button of body.querySelectorAll("button")) button.disabled = true;
      try {
        await submit(games);
        if (body.isConnected && !body.closest("[hidden]")) modal.close();
      } catch (err) {
        draw();
        const error = body.querySelector("[data-error]");
        error.textContent = err.message;
        error.hidden = false;
      }
    };
  }
  draw();
  modal.open("Score tournament match", body);
}

function deckRulesText(rules, locale = "en") {
  const t = (key, value) => localizedText(key, value, locale);
  if (!rules) return t("playerLineupFlexible");
  const allowed = rules.allowed.length
    ? t("playerLineupAllowedParts", rules.allowed.join(", "))
    : t("playerLineupAllParts");
  return [
    t("playerLineupBeyCount", rules.size),
    t(rules.repeats ? "playerLineupRepeatsAllowed" : "playerLineupRepeatsProhibited"),
    allowed,
    t("playerLineupSeparator"),
  ].join(" ");
}

function openGuestLineups(event, modal, mutate) {
  const form = document.createElement("form");
  form.className = "entry-form";
  form.lang = currentLanguage();
  const t = (key) => localizedText(key, undefined, form.lang);
  const guests = event.players.flatMap((name, index) => event.playerUids?.[index] ? [] : [{ name, index }]);
  const locked = (latest, index) => latest.phase === "cut" || latest.champion !== null ||
    (latest.phase === "elimination" && latest.matches.some((match) =>
      (match.a === index || match.b === index) && match.b !== null && (match.assignment > 0 || match.winner !== null)));
  form.innerHTML = `
    <label class="field"><span>${t("guestLineupPlayer")}</span><select name="player">
      ${guests.map(({ name, index }) => `<option value="${index}">${esc(name)}</option>`).join("")}
    </select></label>
    <label class="field"><span>${t("playerLineupCombos")}</span><textarea name="combos" rows="5" required></textarea></label>
    <p class="muted">${esc(deckRulesText(event.deckRules, form.lang))}</p>
    <p role="status" data-status></p>
    <div class="form-actions"><button class="btn btn-primary">${t("guestLineupSave")}</button></div>`;
  const { player, combos } = form.elements;
  const button = form.querySelector("button");
  const status = form.querySelector("[data-status]");
  const saved = { ...event.guestLineups };
  function show() {
    combos.value = (saved[player.value] ?? []).join("\n");
    combos.readOnly = locked(event, Number(player.value));
    button.disabled = combos.readOnly;
    status.textContent = combos.readOnly ? t("guestLineupLocked") : "";
  }
  player.onchange = show;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const index = Number(player.value);
    const lineup = combos.value.split("\n").map((value) => value.trim()).filter(Boolean);
    button.disabled = player.disabled = true;
    try {
      await mutate(event.id, (latest) => {
        if (locked(latest, index)) throw new Error(t("guestLineupLocked"));
        if (lineup.some((combo) => combo.length > 160)) throw new Error(t("guestLineupComboLength"));
        validateTournamentLineup(lineup, latest.deckRules, form.lang);
        latest.guestLineups = { ...latest.guestLineups, [index]: lineup };
      });
      saved[index] = lineup;
      status.textContent = t("guestLineupSaved");
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = player.disabled = false;
    }
  };
  show();
  modal.open(t("guestLineupTitle"), form);
}

function openChallongeHandoff(modal, owner, event) {
  if (!owner) return;
  const body = document.createElement("div");
  body.className = "entry-form";
  body.lang = currentLanguage();
  body.innerHTML = `
    <form class="entry-form">
      <label class="field"><span>${localizedText("challongeBracketUrl")}</span><input name="link" type="url" maxlength="250" autocomplete="off" placeholder="https://challonge.com/my-event"></label>
      <div class="form-actions">
        <button class="btn btn-primary">${localizedText("challongeSaveLink")}</button>
        <a class="btn btn-ghost" data-bracket target="_blank" rel="noopener noreferrer" hidden>${localizedText("challongeOpenBracket")}</a>
        <button type="button" class="btn btn-ghost" data-copy-bracket hidden>${localizedText("challongeCopyLink")}</button>
      </div>
      <p class="muted" role="status"></p>
    </form>
    <label class="field"><span>${localizedText("challongeBulkRoster")}</span><textarea rows="6" readonly></textarea></label>
    <p class="muted small" data-challonge-count hidden></p>
    <p class="muted" data-roster-status role="status">${localizedText("challongeLoadingRoster")}</p>
    <div class="form-actions"><button type="button" class="btn btn-ghost" data-copy-roster disabled>${localizedText("challongeCopyNames")}</button>
      <button type="button" class="btn btn-ghost" data-download-roster disabled>${localizedText("challongeDownloadNames")}</button></div>`;
  const form = body.querySelector("form");
  const field = form.elements.link;
  const link = body.querySelector("[data-bracket]");
  const copyBracket = body.querySelector("[data-copy-bracket]");
  const status = form.querySelector("[role=status]");
  const roster = body.querySelector("textarea");
  const rosterStatus = body.querySelector("[data-roster-status]");
  const copy = body.querySelector("[data-copy-roster]");
  const download = body.querySelector("[data-download-roster]");
  let saved = event.challongeUrl ?? null;
  function showLink() {
    try {
      link.href = challongeBracketLink(saved);
      link.hidden = copyBracket.hidden = false;
    } catch {
      link.removeAttribute("href");
      link.hidden = copyBracket.hidden = true;
    }
  }
  copyBracket.onclick = async () => {
    if (auth.currentUser?.uid !== owner) return;
    const url = link.href;
    const isCurrent = () => copyBracket.isConnected && !copyBracket.hidden &&
      auth.currentUser?.uid === owner && link.href === url;
    try {
      await navigator.clipboard.writeText(url);
      if (isCurrent()) status.textContent = localizedText("challongeLinkCopied");
    } catch {
      if (isCurrent()) status.textContent = localizedText("challongeLinkCopyFailed");
    }
  };
  field.value = saved ?? "";
  showLink();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    status.textContent = "";
    try {
      if (auth.currentUser?.uid !== owner) throw new Error(localizedText("challongeSignInAgain"));
      const value = field.value.trim() ? challongeBracketLink(field.value, localizedText) : null;
      const ref = doc(db, "users", owner, HOSTED_COLLECTION, event.id);
      await runTransaction(db, async (transaction) => {
        const current = (await transaction.get(ref)).data();
        if (!current) throw new Error(localizedText("challongeTournamentUnavailable"));
        if ((current.challongeUrl ?? null) !== saved) throw new Error(localizedText("challongeLinkChanged"));
        transaction.update(ref, { challongeUrl: value });
      });
      saved = value;
      field.value = saved ?? "";
      showLink();
      status.textContent = saved ? localizedText("challongeLinkSaved") : localizedText("challongeLinkRemoved");
    } catch (error) {
      status.textContent = error.message || localizedText("challongeSaveFailed");
    } finally { button.disabled = false; }
  };
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(roster.value);
      rosterStatus.textContent = localizedText("challongeNamesCopied");
    } catch {
      roster.focus();
      roster.select();
      rosterStatus.textContent = localizedText("challongeNamesSelected");
    }
  };
  download.onclick = () => {
    if (auth.currentUser?.uid !== owner || !roster.value) return;
    const url = URL.createObjectURL(new Blob([roster.value], { type: "text/plain;charset=utf-8" }));
    const file = document.createElement("a");
    file.href = url;
    file.download = "bbx-challonge-roster.txt";
    body.append(file);
    file.click();
    file.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  modal.open(localizedText("challongeHandoff"), body);
  const names = event.draft ? readRegistrationRoster(event.registrationCode)
    .then((rows) => registeredPlayerNames(event.names, rows)) : Promise.resolve(event.players);
  names.then((players) => {
    if (auth.currentUser?.uid !== owner) return;
    roster.value = challongeRosterText(players);
    const count = body.querySelector("[data-challonge-count]");
    if (roster.value) {
      const names = roster.value.split("\n").length;
      count.textContent = localizedText(names === 1 ? "challongeOneName" : "challongeNameCount", names);
      count.hidden = false;
    }
    copy.disabled = download.disabled = !roster.value;
    rosterStatus.textContent = roster.value
      ? localizedText("challongeBulkInstructions")
      : localizedText("challongeNoNames");
  }).catch(() => { rosterStatus.textContent = localizedText("challongeRosterFailed"); });
}

function openTournamentAnalytics(owner, event, modal) {
  if (!owner || auth.currentUser?.uid !== owner) return;
  const language = currentLanguage();
  const t = (key, value) => localizedText(key, value, language);
  const body = document.createElement("div");
  body.lang = language;
  body.className = "entry-form tournament-analytics";
  body.innerHTML = `
    <p role="status" tabindex="-1"></p>
    <div class="form-actions"><button type="button" class="btn btn-ghost" hidden>${t("analyticsRetry")}</button></div>`;
  const status = body.querySelector("[role=status]");
  const retry = body.querySelector("button");
  let active = true;
  modal.open(t("analyticsTitle"), body, () => { active = false; });
  const metric = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const time = (value) => Number.isFinite(value)
    ? esc(new Date(value).toLocaleString(language === "fil" ? "fil-PH" : undefined, { dateStyle: "medium", timeStyle: "short" })) : t("analyticsUnavailable");
  const durationText = (value) => {
    if (value == null) return t("analyticsUnavailable");
    const minutes = Math.floor(value / 60_000);
    return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m ${Math.floor(value / 1000) % 60}s`;
  };
  const logs = collection(db, "users", owner, HOSTED_COLLECTION, event.id, "gameLogs");
  function renderReport(snapshot) {
    const report = tournamentAnalytics(event, snapshot.docs.map((row) => row.data()));
    const { summary, stages, stadiums, started, completed, duration } = report;
    const trackedStadiumMatches = stadiums.reduce((total, [, matches]) => total + matches, 0);
    const games = summary.logged ? summary.games : "—";
    const average = summary.logged ? (summary.games / summary.logged).toFixed(1) : "—";
    body.innerHTML = `
      ${snapshot.metadata?.fromCache ? `<p class="muted" role="status">${t("analyticsCachedGameLogs")}</p>` : ""}
      <div class="form-actions"><button type="button" class="btn btn-ghost" data-analytics-export>${t("analyticsExport")}</button></div>
      <section class="panel">
        <h3>${t("analyticsSummary")}</h3>
        <dl class="tournament-metrics">
          ${metric(t("analyticsStarted"), time(started))}
          ${metric(t("analyticsFinished"), event.champion == null ? t("analyticsInProgress") : time(completed))}
          ${metric(t("analyticsDuration"), durationText(duration))}
          ${metric(t("analyticsPlayed"), `${summary.played} / ${summary.scheduled}`)}
          ${metric(t("analyticsByes"), summary.byes)}
          ${metric(t("analyticsScored"), summary.points)}
          ${metric(t("analyticsLogged"), games)}
          ${metric(t("analyticsAverage"), average)}
        </dl>
        <p class="muted">${t("analyticsCoverage", t("analyticsRatio").replace("{logged}", summary.logged).replace("{played}", summary.played))}</p>
      </section>
      <section class="panel">
        <h3>${t("analyticsFinishes")}</h3>
        <dl class="tournament-metrics">${Object.entries(FINISH_LABELS).map(([key, label]) =>
          metric(label, summary.logged ? summary.finishes[key] : "—")).join("")}</dl>
      </section>
      <section class="panel">
        <h3>${t("analyticsRounds")}</h3>
        <div class="table-wrap host-table-scroll" tabindex="0" role="region" aria-label="${t("analyticsRoundTotals")}">
          <table class="host-table"><thead><tr><th scope="col">${t("analyticsRound")}</th><th scope="col">${t("analyticsSchedule")}</th>
            <th scope="col">${t("analyticsByes")}</th><th scope="col">${t("analyticsRoundLogCoverage")}</th><th scope="col">${t("analyticsLogged")}</th><th scope="col">${t("analyticsPoints")}</th></tr></thead>
            <tbody>${stages.map((stage) => `<tr><th scope="row">${esc(stage.lane)} · Round ${stage.round}</th>
              <td>${stage.played} / ${stage.scheduled}</td><td>${stage.byes}</td><td>${stage.played ? `${stage.logged} / ${stage.played}` : "—"}</td><td>${stage.logged ? stage.games : "—"}</td><td>${stage.points}</td></tr>`).join("")}</tbody>
          </table>
        </div>
      </section>
      <section class="panel">
        <h3>${t("analyticsUsage")}</h3>
        <p class="muted">${t("analyticsStadiumCoverage", trackedStadiumMatches).replace("{played}", summary.played)}</p>
        ${stadiums.length ? `<dl class="tournament-metrics">${stadiums.map(([number, matches]) =>
          metric(`Stadium ${number}`, t(matches === 1 ? "analyticsMatch" : "analyticsMatches", matches))).join("")}</dl>`
          : '<p class="muted">${t("analyticsNoStadium")}</p>'}
      </section>`;
    body.querySelector("[data-analytics-export]").onclick = () => {
      if (!active || auth.currentUser?.uid !== owner) return;
      const blob = new Blob([tournamentAnalyticsCsv(report)], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "bbx-tournament-analytics.csv";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
  }

  async function load() {
    status.textContent = t("analyticsLoading");
    if (document.activeElement === retry) status.focus();
    retry.hidden = true;
    try {
      const snapshot = await getDocs(logs);
      if (!active || auth.currentUser?.uid !== owner) return;
      const restoreFocus = document.activeElement === status;
      renderReport(snapshot);
      if (restoreFocus) {
        const heading = body.querySelector("h3");
        heading.tabIndex = -1;
        heading.focus();
      }
    } catch {
      if (!active || auth.currentUser?.uid !== owner) return;
      status.textContent = t("analyticsFailed");
      retry.hidden = false;
    }
  }
  retry.onclick = load;
  void load();
}

function openTournamentStats(owner, event, modal) {
  const body = document.createElement("div");
  body.lang = currentLanguage();
  const t = (key, value) => localizedText(key, value, body.lang);
  modal.open(t("hostBeyStatsTitle"), body);
  const standardPhases = ["qualifying", "cut", "elimination"];
  const rows = new Map(event.players.map((_, id) => [id, { wins: 0, losses: 0, scored: 0, conceded: 0 }]));
  for (const phase of standardPhases) {
    if (phase === "cut" && !event.cutSeeds) continue;
    for (const row of standings(event, phase)) {
      const total = rows.get(row.id);
      for (const key of Object.keys(total)) total[key] += row[key];
    }
  }
  const record = ({ wins, losses }) => `${wins}–${losses}`;
  const recordedGames = ({ wins, losses }) => wins + losses;
  const winRate = (player) => recordedGames(player) ? player.wins / recordedGames(player) : -1;
  const formatWinRate = new Intl.NumberFormat(body.lang, { style: "percent", maximumFractionDigits: 1 });
  const gameWinRate = (player) => t("hostBeyStatsComboWinRate", formatWinRate.format(winRate(player)));
  const comboGames = (combo) => {
    const games = combo.wins + combo.losses;
    return games === 1 ? t("hostBeyStatsComboOneGame") : t("hostBeyStatsComboGames", games);
  };
  const finishes = (counts) => Object.entries(counts).map(([finish, stat]) =>
    `${FINISH_LABELS[finish]} ${record(stat)}`).join(" · ");
  let searchValue = "";
  let sortValue = "roster";
  let trackedOnly = false;
  function load(refreshButton) {
    const refreshStatus = body.querySelector("[data-stats-refresh-status]");
    if (refreshButton) {
      refreshButton.disabled = true;
      refreshStatus.textContent = t("hostBeyStatsLoading");
    } else {
      body.textContent = t("hostBeyStatsLoading");
    }
    getDocs(collection(db, "users", owner, HOSTED_COLLECTION, event.id, "gameLogs")).then((snapshot) => {
      const players = tournamentGameStats(event, snapshot.docs.map((row) => row.data()));
      const cached = snapshot.metadata?.fromCache;
      const trackedPlayers = players.filter((player) => player.combos.size > 0).length;
      const compareNames = new Intl.Collator(body.lang, { sensitivity: "base", numeric: true }).compare;
      body.innerHTML = `<label class="field"><span>${t("hostBeyStatsSearch")}</span><input type="search"></label>
        <label class="field"><span>${t("hostBeyStatsSort")}</span><select>
          <option value="roster">${t("hostBeyStatsRosterOrder")}</option>
          <option value="name">${t("hostBeyStatsNameOrder")}</option>
          <option value="wins">${t("hostBeyStatsWinsOrder")}</option>
            <option value="games">${t("hostBeyStatsGamesOrder")}</option>
            <option value="rate">${t("hostBeyStatsGameRateOrder")}</option>
        </select></label>
        <label class="field-check"><input type="checkbox" data-tracked-only> ${t("hostBeyStatsTrackedOnly")}</label>
        <button type="button" class="btn btn-ghost" data-stats-clear disabled>${t("hostBeyStatsClearFilters")}</button>
        <p class="muted">${t("hostBeyStatsGuide")}</p>
        <p class="muted">${t("hostBeyStatsCoverage", trackedPlayers).replace("{total}", players.length)}</p>
        ${cached ? `<p class="muted">${t("hostBeyStatsCached")}</p>
          <button type="button" class="btn btn-ghost" data-stats-refresh>${t("hostBeyStatsRefresh")}</button>
          <p class="muted" role="status" data-stats-refresh-status></p>` : ""}
        <div data-stats-list>
        ${players.map((player, i) => `
          <section class="panel" data-player-stats>
            <h3>${esc(player.name)}</h3>
            <p>${t("hostBeyStatsMatches")} ${record(rows.get(i))} · ${t("hostBeyStatsGames")} ${record(player)}${player.wins + player.losses > 0 ? ` (${gameWinRate(player)})` : ""} · ${t("hostBeyStatsPoints")} ${rows.get(i).scored}–${rows.get(i).conceded}</p>
            ${Object.keys(player.finishes).length ? `<p class="muted">${finishes(player.finishes)}</p>` : ""}
            ${player.combos.size ? `<ul aria-label="${t("hostBeyStatsRecords")}">${[...player.combos.values()]
                .sort((a, b) => (b.wins + b.losses) - (a.wins + a.losses) || compareNames(a.name, b.name))
                .map((combo) =>
              `<li><strong>${esc(combo.name)}</strong> · ${record(combo)} · ${comboGames(combo)} · ${gameWinRate(combo)} <small class="muted">${finishes(combo.finishes)}</small></li>`).join("")}</ul>`
              : `<p class="muted">${t(cached ? "hostBeyStatsEmptyCached" : "hostBeyStatsEmpty")}</p>`}
          </section>`).join("")}
        </div>
        <p class="muted" role="status" data-stats-count></p>`;
      const playerPanels = [...body.querySelectorAll("[data-player-stats]")];
      const normalizeStatsSearch = (value) => normalizeEventSearch(value).replace(/[·\s]+/g, " ").trim();
      const searchValues = players.map(({ name, combos }) =>
        [name, ...[...combos.values()].map((combo) => combo.name)].map(normalizeStatsSearch));
      const count = body.querySelector("[data-stats-count]");
      const search = body.querySelector('input[type="search"]');
      const tracked = body.querySelector("[data-tracked-only]");
      const clear = body.querySelector("[data-stats-clear]");
      search.value = searchValue;
      tracked.checked = trackedOnly;
      function filterPlayers() {
        trackedOnly = tracked.checked;
        searchValue = search.value;
        const terms = normalizeStatsSearch(search.value).split(" ").filter(Boolean);
        clear.disabled = !searchValue && !trackedOnly;
        let matches = 0;
        playerPanels.forEach((panel, i) => {
          const matchesSearch = terms.every((term) => searchValues[i].some((value) => value.includes(term)));
          panel.hidden = !matchesSearch || (trackedOnly && !players[i].combos.size);
          if (!panel.hidden) matches++;
        });
        count.textContent = matches
          ? t("hostBeyStatsResultCount", matches).replace("{total}", playerPanels.length)
          : t(trackedOnly ? "hostBeyStatsNoTrackedMatches" : "hostBeyStatsNoMatches");
      }
      search.oninput = filterPlayers;
      tracked.onchange = filterPlayers;
      clear.onclick = () => {
        search.value = "";
        tracked.checked = false;
        search.focus();
        filterPlayers();
      };
      filterPlayers();
      const sort = body.querySelector("select");
      const list = body.querySelector("[data-stats-list]");
      sort.value = sortValue;
      sort.onchange = () => {
        sortValue = sort.value;
        const indexes = players.map((_, index) => index);
        if (sort.value === "name") {
          indexes.sort((a, b) => compareNames(players[a].name, players[b].name));
        } else if (sort.value === "wins") {
          indexes.sort((a, b) => rows.get(b).wins - rows.get(a).wins || compareNames(players[a].name, players[b].name));
        } else if (sort.value === "games") {
          indexes.sort((a, b) => recordedGames(players[b]) - recordedGames(players[a])
            || compareNames(players[a].name, players[b].name));
        } else if (sort.value === "rate") {
          indexes.sort((a, b) => winRate(players[b]) - winRate(players[a])
            || recordedGames(players[b]) - recordedGames(players[a])
            || compareNames(players[a].name, players[b].name));
        }
        list.append(...indexes.map((index) => playerPanels[index]));
      };
      if (sortValue !== "roster") sort.onchange();
      if (cached) {
        const refresh = body.querySelector("[data-stats-refresh]");
        refresh.onclick = () => load(refresh);
      }
    }).catch(() => {
      if (refreshButton) {
        refreshStatus.textContent = t("hostBeyStatsRefreshFailed");
        refreshButton.disabled = false;
        return;
      }
      const status = document.createElement("p");
      status.setAttribute("role", "status");
      status.textContent = t("hostBeyStatsFailed");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn-ghost";
      retry.textContent = t("hostBeyStatsRetry");
      retry.onclick = () => load();
      body.replaceChildren(status, retry);
    });
  }
  load();
}

const judgeAssignmentRef = (judge, owner, event, stadium) =>
  doc(db, "judgeAssignments", judge, "stadiums", `${owner}_${event}_${stadium}`);

function judgeAssignments(event) {
  if (event.champion !== null) return new Map();
  const called = new Map(queue(event).filter(({ table }) => table !== null).map((match) => [match.table, match]));
  return new Map(stadiums(event).flatMap(({ number }) => {
    const judge = event.judges?.[number];
    const match = called.get(number);
    return judge ? [[number, { judge, match: match && { ...match } }]] : [];
  }));
}

async function syncJudgeAssignments(transaction, eventRef, owner, eventId, event, old, calledMatch, calledLineups) {
  const next = judgeAssignments(event);
  const updates = await Promise.all([...next].map(async ([stadium, { judge, match }]) => {
    const before = old.get(stadium);
    if (before?.judge.uid === judge.uid && before.match?.id === match?.id &&
        before.match?.assignment === match?.assignment) return null;
    const lineups = match && event.registrationCode
      ? (match.id === calledMatch ? calledLineups
        : (await transaction.get(doc(eventRef, "lineups", String(match.id)))).data()) : null;
    return { stadium, judge, match, lineups };
  }));
  for (const [stadium, { judge }] of old) {
    if (next.get(stadium)?.judge.uid !== judge.uid) {
      transaction.delete(judgeAssignmentRef(judge.uid, owner, eventId, stadium));
    }
  }
  for (const update of updates.filter(Boolean)) {
    const { judge, stadium, match, lineups } = update;
    transaction.set(judgeAssignmentRef(judge.uid, owner, eventId, stadium), {
      ownerUid: owner, eventId, eventName: event.name, stadium, stadiumKey: String(stadium),
      match: match ? { id: match.id, assignment: match.assignment, bSide: match.bSide ?? 0 } : null,
      players: match ? [event.players[match.a], event.players[match.b]] : [],
      points: event.points,
      target: match ? matchTarget(event, match) : event.target,
      lineups: lineups ?? null,
    });
  }
}

function openJudgeAssignment(event, stadium, modal, mutate, toast, getFriendCards) {
  const body = document.createElement("div");
  body.className = "entry-form";
  body.innerHTML = `
    <form class="entry-form">
      <label class="field"><span>Judge’s blader name</span>
        <input name="nameSearch" minlength="2" maxlength="80" required autocomplete="off">
      </label>
      <button class="btn btn-ghost">Search players</button>
    </form>
    <div data-results class="card-list"></div>
    <p data-status role="status"></p>
    ${event.judges?.[stadium] ? '<button type="button" class="btn btn-ghost" data-unassign>Remove judge</button>' : ""}`;
  const form = body.querySelector("form");
  const results = body.querySelector("[data-results]");
  const status = body.querySelector("[data-status]");
  async function save(judge) {
    for (const button of body.querySelectorAll("button")) button.disabled = true;
    try {
      await mutate(event.id, (latest) => {
        if (latest.champion !== null || !stadiums(latest).some(({ number }) => number === stadium)) {
          throw new Error("This stadium is unavailable.");
        }
        latest.judges = { ...latest.judges };
        if (judge) latest.judges[stadium] = judge;
        else delete latest.judges[stadium];
      }, { audit: { action: judge ? "judge-assigned" : "judge-removed", stadium } });
      if (body.isConnected && !body.closest("[hidden]")) modal.close();
      toast(judge ? "Judge assigned." : "Judge removed.");
    } catch (error) {
      status.textContent = error.message;
    } finally {
      for (const button of body.querySelectorAll("button")) button.disabled = false;
    }
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const search = form.querySelector("button");
    search.disabled = true;
    results.replaceChildren();
    status.textContent = "Searching…";
    try {
      const players = await findBladers(form.elements.nameSearch.value, getFriendCards());
      status.textContent = players.length ? "" : "No matching blader names.";
      for (const { uid, name, region } of players) {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "btn btn-ghost";
        option.textContent = [name, region, `Account …${uid.slice(-6)}`].filter(Boolean).join(" · ");
        option.onclick = () => save({ uid, name });
        results.append(option);
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      search.disabled = false;
    }
  };
  const remove = body.querySelector("[data-unassign]");
  if (remove) remove.onclick = () => save(null);
  modal.open(`Assign judge · Stadium ${stadium}`, body);
}

function openJudgeInbox(modal, toast) {
  const uid = auth.currentUser.uid;
  const body = document.createElement("div");
  body.className = "entry-form";
  modal.open("My judging assignments", body);
  async function load() {
    body.textContent = "Loading assignments…";
    try {
      const snapshot = await getDocs(collection(db, "judgeAssignments", uid, "stadiums"));
      body.innerHTML = `<button type="button" class="btn btn-ghost" data-refresh>Refresh assignments</button>
        ${snapshot.empty ? '<p class="muted">No stadiums assigned yet.</p>' : ""}
        <div class="card-list">${snapshot.docs.map((row, i) => {
          const entry = row.data();
          return `<article class="card"><div class="card-main"><h3>${esc(entry.eventName)} · Stadium ${entry.stadium}</h3>
            <p class="muted">${entry.match ? esc(entry.players.join(" vs ")) : "Waiting for a match"}</p></div>
            ${entry.match ? (entry.games ? '<span class="chip">Awaiting host review</span>'
              : `<button type="button" class="btn btn-primary" data-judge-score="${i}">Score match</button>`) : ""}
          </article>`;
        }).join("")}</div>`;
      body.querySelector("[data-refresh]").onclick = load;
      for (const button of body.querySelectorAll("[data-judge-score]")) {
        const row = snapshot.docs[Number(button.dataset.judgeScore)];
        button.onclick = () => {
          const entry = row.data();
          const match = { ...entry.match, a: 0, b: 1, table: entry.stadium };
          const scoring = { players: entry.players, points: entry.points, target: entry.target, tables: entry.stadium };
          openScorer(scoring, match, modal, entry.lineups, {
            judgeMode: true,
            async submit(games) {
              if (!validScoreGames(scoring, games, match, entry.lineups)) throw new Error("Check the scores and combos.");
              await runTransaction(db, async (transaction) => {
                const current = (await transaction.get(row.ref)).data();
                if (current?.match?.id !== match.id || current.match.assignment !== match.assignment || current.games) {
                  throw new Error("This match changed or already has a submission. Reopen judging assignments.");
                }
                transaction.update(row.ref, { games, submittedAt: serverTimestamp() });
              });
              toast("Score submitted for host review.");
            },
          });
        };
      }
    } catch (error) {
      body.textContent = error.message || "Could not load judging assignments.";
    }
  }
  void load();
}

function validScoreGames(event, games, match, lineups) {
  if (!Array.isArray(games) || !games.length || games.length > 197) return false;
  if (games.some((game) => !game || !Array.isArray(game.combos) || game.combos.length !== 2 ||
      game.combos.some((combo, i) => {
        const lineup = lineups?.[i === 0 ? "a" : "b"];
        return typeof combo !== "string" || !combo.trim() || combo.length > 160 ||
          (lineup?.length && !lineup.includes(combo));
      }))) return false;
  try {
    return Math.max(...tally(event, games, match)) >= matchTarget(event, match);
  } catch {
    return false;
  }
}
