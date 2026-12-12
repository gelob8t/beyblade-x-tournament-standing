import { normalizeEventSearch } from "./event-search.js";
import { auth } from "./firebase.js";
import { currentLanguage, localizeLabels, localizedText, setLocalizedText } from "./language.js";
import {
  changeCheckInStaff, checkInWithPass, findBladers, getMyCheckInPass, listMyCheckInAssignments,
  normalizeCheckInPass, staffCheckInWithPass, watchCheckInStaff,
} from "./tournament-registration.js";

const QR_PREFIX = "BBX-CHECK-IN:";

export function openPlayerCheckInPass(modal, code, eventName) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  let active = true;
  const isCurrent = () => active && auth.currentUser?.uid === uid;
  const body = document.createElement("div");
  body.className = "entry-form";
  body.lang = currentLanguage();
  body.innerHTML = `
    <p class="muted" data-status role="status">${localizedText("loadingCheckInPass")}</p>
    <time class="muted small" data-check-in-time hidden></time>
    <img class="check-in-qr" data-qr alt="${localizedText("playerCheckInQr")}" hidden>
    <label class="field" hidden><span>${localizedText("playerCheckInCode")}</span><input data-pass readonly></label>
    <div class="form-actions" data-copy-actions hidden>
      <button type="button" class="btn btn-ghost">${localizedText("copyCheckInCode")}</button>
    </div>
    <p class="muted" data-copy-status role="status" hidden></p>
    <div class="form-actions"><button type="button" class="btn btn-ghost" data-refresh-pass>${localizedText("playerCheckInRefresh")}</button></div>`;
  const status = body.querySelector("[data-status]");
  status.tabIndex = -1;
  const field = body.querySelector("[data-pass]");
  const image = body.querySelector("[data-qr]");
  const time = body.querySelector("[data-check-in-time]");
  const actions = body.querySelector("[data-copy-actions]");
  const copyStatus = body.querySelector("[data-copy-status]");
  const refresh = body.querySelector("[data-refresh-pass]");
  field.onclick = () => field.select();
  actions.querySelector("button").onclick = async () => {
    if (!isCurrent() || !field.value) return;
    try {
      await navigator.clipboard.writeText(field.value);
      if (!isCurrent()) return;
      copyStatus.textContent = localizedText("checkInCodeCopied");
    } catch {
      if (!isCurrent()) return;
      field.focus();
      field.select();
      copyStatus.textContent = localizedText("checkInCodeSelected");
    }
    copyStatus.hidden = false;
  };

  async function load() {
    if (!isCurrent()) return;
    status.textContent = localizedText("loadingCheckInPass");
    if (document.activeElement === refresh) status.focus();
    refresh.disabled = true;
    field.value = "";
    field.closest("label").hidden = image.hidden = actions.hidden = copyStatus.hidden = true;
    image.removeAttribute("src");
    time.hidden = true;
    time.removeAttribute("datetime");
    time.textContent = "";
    try {
      const { pass, checkedIn, checkedInAt } = await getMyCheckInPass(code, localizedText);
      if (!isCurrent()) return;
      if (checkedIn) {
        status.textContent = localizedText("playerCheckedIn");
        const date = checkedInAt?.toDate?.();
        if (date instanceof Date && Number.isFinite(date.getTime())) {
          time.dateTime = date.toISOString();
          time.textContent = localizedText("playerCheckedInTime", date.toLocaleString(
            body.lang === "fil" ? "fil-PH" : undefined, { dateStyle: "medium", timeStyle: "short" }));
          time.hidden = false;
        }
        return;
      }
      field.value = pass;
      field.closest("label").hidden = actions.hidden = false;
      status.textContent = localizedText("showCheckInPass");
      try {
        const { default: qrCode } = await import("./vendor/qrcode-generator.mjs");
        if (!isCurrent()) return;
        const qr = qrCode(0, "M");
        qr.addData(QR_PREFIX + pass, "Alphanumeric");
        qr.make();
        image.src = qr.createDataURL(7, 28);
        image.hidden = false;
      } catch {
        if (isCurrent()) status.textContent = localizedText("showCheckInCode");
      }
    } catch (error) {
      if (isCurrent()) status.textContent = error.message || localizedText("checkInPassLoadFailed");
    } finally {
      refresh.disabled = false;
    }
  }
  refresh.onclick = load;
  const title = eventName ? localizedText("eventCheckInPassTitle", eventName) : localizedText("tournamentCheckInPass");
  modal.open(title, body, () => { active = false; });
  void load();
}

export const passCheckInFields = `
  <div class="entry-form">
    <div class="form-actions"><button type="button" class="btn btn-ghost" data-camera data-i18n="scanCheckInPass">Scan QR pass</button></div>
    <video class="check-in-preview" aria-label="Check-in camera preview" muted playsinline hidden></video>
    <p class="muted" role="status"></p>
    <form class="entry-form">
      <label class="field"><span data-i18n="playerCheckInCode">Check-in code</span>
        <input name="pass" maxlength="128" required autocomplete="off" autocapitalize="characters" spellcheck="false">
      </label>
      <p class="muted small" data-i18n="checkInScannerPaste">Enter the check-in code or paste the text from a QR scanner.</p>
      <div class="form-actions"><button class="btn btn-primary" data-i18n="checkInSubmit">Check in</button></div>
    </form>
  </div>`;

export function mountPassCheckIn(tools, code, submitPass = checkInWithPass) {
  tools.lang = currentLanguage();
  localizeLabels(tools);
  const form = tools.querySelector("form");
  const field = form.elements.pass;
  const submit = form.querySelector("button");
  const camera = tools.querySelector("[data-camera]");
  const video = tools.querySelector("video");
  video.setAttribute("aria-label", localizedText("checkInCameraPreview"));
  const status = tools.querySelector("[role=status]");
  status.tabIndex = -1;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  let stream;
  let timer;
  let scanning = false;
  let session = 0;
  let busy = false;

  function stopScan() {
    session++;
    scanning = false;
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
    video.hidden = true;
    setLocalizedText(camera, "scanCheckInPass");
  }

  function showScanFallback(message) {
    stopScan();
    status.textContent = localizedText(message);
    if (document.activeElement === camera) field.focus();
  }

  async function checkIn(pass, returnToField = false) {
    if (busy) return;
    stopScan();
    busy = true;
    status.textContent = localizedText("checkInPassChecking");
    if (document.activeElement === camera) status.focus();
    field.readOnly = submit.disabled = camera.disabled = true;
    try {
      const result = await submitPass(code, pass, localizedText);
      status.textContent = localizedText(result.alreadyCheckedIn ? "staffAlreadyCheckedIn" : "staffCheckedIn", result.name);
      field.value = "";
    } catch (error) {
      status.textContent = error.message || localizedText("staffCheckInFailed");
    } finally {
      busy = false;
      field.readOnly = submit.disabled = camera.disabled = false;
      if (returnToField && field.getClientRects().length &&
          [field, submit, document.body].includes(document.activeElement)) {
        field.focus();
        field.select();
      }
      if (document.activeElement === status && camera.getClientRects().length) camera.focus();
    }
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    const value = field.value.trim().toUpperCase();
    void checkIn(value.startsWith(QR_PREFIX) ? value.slice(QR_PREFIX.length) : value, true);
  };
  camera.onclick = async () => {
    if (scanning) {
      stopScan();
      status.textContent = "";
      return;
    }
    scanning = true;
    const current = ++session;
    setLocalizedText(camera, "checkInCameraStop");
    status.textContent = localizedText("checkInCameraStarting");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !context) throw new Error();
      const { default: decode } = await import("./vendor/jsqr.mjs");
      if (current !== session) return;
      const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
      if (current !== session) {
        opened.getTracks().forEach((track) => track.stop());
        return;
      }
      const track = opened.getVideoTracks()[0];
      const cameraUnavailable = () => {
        if (current !== session) return;
        showScanFallback("checkInCameraUnavailable");
      };
      stream = opened;
      if (track?.readyState !== "live") {
        cameraUnavailable();
        return;
      }
      track.addEventListener("ended", cameraUnavailable, { once: true });
      video.srcObject = stream;
      video.hidden = false;
      await video.play();
      if (current !== session) return;
      status.textContent = localizedText("checkInPointCamera");
      const scan = () => {
        if (current !== session) return;
        try {
          if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
            const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
            const width = Math.round(video.videoWidth * scale);
            const height = Math.round(video.videoHeight * scale);
            if (canvas.width !== width || canvas.height !== height) {
              canvas.width = width;
              canvas.height = height;
            }
            context.drawImage(video, 0, 0, width, height);
            const { data } = context.getImageData(0, 0, width, height);
            const value = decode(data, width, height, { inversionAttempts: "dontInvert" })?.data;
            const pass = value?.startsWith(QR_PREFIX) && normalizeCheckInPass(value.slice(QR_PREFIX.length));
            if (pass) {
              field.value = pass;
              void checkIn(pass);
              return;
            }
          }
          timer = setTimeout(scan, 150);
        } catch {
          showScanFallback("checkInScanFailed");
        }
      };
      scan();
    } catch {
      if (current !== session) return;
      showScanFallback("checkInCameraUnavailable");
    }
  };
  tools.ontoggle = () => {
    if (!tools.open && scanning) {
      stopScan();
      status.textContent = "";
    }
  };
  const stopWhenHidden = () => {
    if (!document.hidden || !scanning) return;
    stopScan();
    status.textContent = "";
  };
  document.addEventListener("visibilitychange", stopWhenHidden);
  return () => {
    document.removeEventListener("visibilitychange", stopWhenHidden);
    stopScan();
  };
}

export function openCheckInStaff(modal, event, getFriendCards) {
  const body = document.createElement("div");
  body.className = "entry-form";
  body.lang = currentLanguage();
  body.innerHTML = `
    <p class="muted">${localizedText("checkInStaffScope")}</p>
    <p class="muted" data-staff-count role="status" tabindex="-1"></p>
    <div class="card-list" data-staff></div>
    <div class="form-actions" data-staff-retry hidden><button type="button" class="btn btn-ghost">${localizedText("checkInStaffRetry")}</button></div>
    <form class="entry-form">
      <label class="field"><span>${localizedText("checkInStaffName")}</span>
        <input name="nameSearch" minlength="2" maxlength="80" required autocomplete="off">
      </label>
      <div class="form-actions"><button class="btn btn-ghost">${localizedText("checkInStaffSearch")}</button></div>
    </form>
    <div class="card-list" data-results></div>
    <p class="muted" data-staff-action role="status"></p>`;
  const staff = body.querySelector("[data-staff]");
  const staffCount = body.querySelector("[data-staff-count]");
  const retryBox = body.querySelector("[data-staff-retry]");
  const retry = retryBox.querySelector("button");
  const results = body.querySelector("[data-results]");
  const status = body.querySelector("[data-staff-action]");
  const form = body.querySelector("form");
  const search = form.querySelector("button");
  let active = true;
  let assigned = new Set();
  let matches;
  function renderCandidates() {
    if (!matches) return;
    const candidates = matches.filter((player) => !assigned.has(player.uid));
    results.replaceChildren(...candidates.map((player) => staffCard(player, true)));
    if (!candidates.length) results.textContent = localizedText(matches.length ? "checkInStaffAllAssigned" : "checkInStaffNoMatches");
  }
  const change = async (player, assign, button) => {
    button.disabled = true;
    try {
      await changeCheckInStaff(event, player.uid, assign ? player.name : null);
      status.textContent = assign ? localizedText("checkInStaffAssigned") : localizedText("checkInStaffRemoved");
    } catch (error) {
      status.textContent = error.message || localizedText("checkInStaffUpdateFailed");
    } finally {
      button.disabled = false;
    }
  };
  function staffCard(player, assign) {
    const card = document.createElement("article");
    card.className = "card";
    const label = document.createElement("div");
    label.className = "card-main";
    label.textContent = [player.name, player.region, localizedText("checkInStaffAccount", player.uid.slice(-6))].filter(Boolean).join(" · ");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-ghost btn-sm";
    button.textContent = assign ? localizedText("checkInStaffAssign") : localizedText("checkInStaffRemove");
    button.setAttribute("aria-label", localizedText(assign ? "checkInStaffAssignPerson" : "checkInStaffRemovePerson", player.name));
    button.onclick = () => change(player, assign, button);
    card.append(label, button);
    return card;
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    search.disabled = true;
    matches = undefined;
    results.textContent = localizedText("checkInStaffSearching");
    try {
      const players = await findBladers(form.elements.nameSearch.value, getFriendCards());
      if (!active) return;
      matches = players;
      renderCandidates();
    } catch (error) {
      results.textContent = error.message || localizedText("checkInStaffSearchFailed");
    } finally {
      search.disabled = false;
    }
  };
  let stop;
  function connect() {
    stop?.();
    staffCount.textContent = localizedText("checkInStaffLoading");
    if (document.activeElement === retry) staffCount.focus();
    retryBox.hidden = true;
    stop = watchCheckInStaff(event.registrationCode, (players) => {
      assigned = new Set(players.map((player) => player.uid));
      staffCount.textContent = players.length
        ? localizedText(players.length === 1 ? "checkInStaffOneAssigned" : "checkInStaffCount", players.length, body.lang)
        : localizedText("checkInStaffEmpty");
      staff.replaceChildren(...players.map((player) => staffCard(player, false)));
      renderCandidates();
    }, () => {
      staff.replaceChildren();
      staffCount.textContent = localizedText("checkInStaffLoadFailed");
      retryBox.hidden = false;
    });
  }
  retry.onclick = connect;
  modal.open(localizedText("manageCheckInStaff"), body, () => { active = false; stop?.(); });
  connect();
}

export function openCheckInAssignments(modal) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  let active = true;
  const body = document.createElement("div");
  body.className = "entry-form";
  body.lang = currentLanguage();
  body.innerHTML = `
    <p class="muted" role="status"></p>
    <label class="field" data-assignment-search hidden>
      <span>${localizedText("checkInSearchAssignments")}</span><input type="search">
    </label>
    <p class="muted" data-assignment-no-results role="status" hidden>${localizedText("checkInNoMatchingAssignments")}</p>
    <div class="entry-form" data-assignments></div>
    <div class="form-actions"><button type="button" class="btn btn-ghost">${localizedText("checkInRefreshAssignments")}</button></div>`;
  const status = body.querySelector("[role=status]");
  const list = body.querySelector("[data-assignments]");
  const searchLabel = body.querySelector("[data-assignment-search]");
  const search = searchLabel.querySelector("input");
  const noResults = body.querySelector("[data-assignment-no-results]");
  function filterAssignments() {
    const term = normalizeEventSearch(search.value.trim());
    let found = false;
    for (const button of list.children) {
      button.hidden = !normalizeEventSearch(button.textContent).includes(term);
      if (!button.hidden) found = true;
    }
    noResults.hidden = searchLabel.hidden || found;
  }
  search.oninput = filterAssignments;
  const collator = new Intl.Collator(body.lang === "fil" ? "fil-PH" : undefined, { numeric: true, sensitivity: "base" });
  const refresh = body.querySelector("button");
  modal.open(localizedText("checkInAssignments"), body, () => { active = false; });
  const isCurrent = () => active && auth.currentUser?.uid === uid;
  async function load() {
    if (!isCurrent() || refresh.disabled) return;
    refresh.disabled = true;
    status.textContent = localizedText("checkInAssignmentsLoading");
    list.replaceChildren();
    search.disabled = true;
    noResults.hidden = true;
    try {
      const assignments = await listMyCheckInAssignments();
      if (!isCurrent()) return;
      searchLabel.hidden = !assignments.length;
      status.textContent = assignments.length ? "" : localizedText("checkInAssignmentsEmpty");
      assignments.sort((a, b) => collator.compare(a.name, b.name) || a.code.localeCompare(b.code));
      for (const { name, code } of assignments) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn btn-ghost";
        button.textContent = name;
        button.onclick = () => {
          if (!active || auth.currentUser?.uid !== uid) return;
          const desk = document.createElement("div");
          desk.className = "entry-form";
          desk.innerHTML = passCheckInFields;
          const back = document.createElement("button");
          back.type = "button";
          back.className = "btn btn-ghost";
          back.textContent = localizedText("checkInBackToAssignments");
          back.onclick = () => openCheckInAssignments(modal);
          desk.append(back);
          const stop = mountPassCheckIn(desk, code, staffCheckInWithPass);
          modal.open(localizedText("checkInDesk", name), desk, stop);
        };
        list.append(button);
      }
      filterAssignments();
    } catch {
      if (isCurrent()) {
        searchLabel.hidden = true;
        status.textContent = localizedText("checkInAssignmentsFailed");
      }
    } finally {
      refresh.disabled = search.disabled = false;
    }
  }
  refresh.onclick = load;
  void load();
}
