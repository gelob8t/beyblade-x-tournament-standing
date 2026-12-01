import { checkInWithPass, getMyCheckInPass, normalizeCheckInPass } from "./tournament-registration.js";

const QR_PREFIX = "BBX-CHECK-IN:";

export function openPlayerCheckInPass(modal, code) {
  const body = document.createElement("div");
  body.className = "entry-form";
  body.innerHTML = `
    <p class="muted" data-status role="status">Loading your check-in pass…</p>
    <img class="check-in-qr" data-qr alt="Your tournament check-in QR code" hidden>
    <label class="field" hidden><span>Check-in code</span><input data-pass readonly></label>`;
  const status = body.querySelector("[data-status]");
  modal.open("Tournament check-in pass", body);
  getMyCheckInPass(code).then(async ({ pass, checkedIn }) => {
    if (checkedIn) {
      status.textContent = "You’re checked in.";
      return;
    }
    const field = body.querySelector("[data-pass]");
    field.value = pass;
    field.closest("label").hidden = false;
    field.onclick = () => field.select();
    status.textContent = "Show this pass at the check-in desk.";
    try {
      const { default: qrCode } = await import("./vendor/qrcode-generator.mjs");
      const qr = qrCode(0, "M");
      qr.addData(QR_PREFIX + pass, "Alphanumeric");
      qr.make();
      const image = body.querySelector("[data-qr]");
      image.src = qr.createDataURL(7, 28);
      image.hidden = false;
    } catch {
      status.textContent = "Show the check-in code at the desk.";
    }
  }).catch((error) => {
    status.textContent = error.message || "Could not load your check-in pass.";
  });
}

export function mountHostPassCheckIn(tools, code) {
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
      const result = await checkInWithPass(code, pass);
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
