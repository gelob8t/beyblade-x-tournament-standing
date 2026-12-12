import { normalizeEventSearch } from "./event-search.js";
import { publicEventCalendar, publicEventDate } from "./event-calendar.js";
import { currentLanguage, localizedText } from "./language.js";
import { FORMATS } from "./tournament.js";
import { getPublicEvent, listPublicEvents, removePublicEvent, savePublicEvent } from "./tournament-registration.js";

export function openPublicEvents(modal, onJoin) {
  const body = document.createElement("div");
  body.className = "entry-form";
  body.lang = currentLanguage();
  const dateLocale = body.lang === "fil" ? "fil-PH" : undefined;
  const eventDateFormat = new Intl.DateTimeFormat(dateLocale, {
    weekday: "short", year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
  });
  const weekdayFormat = new Intl.DateTimeFormat(dateLocale, { weekday: "long", timeZone: "UTC" });
  body.innerHTML = `
    <label class="field"><span>${localizedText("searchEvents")}</span><input type="search" data-search></label>
    <label class="field"><span>${localizedText("publicEventsFromDate")}</span><input type="date" data-from-date max="9999-12-31"></label>
    <div class="form-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-from-today>${localizedText("publicEventsFromToday")}</button>
      <button type="button" class="btn btn-ghost btn-sm" data-next-seven>${localizedText("publicEventsNextSeven")}</button>
    </div>
    <label class="field"><span>${localizedText("publicEventsThroughDate")}</span><input type="date" data-through-date max="9999-12-31"></label>
    <label class="field"><span>${localizedText("publicEventsFormat")}</span>
      <select data-format>
        <option value="">${localizedText("publicEventsAllFormats")}</option>
        ${Object.entries(FORMATS).map(([key, label]) => `<option value="${key}">${label}</option>`).join("")}
      </select>
    </label>
    <label class="field field--check"><input type="checkbox" data-hide-paused><span>${localizedText("publicEventsHidePaused")}</span></label>
    <div class="form-actions"><button type="button" class="btn btn-ghost btn-sm" data-clear-filters hidden>${localizedText("publicEventsClearFilters")}</button></div>
    <div class="form-actions"><button type="button" class="btn btn-ghost btn-sm" data-refresh-events>${localizedText("publicEventsRefresh")}</button></div>
    <p class="muted" role="status"></p>
    <p class="muted" role="status" data-cached-events hidden>${localizedText("publicEventsCached")}</p>
    <div class="card-list" data-events></div>
    <button type="button" class="btn btn-ghost" data-more>${localizedText("loadMoreEvents")}</button>`;
  const search = body.querySelector("[data-search]");
  const fromDateInput = body.querySelector("[data-from-date]");
  const throughDateInput = body.querySelector("[data-through-date]");
  const formatInput = body.querySelector("[data-format]");
  const hidePaused = body.querySelector("[data-hide-paused]");
  const fromToday = body.querySelector("[data-from-today]");
  const nextSeven = body.querySelector("[data-next-seven]");
  const clearFilters = body.querySelector("[data-clear-filters]");
  const status = body.querySelector("[role=status]");
  const cacheNote = body.querySelector("[data-cached-events]");
  const list = body.querySelector("[data-events]");
  const more = body.querySelector("[data-more]");
  const refresh = body.querySelector("[data-refresh-events]");
  const events = new Map();
  let next;
  let fromDate = "";
  let throughDate = "";
  let queryVersion = 0;
  let loading = false;
  let loadError = false;
  let active = true;

  function draw() {
    const terms = normalizeEventSearch(search.value).match(/\S+/g) ?? [];
    const selectedFormat = formatInput.value;
    clearFilters.hidden = !(search.value || selectedFormat || fromDateInput.value || throughDateInput.value || hidePaused.checked);
    const matchesSearch = ({ name, venue, format, date }) => {
      if (!terms.length) return true;
      const day = publicEventDate(date);
      const formattedDate = day ? eventDateFormat.format(day) : "";
      const weekday = day ? weekdayFormat.format(day) : "";
      const searchable = normalizeEventSearch(`${name} ${venue} ${FORMATS[format]} ${formattedDate} ${weekday} ${date ?? ""}`);
      return terms.every((term) => searchable.includes(term));
    };
    const matches = [...events.values()].filter((event) =>
      (!hidePaused.checked || (!event.signupPaused && event.ballotPhase !== "closed")) &&
      (!selectedFormat || selectedFormat === event.format) &&
      matchesSearch(event));
    list.replaceChildren(...matches.map(({ code, name, venue, format, date, signupPaused, ballotPhase }) => {
      const card = document.createElement("article");
      card.className = "card public-event-card";
      const text = document.createElement("div");
      text.className = "card-main";
      const heading = document.createElement("h3");
      heading.textContent = name;
      const details = document.createElement("p");
      details.className = "muted";
      const day = publicEventDate(date);
      const locationAndFormat = [venue, FORMATS[format]].filter(Boolean).join(" · ");
      if (day) {
        const time = document.createElement("time");
        time.dateTime = date;
        time.textContent = eventDateFormat.format(day);
        details.append(time);
      }
      if (locationAndFormat) details.append(day ? " · " + locationAndFormat : locationAndFormat);
      text.append(heading, details);
      card.append(text);
      if (venue?.trim()) {
        const mapUrl = new URL("https://www.google.com/maps/search/");
        mapUrl.searchParams.set("api", "1");
        mapUrl.searchParams.set("query", venue);
        const directions = document.createElement("a");
        directions.className = "btn btn-ghost btn-sm";
        directions.href = mapUrl.href;
        directions.target = "_blank";
        directions.rel = "noopener noreferrer";
        directions.textContent = localizedText("publicEventDirections");
        directions.setAttribute("aria-label", localizedText("publicEventDirectionsFor", name));
        card.append(directions);
      }
      const registrationLink = new URL(location.pathname, location.origin);
      registrationLink.searchParams.set("tournament", code);
      if (day) {
        const calendar = document.createElement("button");
        calendar.type = "button";
        calendar.className = "btn btn-ghost btn-sm";
        calendar.textContent = localizedText("downloadEventCalendar");
        calendar.setAttribute("aria-label", localizedText("downloadEventCalendarFor", name));
        calendar.onclick = async () => {
          const bytes = new TextEncoder().encode(registrationLink.href);
          const digest = await crypto.subtle.digest("SHA-256", bytes);
          const uid = Array.from(new Uint8Array(digest).slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
          const file = new Blob([publicEventCalendar({ name, venue, date, registrationLink }, new Date(), uid)], { type: "text/calendar;charset=utf-8" });
          const url = URL.createObjectURL(file);
          const link = document.createElement("a");
          link.href = url;
          link.download = "bbx-tournament.ics";
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
        };
        card.append(calendar);
      }
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "btn btn-ghost btn-sm";
      copy.textContent = localizedText("publicEventCopyLink");
      copy.setAttribute("aria-label", localizedText("publicEventCopyLinkFor", name));
      const copyStatus = document.createElement("p");
      copyStatus.className = "muted";
      copyStatus.setAttribute("role", "status");
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(registrationLink.href);
          copyStatus.textContent = localizedText("publicEventLinkCopied");
        } catch {
          copyStatus.textContent = localizedText("publicEventLinkCopyFailed");
          const field = document.createElement("input");
          field.type = "url";
          field.readOnly = true;
          field.value = registrationLink.href;
          field.setAttribute("aria-label", localizedText("publicEventRegistrationLink"));
          copyStatus.append(field);
          if (document.activeElement === copy) {
            field.focus();
            field.select();
          }
        }
      };
      card.append(copy, copyStatus);
      if (signupPaused || ballotPhase === "closed") {
        const paused = document.createElement("span");
        paused.className = "chip";
        paused.textContent = localizedText(ballotPhase === "closed" ? "eventBallotClosed" : "eventRegistrationPaused");
        card.append(paused);
        return card;
      }
      const join = document.createElement(onJoin ? "button" : "a");
      join.className = "btn btn-ghost btn-sm";
      join.textContent = localizedText(ballotPhase === "collecting"
        ? (onJoin ? "enterEventBallot" : "signInForBallot")
        : (onJoin ? "joinEvent" : "signInToJoinEvent"));
      join.setAttribute("aria-label", join.textContent + localizedText("eventActionContext") + name);
      if (onJoin) {
        join.type = "button";
        join.onclick = () => onJoin(code);
      } else {
        join.href = registrationLink.href;
      }
      card.append(join);
      return card;
    }));
    const reversedDates = fromDate && throughDate && fromDate > throughDate;
    status.textContent = reversedDates ? localizedText("publicEventsReversedDates")
      : loading ? localizedText("loadingEvents")
      : loadError ? localizedText(loadError === "refresh" && events.size ? "publicEventsRefreshFailed" : "eventsLoadFailed")
      : !events.size ? localizedText(throughDate ? "noPublicEventsInRange" : fromDate ? "noPublicEventsFromDate" : "noPublicEvents")
      : !matches.length ? localizedText(next ? "noEventsLoadedMatch" : "noEventsMatch")
      : localizedText(matches.length === 1 ? "publicEventsOneResult" : "publicEventsResultCount", matches.length);
    more.hidden = !loading && loadError !== "more" && !next;
    more.disabled = loading;
    refresh.disabled = loading || Boolean(reversedDates);
    more.textContent = localizedText(loadError === "more" ? "retryEvents" : "loadMoreEvents");
  }

  async function load(refreshing = false) {
    if (loading) return;
    const version = queryVersion;
    loading = true;
    loadError = false;
    draw();
    try {
      const page = await listPublicEvents(refreshing ? undefined : next, fromDate, throughDate);
      if (!active || version !== queryVersion) return;
      if (refreshing) {
        events.clear();
        cacheNote.hidden = true;
      }
      for (const event of page.events) events.set(event.code, event);
      next = page.next;
      if (page.fromCache) cacheNote.hidden = false;
    } catch {
      if (active && version === queryVersion) loadError = refreshing ? "refresh" : "more";
    } finally {
      if (active && version === queryVersion) {
        loading = false;
        draw();
      }
    }
  }
  search.oninput = draw;
  formatInput.onchange = hidePaused.onchange = draw;
  function setDateRange() {
    const start = fromDateInput.value;
    const end = throughDateInput.value;
    if ((start && !publicEventDate(start)) || (end && !publicEventDate(end))) return;
    if (start === fromDate && end === throughDate) return;
    fromDate = start;
    throughDate = end;
    restart();
  }
  function restart() {
    queryVersion++;
    events.clear();
    cacheNote.hidden = true;
    next = undefined;
    loading = loadError = false;
    if (fromDate > throughDate && throughDate) draw();
    else void load();
  }
  fromDateInput.onchange = throughDateInput.onchange = setDateRange;
  function localDateValue(date) {
    const year = String(date.getFullYear()).padStart(4, "0");
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  fromToday.onclick = () => {
    fromDateInput.value = localDateValue(new Date());
    setDateRange();
  };
  nextSeven.onclick = () => {
    const end = new Date();
    fromDateInput.value = localDateValue(end);
    end.setDate(end.getDate() + 6);
    throughDateInput.value = localDateValue(end);
    setDateRange();
  };
  clearFilters.onclick = () => {
    search.value = formatInput.value = fromDateInput.value = throughDateInput.value = "";
    hidePaused.checked = false;
    search.focus();
    if (fromDate || throughDate) setDateRange();
    else draw();
  };
  more.onclick = () => load();
  refresh.onclick = () => load(true);
  modal.open(localizedText("findEvents"), body, () => { active = false; });
  void load();
}

export function openPublicEventSettings(modal, event) {
  const language = currentLanguage();
  const t = (key) => localizedText(key, undefined, language);
  const form = document.createElement("form");
  form.lang = language;
  form.className = "entry-form";
  form.innerHTML = `
    <p class="muted">${t("listingDescription")}</p>
    <label class="field"><span>${t("listingDate")}</span><input name="date" type="date" max="9999-12-31" required></label>
    <label class="field"><span>${t("listingVenue")}</span><input name="venue" maxlength="120" required></label>
    <p class="muted" role="status">${t("listingLoading")}</p>
    <div class="form-actions">
      <button class="btn btn-primary" disabled>${t("listingPublish")}</button>
      <button type="button" class="btn btn-ghost" data-remove hidden>${t("listingRemove")}</button>
    </div>
    <p class="muted" data-link-note hidden>${t("listingLinkNote")}</p>`;
  const status = form.querySelector("[role=status]");
  const publish = form.querySelector("button");
  const remove = form.querySelector("[data-remove]");
  const note = form.querySelector("[data-link-note]");
  const fields = [form.elements.date, form.elements.venue];
  fields.forEach((field) => { field.disabled = true; });
  function showListing(listing) {
    publish.textContent = listing ? t("listingSave") : t("listingPublish");
    remove.hidden = note.hidden = !listing;
  }

  async function save(removeListing) {
    publish.disabled = remove.disabled = true;
    try {
      if (removeListing) {
        await removePublicEvent(event.registrationCode);
        showListing(false);
        status.textContent = t("listingRemoved");
      } else {
        await savePublicEvent(event, form.elements.date.value, form.elements.venue.value);
        showListing(true);
        status.textContent = t("listingListed");
      }
    } catch (error) {
      status.textContent = error.message === "Registration is closed." ? t("listingClosed")
        : error.message === "Enter a venue up to 120 characters." ? t("listingInvalidVenue")
        : t("listingUpdateFailed");
    } finally {
      publish.disabled = remove.disabled = false;
    }
  }
  form.onsubmit = (submit) => {
    submit.preventDefault();
    void save(false);
  };
  remove.onclick = () => save(true);
  modal.open(t("listingTitle"), form);
  getPublicEvent(event.registrationCode).then((listing) => {
    if (listing) {
      form.elements.date.value = listing.date;
      form.elements.venue.value = listing.venue;
    }
    showListing(listing);
    status.textContent = listing ? t("listingListed") : t("listingUnlisted");
    fields.forEach((field) => { field.disabled = false; });
    publish.disabled = false;
  }).catch(() => { status.textContent = t("listingLoadFailed"); });
}
