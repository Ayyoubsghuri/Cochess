/**
 * Whole-game analysis, ChessLens-style: every position is searched exactly
 * once (move i's "before" eval is move i-1's "after" eval), then moves are
 * classified, book moves detected, and a second pass finds "only moves".
 */
import { Chess } from "chess.js";
import type { UciEngine } from "../engine/uci";
import type { AnalyzedMove, EngineEval, PieceColor } from "./types";
import { lineToEval } from "./winchance";
import { classifyMove, markOnlyMoves } from "./classify";
import { BookWalker } from "./openings";

export interface GameMove {
  san: string;
  uci: string;
  before: string;
  after: string;
  color: PieceColor;
}

export function movesFromPgn(pgn: string): { moves: GameMove[]; headers: Record<string, string> } {
  const game = new Chess();
  game.loadPgn(pgn);
  const moves = game.history({ verbose: true }).map((m) => ({
    san: m.san,
    uci: m.from + m.to + (m.promotion ?? ""),
    before: m.before,
    after: m.after,
    color: m.color as PieceColor,
  }));
  return { moves, headers: game.getHeaders() };
}

const STANDARD_START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w";

export async function analyzeGame(
  engine: UciEngine,
  moves: GameMove[],
  depth: number,
  hooks: {
    onMove?: (m: AnalyzedMove) => void;
    onProgress?: (done: number, total: number, stage: string) => void;
    aborted?: () => boolean;
  } = {},
): Promise<AnalyzedMove[]> {
  if (!moves.length) return [];
  const fens = [moves[0].before, ...moves.map((m) => m.after)];
  const standardStart = fens[0].startsWith(STANDARD_START);
  const book = new BookWalker();
  const analyzed: AnalyzedMove[] = [];

  const evalOf = async (fen: string): Promise<EngineEval | null> => {
    const c = new Chess(fen);
    if (c.isCheckmate()) return { fen, bestMove: null, continuation: "", evaluation: null, mate: c.turn() === "w" ? -1 : 1, depth: 0 }; // game over: the side to move is mated
    if (c.isDraw() || c.isStalemate()) return { fen, bestMove: null, continuation: "", evaluation: 0, mate: null, depth: 0 };
    try {
      const lines = await engine.analyse(fen, { depth, multipv: 1 });
      return lineToEval(fen, lines[0], depth);
    } catch {
      return null;
    }
  };

  let prev = await evalOf(fens[0]);
  hooks.onProgress?.(1, fens.length, "evaluating");
  for (let i = 0; i < moves.length; i++) {
    if (hooks.aborted?.()) break;
    const mv = moves[i];
    const after = await evalOf(fens[i + 1]);
    hooks.onProgress?.(i + 2, fens.length, "evaluating");
    const isBook = standardStart ? book.step(mv.uci) : false;
    const opening = isBook ? book.current() : null;
    let a: AnalyzedMove;
    if (prev && after) {
      const c = classifyMove(prev, after, mv.uci, mv.color, isBook, mv.before);
      a = {
        index: i,
        color: mv.color,
        san: mv.san,
        uci: mv.uci,
        fenBefore: mv.before,
        fenAfter: mv.after,
        evalBefore: prev,
        evalAfter: after,
        quality: c.quality,
        evalDelta: c.delta,
        evalLoss: c.evalLoss,
        winPercentLoss: c.winPercentLoss,
        isBestMove: c.isBest,
        isCheck: mv.san.includes("+"),
        opening,
      };
    } else {
      a = {
        index: i,
        color: mv.color,
        san: mv.san,
        uci: mv.uci,
        fenBefore: mv.before,
        fenAfter: mv.after,
        evalBefore: prev,
        evalAfter: after,
        quality: isBook ? "book" : "good",
        evalDelta: null,
        evalLoss: null,
        winPercentLoss: null,
        isBestMove: false,
        isCheck: mv.san.includes("+"),
        opening,
      };
    }
    analyzed.push(a);
    hooks.onMove?.(a);
    prev = after;
  }

  try {
    await markOnlyMoves(engine, analyzed, depth, (d, t) => hooks.onProgress?.(d, t, "only moves"));
  } catch {
    /* never let the second pass break the review */
  }
  return analyzed;
}
