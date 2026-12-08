/**
 * Game summary: accuracy (Chess.com-style + Lichess), ACPL, move counts,
 * per-phase accuracy and the opening. Pure - runs on server or client.
 * Ported from ChessLens (github.com/Ayyoubsghuri/chesslens).
 */
import type { AnalyzedMove, MoveQuality, OpeningInfo, PieceColor } from "./types";
import { AccuracyModel, accuracyFromLosses, moveLosses } from "./accuracy-model";
import { AccuracyMethod, PhaseAccuracy, lichessAccuracy, phaseAccuracies } from "./game-phases";

export const QUALITY_ORDER: MoveQuality[] = [
  "brilliant",
  "great",
  "best",
  "excellent",
  "good",
  "book",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder",
];

export interface GameSummary {
  accuracy: Record<AccuracyMethod, { white: number; black: number }>;
  acpl: { white: number; black: number };
  counts: Record<PieceColor, Record<MoveQuality, number>>;
  phases: Record<AccuracyMethod, PhaseAccuracy[]>;
  opening: OpeningInfo | null;
  model: AccuracyModel;
}

export function computeACPL(moves: AnalyzedMove[]): { white: number; black: number } {
  const sum = { w: 0, b: 0 };
  const n = { w: 0, b: 0 };
  for (const m of moves) {
    if (m.evalLoss === null || m.quality === "book") continue;
    // Cap a single move's loss at 10 pawns so a missed mate doesn't swamp the average.
    sum[m.color] += Math.round(Math.min(m.evalLoss, 10) * 100);
    n[m.color]++;
  }
  return { white: n.w ? Math.round(sum.w / n.w) : 0, black: n.b ? Math.round(sum.b / n.b) : 0 };
}

export function countByQuality(moves: AnalyzedMove[]): Record<PieceColor, Record<MoveQuality, number>> {
  const zero = () => Object.fromEntries(QUALITY_ORDER.map((q) => [q, 0])) as Record<MoveQuality, number>;
  const out = { w: zero(), b: zero() };
  for (const m of moves) out[m.color][m.quality]++;
  return out;
}

export function getOpening(moves: AnalyzedMove[]): OpeningInfo | null {
  for (let i = moves.length - 1; i >= 0; i--) if (moves[i].opening) return moves[i].opening;
  return null;
}

export function buildSummary(moves: AnalyzedMove[], model: AccuracyModel): GameSummary {
  const empty = { white: 0, black: 0 };
  return {
    accuracy: {
      chesscom: moves.length ? accuracyFromLosses(moveLosses(moves), model) : empty,
      lichess: moves.length ? lichessAccuracy(moves) : empty,
    },
    acpl: computeACPL(moves),
    counts: countByQuality(moves),
    phases: {
      chesscom: phaseAccuracies(moves, "chesscom", model).phases,
      lichess: phaseAccuracies(moves, "lichess", model).phases,
    },
    opening: getOpening(moves),
    model,
  };
}
