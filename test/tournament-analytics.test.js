import assert from "node:assert/strict";
import { test } from "node:test";
import { tournamentAnalytics, tournamentAnalyticsCsv } from "../js/tournament-analytics.js";

const timestamp = (time) => ({ toMillis: () => time });

test("analytics separate byes, pending matches, and game log coverage across rounds", () => {
  const event = {
    startedAt: timestamp(500), completedAt: timestamp(120_500),
    matches: [
      { id: 0, phase: "qualifying", lane: "Swiss", round: 1, b: null, winner: 0 },
      { id: 1, phase: "qualifying", lane: "Swiss", round: 1, b: 1, winner: 1, scoreA: 2, scoreB: 4, playedAtStadium: 2 },
      { id: 2, phase: "qualifying", lane: "Swiss", round: 2, b: 2, winner: 2, scoreA: 1, scoreB: 4 },
      { id: 3, phase: "cut", lane: "Upper Bracket", round: 1, b: 2, winner: null },
    ],
  };
  const logs = [
    { matchId: 1, games: [{ finish: "xtreme" }, { finish: "spin" }, { finish: "burst" }] },
    { matchId: 3, games: [{ finish: "over" }] },
  ];
  const report = tournamentAnalytics(event, logs);
  assert.deepEqual(report.summary, {
    scheduled: 3, played: 2, byes: 1, points: 11, logged: 1, games: 3,
    finishes: { xtreme: 1, burst: 1, over: 0, spin: 1 },
  });
  assert.deepEqual(report.stadiums, [[2, 1]]);
  assert.deepEqual(report.stages.map(({ lane, round, played }) => [lane, round, played]),
    [["Swiss", 1, 1], ["Swiss", 2, 1], ["Top Cut", 1, 0]]);
  assert.equal(report.duration, 120_000);
  assert.match(tournamentAnalyticsCsv(report).split("\r\n")[1], /,120$/);
});

test("older or in-progress events leave overall duration unavailable", () => {
  assert.equal(tournamentAnalytics({ matches: [] }, []).duration, null);
  assert.equal(tournamentAnalytics({ matches: [], startedAt: timestamp(500) }, []).duration, null);
  assert.equal(tournamentAnalytics({ matches: [], startedAt: timestamp(500), completedAt: timestamp(400) }, []).duration, null);
});

test("analytics CSV exports numeric totals and omits unrecognized lane text", () => {
  const report = tournamentAnalytics({ matches: [
    { id: 0, phase: "qualifying", lane: "=Private text", round: 1, b: 1, winner: 0,
      scoreA: 4, scoreB: 0, playedAtStadium: 2 },
  ] }, []);
  const [header, tournament, round, stadium] = tournamentAnalyticsCsv(report).trimEnd().split("\r\n")
    .map((row) => row.split(","));
  assert.equal(header.length, 15);
  assert.equal(header.at(-1), "Tournament duration (seconds)");
  assert.deepEqual(tournament, ["Tournament", "", "", "", "1", "1", "0", "4", "0", "", "", "", "", "", ""]);
  assert.deepEqual(round.slice(0, 5), ["Round", "Other", "1", "", "1"]);
  assert.deepEqual(stadium.slice(0, 7), ["Stadium", "", "", "2", "", "1", ""]);
  assert.equal(stadium.length, header.length);
});
