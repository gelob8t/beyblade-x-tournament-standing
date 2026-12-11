import { auth, collection, db, doc, getDocs, limit, orderBy, query, serverTimestamp, startAfter } from "./firebase.js";
import { currentLanguage, localizedText } from "./language.js";

const labels = {
  created: "auditCreated",
  started: "auditStarted",
  completed: "auditCompleted",
  called: "auditCalled",
  returned: "auditReturned",
  "sides-swapped": "auditSidesSwapped",
  "result-saved": "auditResultSaved",
  "stadiums-edited": "auditStadiumsEdited",
  "judge-assigned": "auditJudgeAssigned",
  "judge-removed": "auditJudgeRemoved",
  "auto-enabled": "auditAutoEnabled",
  "auto-disabled": "auditAutoDisabled",
};

const entriesRef = (owner, eventId) => collection(db, "tournamentAudit", owner, "events", eventId, "entries");

export function writeTournamentAudit(writer, owner, eventId, { action, match = null, stadium = null }) {
  writer.set(doc(entriesRef(owner, eventId)), { action, at: serverTimestamp(), match, stadium });
}

export function openTournamentAudit(modal, owner, eventId) {
  if (!owner || auth.currentUser?.uid !== owner) return;
  const language = currentLanguage();
  const t = (key, value) => localizedText(key, value, language);
  const body = document.createElement("div");
  body.lang = language;
  body.className = "entry-form";
  body.innerHTML = `
    <p class="muted">${t("auditDescription")}</p>
    <div class="filter-bar" data-audit-filters hidden>
      <label class="field"><span>${t("auditFilter")}</span>
      <select>
        <option value="">${t("auditAll")}</option>
        ${Object.entries(labels).map(([action, label]) => `<option value="${action}">${t(label)}</option>`).join("")}
      </select>
      </label>
      <label class="field"><span>${t("auditMatchFilter")}</span>
        <input type="number" min="1" step="1" inputmode="numeric" name="match">
      </label>
      <label class="field"><span>${t("auditStadiumFilter")}</span>
        <input type="number" min="1" step="1" inputmode="numeric" name="stadium">
      </label>
      <label class="field"><span>${t("auditDayFilter")}</span><input type="date" name="day"></label>
    </div>
    <div class="form-actions"><button type="button" class="btn btn-ghost" data-clear-audit hidden>${t("auditClearFilters")}</button></div>
    <p class="muted" data-audit-result-count role="status" hidden></p>
    <div class="card-list" data-entries></div>
    <p class="muted" data-no-results role="status" hidden>${t("auditNoMatches")}</p>
    <p class="muted" data-load-status role="status"></p>
    <p class="muted" data-audit-cached role="status" hidden>${t("auditCached")}</p>
    <div class="form-actions">
      <button type="button" class="btn btn-ghost" data-older-audit hidden>${t("auditOlder")}</button>
      <button type="button" class="btn btn-ghost" data-refresh-audit>${t("auditRefresh")}</button>
    </div>`;
  const entries = body.querySelector("[data-entries]");
  const filter = body.querySelector("select");
  const matchFilter = body.querySelector("input[name=match]");
  const stadiumFilter = body.querySelector("input[name=stadium]");
  const dayFilter = body.querySelector("input[name=day]");
  const resultCount = body.querySelector("[data-audit-result-count]");
  const noResults = body.querySelector("[data-no-results]");
  const cached = body.querySelector("[data-audit-cached]");
  const status = body.querySelector("[data-load-status]");
  status.tabIndex = -1;
  const more = body.querySelector("[data-older-audit]");
  const refresh = body.querySelector("[data-refresh-audit]");
  const clear = body.querySelector("[data-clear-audit]");
  const pageSize = 25;
  const ref = entriesRef(owner, eventId);
  let cursor;
  let active = true;

  function applyFilter() {
    const match = matchFilter.valueAsNumber;
    const stadium = stadiumFilter.valueAsNumber;
    const matchingNumber = Number.isFinite(match);
    const matchingStadium = Number.isFinite(stadium);
    const day = dayFilter.value;
    let visible = 0;
    for (const card of entries.children) {
      card.hidden = (Boolean(filter.value) && card.dataset.action !== filter.value)
        || (matchingNumber && card.dataset.match !== String(match))
        || (matchingStadium && card.dataset.stadium !== String(stadium))
        || (Boolean(day) && card.dataset.day !== day);
      if (!card.hidden) visible++;
    }
    clear.hidden = !filter.value && !matchingNumber && !matchingStadium && !day;
    noResults.hidden = clear.hidden || visible > 0;
    resultCount.hidden = clear.hidden || visible === 0;
    resultCount.textContent = resultCount.hidden ? "" :
      t("auditFilteredCount", visible).replace("{total}", entries.childElementCount);
  }

  async function load(restart = false) {
    status.textContent = t("auditLoading");
    if (restart && document.activeElement === refresh) status.focus();
    more.disabled = refresh.disabled = true;
    try {
      const page = await getDocs(query(ref, orderBy("at", "desc"), ...(!restart && cursor ? [startAfter(cursor)] : []), limit(pageSize)));
      if (!active || auth.currentUser?.uid !== owner) return;
      const fromCache = Boolean(page.metadata?.fromCache);
      if (restart || fromCache) cached.hidden = !fromCache;
      if (restart) {
        entries.replaceChildren();
        cursor = undefined;
      }
      for (const item of page.docs) {
        const { action, match, stadium, at } = item.data();
        const card = document.createElement("article");
        card.className = "panel";
        card.dataset.action = action;
        if (match != null) card.dataset.match = match;
        if (stadium != null) card.dataset.stadium = stadium;
        const date = at?.toDate?.();
        if (date && Number.isFinite(date.getTime())) {
          const year = String(date.getFullYear()).padStart(4, "0");
          const month = String(date.getMonth() + 1).padStart(2, "0");
          const day = String(date.getDate()).padStart(2, "0");
          card.dataset.day = `${year}-${month}-${day}`;
        }
        const title = document.createElement("h3");
        title.textContent = t(Object.hasOwn(labels, action) ? labels[action] : "auditUpdated");
        const details = document.createElement("p");
        details.className = "muted";
        const matchDetails = [match == null ? "" : t("auditMatch", match),
          stadium == null ? "" : t("auditStadium", stadium)].filter(Boolean).join(" · ");
        if (date && Number.isFinite(date.getTime())) {
          const timestamp = document.createElement("time");
          timestamp.dateTime = date.toISOString();
          timestamp.textContent = date.toLocaleString(language === "fil" ? "fil-PH" : undefined,
            { dateStyle: "medium", timeStyle: "long" });
          details.append(timestamp);
        }
        if (matchDetails) details.append(details.childElementCount ? " · " + matchDetails : matchDetails);
        card.append(title, details);
        entries.append(card);
      }
      filter.closest("[data-audit-filters]").hidden = !entries.childElementCount;
      applyFilter();
      cursor = page.docs.at(-1) ?? cursor;
      status.textContent = fromCache ? t("auditCachedLoad")
        : entries.childElementCount ? (restart ? t("auditRefreshed") : "") : t("auditEmpty");
      more.hidden = page.docs.length < pageSize;
      more.textContent = t("auditOlder");
    } catch {
      if (!active || auth.currentUser?.uid !== owner) return;
      status.textContent = t("auditLoadFailed");
      if (!restart) {
        more.hidden = false;
        more.textContent = t("auditRetry");
      }
    } finally {
      more.disabled = refresh.disabled = false;
    }
  }

  filter.onchange = dayFilter.onchange = applyFilter;
  matchFilter.oninput = stadiumFilter.oninput = applyFilter;
  clear.onclick = () => {
    filter.value = matchFilter.value = stadiumFilter.value = dayFilter.value = "";
    filter.focus();
    applyFilter();
  };
  more.onclick = () => load();
  refresh.onclick = () => load(true);
  modal.open(t("auditTitle"), body, () => { active = false; });
  void load();
}
