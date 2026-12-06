import { FINISH_LABELS } from "./tournament.js";

const totals = () => ({
  scheduled: 0, played: 0, byes: 0, points: 0, logged: 0, games: 0,
  finishes: Object.fromEntries(Object.keys(FINISH_LABELS).map((finish) => [finish, 0])),
});

export function tournamentAnalytics(event, logs) {
  const summary = totals();
  const stages = new Map();
  const stadiums = new Map();
  const gamesByMatch = new Map(logs.map(({ matchId, games }) => [matchId, games]));
  for (const match of event.matches) {
    const lane = match.phase === "cut" ? "Top Cut" : match.lane;
    const key = `${match.phase}/${lane}/${match.round}`;
    if (!stages.has(key)) stages.set(key, { lane, round: match.round, ...totals() });
    const stage = stages.get(key);
    if (match.b == null) {
      summary.byes++;
      stage.byes++;
      continue;
    }
    const groups = [summary, stage];
    groups.forEach((row) => { row.scheduled++; });
    if (match.winner == null) continue;
    groups.forEach((row) => {
      row.played++;
      row.points += (match.scoreA ?? 0) + (match.scoreB ?? 0);
    });
    if (Number.isInteger(match.playedAtStadium) && match.playedAtStadium > 0) {
      const number = match.playedAtStadium;
      stadiums.set(number, (stadiums.get(number) ?? 0) + 1);
    }
    const games = gamesByMatch.get(match.id);
    if (!Array.isArray(games) || !games.length) continue;
    for (const row of groups) {
      row.logged++;
      row.games += games.length;
      for (const { finish } of games) {
        if (Object.hasOwn(row.finishes, finish)) row.finishes[finish]++;
      }
    }
  }

  const started = event.startedAt?.toMillis?.();
  const completed = event.completedAt?.toMillis?.();
  const duration = Number.isFinite(started) && Number.isFinite(completed) && completed >= started
    ? completed - started : null;
  return {
    summary, stages: [...stages.values()], stadiums: [...stadiums].sort(([a], [b]) => a - b), started, completed, duration,
  };
}

export function tournamentAnalyticsCsv({ summary, stages, stadiums, duration }) {
  const lanes = new Set(["Swiss", "Round Robin", "Top Cut", "Elimination", "Bracket",
    "Upper Bracket", "Lower Bracket", "Grand Final", "Grand Final Reset"]);
  const finishTypes = Object.keys(FINISH_LABELS);
  const metrics = ({ scheduled, played, byes, points, logged, games, finishes }) => [
    scheduled, played, byes, points, logged, logged ? games : "",
    ...finishTypes.map((key) => logged ? finishes[key] : ""),
  ].map((value) => Number.isFinite(value) ? value : "");
  // Only fixed labels and numeric totals go into the file.
  const rows = [
    ["Scope", "Lane", "Round", "Stadium", "Matches scheduled", "Matches played", "Byes", "Points",
      "Matches with game logs", "Games logged", ...finishTypes.map((key) => FINISH_LABELS[key] + " finishes"), "Tournament duration (seconds)"],
    ["Tournament", "", "", "", ...metrics(summary), Number.isFinite(duration) ? duration / 1000 : ""],
    ...stages.map((row) => ["Round", lanes.has(row.lane) ? row.lane : "Other", Number.isInteger(row.round) ? row.round : "", "", ...metrics(row), ""]),
    ...stadiums.map(([stadium, played]) => ["Stadium", "", "", stadium, "", played, "", "", "", "",
      ...finishTypes.map(() => ""), ""]),
  ];
  return rows.map((row) => row.join(",")).join("\r\n") + "\r\n";
}
