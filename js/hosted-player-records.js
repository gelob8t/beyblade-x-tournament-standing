import { auth, db, collection, doc, getDocs, limit, orderBy, query, serverTimestamp, startAfter } from "./firebase.js";
import { FORMATS, hostedPlayerRecords } from "./tournament.js";

export function writeHostedPlayerRecords(transaction, owner, eventId, event) {
  if (event.recordsPublishedAt) return false;
  const players = hostedPlayerRecords(event);
  if (!players.length) return false;
  event.recordsPublishedAt = serverTimestamp();
  for (const { uid, ...record } of players) {
    transaction.set(doc(db, "hostedPlayerRecords", uid, "events", `${owner}_${eventId}`), {
      ...record, eventId, name: event.name, format: event.format, publishedAt: event.recordsPublishedAt,
    });
  }
  return true;
}

export function openHostedPlayerRecords(modal) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const body = document.createElement("div");
  body.className = "entry-form";
  body.innerHTML = `
    <p class="muted">Completed hosted tournaments linked to your account.</p>
    <section aria-label="Hosted record summary" hidden>
      <p class="muted small">Totals for the records shown</p>
      <div class="stat-grid">
        <div class="stat-card"><span class="stat-label">Tournaments</span><strong class="stat-value" data-total></strong></div>
        <div class="stat-card"><span class="stat-label">Titles won</span><strong class="stat-value" data-titles></strong></div>
        <div class="stat-card">
          <span class="stat-label">Match win rate</span><strong class="stat-value" data-rate></strong>
          <span class="stat-sub" data-match-record></span>
        </div>
      </div>
    </section>
    <div class="card-list" data-records></div>
    <p role="status" class="muted"></p>
    <div class="form-actions"><button type="button" class="btn btn-ghost">Load more records</button></div>`;
  const summary = body.querySelector("section");
  const totals = { tournaments: 0, titles: 0, wins: 0, losses: 0 };
  const rows = body.querySelector("[data-records]");
  const status = body.querySelector("[role=status]");
  const more = body.querySelector("button");
  const ref = collection(db, "hostedPlayerRecords", uid, "events");
  const pageSize = 20;
  let cursor;
  let active = true;

  async function load() {
    more.disabled = true;
    status.textContent = "Loading hosted tournament records…";
    try {
      const records = await getDocs(query(ref, orderBy("publishedAt", "desc"),
        ...(cursor ? [startAfter(cursor)] : []), limit(pageSize)));
      if (!active || auth.currentUser?.uid !== uid) return;
      for (const item of records.docs) {
        const { name, format, wins, losses, champion } = item.data();
        totals.tournaments++;
        totals.wins += wins;
        totals.losses += losses;
        if (champion) totals.titles++;
        const card = document.createElement("article");
        card.className = "card public-event-card";
        const content = document.createElement("div");
        content.className = "card-main";
        const title = document.createElement("h3");
        title.textContent = name;
        const details = document.createElement("p");
        details.className = "muted";
        details.textContent = `${FORMATS[format] ?? format} · ${wins} wins · ${losses} losses`;
        content.append(title, details);
        card.append(content);
        if (champion) {
          const badge = document.createElement("span");
          badge.className = "chip chip--accent";
          badge.textContent = "Champion";
          card.append(badge);
        }
        rows.append(card);
      }
      const played = totals.wins + totals.losses;
      summary.hidden = !totals.tournaments;
      summary.querySelector("[data-total]").textContent = totals.tournaments;
      summary.querySelector("[data-titles]").textContent = totals.titles;
      summary.querySelector("[data-rate]").textContent = played ? `${Math.round(100 * totals.wins / played)}%` : "—";
      summary.querySelector("[data-match-record]").textContent = `${totals.wins} wins · ${totals.losses} losses`;
      cursor = records.docs.at(-1) ?? cursor;
      status.textContent = rows.childElementCount ? "" : "You have no completed hosted tournament records yet.";
      more.hidden = records.docs.length < pageSize;
      more.textContent = "Load more records";
    } catch {
      if (!active || auth.currentUser?.uid !== uid) return;
      status.textContent = "Could not load your hosted tournament records.";
      more.hidden = false;
      more.textContent = "Try again";
    } finally {
      more.disabled = false;
    }
  }
  more.onclick = load;
  modal.open("Hosted tournament records", body, () => { active = false; });
  void load();
}
