import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const workerCode = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const scope = "https://test.example/beyblade/";
const hiddenApp = { type: "window", url: scope, visibilityState: "hidden" };

function serviceWorker({ windows = [hiddenApp], stored = new Map() } = {}) {
  const handlers = new Map();
  const shown = [];
  const opened = [];
  const self = {
    addEventListener: (type, callback) => handlers.set(type, callback),
    registration: {
      scope,
      getNotifications: async () => [],
      showNotification: async (title, options) => shown.push({ title, options }),
    },
    clients: {
      matchAll: async () => windows,
      openWindow: async (url) => opened.push(url),
    },
  };
  const caches = {
    open: async () => ({
      match: async (key) => stored.get(key)?.clone(),
      put: async (key, response) => { stored.set(key, response); },
    }),
  };
  runInNewContext(workerCode, { self, caches, URL, Response });
  async function send(type, payload) {
    let work;
    handlers.get(type)({ ...payload, waitUntil: (promise) => { work = promise; } });
    await work;
  }
  return {
    shown, opened, send,
    alert: (alerts, source = hiddenApp, locale) => send("message", { source, data: { type: "match-call-alerts", alerts, locale } }),
  };
}

test("match notifications are private and deduplicated across tabs and worker restarts", async () => {
  const stored = new Map();
  const visibleNeighbor = { type: "window", url: "https://test.example/other/", visibilityState: "visible" };
  const visibleVenue = { type: "window", url: scope + "?venue=event", visibilityState: "visible" };
  const first = serviceWorker({ stored, windows: [hiddenApp, visibleNeighbor, visibleVenue] });
  const fresh = { tag: "a".repeat(64), at: Date.now(), opponent: "Private Player" };
  const stale = { tag: "b".repeat(64), at: Date.now() - 6 * 60_000 };
  await Promise.all([first.alert([fresh, stale]), first.alert([fresh])]);
  assert.equal(first.shown.length, 1);
  assert.equal(first.shown[0].options.data.type, "match-call-alert");
  assert.match(first.shown[0].options.body, /^You have a match call\./);
  assert.doesNotMatch(JSON.stringify(first.shown), /Private Player/);
  const restarted = serviceWorker({ stored });
  await restarted.alert([fresh]);
  assert.equal(restarted.shown.length, 0);
});

test("notification language uses a fixed translation and falls back to English", async () => {
  const worker = serviceWorker();
  const at = Date.now();
  await worker.alert([{ tag: "d".repeat(64), at }], hiddenApp, "fil");
  await worker.alert([{ tag: "e".repeat(64), at }], hiddenApp, "Unrecognized language");
  assert.equal(worker.shown[0].options.lang, "fil");
  assert.match(worker.shown[0].options.body, /^Tinawag ka na para sa laban\./u);
  assert.equal(worker.shown[1].options.lang, "en");
  assert.match(worker.shown[1].options.body, /^You have a match call\./u);
});

test("a visible app window and unrelated sender cannot trigger a system alert", async () => {
  const visibleApp = { ...hiddenApp, visibilityState: "visible", url: scope + "index.html" };
  const recent = [{ tag: "c".repeat(64), at: Date.now() }];
  const visible = serviceWorker({ windows: [hiddenApp, visibleApp] });
  await visible.alert(recent);
  assert.equal(visible.shown.length, 0);
  const other = serviceWorker();
  await other.alert(recent, { ...hiddenApp, url: "https://test.example/other/" });
  assert.equal(other.shown.length, 0);
});

test("opening a match alert focuses the app dashboard or opens the next-match panel route", async () => {
  let closed = 0;
  let focused = 0;
  let message;
  const notification = { data: { type: "match-call-alert" }, close: () => { closed++; } };
  const window = {
    ...hiddenApp, focus: async () => { focused++; }, postMessage: (event) => { message = event; },
  };
  const closedTab = { ...hiddenApp, focus: async () => { throw new Error("Tab closed"); } };
  const existing = serviceWorker({ windows: [{ ...hiddenApp, url: "https://test.example/other/" }, closedTab, window] });
  await existing.send("notificationclick", { notification });
  assert.equal(focused, 1);
  assert.equal(message.type, "show-match-calls");
  const empty = serviceWorker({ windows: [] });
  await empty.send("notificationclick", { notification });
  assert.deepEqual(empty.opened, [new URL("#match-calls", scope).href]);
  const unavailable = serviceWorker({ windows: [closedTab] });
  await unavailable.send("notificationclick", { notification });
  assert.deepEqual(unavailable.opened, [new URL("#match-calls", scope).href]);
  assert.equal(closed, 3);
});
