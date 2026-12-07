import { localizedText } from "./language.js";
export const FORMATS = {
  swiss: "Swiss",
  "swiss-cut": "Swiss + Top Cut",
  robin: "Round Robin",
  "robin-cut": "Round Robin + Top Cut",
  single: "Single Elimination",
  double: "Double Elimination",
};

export const DEFAULT_POINTS = { xtreme: 3, burst: 2, over: 2, spin: 1 };
export const FINISH_LABELS = { xtreme: "Extreme", burst: "Burst", over: "Over", spin: "Spin" };

export const MAX_STADIUMS = 16;
export const MAX_PLAYERS = 32;
export const OFFICIAL_ROLES = { referee: "Referee", judge: "Judge" };

const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export function createTournament({ name, format, names, points, target, cutTarget = target, finalTarget = cutTarget, rounds, cut, tables }) {
  const players = names.map((name) => name.trim()).filter(Boolean);
  if (!name.trim() || name.trim().length > 100) throw new Error("Enter a tournament name (up to 100 characters).");
  if (!Object.hasOwn(FORMATS, format)) throw new Error("Choose a tournament format.");
  if (!integer(players.length, 2, MAX_PLAYERS) || players.some((name) => name.length > 80)) {
    throw new Error("Enter 2–32 players with names up to 80 characters, one per line.");
  }
  if (new Set(players.map((name) => name.toLowerCase())).size !== players.length) {
    throw new Error("Each player needs a unique name.");
  }
  if (!integer(target, 1, 99) ||
      (format.endsWith("-cut") && (!integer(cutTarget, 1, 99) || !integer(finalTarget, 1, 99))) || !integer(tables, 1, MAX_STADIUMS) ||
      Object.keys(DEFAULT_POINTS).some((finish) => !integer(points[finish], 1, 9))) {
    throw new Error("Check the target score, finish points, and number of stadiums.");
  }
  if (format.startsWith("swiss") && !integer(rounds, 1, players.length - (players.length % 2 === 0 ? 1 : 0))) {
    throw new Error("Swiss rounds must be between 1 and the number of possible pairing rounds.");
  }
  if (format.endsWith("-cut") && (![2, 4, 8, 16].includes(cut) || cut > players.length)) {
    throw new Error("Top Cut must use 2, 4, 8, or 16 players from the roster.");
  }

  const event = {
    name: name.trim(), format, players, points, target, rounds, cut, tables,
    ...(format.endsWith("-cut") ? { cutTarget, finalTarget } : {}),
    phase: ["single", "double"].includes(format) ? "elimination" : "qualifying",
    round: 0, matches: [], bracket: [], champion: null,
  };
  const seeds = players.map((_, i) => i);
  if (format.startsWith("robin")) scheduleRobin(event, seeds);
  else if (format === "single") seedBracket(event, seeds);
  else if (format === "double") seedBracket(event, seeds, "Upper Bracket");
  else advance(event);
  return event;
}

function addMatch(event, a, b, lane) {
  const match = {
    id: event.matches.length, a, b, phase: event.phase, lane,
    round: event.round, table: null, assignment: 0, winner: b === null ? a : null,
  };
  event.matches.push(match);
}

function scheduleRobin(event, seeds) {
  if (seeds.length % 2) seeds.push(null);
  for (let round = 1; round < seeds.length; round++) {
    event.round = round;
    for (let i = 0; i < seeds.length / 2; i++) {
      const a = seeds[i];
      const b = seeds[seeds.length - 1 - i];
      if (a !== null && b !== null) addMatch(event, a, b, "Round Robin");
    }
    seeds.splice(1, 0, seeds.pop());
  }
}

export function standings(event, phase = event.phase === "elimination" ? "elimination" : "qualifying") {
  const ids = phase === "cut" ? event.cutSeeds : event.players.map((_, i) => i);
  const eliminationLosses = event.format === "double" ? 2 : 1;
  const rows = ids.map((id) => ({ id, wins: 0, losses: 0, byes: 0, scored: 0, conceded: 0, opponents: [], strength: 0, lastLossRound: 0 }));
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const match of event.matches) {
    if (match.phase !== phase || match.winner === null) continue;
    const a = byId.get(match.a);
    if (match.b === null) {
      a.byes++;
      if (phase === "qualifying") a.wins++;
      continue;
    }
    const b = byId.get(match.b);
    const { scoreA, scoreB } = match;
    a.scored += scoreA;
    a.conceded += scoreB;
    b.scored += scoreB;
    b.conceded += scoreA;
    a.opponents.push(b.id);
    b.opponents.push(a.id);
    (match.winner === a.id ? a : b).wins++;
    const loser = match.winner === a.id ? b : a;
    loser.losses++;
    loser.lastLossRound = match.round;
  }
  for (const row of rows) {
    row.strength = row.opponents.reduce((sum, id) => sum + byId.get(id).wins, 0);
  }
  return rows.sort((a, b) => {
    if (phase !== "qualifying" && event.champion !== null) {
      if (a.id === event.champion) return -1;
      if (b.id === event.champion) return 1;
      const byRound = b.lastLossRound - a.lastLossRound;
      if (a.losses >= eliminationLosses && b.losses >= eliminationLosses && byRound) return byRound;
    }
    const strength = phase === "qualifying" && event.format.startsWith("swiss") ? b.strength - a.strength : 0;
    return b.wins - a.wins || strength || (b.scored - b.conceded) - (a.scored - a.conceded) ||
      b.scored - a.scored || ids.indexOf(a.id) - ids.indexOf(b.id);
  });
}

function scheduleSwiss(event) {
  const rows = standings(event);
  event.round++;
  if (rows.length % 2) {
    const fewest = Math.min(...rows.map((row) => row.byes));
    const bye = rows.findLastIndex((row) => row.byes === fewest);
    addMatch(event, rows.splice(bye, 1)[0].id, null, "Swiss");
  }
  const pairs = swissPairs(rows);
  for (const [a, b] of pairs) addMatch(event, a.id, b.id, "Swiss");
}

function swissPairs(rows) {
  let attempts = 0;
  function withoutRematches([first, ...rest]) {
    if (!first) return [];
    if (++attempts > 5000) return null;
    for (const opponent of rest) {
      if (first.opponents.includes(opponent.id)) continue;
      const next = withoutRematches(rest.filter((row) => row !== opponent));
      if (next) return [[first, opponent], ...next];
    }
    return null;
  }
  const fresh = withoutRematches(rows);
  if (fresh) return fresh;
  const pairs = [];
  while (rows.length) {
    const a = rows.shift();
    const freshIndex = rows.findIndex((row) => !a.opponents.includes(row.id));
    pairs.push([a, rows.splice(Math.max(0, freshIndex), 1)[0]]);
  }
  return pairs;
}

function seedBracket(event, seeds, lane) {
  let positions = [0, 1];
  while (positions.length < seeds.length) {
    const last = positions.length * 2 - 1;
    positions = positions.flatMap((position) => [position, last - position]);
  }
  event.bracket = positions.map((position) => seeds[position] ?? null);
  scheduleBracket(event, lane);
}

function scheduleBracket(event, lane = "Elimination") {
  event.round++;
  for (let i = 0; i < event.bracket.length; i += 2) {
    const a = event.bracket[i];
    const b = event.bracket[i + 1];
    addMatch(event, a ?? b, a === null ? null : b, lane);
  }
}

// Pair active players within their loss group. Reduce the lower bracket
// before merging in another group of players from the upper bracket.
function scheduleDouble(event) {
  const rows = standings(event);
  const upper = rows.filter((row) => row.losses === 0);
  const lower = rows.filter((row) => row.losses === 1);
  const remaining = upper.length + lower.length;
  if (remaining === 1) {
    event.champion = (upper[0] ?? lower[0]).id;
    return;
  }
  if (remaining === 2 && upper.length <= 1) {
    event.round++;
    const finalists = [...upper, ...lower];
    addMatch(event, finalists[0].id, finalists[1].id, upper.length ? "Grand Final" : "Grand Final Reset");
    return;
  }
  if (upper.length > 1 && lower.length <= upper.length / 2) {
    const lastUpperRound = event.matches.findLast((match) => match.lane === "Upper Bracket").round;
    event.bracket = event.matches
      .filter((match) => match.round === lastUpperRound && match.lane === "Upper Bracket")
      .map((match) => match.winner);
    scheduleBracket(event, "Upper Bracket");
    return;
  }
  event.round++;
  const seeds = lower.slice();
  if (seeds.length % 2) {
    const bye = seeds.reduce((best, row) => row.byes < best.byes ? row : best);
    seeds.splice(seeds.indexOf(bye), 1);
    addMatch(event, bye.id, null, "Lower Bracket");
  }
  for (const [a, b] of swissPairs(seeds)) addMatch(event, a.id, b.id, "Lower Bracket");
}

function advance(event) {
  if (event.matches.some((match) => match.winner === null)) return;
  if (event.phase === "qualifying") {
    if (event.format.startsWith("swiss") && event.round < event.rounds) {
      scheduleSwiss(event);
      return;
    }
    const ranked = standings(event);
    if (event.format.endsWith("-cut")) {
      event.phase = "cut";
      event.round = 0;
      event.cutSeeds = ranked.slice(0, event.cut).map((row) => row.id);
      seedBracket(event, event.cutSeeds);
    } else {
      event.champion = ranked[0].id;
    }
    return;
  }
  if (event.format === "double") {
    scheduleDouble(event);
    return;
  }
  event.bracket = event.matches
    .filter((match) => match.phase === event.phase && match.round === event.round)
    .map((match) => match.winner);
  if (event.bracket.length === 1) event.champion = event.bracket[0];
  else scheduleBracket(event);
}

export function queue(event) {
  const pending = event.matches.filter((match) => match.winner === null);
  const round = pending[0]?.round;
  return pending.filter((match) => match.round === round);
}

export function dispatchNextMatch(event) {
  if (!event.autoDispatch) return null;
  const pending = queue(event);
  const waiting = pending.find((pairing) => pairing.table === null);
  if (!waiting) return null;
  const occupied = new Set(pending.map((pairing) => pairing.table));
  const free = stadiums(event).find(({ number }) => !occupied.has(number));
  if (!free) return null;
  changeTable(event, waiting.id, free.number, waiting.assignment, waiting.bSide ?? 0);
  return { id: waiting.id, stadium: free.number };
}

export function stadiums(event) {
  return Array.from({ length: event.tables }, (_, index) => ({
    number: index + 1, role: "referee", name: "", ...event.officials?.[index],
  }));
}

export function configureStadiums(event, settings) {
  if (!integer(settings.length, 1, MAX_STADIUMS)) {
    throw new Error(`Choose between 1 and ${MAX_STADIUMS} stadiums.`);
  }
  if (queue(event).some((match) => match.table > settings.length)) {
    throw new Error("Return active matches to the queue before removing their stadiums.");
  }
  const officials = settings.map(({ role, name }) => {
    if (!Object.hasOwn(OFFICIAL_ROLES, role) || name.trim().length > 80) {
      throw new Error("Choose Referee or Judge and enter a name up to 80 characters.");
    }
    return { role, name: name.trim() };
  });
  event.tables = officials.length;
  event.officials = officials;
}

export function matchSides(match) {
  const reversed = match.bSide === 1;
  return [
    { label: "B", player: reversed ? match.b : match.a, scoreIndex: reversed ? 1 : 0 },
    { label: "X", player: reversed ? match.a : match.b, scoreIndex: reversed ? 0 : 1 },
  ];
}

function scheduledMatch(event, id, expectedAssignment) {
  const match = queue(event).find((match) => match.id === id);
  if (!match) throw new Error("This match is no longer in the queue.");
  if (match.assignment !== expectedAssignment) throw new Error("The stadium or player sides have changed.");
  return match;
}

export function changeTable(event, id, table, expectedAssignment, bSide = 0) {
  const match = scheduledMatch(event, id, expectedAssignment);
  if (table !== null && !integer(table, 1, event.tables)) {
    throw new Error("That stadium is unavailable.");
  }
  if (table !== null && (match.table !== null || queue(event).some((other) => other.table === table))) {
    throw new Error("That match or stadium is already in use.");
  }
  if (!integer(bSide, 0, 1)) throw new Error("Choose a player for B side.");
  match.table = table;
  if (table !== null) match.bSide = bSide;
  match.assignment++;
}

export function swapSides(event, id, expectedAssignment) {
  const match = scheduledMatch(event, id, expectedAssignment);
  if (match.table === null) throw new Error("Call the match to a stadium before swapping sides.");
  match.bSide = match.bSide === 1 ? 0 : 1;
  match.assignment++;
}

export function matchTarget(event, match) {
  if (match?.phase !== "cut") return event.target;
  const cutTarget = event.cutTarget ?? event.target;
  return match.round === Math.log2(event.cut) ? event.finalTarget ?? cutTarget : cutTarget;
}

export function tally(event, games, match) {
  const target = matchTarget(event, match);
  const scores = [0, 0];
  for (const { side, finish } of games) {
    if (!integer(side, 0, 1) || !Object.hasOwn(event.points, finish) ||
        scores.some((score) => score >= target)) throw new Error("Invalid game sequence.");
    scores[side] += event.points[finish];
  }
  return scores;
}

export function recordResult(event, id, assignment, games) {
  const match = queue(event).find((match) => match.id === id);
  if (!match || match.table === null || match.assignment !== assignment) {
    throw new Error("The stadium or player sides have changed. Reopen scoring from the queue.");
  }
  const target = matchTarget(event, match);
  const [scoreA, scoreB] = tally(event, games, match);
  if (Math.max(scoreA, scoreB) < target) throw new Error("A player must reach the target score.");
  Object.assign(match, { scoreA, scoreB, playedAtStadium: match.table, winner: scoreA >= target ? match.a : match.b, table: null });
  advance(event);
}

export function normalizeManualPlayers(names) {
  const players = names.map((name) => name.trim()).filter(Boolean);
  if (players.length > MAX_PLAYERS || players.some((name) => name.length > 80)) {
    throw new Error("Enter up to 32 players with names up to 80 characters.");
  }
  if (new Set(players.map((name) => name.toLowerCase())).size !== players.length) {
    throw new Error("Enter a different name for each guest player.");
  }
  return players;
}

export function registeredPlayerNames(guests, registrations) {
  const names = [...guests];
  const used = new Set(names.map((name) => name.toLowerCase()));
  for (const { name } of registrations) {
    let label = name;
    for (let suffix = 2; used.has(label.toLowerCase()); suffix++) {
      const tag = ` (${suffix})`;
      label = name.slice(0, 80 - tag.length) + tag;
    }
    used.add(label.toLowerCase());
    names.push(label);
  }
  return names;
}

export function buildRegisteredTournament(draft, registrations) {
  const names = registeredPlayerNames(draft.names, registrations);
  const rounds = Math.min(draft.settings.rounds, names.length - (names.length % 2 === 0 ? 1 : 0));
  const tournament = createTournament({ ...draft.settings, name: draft.name, names, rounds });
  return {
    ...tournament,
    playerUids: [...draft.names.map(() => null), ...registrations.map(({ uid }) => uid)],
  };
}

export function validateTournamentLineup(lineup, rules, locale = "en") {
  if (!rules) return;
  if (lineup.length !== rules.size) {
    throw new Error(localizedText("playerDeckCount", rules.size, locale));
  }
  const normalize = (part) => part.trim().toLowerCase().replace(/\s+/g, " ");
  const allowed = new Set(rules.allowed.map(normalize));
  const used = new Set();
  for (const combo of lineup) {
    const parts = combo.split("·").map(normalize);
    if (parts.length < 3 || parts.some((part) => !part)) {
      throw new Error(localizedText("playerDeckFormat", undefined, locale));
    }
    for (const [i, name] of parts.entries()) {
      if (i === parts.length - 2 && name === "integrated") continue;
      if (allowed.size && !allowed.has(name)) throw new Error(localizedText("playerDeckPartUnavailable", name, locale));
      if (!rules.repeats && used.has(name)) throw new Error(localizedText("playerDeckPartRepeated", name, locale));
      used.add(name);
    }
  }
}

export function hostedPlayerRecords(event) {
  if (event.champion == null) return [];
  const records = event.playerUids?.map((uid, player) => uid
    ? { uid, player, champion: event.champion === player, wins: 0, losses: 0 } : null) ?? [];
  for (const { a, b, winner } of event.matches) {
    if (b == null || winner == null) continue;
    const won = records[winner];
    const lost = records[winner === a ? b : a];
    if (won) won.wins++;
    if (lost) lost.losses++;
  }
  return records.filter(Boolean);
}

export function tournamentGameStats(event, logs) {
  const players = event.players.map((name) => ({ name, wins: 0, losses: 0, finishes: {}, combos: new Map() }));
  for (const { matchId, games } of logs) {
    const match = event.matches[matchId];
    if (!match || match.winner === null || match.b === null) continue;
    for (const game of games) {
      for (const [side, id] of [match.a, match.b].entries()) {
        const row = players[id];
        const won = game.side === side;
        row[won ? "wins" : "losses"]++;
        const finish = row.finishes[game.finish] ??= { wins: 0, losses: 0 };
        finish[won ? "wins" : "losses"]++;
        const name = game.combos?.[side];
        if (!name) continue;
        const key = name.toLowerCase().replace(/\s*·\s*/g, " · ").replace(/\s+/g, " ");
        const combo = row.combos.get(key) ?? { name, wins: 0, losses: 0, finishes: {} };
        combo[won ? "wins" : "losses"]++;
        const comboFinish = combo.finishes[game.finish] ??= { wins: 0, losses: 0 };
        comboFinish[won ? "wins" : "losses"]++;
        row.combos.set(key, combo);
      }
    }
  }
  return players;
}
