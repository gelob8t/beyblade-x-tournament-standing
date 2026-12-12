import { currentLanguage, setLocalizedText } from "./language.js";

const MAX_AGE = 5 * 60_000;
const settingKey = (uid) => `bbx.matchAlerts.${uid}`;

function supported() {
  return Boolean(globalThis.Notification?.requestPermission && navigator.serviceWorker && globalThis.crypto?.subtle);
}

function enabled(uid) {
  try { return localStorage.getItem(settingKey(uid)) === "enabled"; }
  catch { return false; }
}

export function bindMatchAlertControls(button, status, uid) {
  const available = supported();
  let permission;
  let updating = false;
  function draw(messageKey) {
    permission = globalThis.Notification?.permission;
    const on = enabled(uid);
    button.disabled = !on && (!available || permission === "denied");
    setLocalizedText(button, on ? "matchAlertsOff" : "matchAlertsOn");
    const statusKey = messageKey || (!available ? "matchAlertsUnavailable"
      : Notification.permission === "denied" ? "matchAlertsDenied"
      : on && permission === "granted" ? "matchAlertsEnabled" : "matchAlertsHint");
    setLocalizedText(status, statusKey);
  }
  button.onclick = async () => {
    updating = true;
    button.disabled = true;
    try {
      if (enabled(uid)) {
        localStorage.removeItem(settingKey(uid));
        draw();
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        draw();
        return;
      }
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active) {
        draw("matchAlertsSetup");
        return;
      }
      localStorage.setItem(settingKey(uid), "enabled");
      draw();
    } catch {
      draw("matchAlertsUpdateFailed");
    } finally {
      updating = false;
    }
  };
  draw();
  function refreshPermission() {
    if (!updating && permission !== globalThis.Notification?.permission) draw();
  }
  function refreshPreference(event) {
    if (!updating && (event.key === settingKey(uid) || event.key === null)) draw();
  }
  function refreshWhenVisible() {
    if (document.visibilityState === "visible") refreshPermission();
  }
  window.addEventListener("focus", refreshPermission);
  document.addEventListener("visibilitychange", refreshWhenVisible);
  window.addEventListener("storage", refreshPreference);
  return () => {
    window.removeEventListener("focus", refreshPermission);
    document.removeEventListener("visibilitychange", refreshWhenVisible);
    window.removeEventListener("storage", refreshPreference);
  };
}

export function watchBackgroundMatchAlerts(uid, isCurrentUser) {
  let previous;
  const canAlert = () => isCurrentUser() && document.visibilityState === "hidden"
    && supported() && Notification.permission === "granted" && enabled(uid);

  async function deliver(calls) {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration?.active) return;
    const alerts = await Promise.all(calls.map(async ([id, at]) => {
      const bytes = new TextEncoder().encode(JSON.stringify([uid, id, at]));
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const tag = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      return { tag, at };
    }));
    if (canAlert()) registration.active.postMessage({ type: "match-call-alerts", alerts, locale: currentLanguage() });
  }

  return (snapshot) => {
    if (snapshot.metadata.fromCache) return;
    const now = Date.now();
    const current = new Map(snapshot.docs.flatMap((row) => {
      const at = row.data().createdAt?.toMillis();
      return !row.metadata.hasPendingWrites && at ? [[row.id, at]] : [];
    }));
    // The first server snapshot establishes which calls were already present.
    const fresh = previous ? [...current].filter(([id, at]) =>
      at !== previous.get(id) && at <= now + 60_000 && now - at < MAX_AGE) : [];
    previous = current;
    if (fresh.length && canAlert()) void deliver(fresh).catch(() => {});
  };
}
