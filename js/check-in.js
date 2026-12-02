import { currentLanguage, localizedText } from "./language.js";
import {
  changeCheckInStaff, checkInWithPass, findBladers, getMyCheckInPass, listMyCheckInAssignments,
  normalizeCheckInPass, staffCheckInWithPass, watchCheckInStaff,
} from "./tournament-registration.js";

const QR_PREFIX = "BBX-CHECK-IN:";

export function openPlayerCheckInPass(modal, code) {
  const body = document.createElement("div");
  body.className = "entry-form";
  body.lang = currentLanguage();
  body.innerHTML = `
    <p class="muted" data-status role="status">${localizedText("loadingCheckInPass")}</p>
    <img class="check-in-qr" data-qr alt="${localizedText("playerCheckInQr")}" hidden>
    <label class="field" hidden><span>${localizedText("playerCheckInCode")}</span><input data-pass readonly></label>`;
  const status = body.querySelector("[data-status]");
  modal.open(localizedText("tournamentCheckInPass"), body);
  getMyCheckInPass(code, localizedText).then(async ({ pass, checkedIn }) => {
    if (checkedIn) {
      status.textContent = localizedText("playerCheckedIn");
      return;
    }
    const field = body.querySelector("[data-pass]");
    field.value = pass;
    field.closest("label").hidden = false;
    field.onclick = () => field.select();
    status.textContent = localizedText("showCheckInPass");
    try {
      const { default: qrCode } = await import("./vendor/qrcode-generator.mjs");
      const qr = qrCode(0, "M");
      qr.addData(QR_PREFIX + pass, "Alphanumeric");
      qr.make();
      const image = body.querySelector("[data-qr]");
      image.src = qr.createDataURL(7, 28);
      image.hidden = false;
    } catch {
      status.textContent = localizedText("showCheckInCode");
    }
  }).catch((error) => {
    status.textContent = error.message || localizedText("checkInPassLoadFailed");
  });
}

export const passCheckInFields = `
  <div class="entry-form">
    <div class="form-actions"><button type="button" class="btn btn-ghost" data-camera>Scan QR pass</button></div>
    <video class="check-in-preview" aria-label="Check-in camera preview" muted playsinline hidden></video>
    <p class="muted" role="status"></p>
    <form class="entry-form">
      <label class="field"><span>Check-in code</span>
        <input name="pass" maxlength="16" required autocomplete="off" autocapitalize="characters" spellcheck="false">
      </label>
      <div class="form-actions"><button class="btn btn-primary">Check in</button></div>
    </form>
  </div>`;

export function mountPassCheckIn(tools, code, submitPass = checkInWithPass) {
  const form = tools.querySelector("form");
  const field = form.elements.pass;
  const submit = form.querySelector("button");
  const camera = tools.querySelector("[data-camera]");
  const video = tools.querySelector("video");
  const status = tools.querySelector("[role=status]");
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
    camera.textContent = "Scan QR pass";
  }

  async function checkIn(pass) {
    if (busy) return;
    stopScan();
    busy = true;
    submit.disabled = camera.disabled = true;
    status.textContent = "Checking pass…";
    try {
      const result = await submitPass(code, pass);
      status.textContent = result.alreadyCheckedIn
        ? `${result.name} is already checked in.`
        : `${result.name} checked in.`;
      field.value = "";
    } catch (error) {
      status.textContent = error.message || "Could not check in this player.";
    } finally {
      busy = false;
      submit.disabled = camera.disabled = false;
    }
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    void checkIn(field.value);
  };
  camera.onclick = async () => {
    if (scanning) {
      stopScan();
      status.textContent = "";
      return;
    }
    scanning = true;
    const current = ++session;
    camera.textContent = "Stop camera";
    status.textContent = "Starting camera…";
    try {
      if (!navigator.mediaDevices?.getUserMedia || !context) throw new Error();
      const { default: decode } = await import("./vendor/jsqr.mjs");
      if (current !== session) return;
      const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
      if (current !== session) {
        opened.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = opened;
      video.srcObject = stream;
      video.hidden = false;
      await video.play();
      if (current !== session) return;
      status.textContent = "Point the camera at the player’s QR pass.";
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
          stopScan();
          status.textContent = "Could not scan a pass. Enter the check-in code below.";
        }
      };
      scan();
    } catch {
      if (current !== session) return;
      stopScan();
      status.textContent = "Camera unavailable. Enter the check-in code below.";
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
  body.innerHTML = `
    <p class="muted">Staff can scan or enter a player’s pass while registration is open.</p>
    <div class="card-list" data-staff></div>
    <form class="entry-form">
      <label class="field"><span>Staff member’s blader name</span>
        <input name="nameSearch" minlength="2" maxlength="80" required autocomplete="off">
      </label>
      <div class="form-actions"><button class="btn btn-ghost">Find staff</button></div>
    </form>
    <div class="card-list" data-results></div>
    <p class="muted" role="status"></p>`;
  const staff = body.querySelector("[data-staff]");
  const results = body.querySelector("[data-results]");
  const status = body.querySelector("[role=status]");
  const form = body.querySelector("form");
  const search = form.querySelector("button");
  let active = true;
  const change = async (player, assign, button) => {
    button.disabled = true;
    try {
      await changeCheckInStaff(event, player.uid, assign ? player.name : null);
      status.textContent = assign ? "Staff assigned. They can open My check-in assignments." : "Staff access removed.";
    } catch (error) {
      status.textContent = error.message || "Could not update staff access.";
    } finally {
      button.disabled = false;
    }
  };
  function staffCard(player, assign) {
    const card = document.createElement("article");
    card.className = "card";
    const label = document.createElement("div");
    label.className = "card-main";
    label.textContent = [player.name, player.region, `Account …${player.uid.slice(-6)}`].filter(Boolean).join(" · ");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-ghost btn-sm";
    button.textContent = assign ? "Assign" : "Remove";
    button.setAttribute("aria-label", `${button.textContent} ${player.name}`);
    button.onclick = () => change(player, assign, button);
    card.append(label, button);
    return card;
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    search.disabled = true;
    results.textContent = "Searching…";
    try {
      const players = await findBladers(form.elements.nameSearch.value, getFriendCards());
      if (!active) return;
      results.replaceChildren(...players.map((player) => staffCard(player, true)));
      if (!players.length) results.textContent = "No matching blader names.";
    } catch (error) {
      results.textContent = error.message || "Could not find staff.";
    } finally {
      search.disabled = false;
    }
  };
  const stop = watchCheckInStaff(event.registrationCode, (players) => {
    staff.replaceChildren(...players.map((player) => staffCard(player, false)));
    if (!players.length) staff.textContent = "No check-in staff assigned.";
  }, () => { staff.textContent = "Could not load check-in staff."; });
  modal.open("Manage check-in staff", body, () => { active = false; stop(); });
}

export function openCheckInAssignments(modal) {
  const body = document.createElement("div");
  body.className = "entry-form";
  body.textContent = "Loading assignments…";
  modal.open("My check-in assignments", body);
  listMyCheckInAssignments().then((assignments) => {
    body.replaceChildren();
    if (!assignments.length) body.textContent = "No check-in assignments.";
    for (const { name, code } of assignments) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-ghost";
      button.textContent = name;
      button.onclick = () => {
        const desk = document.createElement("div");
        desk.innerHTML = passCheckInFields;
        const stop = mountPassCheckIn(desk, code, staffCheckInWithPass);
        modal.open(`Check in · ${name}`, desk, stop);
      };
      body.append(button);
    }
  }).catch(() => { body.textContent = "Could not load check-in assignments."; });
}
