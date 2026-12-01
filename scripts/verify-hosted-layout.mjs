import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { createTournament, DEFAULT_POINTS, queue, changeTable, recordResult } from "../js/tournament.js";

const names = ["Alice", "Bea", "Casey", "Drew", "Ellis", "Finn", "Gail", "Harper"];
const event = createTournament({
  name: "Championship", format: "swiss-cut", names, points: DEFAULT_POINTS, target: 4,
  rounds: 5, cut: 4, tables: 2, cutTarget: 5, finalTarget: 7,
});
while (event.phase === "qualifying") {
  const [match] = queue(event);
  changeTable(event, match.id, 1, match.assignment);
  recordResult(event, match.id, match.assignment, [{ side: 0, finish: "burst" }, { side: 0, finish: "over" }]);
}
const root = new URL("../", import.meta.url);
const html = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="/styles.css"><main id="main" class="main"></main><div id="modal"></div>
  <script type="module">
    import { renderHostedTournaments, leaveHostedTournaments, mountHostedTournamentList, mountJoinedTournamentList, openPlayerLineup } from "/js/hosted-tournaments.js";
    import { auth } from "/js/firebase.js";
    const main = document.querySelector("main");
    const options = { modal: {
      open(title, body) { document.querySelector("#modal").replaceChildren(body); },
      close() { document.querySelector("#modal").replaceChildren(); },
    }, toast() {}, getFriendCards: () => ({ "judge-account": { bladerName: "Judge Test", region: "Manila" } }), decks: [{ name: "Tournament deck", combos: ["Dran Sword 3-60 Flat"] }] };
    renderHostedTournaments(main, options);
    window.switchTestAccount = (uid, eventId) => {
      leaveHostedTournaments();
      auth.currentUser = { uid };
      renderHostedTournaments(main, { ...options, eventId });
    };
    let stopDirectory;
    window.showTournamentDirectory = (filter = "") => {
      stopDirectory?.();
      leaveHostedTournaments();
      main.innerHTML = "<section aria-label='Hosted tournaments'></section><section aria-label='Joined tournaments'></section>";
      const stopJoined = mountJoinedTournamentList(main.lastElementChild, filter,
        (code) => openPlayerLineup(options.modal, options.decks, code));
      const stopHosted = mountHostedTournamentList(main.firstElementChild, filter, (eventId) => {
        stopDirectory();
        renderHostedTournaments(main, { ...options, eventId });
      });
      stopDirectory = () => { stopHosted(); stopJoined(); };
    };
  </script>`;
const firebase = `
  const event = ${JSON.stringify(event)};
  const assignments = new Map();
  export const auth = { currentUser: { uid: "host" } };
  export const db = {};
  export const collection = (...path) => path.at(-1);
  export const where = () => {};
  export const limit = () => {};
  export const doc = (...path) => ({
    id: path.at(-1) === "ABCDEFGHJKLM" ? path.at(-1) : "new-tournament",
    judgePath: path[1] === "judgeAssignments" ? path.at(-1) : undefined,
  });
  export const orderBy = () => {};
  export const query = (source) => source === "bladerDirectory" ? source : undefined;
  const lobby = { open: false, lineupPhase: "qualifying" };
  const player = { lineup: [] };
  window.lockTestLineup = () => { lobby.lineupPhase = "locked"; };
  export const getDoc = async (ref) => ({
    exists: () => true, data: () => ref.judgePath ? assignments.get(ref.judgePath) : ref.id === "ABCDEFGHJKLM" ? lobby : player,
  });
  export const getDocs = async (source) => source === "stadiums"
    ? { docs: [...assignments].map(([judgePath, data]) => ({ ref: { judgePath }, data: () => data })) }
    : ({ docs: source === "bladerDirectory" ? []
    : [{ id: "ABCDEFGHJKLM", data: () => ({ name: "Joined Open" }) }] });
  export async function runTransaction(_, callback) {
    const draft = structuredClone(event);
    const result = await callback({
      set(ref, value) { if (ref.judgePath) assignments.set(ref.judgePath, value); },
      delete(ref) { assignments.delete(ref.judgePath); },
      get: async (ref) => ref.judgePath || ref.id === "ABCDEFGHJKLM" ? getDoc(ref) : ({ exists: () => true, data: () => draft }),
      update: (ref, updated) => Object.assign(ref.judgePath ? assignments.get(ref.judgePath) : updated.lineup ? player : event, updated),
    });
    window.refreshTournament();
    return result;
  }
  export const serverTimestamp = () => {};
  export const updateDoc = () => {};
  export const writeBatch = () => ({
    set(_, data) { if (data.draft) window.createdTournament = data; },
    async commit() {},
  });
  export function onSnapshot(source, callback) {
    if (source === "tournamentEntries") {
      getDocs().then(callback);
      return () => {};
    }

    window.refreshTournament = () => callback({ docs: [{ id: "open", data: () => event }] });
    window.refreshTournament();
    return () => {};
  }`;

const browser = await chromium.launch();
try {
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    try {
      await page.addInitScript(() => {
        window.calls = [];
        Object.defineProperty(window.speechSynthesis, "speak", {
          value: (utterance) => window.calls.push(utterance.text),
        });
      });
      await page.route("https://layout.test/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === "/favicon.ico") return route.fulfill({ status: 204 });
        const contentType = path === "/" ? "text/html" : path.endsWith(".css") ? "text/css" : "text/javascript";
        const body = path === "/" ? html : path === "/js/firebase.js" ? firebase : await readFile(new URL(path.slice(1), root));
        await route.fulfill({ body, contentType });
      });
      await page.goto("https://layout.test/");
      const friendMatches = await page.evaluate(async () => {
        const { findBladers } = await import("/js/tournament-registration.js");
        return findBladers(" 1004 ", {
          "older-account": { bladerName: "1004", region: "Manila" },
          "another-account": { bladerName: "Other" },
        });
      });
      assert.deepEqual(friendMatches.filter(({ name }) => name === "1004"),
        [{ uid: "older-account", name: "1004", region: "Manila" }]);
      const modal = page.locator("#modal");
      const openLineups = page.getByRole("button", { name: "My tournament lineups" });
      await openLineups.click();
      await modal.getByRole("combobox", { name: /Copy from a saved deck/ }).selectOption({ label: "Tournament deck" });
      await modal.getByRole("button", { name: "Save lineup" }).click();
      await modal.getByText("Lineup saved.").waitFor();
      await page.evaluate(() => window.lockTestLineup());
      await openLineups.click();
      await modal.getByText("This lineup is locked for the rest of the tournament.").waitFor();
      assert.equal(await modal.getByRole("textbox", { name: /Combos/ }).inputValue(), "Dran Sword 3-60 Flat");
      assert.equal(await modal.getByRole("button", { name: "Save lineup" }).count(), 0);
      await page.getByRole("button", { name: "+ Create tournament", exact: true }).click();
      await modal.getByLabel("Tournament name").fill("Test Open");
      assert.equal(await modal.getByLabel("Top Cut points to win").isVisible(), false);
      await modal.getByRole("combobox", { name: /^Format/ }).selectOption("swiss-cut");
      await modal.getByLabel("Swiss points to win").fill("4");
      await modal.getByLabel("Top Cut points to win").fill("5");
      await modal.getByLabel("Final points to win").fill("7");
      await modal.getByLabel("Beys per player").fill("2");
      await modal.getByRole("checkbox", { name: "Allow repeating parts in a deck" }).check();
      await modal.getByLabel(/Allowed parts/).fill("Dran Sword\nBall");
      await modal.getByRole("button", { name: "Create tournament", exact: true }).click();
      await page.waitForFunction(() => !document.querySelector("#modal").children.length);
      const settings = await page.evaluate(() => window.createdTournament.settings);
      assert.deepEqual([settings.target, settings.cutTarget, settings.finalTarget], [4, 5, 7]);
      assert.deepEqual(settings.deckRules, { size: 2, repeats: true, allowed: ["Dran Sword", "Ball"] });
      await page.evaluate(() => window.showTournamentDirectory("missing name"));
      await page.getByText("No hosted tournaments match that search.").waitFor();
      await page.evaluate(() => window.showTournamentDirectory("joined"));
      const joined = page.getByRole("region", { name: "Joined tournaments" });
      await joined.getByRole("heading", { name: "Joined Open" }).waitFor();
      await joined.getByRole("button", { name: "View lineup" }).click();
      assert.equal(await modal.getByRole("combobox", { name: /Tournament/ }).inputValue(), "ABCDEFGHJKLM");
      await page.evaluate(() => document.querySelector("#modal").replaceChildren());
      await page.evaluate(() => window.showTournamentDirectory("championship"));
      const hosted = page.getByRole("region", { name: "Hosted tournaments" });
      await hosted.getByRole("heading", { name: "Championship" }).waitFor();
      await hosted.getByRole("button", { name: "Open", exact: true }).click();
      await page.getByRole("heading", { name: "Championship", level: 1 }).waitFor();
      const sections = page.getByRole("navigation", { name: "Tournament sections" });
      await sections.getByRole("button", { name: "Queue", exact: true }).click();
      assert.equal(await page.evaluate(() => document.activeElement.id), "host-queue");
      const { stadiums, queuePanel } = await page.evaluate(() => {
        const rect = (id) => {
          const box = document.getElementById(id).getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
        };
        return { stadiums: rect("host-stadiums"), queuePanel: rect("host-queue") };
      });
      if (width >= 920) assert.ok(queuePanel.left >= stadiums.right && queuePanel.top === stadiums.top);
      else assert.ok(queuePanel.left === stadiums.left && queuePanel.top >= stadiums.bottom);
      const round = page.getByRole("combobox", { name: "Bracket round" });
      const visibleRound = page.locator("[data-round]:visible");
      assert.equal(await round.inputValue(), "cut-1");
      assert.equal(await visibleRound.count(), 1);
      assert.match(await visibleRound.innerText(), /Top Cut/i);
      assert.equal(await page.getByRole("button", { name: "Next round" }).isDisabled(), true);

      await round.selectOption("qualifying-1");
      assert.match(await visibleRound.innerText(), /Swiss · Round 1/i);
      assert.equal(await visibleRound.locator(".host-match .is-winner").count(), 4);
      assert.equal(await visibleRound.locator(".host-match-points").count(), 8);
      await page.getByRole("button", { name: "Next round" }).click();
      assert.equal(await round.inputValue(), "qualifying-2");
      await page.evaluate(() => window.refreshTournament());
      assert.equal(await round.inputValue(), "qualifying-2");
      await page.getByRole("button", { name: "Previous round" }).click();
      assert.equal(await round.inputValue(), "qualifying-1");

      const sizing = await page.evaluate(() => {
        const bracket = document.querySelector(".host-bracket");
        const standings = document.querySelector(".host-table-scroll");
        return {
          pageWidth: document.documentElement.scrollWidth,
          viewport: document.documentElement.clientWidth,
          bracketWidth: bracket.getBoundingClientRect().right,
          tableScrolls: standings.scrollWidth > standings.clientWidth,
        };
      });
      assert.equal(sizing.pageWidth, sizing.viewport, `No page overflow at ${width}px`);
      assert.ok(sizing.bracketWidth <= sizing.viewport, `Bracket fits at ${width}px`);
      assert.equal(sizing.tableScrolls, width < 700);
      assert.match(await page.locator(".host-event-head").innerText(), /First to 5 points/);
      await page.getByRole("checkbox", { name: "Voice calls on this device" }).check();
      const stadium = page.getByRole("article", { name: "Stadium 1" });
      await stadium.getByText("Available", { exact: true }).waitFor();
      await stadium.getByRole("button", { name: "Call next match to Stadium 1" }).click();
      await stadium.getByText("Called", { exact: true }).waitFor();
      await stadium.getByRole("button", { name: "Score match" }).waitFor();
      await page.waitForFunction(() => window.calls.length === 1);
      const first = await page.evaluate(() => window.calls[0]);
      assert.match(first, /^.+ and .+, please report to Stadium 1\.$/);
      await page.getByRole("button", { name: "Announce again" }).click();
      assert.deepEqual(await page.evaluate(() => window.calls), [first, first]);
      await stadium.getByRole("button", { name: "Return to queue" }).click();
      await stadium.getByText("Available", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Call match", exact: true }).first().click();
      await stadium.getByText("Called", { exact: true }).waitFor();
      await page.getByRole("checkbox", { name: "Automatically call next matches" }).check();
      const stadiumTwo = page.getByRole("article", { name: "Stadium 2" });
      await stadiumTwo.getByText("Called", { exact: true }).waitFor();
      await page.getByText("No matches waiting to be called.").waitFor();
      for (const station of [stadium, stadiumTwo]) {
        await station.getByRole("button", { name: "Score match" }).click();
        const combos = modal.getByRole("textbox", { name: "Combo used for this game" });
        await combos.nth(0).fill("Wizard Rod · 5-60 · Ball");
        await combos.nth(1).fill("Dran Sword · 3-60 · Flat");
        await modal.getByRole("button", { name: "Extreme +3", exact: true }).first().click();
        await modal.getByRole("button", { name: "Burst +2", exact: true }).first().click();
        await modal.getByRole("button", { name: "Save result" }).click();
        await page.waitForFunction(() => !document.querySelector("#modal").children.length);
      }
      await stadium.getByText("Called", { exact: true }).waitFor();
      assert.match(await page.locator(".host-event-head").innerText(), /First to 7 points/);
      await stadium.getByRole("button", { name: "Assign judge" }).click();
      await modal.getByRole("textbox", { name: "Judge’s blader name" }).fill("Judge Test");
      await modal.getByRole("button", { name: "Search players" }).click();
      await modal.getByRole("button", { name: /Judge Test · Manila/ }).click();
      await stadium.getByText("Scoring judge: Judge Test").waitFor();
      await page.evaluate(() => window.switchTestAccount("judge-account"));
      await page.getByRole("button", { name: "My judging assignments" }).click();
      await modal.getByRole("button", { name: "Score match" }).click();
      const judgeCombos = modal.getByRole("textbox", { name: "Combo used for this game" });
      await judgeCombos.nth(0).fill("Wizard Rod · 5-60 · Ball");
      await judgeCombos.nth(1).fill("Dran Sword · 3-60 · Flat");
      await modal.getByRole("button", { name: "Extreme +3", exact: true }).first().click();
      await modal.getByRole("button", { name: "Burst +2", exact: true }).first().click();
      await modal.getByRole("button", { name: "Burst +2", exact: true }).first().click();
      await modal.getByRole("button", { name: "Submit to host" }).click();
      await page.waitForFunction(() => !document.querySelector("#modal").children.length);
      await page.evaluate(() => window.switchTestAccount("host", "open"));
      await stadium.getByRole("button", { name: "Review / score" }).click();
      await modal.getByText("Review the judge’s submitted score before saving.").waitFor();
      await modal.getByRole("button", { name: "Save result" }).click();
      await page.getByRole("heading", { name: "Champion", exact: true }).waitFor();
      console.log(`Hosted tournament layout and match calls passed at ${width}px.`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
