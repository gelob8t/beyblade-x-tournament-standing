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
  function draw(message) {
    const on = available && Notification.permission === "granted" && enabled(uid);
    button.disabled = !available || (!on && Notification.permission === "denied");
    button.textContent = on ? "Turn off match alerts" : "Turn on match alerts";
    status.textContent = message || (!available ? "Browser alerts are unavailable here."
      : Notification.permission === "denied" ? "Allow notifications in your browser’s site settings to use match alerts."
      : on ? "Match alerts are on for this browser. Keep the app open in a background tab."
      : "Get a browser alert while this app is open in a background tab.");
  }
  button.onclick = async () => {
    button.disabled = true;
    try {
      if (Notification.permission === "granted" && enabled(uid)) {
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
        draw("Alerts are unavailable until the app finishes setting up. Reload and try again.");
        return;
      }
      localStorage.setItem(settingKey(uid), "enabled");
      draw();
    } catch {
      draw("Could not update match alerts on this browser.");
    }
  };
  draw();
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
    if (canAlert()) registration.active.postMessage({ type: "match-call-alerts", alerts });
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
