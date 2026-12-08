import type { EngineEval } from "./types";
import type { EngineLine } from "../engine/uci";

export function evalToPawns(ev: Pick<EngineEval, "mate" | "evaluation">): number {
  if (ev.mate !== null) return ev.mate > 0 ? 100 : -100;
  return ev.evaluation ?? 0;
}

/** White's win probability (0-100), Lichess/Chess.com curve on centipawns. */
export function evalToWinChance(ev: Pick<EngineEval, "mate" | "evaluation">): number {
  if (ev.mate !== null) return ev.mate > 0 ? 100 : 0;
  const cp = (ev.evaluation ?? 0) * 100;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** Convert a Cochess engine line (from the position `fen`) to a ChessLens-style eval. */
export function lineToEval(fen: string, line: EngineLine | undefined, depth = 0): EngineEval | null {
  if (!line) return null;
  return {
    fen,
    bestMove: line.pv[0] ?? null,
    continuation: line.pv.join(" "),
    evaluation: line.cp === null ? null : line.cp / 100,
    mate: line.mate,
    depth: line.depth || depth,
  };
}
