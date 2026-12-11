// Service worker: cache the app shell so it opens offline. Firestore calls
// always go to the network (never cached). Bump CACHE on every deploy — the
// build step rewrites __BUILD__ with the git SHA.
const BUILD = "__BUILD__";
const CACHE = "bbx-" + BUILD;
// Part photos live in their own cache that survives deploys, so ~120 images
// aren't re-downloaded every time the app updates.
const PARTS_CACHE = "bbx-parts-v2"; // bump to drop cached photos after replacing them

const SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./js/app.js",
  "./js/language.js",
  "./js/firebase.js",
  "./js/firebase-config.js",
  "./js/store.js",
  "./js/stats.js",
  "./js/teams.js",
  "./js/friends.js",
  "./js/meta.js",
  "./js/catalog.js",
  "./js/challonge.js",
  "./js/sharecard.js",
  "./js/decks.js",
  "./js/hosted-tournaments.js",
  "./js/hosted-player-records.js",
  "./js/event-chat.js",
  "./js/entry-fees.js",
  "./js/tournament.js",
  "./js/tournament-analytics.js",
  "./js/tournament-audit.js",
  "./js/tournament-registration.js",
  "./js/check-in.js",
  "./js/public-events.js",
  "./js/event-calendar.js",
  "./js/match-alerts.js",
  "./js/venue-display.js",
  "./data/meta.json",
  "./data/parts.json",
  "./data/part-stats.json",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE && k !== PARTS_CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

const APP_URL = new URL("./", self.registration.scope);
const ALERT_HISTORY = new URL("./_match-alert-history", APP_URL).href;
const MATCH_ALERT = "match-call-alert";
const ALERT_MAX_AGE = 5 * 60_000;
let deliveringAlerts = Promise.resolve();
let recentAlerts = {};

function appWindow(client) {
  if (client?.type !== "window") return false;
  const url = new URL(client.url);
  return url.origin === APP_URL.origin && !url.searchParams.has("venue")
    && (url.pathname === APP_URL.pathname || url.pathname === `${APP_URL.pathname}index.html`);
}

async function showMatchAlerts(alerts, locale) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (windows.some((client) => appWindow(client) && client.visibilityState === "visible")) return;
  let cache;
  try {
    cache = await caches.open(CACHE);
    const saved = await cache.match(ALERT_HISTORY);
    if (saved) recentAlerts = { ...recentAlerts, ...await saved.json() };
  } catch { /* Keep deduplicating in memory if cache storage is unavailable. */ }
  const now = Date.now();
  recentAlerts = Object.fromEntries(Object.entries(recentAlerts).filter(([, at]) => now - at < ALERT_MAX_AGE));
  for (const alert of alerts) {
    const { tag, at } = alert ?? {};
    if (!/^[a-f0-9]{64}$/.test(tag) || !Number.isSafeInteger(at) || at > now + 60_000
      || now - at >= ALERT_MAX_AGE || Object.hasOwn(recentAlerts, tag)) continue;
    const notificationTag = `${MATCH_ALERT}:${tag}`;
    const existing = await self.registration.getNotifications({ tag: notificationTag });
    if (!existing.length) {
      await self.registration.showNotification("Beyblade X Journey", {
        lang: locale,
        body: locale === "fil" ? "Tinawag ka na para sa laban. Buksan ang app para makita kung saan ka maglalaro."
          : "You have a match call. Open the app to see where to play.",
        icon: new URL("./icons/icon-192.png", APP_URL).href,
        tag: notificationTag,
        data: { type: MATCH_ALERT },
      });
    }
    recentAlerts[tag] = at;
  }
  try {
    await cache?.put(ALERT_HISTORY, new Response(JSON.stringify(recentAlerts)));
  } catch { /* Browser notifications still work in memory. */ }
}

self.addEventListener("message", (e) => {
  const { type, alerts, locale } = e.data ?? {};
  if (type !== "match-call-alerts" || !appWindow(e.source) || e.source.visibilityState !== "hidden"
    || !Array.isArray(alerts) || !alerts.length || alerts.length > 10) return;
  deliveringAlerts = deliveringAlerts.catch(() => {}).then(() => showMatchAlerts(alerts, locale === "fil" ? "fil" : "en"));
  e.waitUntil(deliveringAlerts.catch(() => {}));
});

self.addEventListener("notificationclick", (e) => {
  if (e.notification.data?.type !== MATCH_ALERT) return;
  e.notification.close();
  e.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const app of windows.filter(appWindow)) {
      try {
        await app.focus();
      } catch {
        continue;
      }
      app.postMessage({ type: "show-match-calls" });
      return;
    }
    await self.clients.openWindow(new URL("#match-calls", APP_URL).href);
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Never touch Firebase / Google APIs or other cross-origin data calls.
  if (url.origin !== self.location.origin) return;

  // Part photos: stale-while-revalidate — serve the cached copy instantly and
  // refresh it in the background (a replaced photo shows on the next view).
  if (url.pathname.includes("/assets/parts/")) {
    e.respondWith(
      caches.open(PARTS_CACHE).then(async (c) => {
        const hit = await c.match(req, { ignoreSearch: true });
        const net = fetch(req)
          .then((res) => { if (res && res.ok) c.put(req, res.clone()); return res; });
        if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
        return net;
      })
    );
    return;
  }

  // App shell: network-first so deploys land immediately; fall back to
  // cache only when offline.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) =>
        // only page navigations fall back to the app shell — an image or
        // script must fail as itself, not receive HTML
        hit || (req.mode === "navigate" ? caches.match("./index.html") : Response.error())))
  );
});
