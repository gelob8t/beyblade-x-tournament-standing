import { db, doc, onSnapshot } from "./firebase.js";
import { matchSides, matchTarget, queue, standings } from "./tournament.js";
import { HOSTED_COLLECTION } from "./tournament-registration.js";

const MAX_WAITING_MATCHES = 8;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

export function venueEventId(value) {
  return /^[A-Za-z0-9_-]{1,128}$/.test(value ?? "") ? value : "";
}

function matchDetails(event, match) {
  return `${escapeHtml(match.lane)} · Round ${escapeHtml(match.round)} · First to ${escapeHtml(matchTarget(event, match))}`;
}

function renderMatches(event) {
  if (event.champion != null) {
    return `<section class="panel venue-champion"><h2>Champion</h2>
      <p>${escapeHtml(event.players[event.champion])}</p></section>`;
  }
  const called = event.matches.filter((match) => match.table != null && match.winner === null)
    .sort((a, b) => a.table - b.table);
  const waiting = queue(event).filter((match) => match.table == null);
  return `
    <div class="venue-columns">
      <section aria-labelledby="venue-called-title">
        <h2 id="venue-called-title">Called to play</h2>
        ${called.length ? `<div class="venue-stadiums">${called.map((match) => `
          <article class="panel venue-stadium">
            <h3>Stadium ${escapeHtml(match.table)}</h3>
            ${matchSides(match).map(({ label, player }) => `
              <p class="venue-player"><span class="host-side">${label} side</span> ${escapeHtml(event.players[player])}</p>`).join("")}
            <p class="muted">${matchDetails(event, match)}</p>
          </article>`).join("")}</div>` : '<p class="panel">No matches are called to a stadium.</p>'}
      </section>
      <section aria-labelledby="venue-waiting-title">
        <h2 id="venue-waiting-title">Up next</h2>
        ${waiting.length ? `<ol class="panel venue-waiting">${waiting.slice(0, MAX_WAITING_MATCHES).map((match) => `
          <li><strong>${escapeHtml(event.players[match.a])} vs ${escapeHtml(event.players[match.b])}</strong>
            <p class="muted">${matchDetails(event, match)}</p></li>`).join("")}</ol>`
          : '<p class="panel">No matches are waiting.</p>'}
        ${waiting.length > MAX_WAITING_MATCHES ? `<p class="muted">${waiting.length - MAX_WAITING_MATCHES} more waiting</p>` : ""}
      </section>
    </div>`;
}

function renderStandings(event) {
  const title = event.champion != null ? "Final standings" : "Live standings";
  return `<section class="panel">
    <h2 id="venue-standings-title">${title}</h2>
    ${event.phase === "cut" ? '<p class="muted">Top Cut</p>' : ""}
    <div class="table-wrap host-table-scroll" tabindex="0" role="region" aria-labelledby="venue-standings-title">
      <table class="host-table venue-standings">
        <thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">W</th>
          <th scope="col">L</th><th scope="col">Point diff.</th></tr></thead>
        <tbody>${standings(event, event.phase).map((row, i) => `<tr><td>${i + 1}</td>
          <th scope="row">${escapeHtml(event.players[row.id])}</th><td>${row.wins}</td><td>${row.losses}</td>
          <td>${row.scored - row.conceded}</td></tr>`).join("")}</tbody>
      </table>
    </div>
  </section>`;
}

export function mountVenueDisplay(root, owner, eventId) {
  const previousTitle = document.title;
  document.title = "Venue display · Beyblade X Journey";
  root.innerHTML = `
    <header class="venue-header">
      <div><p class="muted">Venue display</p><h1 data-event-title>Beyblade X Journey</h1>
        <p class="muted" role="status">Connecting to the tournament…</p></div>
      <div class="head-actions">
        <button type="button" class="btn btn-ghost" data-standings aria-pressed="false" hidden>Show standings</button>
        <button type="button" class="btn btn-ghost" data-fullscreen hidden>Full screen</button>
        <a class="btn btn-ghost" data-exit>Exit display</a>
      </div>
    </header>
    <div data-board></div>`;
  const title = root.querySelector("[data-event-title]");
  const status = root.querySelector("[role=status]");
  const board = root.querySelector("[data-board]");
  const fullscreen = root.querySelector("[data-fullscreen]");
  const exit = new URL(location.href);
  exit.search = "";
  exit.hash = "";
  root.querySelector("[data-exit]").href = exit.href;

  fullscreen.hidden = !document.fullscreenEnabled || !root.requestFullscreen;
  function updateFullscreen() {
    fullscreen.textContent = document.fullscreenElement === root ? "Exit full screen" : "Full screen";
  }
  document.addEventListener("fullscreenchange", updateFullscreen);
  fullscreen.onclick = async () => {
    try {
      if (document.fullscreenElement === root) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch {
      fullscreen.hidden = true;
    }
  };

  const toggle = root.querySelector("[data-standings]");
  let confirmed;
  let showStandings = false;
  const renderBoard = () => {
    board.innerHTML = showStandings ? renderStandings(confirmed) : renderMatches(confirmed);
  };
  toggle.onclick = () => {
    if (!confirmed) return;
    showStandings = !showStandings;
    toggle.setAttribute("aria-pressed", String(showStandings));
    renderBoard();
  };
  const unavailable = () => {
    confirmed = undefined;
    toggle.hidden = true;
    title.textContent = "Beyblade X Journey";
    board.replaceChildren();
    status.textContent = "Tournament unavailable. Open the display from your hosted tournament.";
  };
  const event = doc(db, "users", owner, HOSTED_COLLECTION, eventId);
  const unsubscribe = onSnapshot(event, { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
      status.textContent = confirmed ? "Waiting for sync · Showing the last confirmed update." : "Waiting for a live connection…";
      return;
    }
    const data = snapshot.data();
    if (!data || data.draft || !Array.isArray(data.matches) || !Array.isArray(data.players)) {
      unavailable();
      return;
    }
    title.textContent = data.name || "Beyblade X Journey";
    status.textContent = data.champion == null ? "Live updates" : "Tournament complete";
    confirmed = data;
    toggle.hidden = false;
    renderBoard();
  }, unavailable);
  return () => {
    unsubscribe();
    document.removeEventListener("fullscreenchange", updateFullscreen);
    if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => {});
    document.title = previousTitle;
    root.replaceChildren();
  };
}
