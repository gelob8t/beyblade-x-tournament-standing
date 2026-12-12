import { currentLanguage, localizedText } from "./language.js";
import { db, doc, onSnapshot } from "./firebase.js";
import { matchSides, matchTarget, queue, standings } from "./tournament.js";
import { HOSTED_COLLECTION } from "./tournament-registration.js";

const MAX_WAITING_MATCHES = 8;
const STAGES = new Map([
  ["qualifying", "venueQualifyingStage"],
  ["cut", "venueTopCut"],
  ["elimination", "venueEliminationStage"],
]);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

export function venueEventId(value) {
  return /^[A-Za-z0-9_-]{1,128}$/.test(value ?? "") ? value : "";
}

function matchDetails(event, match) {
  return `${localizedText("venueMatchNumber", match.id + 1)} · ${escapeHtml(match.lane)} · ${localizedText("venueRound", escapeHtml(match.round))} · ${localizedText("venueTarget", escapeHtml(matchTarget(event, match)))}`;
}

function renderMatches(event, waiting, showFullQueue) {
  if (event.champion != null) {
    return `<section class="panel venue-champion"><h2>${localizedText("venueChampion")}</h2>
      <p>${escapeHtml(event.players[event.champion])}</p></section>`;
  }
  const called = event.matches.filter((match) => match.table != null && match.winner === null)
    .sort((a, b) => a.table - b.table);
  const visibleWaiting = showFullQueue ? waiting : waiting.slice(0, MAX_WAITING_MATCHES);
  return `
    <div class="venue-columns">
      <section aria-labelledby="venue-called-title">
        <h2 id="venue-called-title">${localizedText("venueCalledCount", called.length)}</h2>
        ${called.length ? `<div class="venue-stadiums">${called.map((match) => `
          <article class="panel venue-stadium">
            <h3>${localizedText("venueStadium", escapeHtml(match.table))}</h3>
            ${matchSides(match).map(({ label, player }) => `
              <p class="venue-player"><span class="host-side">${localizedText("venueSide", escapeHtml(label))}</span> ${escapeHtml(event.players[player])}</p>`).join("")}
            <p class="muted">${matchDetails(event, match)}</p>
          </article>`).join("")}</div>` : `<p class="panel">${localizedText("venueNoneCalled")}</p>`}
      </section>
      <section aria-labelledby="venue-waiting-title">
        <h2 id="venue-waiting-title">${localizedText("venueWaitingCount", waiting.length)}</h2>
        ${waiting.length ? `<ol class="panel venue-waiting">${visibleWaiting.map((match) => `
          <li><strong>${escapeHtml(event.players[match.a])} ${localizedText("venueVersus")} ${escapeHtml(event.players[match.b])}</strong>
            <p class="muted">${matchDetails(event, match)}</p></li>`).join("")}</ol>`
          : `<p class="panel">${localizedText("venueNoneWaiting")}</p>`}
        ${waiting.length > visibleWaiting.length ? `<p class="muted">${localizedText("venueMoreWaiting", waiting.length - visibleWaiting.length)}</p>` : ""}
      </section>
    </div>`;
}

function renderStandings(event) {
  const title = event.champion != null ? localizedText("venueFinalStandings") : localizedText("venueLiveStandings");
  return `<section class="panel">
    <h2 id="venue-standings-title">${title}</h2>
    <div class="table-wrap host-table-scroll" tabindex="0" role="region" aria-labelledby="venue-standings-title">
      <table class="host-table venue-standings">
        <thead><tr><th scope="col">${localizedText("venueRank")}</th><th scope="col">${localizedText("venuePlayer")}</th><th scope="col">${localizedText("venueWon")}</th>
          <th scope="col">${localizedText("venueLost")}</th><th scope="col">${localizedText("venuePointsScored")}</th><th scope="col">${localizedText("venuePointsConceded")}</th>
          <th scope="col">${localizedText("venuePointDiff")}</th></tr></thead>
        <tbody>${standings(event, event.phase).map((row, i) => `<tr><td>${i + 1}</td>
          <th scope="row">${escapeHtml(event.players[row.id])}</th><td>${row.wins}</td><td>${row.losses}</td>
          <td>${row.scored}</td><td>${row.conceded}</td><td>${row.scored - row.conceded}</td></tr>`).join("")}</tbody>
      </table>
    </div>
  </section>`;
}

export function mountVenueDisplay(root, owner, eventId) {
  const previousTitle = document.title;
  const previousLanguage = root.lang;
  root.lang = currentLanguage();
  document.title = localizedText("venueDisplayTitle");
  const syncFormat = new Intl.DateTimeFormat(root.lang, { dateStyle: "medium", timeStyle: "short" });
  root.innerHTML = `
    <header class="venue-header">
      <div><p class="muted">${localizedText("venueDisplay")}</p><h1 data-event-title>Beyblade X Journey</h1>
        <p class="muted" data-stage hidden></p>
        <p class="muted" role="status">${localizedText("venueConnecting")}</p>
        <p class="muted small" data-last-sync hidden><time></time></p></div>
      <div class="head-actions">
        <button type="button" class="btn btn-ghost" data-standings aria-controls="venue-board" hidden>${localizedText("venueShowStandings")}</button>
        <button type="button" class="btn btn-ghost" data-full-queue aria-expanded="false" hidden>${localizedText("venueShowFullQueue")}</button>
        <button type="button" class="btn btn-ghost" data-fullscreen hidden>${localizedText("venueFullScreen")}</button>
        <button type="button" class="btn btn-ghost" data-venue-retry hidden>${localizedText("venueReconnect")}</button>
        <a class="btn btn-ghost" data-exit>${localizedText("venueExit")}</a>
      </div>
    </header>
    <p class="muted" data-fullscreen-status role="status" hidden></p>
    <div id="venue-board" data-board></div>`;
  const title = root.querySelector("[data-event-title]");
  const stage = root.querySelector("[data-stage]");
  const status = root.querySelector("[role=status]");
  status.tabIndex = -1;
  const retry = root.querySelector("[data-venue-retry]");
  const board = root.querySelector("[data-board]");
  const lastSync = root.querySelector("[data-last-sync]");
  const syncTime = lastSync.querySelector("time");
  const fullscreen = root.querySelector("[data-fullscreen]");
  const fullscreenStatus = root.querySelector("[data-fullscreen-status]");
  const exit = new URL(location.href);
  exit.search = "";
  exit.hash = "";
  root.querySelector("[data-exit]").href = exit.href;

  fullscreen.hidden = !document.fullscreenEnabled || !root.requestFullscreen;
  function updateFullscreen() {
    fullscreenStatus.hidden = true;
    fullscreen.textContent = document.fullscreenElement === root ? localizedText("venueExitFullScreen") : localizedText("venueFullScreen");
  }
  document.addEventListener("fullscreenchange", updateFullscreen);
  fullscreen.onclick = async () => {
    fullscreen.disabled = true;
    fullscreenStatus.hidden = true;
    try {
      if (document.fullscreenElement === root) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch {
      fullscreenStatus.textContent = localizedText("venueFullScreenFailed");
      fullscreenStatus.hidden = false;
    } finally {
      fullscreen.disabled = false;
    }
  };

  const toggle = root.querySelector("[data-standings]");
  const fullQueue = root.querySelector("[data-full-queue]");
  let showFullQueue = false;
  let confirmed;
  const viewKey = `bbx-venue-view:${owner}:${eventId}`;
  const queueKey = `bbx-venue-queue:${owner}:${eventId}`;
  let showStandings = false;
  try {
    showFullQueue = sessionStorage.getItem(queueKey) === "full";
    showStandings = sessionStorage.getItem(viewKey) === "standings";
  } catch {
    // The display still works when browser storage is unavailable.
  }
  const renderBoard = () => {
    toggle.textContent = localizedText(showStandings ? "venueShowMatchBoard" : "venueShowStandings");
    const waiting = confirmed.champion == null && !showStandings
      ? queue(confirmed).filter((match) => match.table == null) : [];
    fullQueue.hidden = waiting.length <= MAX_WAITING_MATCHES;
    fullQueue.setAttribute("aria-expanded", String(showFullQueue));
    fullQueue.textContent = localizedText(showFullQueue ? "venueShowFewerMatches" : "venueShowFullQueue");
    board.innerHTML = showStandings ? renderStandings(confirmed) : renderMatches(confirmed, waiting, showFullQueue);
  };
  fullQueue.onclick = () => {
    if (!confirmed) return;
    showFullQueue = !showFullQueue;
    try {
      if (showFullQueue) sessionStorage.setItem(queueKey, "full");
      else sessionStorage.removeItem(queueKey);
    } catch {
      // Apply the queue view even when browser storage is unavailable.
    }
    renderBoard();
  };
  toggle.onclick = () => {
    if (!confirmed) return;
    showStandings = !showStandings;
    try {
      if (showStandings) sessionStorage.setItem(viewKey, "standings");
      else sessionStorage.removeItem(viewKey);
    } catch {
      // Apply the view for this mount even if the preference cannot be saved.
    }
    renderBoard();
  };
  const unavailable = () => {
    confirmed = undefined;
    toggle.hidden = true;
    fullQueue.hidden = true;
    title.textContent = "Beyblade X Journey";
    stage.hidden = true;
    stage.textContent = "";
    board.replaceChildren();
    lastSync.hidden = true;
    syncTime.textContent = "";
    syncTime.removeAttribute("datetime");
    status.textContent = localizedText("venueUnavailable");
  };
  const event = doc(db, "users", owner, HOSTED_COLLECTION, eventId);
  let unsubscribe;
  function connect() {
    unsubscribe?.();
    status.textContent = localizedText("venueConnecting");
    if (document.activeElement === retry) status.focus();
    retry.hidden = true;
    unsubscribe = onSnapshot(event, { includeMetadataChanges: true }, (snapshot) => {
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
        status.textContent = confirmed ? localizedText("venueWaitingSync") : localizedText("venueWaitingConnection");
        return;
      }
      const data = snapshot.data();
      if (!data || data.draft || !Array.isArray(data.matches) || !Array.isArray(data.players)) {
        unavailable();
        return;
      }
      title.textContent = data.name || "Beyblade X Journey";
      const stageLabel = STAGES.get(data.phase);
      stage.hidden = !stageLabel || data.champion != null;
      stage.textContent = stage.hidden ? "" : localizedText(stageLabel);
      status.textContent = data.champion == null ? localizedText("venueLiveUpdates") : localizedText("venueComplete");
      const syncedAt = new Date();
      syncTime.dateTime = syncedAt.toISOString();
      syncTime.textContent = localizedText("venueLastSynced", syncFormat.format(syncedAt), root.lang);
      lastSync.hidden = false;
      confirmed = data;
      toggle.hidden = false;
      renderBoard();
    }, () => {
      unavailable();
      retry.hidden = false;
    });
  }
  retry.onclick = connect;
  connect();
  return () => {
    unsubscribe();
    document.removeEventListener("fullscreenchange", updateFullscreen);
    if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => {});
    document.title = previousTitle;
    root.lang = previousLanguage;
    root.replaceChildren();
  };
}
