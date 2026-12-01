import { matchSides, MAX_STADIUMS } from "./tournament.js";

export function streamOverlayToken(value) {
  return /^[a-f0-9]{32}$/.test(value ?? "") ? value : "";
}

export function streamProjection(event, stadium, lastMatchId) {
  if (!Number.isInteger(stadium) || stadium < 1 || stadium > MAX_STADIUMS) {
    throw new Error("Choose a stadium for the overlay.");
  }
  const idle = { stadium, state: "idle", bName: "", xName: "", bScore: null, xScore: null };
  if (stadium > event.tables) return idle;
  const current = event.matches.find((match) => match.table === stadium && match.winner === null);
  const match = current ?? event.matches.find((row) =>
    row.id === lastMatchId && row.playedAtStadium === stadium && row.winner != null);
  if (!match) return idle;
  const [b, x] = matchSides(match);
  const scores = [match.scoreA, match.scoreB];
  return {
    stadium, state: current ? "called" : "final",
    bName: event.players[b.player], xName: event.players[x.player],
    bScore: current ? null : scores[b.scoreIndex],
    xScore: current ? null : scores[x.scoreIndex],
  };
}
