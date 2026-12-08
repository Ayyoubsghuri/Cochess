/**
 * Move classification (book / brilliant / great / best / excellent / good /
 * inaccuracy / mistake / blunder / miss), tuned to land close to Chess.com Game
 * Review. Ported from ChessLens (github.com/Ayyoubsghuri/chesslens).
 */
import { Chess } from "chess.js";
import type { AnalyzedMove, EngineEval, MoveQuality, PieceColor } from "./types";
import { evalToPawns, evalToWinChance, lineToEval } from "./winchance";
import { brilliantSacrifice, detectSacrifice } from "./sacrifice";
import type { UciEngine } from "../engine/uci";

/**
 * Depth compensation from ChessLens: a shallower engine under-estimates
 * tactical swings vs Chess.com's server engine, so win%-loss is scaled up a
 * little before classification. Kept identical so labels match ChessLens.
 */
export const LOSS_COMPENSATION = 1.25;

function winPercentFor(ev: EngineEval, color: PieceColor): number {
  const whiteWin = evalToWinChance(ev);
  return color === "w" ? whiteWin : 100 - whiteWin;
}

const effectiveWinLoss = (raw: number) => Math.min(100, raw * LOSS_COMPENSATION);

export interface Classified {
  quality: MoveQuality;
  delta: number;
  isBest: boolean;
  evalLoss: number;
  winPercentLoss: number;
  rawWinLoss: number;
}

export function classifyMove(
  evalBefore: EngineEval,
  evalAfter: EngineEval,
  playedMove: string,
  color: PieceColor,
  isBook: boolean,
  fenBefore: string,
): Classified {
  const beforePawns = evalToPawns(evalBefore);
  const afterPawns = evalToPawns(evalAfter);
  const delta = Math.abs(beforePawns - afterPawns);
  const sign = color === "w" ? 1 : -1;
  const evalLoss = Math.max(0, sign * (beforePawns - afterPawns));

  const winBefore = winPercentFor(evalBefore, color);
  const winAfter = winPercentFor(evalAfter, color);
  const rawWinLoss = Math.max(0, winBefore - winAfter);
  const winPercentLoss = effectiveWinLoss(rawWinLoss);
  const isBest = evalBefore.bestMove !== null && playedMove === evalBefore.bestMove;
  const out = (quality: MoveQuality): Classified => ({ quality, delta, isBest, evalLoss, winPercentLoss, rawWinLoss });

  if (isBook) return out("book");

  // Miss: a winning position (or a sharp sacrificial blow) was available, the
  // player didn't find it, but the position is still playable afterwards.
  const playerMate = evalBefore.mate !== null ? (color === "w" ? evalBefore.mate : -evalBefore.mate) : null;
  const hadForcedWin = playerMate !== null && playerMate > 0;
  const hadWin = hadForcedWin || winBefore > 80;
  let missedSacrifice = false;
  if (!isBest && !hadWin && winBefore >= 55 && evalBefore.bestMove && winPercentLoss > 8) {
    const bestLine = (evalBefore.continuation ?? "").split(/\s+/).filter(Boolean);
    if (bestLine[0] === evalBefore.bestMove) {
      missedSacrifice = detectSacrifice(fenBefore, evalBefore.bestMove, bestLine.slice(1).join(" "), color);
    }
  }
  const stillPlayable = winAfter >= 35;
  if ((hadWin || missedSacrifice) && !isBest && winPercentLoss > 6 && stillPlayable) return out("miss");

  // Brilliant: a real sacrifice of a valuable piece that pays off (mate, more material, or a clearly better position).
  const nearBest = isBest || rawWinLoss < 1.5;
  const isPromotion = playedMove.length > 4;
  if (nearBest && !isPromotion) {
    const moverMate = evalAfter.mate !== null ? (color === "w" ? evalAfter.mate : -evalAfter.mate) : null;
    const payoff = brilliantSacrifice(fenBefore, playedMove, evalAfter.continuation, color, moverMate !== null && moverMate > 0, winAfter);
    if (payoff && (payoff === "mate" || (!hadForcedWin && winBefore < 85))) return out("brilliant");
  }

  // Great (rare; only on best moves): found the crushing blow.
  if (isBest && winBefore < 55 && winAfter > 90 && rawWinLoss < 0.5) return out("great");

  if (winPercentLoss < 0.4) return out("best");
  if (winPercentLoss < 1.2) return out("excellent");
  if (winPercentLoss < 2.5) return out("good");
  if (winPercentLoss < 6) return out("inaccuracy");
  if (winPercentLoss < 12) return out("mistake");
  return out("blunder");
}

// ---------------------------------------------------------------------------
// "Great" = the only move: best move AND every alternative is clearly worse
// ---------------------------------------------------------------------------
const MIN_GAP = 15;
const MIN_WIN_AFTER = 30;
const TRIVIAL_ABOVE = 95;
const TRIVIAL_BELOW = 5;

function destination(fen: string, san: string): string | null {
  try {
    return new Chess(fen).move(san).to;
  } catch {
    return null;
  }
}

/** Is `m` a candidate for the "only move" check (best, non-trivial, not forced, not a plain recapture)? */
export function onlyMoveCandidate(m: AnalyzedMove, prev: AnalyzedMove | undefined): boolean {
  if (m.quality !== "best" || !m.isBestMove || !m.evalBefore) return false;
  const win = winPercentFor(m.evalBefore, m.color);
  if (win > TRIVIAL_ABOVE || win < TRIVIAL_BELOW) return false;
  try {
    if (new Chess(m.fenBefore).moves().length <= 1) return false;
  } catch {
    return false;
  }
  if (prev && m.san.includes("x") && prev.san.includes("x")) {
    const to = destination(m.fenBefore, m.san);
    if (to && to === destination(prev.fenBefore, prev.san)) return false;
  }
  return true;
}

/** Given the best and second-best evals of the position, does the best move qualify as the only move? */
export function isOnlyMove(best: EngineEval, second: EngineEval, color: PieceColor): boolean {
  const bestWin = winPercentFor(best, color);
  const secondWin = winPercentFor(second, color);
  return bestWin >= MIN_WIN_AFTER && bestWin - secondWin >= MIN_GAP;
}

/** Upgrades qualifying 'best' moves to 'great' in place (re-searches candidates with 2 lines). */
export async function markOnlyMoves(engine: UciEngine, moves: AnalyzedMove[], depth: number, onProgress?: (done: number, total: number) => void) {
  const candidates = moves.filter((m, i) => onlyMoveCandidate(m, moves[i - 1]));
  let done = 0;
  for (const m of candidates) {
    const lines = await engine.analyse(m.fenBefore, { depth, multipv: 2 });
    onProgress?.(++done, candidates.length);
    const best = lineToEval(m.fenBefore, lines[0], depth);
    const second = lineToEval(m.fenBefore, lines[1], depth);
    if (!best || !second || best.bestMove !== m.evalBefore?.bestMove) continue;
    if (isOnlyMove(best, second, m.color)) m.quality = "great";
  }
}
