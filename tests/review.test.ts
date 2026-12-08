import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { DEFAULT_MODEL, accuracyFromLosses, fitModel, moveAccuracy } from "../lib/review/accuracy-model";
import { evalToWinChance } from "../lib/review/winchance";
import { classifyMove, isOnlyMove } from "../lib/review/classify";
import { BookWalker } from "../lib/review/openings";
import { buildSummary, computeACPL } from "../lib/review/summary";
import type { AnalyzedMove, EngineEval } from "../lib/review/types";

const ev = (pawns: number | null, mate: number | null = null, bestMove: string | null = "e2e4"): EngineEval => ({
  fen: "",
  bestMove,
  continuation: bestMove ?? "",
  evaluation: pawns,
  mate,
  depth: 16,
});

describe("win chance", () => {
  it("is 50 at equality and saturates for mates", () => {
    expect(evalToWinChance(ev(0))).toBeCloseTo(50, 5);
    expect(evalToWinChance(ev(null, 3))).toBe(100);
    expect(evalToWinChance(ev(null, -3))).toBe(0);
    expect(evalToWinChance(ev(3))).toBeCloseTo(75.1, 0);
  });
});

describe("accuracy model", () => {
  it("gives 100 for perfect moves and drops monotonically", () => {
    expect(moveAccuracy(0)).toBe(100);
    expect(moveAccuracy(5)).toBeLessThan(moveAccuracy(1));
    expect(moveAccuracy(40)).toBeLessThan(moveAccuracy(5));
  });
  it("one blunder costs more than several small slips (harmonic mean)", () => {
    const blunder = accuracyFromLosses({ w: [0, 0, 0, 0, 40], b: [] });
    const slips = accuracyFromLosses({ w: [3, 3, 3, 3, 3], b: [] });
    expect(blunder.white).toBeLessThan(slips.white + 10);
    expect(accuracyFromLosses({ w: [null, null, 0], b: [] }).white).toBe(100);
  });
  it("calibration moves the model toward the target", () => {
    const losses = { w: [0, 2, 5, 1, 0, 8, 0, 3], b: [1, 0, 12, 0, 4, 0, 2, 0] };
    const before = accuracyFromLosses(losses, DEFAULT_MODEL);
    const target = { white: before.white - 6, black: before.black - 6 };
    const m = fitModel([{ id: "g", ...losses, target }]);
    const after = accuracyFromLosses(losses, m);
    expect(m.samples).toBe(1);
    expect(Math.abs(after.white - target.white)).toBeLessThan(Math.abs(before.white - target.white));
  });
});

describe("classification", () => {
  const fen = new Chess().fen();
  it("grades by win% lost", () => {
    expect(classifyMove(ev(0.3), ev(0.3), "e2e4", "w", false, fen).quality).toBe("best");
    expect(classifyMove(ev(0.3), ev(-0.6), "a2a3", "w", false, fen).quality).toBe("mistake");
    expect(classifyMove(ev(0.3), ev(-5), "a2a3", "w", false, fen).quality).toBe("blunder");
    expect(classifyMove(ev(0.3), ev(0.3), "e2e4", "w", true, fen).quality).toBe("book");
  });
  it("calls it a miss when a win slipped but the game is still playable", () => {
    expect(classifyMove(ev(4), ev(0.5), "a2a3", "w", false, fen).quality).toBe("miss");
  });
  it("only-move: best clearly ahead of the second line", () => {
    expect(isOnlyMove(ev(0.5), ev(-3), "w")).toBe(true);
    expect(isOnlyMove(ev(0.5), ev(0.3), "w")).toBe(false);
  });
});

describe("opening book", () => {
  it("names the Ruy Lopez", () => {
    const w = new BookWalker();
    for (const u of ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5"]) expect(w.step(u)).toBe(true);
    expect(w.current()?.name).toMatch(/Ruy Lopez/);
    expect(w.step("h7h5")).toBe(false);
  });
});

describe("summary", () => {
  it("computes ACPL, counts and both accuracies", () => {
    const c = new Chess();
    const sans = ["e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6", "Qxf7#"];
    const evals = [0.3, 0.3, 0.1, 0.1, 0.3, 0.3, null];
    const moves: AnalyzedMove[] = sans.map((san, i) => {
      const before = c.fen();
      const mv = c.move(san);
      const evB = ev(evals[i] ?? 0);
      const evA = i === 5 ? ev(null, 1) : i === 6 ? ev(null, 1, null) : ev(evals[i + 1] ?? 0);
      const cls = classifyMove(evB, evA, mv.from + mv.to, mv.color, i < 2, before);
      return {
        index: i, color: mv.color, san, uci: mv.from + mv.to, fenBefore: before, fenAfter: c.fen(),
        evalBefore: evB, evalAfter: evA, quality: cls.quality, evalDelta: cls.delta, evalLoss: cls.evalLoss,
        winPercentLoss: cls.winPercentLoss, isBestMove: cls.isBest, isCheck: san.includes("+"), opening: null,
      };
    });
    expect(moves[5].quality).toBe("blunder");
    const s = buildSummary(moves, DEFAULT_MODEL);
    expect(s.counts.b.blunder).toBe(1);
    expect(s.accuracy.chesscom.black).toBeLessThan(s.accuracy.chesscom.white);
    expect(s.accuracy.lichess.black).toBeLessThan(s.accuracy.lichess.white);
    expect(computeACPL(moves).black).toBeGreaterThan(computeACPL(moves).white);
  });
});
