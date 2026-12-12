import { normalizeEventSearch } from "./event-search.js";
import { auth, db, collection, doc, getDocs, limit, orderBy, query, serverTimestamp, startAfter } from "./firebase.js";
import { currentLanguage, localizedText } from "./language.js";
import { FORMATS, hostedPlayerRecords } from "./tournament.js";

function matchWinRate(wins, losses) {
  const played = wins + losses;
  return played ? `${Math.round(100 * wins / played)}%` : "—";
}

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
  const language = currentLanguage();
  const dateFormat = new Intl.DateTimeFormat(language === "fil" ? "fil-PH" : undefined, { dateStyle: "medium" });
  const t = (key, value) => localizedText(key, value, language);
  const body = document.createElement("div");
  body.lang = language;
  body.className = "entry-form";
  body.innerHTML = `
    <p class="muted">${t("hostRecordsDescription")}</p>
    <section aria-label="${t("hostRecordsSummary")}" hidden>
      <p class="muted small">${t("hostRecordsTotals")}</p>
      <div class="stat-grid">
        <div class="stat-card"><span class="stat-label">${t("hostRecordsTournaments")}</span><strong class="stat-value" data-total></strong></div>
        <div class="stat-card"><span class="stat-label">${t("hostRecordsTitles")}</span><strong class="stat-value" data-titles></strong></div>
        <div class="stat-card">
          <span class="stat-label">${t("hostRecordsRate")}</span><strong class="stat-value" data-rate></strong>
          <span class="stat-sub" data-match-record></span>
        </div>
      </div>
    </section>
    <label class="field" data-record-search hidden>
      <span>${t("hostRecordsSearch")}</span><input type="search">
    </label>
    <label class="field" data-record-format hidden>
      <span>${t("publicEventsFormat")}</span><select>
        <option value="">${t("publicEventsAllFormats")}</option>
        ${Object.entries(FORMATS).map(([key, label]) => `<option value="${key}">${label}</option>`).join("")}
      </select>
    </label>
    <label class="field" data-record-from hidden>
      <span>${t("hostRecordsSharedFrom")}</span><input type="date" max="9999-12-31">
    </label>
    <label class="field" data-record-through hidden>
      <span>${t("hostRecordsSharedThrough")}</span><input type="date" max="9999-12-31">
    </label>
    <label class="field field--check" data-title-filter hidden>
      <input type="checkbox"><span>${t("hostRecordsTitlesOnly")}</span>
    </label>
    <div class="form-actions" data-clear-records hidden><button type="button" class="btn btn-ghost">${t("hostRecordsClearFilters")}</button></div>
    <p class="muted" role="status" data-records-cached hidden>${t("hostRecordsCached")}</p>
    <div class="card-list" data-records></div>
    <p class="muted" data-no-record-matches role="status" hidden></p>
    <p role="status" class="muted" data-record-status></p>
    <div class="form-actions">
      <button type="button" class="btn btn-ghost" data-more-records>${t("hostRecordsMore")}</button>
      <button type="button" class="btn btn-ghost" data-refresh-records>${t("hostRecordsRefresh")}</button>
    </div>`;
  const summary = body.querySelector("section");
  const totals = { tournaments: 0, titles: 0, wins: 0, losses: 0 };
  const cached = body.querySelector("[data-records-cached]");
  const rows = body.querySelector("[data-records]");
  const status = body.querySelector("[data-record-status]");
  const refresh = body.querySelector("[data-refresh-records]");
  status.tabIndex = -1;
  const more = body.querySelector("[data-more-records]");
  const ref = collection(db, "hostedPlayerRecords", uid, "events");
  const pageSize = 20;
  const filterLabel = body.querySelector("[data-title-filter]");
  const titlesOnly = filterLabel.querySelector("input");
  const searchLabel = body.querySelector("[data-record-search]");
  const search = searchLabel.querySelector("input");
  const formatLabel = body.querySelector("[data-record-format]");
  const formatFilter = formatLabel.querySelector("select");
  const sharedFromLabel = body.querySelector("[data-record-from]");
  const sharedFrom = sharedFromLabel.querySelector("input");
  const sharedThroughLabel = body.querySelector("[data-record-through]");
  const sharedThrough = sharedThroughLabel.querySelector("input");
  const clear = body.querySelector("[data-clear-records]");
  const noMatches = body.querySelector("[data-no-record-matches]");
  function filterRecords() {
    const name = normalizeEventSearch(search.value.trim());
    const format = formatFilter.value;
    const from = Date.parse(`${sharedFrom.value}T00:00:00`);
    const through = new Date(`${sharedThrough.value}T00:00:00`);
    const hasFrom = Number.isFinite(from);
    const hasThrough = Number.isFinite(through.getTime());
    const reversed = hasFrom && hasThrough && from > through.getTime();
    if (hasThrough) through.setDate(through.getDate() + 1);
    const filterDate = hasFrom || hasThrough;
    let visibleRecords = 0;
    for (const card of rows.children) {
      card.hidden = !card.dataset.eventName.includes(name)
        || (Boolean(format) && card.dataset.format !== format)
        || (hasFrom && !(Number(card.dataset.sharedAt) >= from))
        || (hasThrough && !(Number(card.dataset.sharedAt) < through.getTime()))
        || (titlesOnly.checked && card.dataset.champion !== "true");
      if (!card.hidden) visibleRecords++;
    }
    clear.hidden = !search.value && !format && !filterDate && !titlesOnly.checked;
    noMatches.hidden = !name && !format && !filterDate && !titlesOnly.checked;
    noMatches.textContent = noMatches.hidden ? "" : reversed ? t("hostRecordsReversedDates") : visibleRecords
      ? t(visibleRecords === 1 ? "hostRecordsOneMatch" : "hostRecordsMatchCount", visibleRecords)
      : t(name || format || filterDate ? "hostRecordsNoMatches" : "hostRecordsNoLoadedTitles");
  }
  sharedThrough.onchange = sharedFrom.onchange = formatFilter.onchange = titlesOnly.onchange = search.oninput = filterRecords;
  clear.querySelector("button").onclick = () => {
    search.value = formatFilter.value = sharedFrom.value = sharedThrough.value = "";
    titlesOnly.checked = false;
    search.focus();
    filterRecords();
  };
  let cursor;
  let active = true;

  async function load(restart = false) {
    status.textContent = t("hostRecordsLoading");
    if (restart && document.activeElement === refresh) status.focus();
    more.disabled = refresh.disabled = true;
    try {
      const records = await getDocs(query(ref, orderBy("publishedAt", "desc"),
        ...(!restart && cursor ? [startAfter(cursor)] : []), limit(pageSize)));
      if (!active || auth.currentUser?.uid !== uid) return;
      const fromCache = Boolean(records.metadata?.fromCache);
      if (restart) {
        rows.replaceChildren();
        cursor = undefined;
        totals.tournaments = totals.titles = totals.wins = totals.losses = 0;
      }
      if (restart || fromCache) cached.hidden = !fromCache;
      for (const item of records.docs) {
        const { name, format, wins, losses, champion, publishedAt } = item.data();
        totals.tournaments++;
        totals.wins += wins;
        totals.losses += losses;
        if (champion) totals.titles++;
        const card = document.createElement("article");
        card.className = "card public-event-card";
        if (champion) card.dataset.champion = "true";
        const content = document.createElement("div");
        content.className = "card-main";
        const title = document.createElement("h3");
        title.textContent = name;
        card.dataset.format = format;
        card.dataset.eventName = normalizeEventSearch(title.textContent);
        const details = document.createElement("p");
        details.className = "muted";
        details.textContent = `${FORMATS[format] ?? format} · ${t("hostRecordsWins", wins)} · ${t("hostRecordsLosses", losses)} · ${t("hostRecordsEventRate", matchWinRate(wins, losses))}`;
        content.append(title, details);
        const sharedAt = publishedAt?.toDate?.();
        if (sharedAt instanceof Date && Number.isFinite(sharedAt.getTime())) {
          const date = document.createElement("time");
          date.className = "muted small";
          card.dataset.sharedAt = sharedAt.getTime();
          date.dateTime = sharedAt.toISOString();
          date.textContent = t("hostRecordsSharedDate", dateFormat.format(sharedAt));
          content.append(date);
        }
        card.append(content);
        if (champion) {
          const badge = document.createElement("span");
          badge.className = "chip chip--accent";
          badge.textContent = t("hostRecordsChampion");
          card.append(badge);
        }
        rows.append(card);
      }
      filterLabel.hidden = searchLabel.hidden = formatLabel.hidden = sharedFromLabel.hidden = sharedThroughLabel.hidden = !rows.childElementCount;
      filterRecords();
      summary.hidden = !totals.tournaments;
      summary.querySelector("[data-total]").textContent = totals.tournaments;
      summary.querySelector("[data-titles]").textContent = totals.titles;
      summary.querySelector("[data-rate]").textContent = matchWinRate(totals.wins, totals.losses);
      summary.querySelector("[data-match-record]").textContent = `${t("hostRecordsWins", totals.wins)} · ${t("hostRecordsLosses", totals.losses)}`;
      cursor = records.docs.at(-1) ?? cursor;
      status.textContent = !rows.childElementCount ? t("hostRecordsEmpty")
        : restart && !fromCache ? t("hostRecordsRefreshed") : "";
      more.hidden = records.docs.length < pageSize;
      more.textContent = t("hostRecordsMore");
    } catch {
      if (!active || auth.currentUser?.uid !== uid) return;
      status.textContent = t("hostRecordsFailed");
      if (!restart) {
        more.hidden = false;
        more.textContent = t("hostRecordsRetry");
      }
    } finally {
      more.disabled = refresh.disabled = false;
    }
  }
  more.onclick = () => load();
  refresh.onclick = () => load(true);
  modal.open(t("hostRecordsTitle"), body, () => { active = false; });
  void load();
}
