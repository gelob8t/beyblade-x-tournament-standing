import { auth, collection, db, doc, getDocs, limit, orderBy, query, serverTimestamp, startAfter } from "./firebase.js";

const labels = {
  created: "Tournament created",
  started: "Tournament started",
  completed: "Final result saved · Tournament completed",
  called: "Match called",
  returned: "Match returned to the queue",
  "sides-swapped": "B and X sides swapped",
  "result-saved": "Match result saved",
  "stadiums-edited": "Stadium settings changed",
  "judge-assigned": "Judge assigned",
  "judge-removed": "Judge removed",
  "auto-enabled": "Automatic match calls enabled",
  "auto-disabled": "Automatic match calls disabled",
};

const entriesRef = (owner, eventId) => collection(db, "tournamentAudit", owner, "events", eventId, "entries");

export function writeTournamentAudit(writer, owner, eventId, { action, match = null, stadium = null }) {
  writer.set(doc(entriesRef(owner, eventId)), { action, at: serverTimestamp(), match, stadium });
}

export function openTournamentAudit(modal, owner, eventId) {
  if (!owner || auth.currentUser?.uid !== owner) return;
  const body = document.createElement("div");
  body.className = "entry-form";
  body.innerHTML = `
    <p class="muted">Host activity recorded by the tournament console.</p>
    <label class="field" hidden><span>Filter loaded activity</span>
      <select>
        <option value="">All activity</option>
        ${Object.entries(labels).map(([action, label]) => `<option value="${action}">${label}</option>`).join("")}
      </select>
    </label>
    <div class="card-list" data-entries></div>
    <p class="muted" data-no-results role="status" hidden>No loaded activity matches this filter.</p>
    <p class="muted" data-load-status role="status"></p>
    <div class="form-actions"><button type="button" class="btn btn-ghost" hidden>Load older activity</button></div>`;
  const entries = body.querySelector("[data-entries]");
  const filter = body.querySelector("select");
  const noResults = body.querySelector("[data-no-results]");
  const status = body.querySelector("[data-load-status]");
  const more = body.querySelector("button");
  const pageSize = 25;
  const ref = entriesRef(owner, eventId);
  let cursor;
  let active = true;

  function applyFilter() {
    let hasMatch = false;
    for (const card of entries.children) {
      card.hidden = Boolean(filter.value) && card.dataset.action !== filter.value;
      if (!card.hidden) hasMatch = true;
    }
    noResults.hidden = !filter.value || hasMatch;
  }

  async function load() {
    more.disabled = true;
    status.textContent = "Loading tournament activity…";
    try {
      const page = await getDocs(query(ref, orderBy("at", "desc"), ...(cursor ? [startAfter(cursor)] : []), limit(pageSize)));
      if (!active || auth.currentUser?.uid !== owner) return;
      for (const item of page.docs) {
        const { action, match, stadium, at } = item.data();
        const card = document.createElement("article");
        card.className = "panel";
        card.dataset.action = action;
        const title = document.createElement("h3");
        title.textContent = labels[action] ?? "Tournament updated";
        const details = document.createElement("p");
        details.className = "muted";
        details.textContent = [
          at?.toDate?.().toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
          match == null ? "" : `Match ${match}`, stadium == null ? "" : `Stadium ${stadium}`,
        ].filter(Boolean).join(" · ");
        card.append(title, details);
        entries.append(card);
      }
      filter.closest("label").hidden = !entries.childElementCount;
      applyFilter();
      cursor = page.docs.at(-1) ?? cursor;
      status.textContent = entries.childElementCount ? "" : "No activity has been recorded for this tournament yet.";
      more.hidden = page.docs.length < pageSize;
      more.textContent = "Load older activity";
    } catch {
      if (!active || auth.currentUser?.uid !== owner) return;
      status.textContent = "Could not load tournament activity.";
      more.hidden = false;
      more.textContent = "Try again";
    } finally {
      more.disabled = false;
    }
  }

  filter.onchange = applyFilter;
  more.onclick = load;
  modal.open("Tournament audit log", body, () => { active = false; });
  void load();
}
