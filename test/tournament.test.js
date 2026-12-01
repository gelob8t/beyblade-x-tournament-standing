import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FORMATS, DEFAULT_POINTS, createTournament, queue, changeTable, dispatchNextMatch, recordResult, standings, tally, validateTournamentLineup, tournamentGameStats, matchTarget, stadiums, configureStadiums, matchSides, swapSides,
} from "../js/tournament.js";

function tournament(format, count, settings = {}) {
  return createTournament({
    name: "Test Open", format, names: Array.from({ length: count }, (_, i) => `Player ${i + 1}`),
    points: DEFAULT_POINTS, rounds: Math.min(5, count - 1), cut: count < 4 ? 2 : 4,
    target: 4, tables: 2, ...settings,
  });
}

const winningGames = (side) => [{ side, finish: "xtreme" }, { side, finish: "spin" }];
function finish(event, match, side = 0) {
  changeTable(event, match.id, 1, match.assignment);
  recordResult(event, match.id, match.assignment, winningGames(side));
}

for (const format of Object.keys(FORMATS)) {
  test(`${FORMATS[format]} completes with even and odd roster sizes`, () => {
    for (let count = 2; count <= 32; count++) {
      const event = tournament(format, count);
      let played = 0;
      while (event.champion === null) {
        const available = queue(event);
        assert.ok(available.length, "unfinished tournament must have a queued match");
        const players = available.flatMap(({ a, b }) => [a, b]);
        assert.equal(new Set(players).size, players.length, "one match per player per round");
        finish(event, available[0], (played % 3 === 0 ? 1 : 0));
        assert.ok(++played <= count * (count - 1) / 2 + count * 2);
      }
      assert.equal(queue(event).length, 0);
      assert.equal(standings(event, event.phase)[0].id, event.champion);

      if (format.startsWith("robin")) {
        const playedPairs = event.matches.filter((match) => match.phase === "qualifying")
          .map(({ a, b }) => [a, b].sort((x, y) => x - y).join("-"));
        assert.equal(playedPairs.length, count * (count - 1) / 2);
        assert.equal(new Set(playedPairs).size, playedPairs.length);
      }
      if (format === "single") assert.equal(played, count - 1);
      if (format === "double") {
        for (const row of standings(event)) {
          if (row.id !== event.champion) assert.equal(row.losses, 2);
          else assert.ok(row.losses < 2);
        }
      }
      if (format.endsWith("-cut")) {
        assert.deepEqual(event.cutSeeds, standings(event, "qualifying").slice(0, event.cut).map(({ id }) => id));
      }
    }
  });
}

test("Swiss gives distinct players the bye and avoids repeat opponents when pairings are available", () => {
  const event = tournament("swiss", 7, { rounds: 4 });
  while (event.champion === null) finish(event, queue(event)[0]);
  const byes = event.matches.filter((match) => match.b === null).map((match) => match.a);
  assert.equal(byes.length, 4);
  assert.equal(new Set(byes).size, 4);
  const pairs = event.matches.filter((match) => match.b !== null)
    .map(({ a, b }) => [a, b].sort((x, y) => x - y).join("-"));
  assert.equal(new Set(pairs).size, pairs.length);
});

test("Double Elimination resets the grand final when the lower bracket finalist wins", () => {
  const event = tournament("double", 2);
  finish(event, queue(event)[0]);
  assert.equal(queue(event)[0].lane, "Grand Final");
  finish(event, queue(event)[0], 1);
  assert.equal(queue(event)[0].lane, "Grand Final Reset");
  finish(event, queue(event)[0], 1);
  assert.equal(event.champion, 1);
});

test("table assignments are exclusive and stale scoring attempts cannot save", () => {
  const event = tournament("single", 4);
  const [first, second] = queue(event);
  changeTable(event, first.id, 1, 0);
  assert.throws(() => changeTable(event, second.id, 1, 0), /already in use/);
  changeTable(event, first.id, null, 1);
  changeTable(event, first.id, 1, 2);
  assert.throws(() => recordResult(event, first.id, 1, winningGames(0)), /stadium or player sides have changed/);
  recordResult(event, first.id, 3, winningGames(0));
  assert.throws(() => recordResult(event, first.id, 3, winningGames(0)), /stadium or player sides have changed/);
});

test("custom finish points use the target score and allow a winning finish to overshoot it", () => {
  const event = tournament("single", 2, { points: { ...DEFAULT_POINTS, burst: 5 } });
  const games = [{ side: 1, finish: "over" }, { side: 0, finish: "burst" }];
  assert.deepEqual(tally(event, games), [5, 2]);
  assert.throws(() => tally(event, [...games, { side: 1, finish: "spin" }]), /Invalid game sequence/);
  const [match] = queue(event);
  changeTable(event, match.id, 1, 0);
  assert.throws(() => recordResult(event, match.id, 1, games.slice(0, 1)), /target score/);
  recordResult(event, match.id, 1, games);
  assert.equal(event.champion, match.a);
});

test("hosts can add stadiums and assign a referee or judge independently", () => {
  const event = tournament("single", 4);
  assert.deepEqual(stadiums(event), [
    { number: 1, role: "referee", name: "" },
    { number: 2, role: "referee", name: "" },
  ]);
  configureStadiums(event, [
    { role: "referee", name: " Ana " }, { role: "judge", name: "Ben" }, { role: "judge", name: "" },
  ]);
  assert.deepEqual(stadiums(event), [
    { number: 1, role: "referee", name: "Ana" },
    { number: 2, role: "judge", name: "Ben" },
    { number: 3, role: "judge", name: "" },
  ]);
  const [match] = queue(event);
  changeTable(event, match.id, 3, 0);
  assert.throws(() => configureStadiums(event, stadiums(event).slice(0, 2)), /Return active matches/);
  assert.equal(stadiums(event).length, 3);
  changeTable(event, match.id, null, 1);
  configureStadiums(event, stadiums(event).slice(0, 2));
  assert.equal(stadiums(event).length, 2);
  assert.throws(() => changeTable(event, match.id, 3, 2), /stadium is unavailable/);
});

test("choosing and swapping B and X sides preserves score attribution", () => {
  const event = tournament("single", 2);
  const [match] = queue(event);
  changeTable(event, match.id, 2, 0, 1);
  assert.deepEqual(matchSides(match), [
    { label: "B", player: match.b, scoreIndex: 1 },
    { label: "X", player: match.a, scoreIndex: 0 },
  ]);
  swapSides(event, match.id, 1);
  assert.throws(() => recordResult(event, match.id, 1, winningGames(1)), /player sides have changed/);
  const [bSide, xSide] = matchSides(match);
  assert.equal(bSide.player, match.a);
  assert.equal(xSide.player, match.b);
  recordResult(event, match.id, 2, winningGames(xSide.scoreIndex));
  assert.equal(event.champion, xSide.player);
  assert.equal(match.playedAtStadium, 2);
});

test("Top Cut events enforce independent qualifying, elimination, and final targets", () => {
  for (const format of ["swiss-cut", "robin-cut"]) {
    const event = tournament(format, 4, { cutTarget: 5, finalTarget: 7 });
    while (event.phase === "qualifying") finish(event, queue(event)[0]);
    const [semifinal] = queue(event);
    assert.equal(matchTarget(event, semifinal), 5);
    changeTable(event, semifinal.id, 1, semifinal.assignment);
    assert.throws(() => recordResult(event, semifinal.id, semifinal.assignment, winningGames(0)), /target score/);
    recordResult(event, semifinal.id, semifinal.assignment, [
      { side: 0, finish: "xtreme" }, { side: 0, finish: "burst" },
    ]);
    const [other] = queue(event);
    changeTable(event, other.id, 1, other.assignment);
    recordResult(event, other.id, other.assignment, [{ side: 0, finish: "xtreme" }, { side: 0, finish: "xtreme" }]);

    const [final] = queue(event);
    assert.equal(matchTarget(event, final), 7);
    changeTable(event, final.id, 1, final.assignment);
    const games = [{ side: 0, finish: "xtreme" }, { side: 0, finish: "xtreme" }];
    assert.throws(() => recordResult(event, final.id, final.assignment, games), /target score/);
    recordResult(event, final.id, final.assignment, [...games, { side: 0, finish: "spin" }]);
    assert.equal(event.champion, final.a);
  }
});

test("a two-player cut starts with the final, and older events keep their original target", () => {
  const event = tournament("swiss-cut", 2, { cutTarget: 5, finalTarget: 8 });
  finish(event, queue(event)[0]);
  const [final] = queue(event);
  assert.equal(matchTarget(event, final), 8);
  delete event.cutTarget;
  delete event.finalTarget;
  assert.equal(matchTarget(event, final), 4);
});

test("hosted deck rules check exact size, allowlists, and repeated parts", () => {
  const first = "Dran Sword · 3-60 · Flat";
  const second = "Wizard Rod · 5-60 · Ball";
  const rules = { size: 2, repeats: false, allowed: ["Dran Sword", "3-60", "Flat", "Wizard Rod", "5-60", "Ball"] };
  assert.doesNotThrow(() => validateTournamentLineup([first, second], rules));
  assert.throws(() => validateTournamentLineup([first], rules), /exactly 2/);
  assert.throws(() => validateTournamentLineup([first, "Wizard Rod · 5-60 · Rush"], rules), /outside the allowlist/);
  assert.throws(() => validateTournamentLineup([first, "Wizard Rod · 3-60 · Ball"], rules), /repeats/);
  assert.doesNotThrow(() => validateTournamentLineup([first, first], { ...rules, repeats: true }));
  assert.doesNotThrow(() => validateTournamentLineup(["CX Chip · Main · Assist · Integrated · Ball"], { size: 1, repeats: false, allowed: [] }));
});

test("game logs count both players and the actual combo used on each side", () => {
  const event = tournament("single", 2);
  const [match] = queue(event);
  const games = [
    { side: 0, finish: "burst", combos: ["Dran Sword · 3-60 · Flat", "Wizard Rod · 5-60 · Ball"] },
    { side: 1, finish: "spin", combos: ["Dran Sword·3-60·Flat", "Wizard Rod · 5-60 · Ball"] },
    { side: 0, finish: "over", combos: ["Phoenix Wing · 5-60 · Rush", "Wizard Rod · 5-60 · Ball"] },
  ];
  changeTable(event, match.id, 1, match.assignment);
  recordResult(event, match.id, match.assignment, games);
  const [a, b] = tournamentGameStats(event, [{ matchId: match.id, games }]);
  assert.deepEqual([a.wins, a.losses, b.wins, b.losses], [2, 1, 1, 2]);
  assert.equal(a.combos.size, 2);
  assert.deepEqual(a.combos.get("dran sword · 3-60 · flat").finishes.spin, { wins: 0, losses: 1 });
  assert.equal(b.combos.values().next().value.losses, 2);
});

test("automatic dispatch fills only free stadiums in queue order and stops when disabled", () => {
  const event = tournament("single", 8);
  const [first, second, third] = queue(event);
  assert.equal(dispatchNextMatch(event), null);
  event.autoDispatch = true;
  assert.deepEqual(dispatchNextMatch(event), { id: first.id, stadium: 1 });
  assert.deepEqual(dispatchNextMatch(event), { id: second.id, stadium: 2 });
  assert.equal(dispatchNextMatch(event), null);
  recordResult(event, first.id, first.assignment, winningGames(0));
  assert.deepEqual(dispatchNextMatch(event), { id: third.id, stadium: 1 });
  assert.equal(second.table, 2);
  assert.equal(dispatchNextMatch(event), null);
});
