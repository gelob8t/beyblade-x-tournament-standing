import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildRegisteredTournament, DEFAULT_POINTS, normalizeManualPlayers, queue,
} from "../js/tournament.js";

test("guest names are trimmed and duplicates are rejected for registration", () => {
  assert.deepEqual(normalizeManualPlayers([" Alice ", "", "  ", "Bea"]), ["Alice", "Bea"]);
  assert.throws(() => normalizeManualPlayers(["Alice", "alice"]), /different name/);
});

test("registered accounts retain identity and duplicate display names are distinguished in the bracket", () => {
  const event = buildRegisteredTournament({
    name: "Open", names: ["Alice"],
    settings: { format: "swiss", points: DEFAULT_POINTS, rounds: 8, cut: 0, target: 4, tables: 1 },
  }, [{ uid: "one", name: "alice" }, { uid: "two", name: "Alice" }]);
  assert.deepEqual(event.players, ["Alice", "alice (2)", "Alice (3)"]);
  assert.deepEqual(event.playerUids, [null, "one", "two"]);
  assert.equal(event.rounds, 3);
  assert.equal(queue(event).length, 1);
});

test("registration cannot start until enough players qualify for the selected top cut", () => {
  assert.throws(() => buildRegisteredTournament({
    name: "Open", names: ["Alice", "Bea"],
    settings: { format: "swiss-cut", points: DEFAULT_POINTS, rounds: 2, cut: 4, target: 4, tables: 1 },
  }, []), /Top Cut/);
});
