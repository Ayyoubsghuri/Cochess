import { describe, expect, it, afterAll, beforeAll } from "vitest";
import { Pos, see, parseSq } from "../lib/analysis/board";
import { forks, lineTactics, hangingPieces, backRankWeakness, threats } from "../lib/analysis/tactics";
import { positionFeatures } from "../lib/analysis/positional";
import { describeMove, moveReport, positionReport, hintLevels } from "../lib/analysis/report";
import { UciEngine, findEngine } from "../lib/engine/uci";
import { moveText } from "../lib/coach/template";
import { DEFAULT_SETTINGS } from "../lib/settings";

describe("static exchange", () => {
  it("pawn takes defended knight wins a knight for a pawn", () => {
    const p = Pos.fromFen("4k3/8/2p5/3n4/4P3/8/8/4K3 w - - 0 1");
    expect(see(p, parseSq("d5"), "w")).toBe(220);
  });
  it("queen taking a pawn defended by a pawn loses", () => {
    const p = Pos.fromFen("4k3/8/2p5/3p4/8/8/3Q4/4K3 w - - 0 1");
    expect(see(p, parseSq("d5"), "w")).toBeLessThan(0);
  });
});

describe("tactics", () => {
  it("finds a knight fork of king and rook", () => {
    const p = Pos.fromFen("r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1");
    const b = Pos.fromFen("r3k3/2N5/8/8/8/8/8/4K3 b - - 0 1");
    expect(forks(p, "w")).toHaveLength(0);
    const f = forks(b, "w");
    expect(f[0].kind).toBe("fork");
    expect(f[0].text).toMatch(/king/);
  });
  it("finds an absolute pin", () => {
    const p = Pos.fromFen("4k3/8/2n5/1B6/8/8/8/4K3 b - - 0 1");
    const t = lineTactics(p, "w");
    expect(t.some((m) => m.kind === "pin" && m.text.includes("knight on c6"))).toBe(true);
  });
  it("finds a hanging piece", () => {
    const p = Pos.fromFen("4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1");
    expect(hangingPieces(p, "b")[0].stake).toBe(900);
  });
  it("detects back-rank weakness and the mate threat", () => {
    const fen = "6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1";
    expect(backRankWeakness(Pos.fromFen(fen), "b")).toHaveLength(1);
    expect(threats(fen, "w").some((m) => m.kind === "mate_threat")).toBe(true);
  });
});

describe("positional", () => {
  it("finds an isolated queen pawn and plans against it", () => {
    const f = positionFeatures("r1bq1rk1/pp2bppp/2n2n2/3p4/3P4/2N2N2/PP2BPPP/R1BQ1RK1 b - - 0 10");
    expect(f.white.pawns.isolated).toContain("d4");
    expect(f.plans.black.join(" ")).toMatch(/isolated pawn/);
  });
  it("describes castling", () => {
    const d = describeMove("r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4", "e1g1");
    expect(d.castle).toBe(true);
    expect(d.positional.join(" ")).toMatch(/castles/);
  });
});

const bin = findEngine(DEFAULT_SETTINGS);
describe.skipIf(!bin)("with engine", () => {
  // Created in beforeAll: vitest still runs a skipped describe's body while collecting tests.
  let engine!: UciEngine;
  beforeAll(() => {
    engine = new UciEngine(bin!);
  });
  afterAll(() => engine?.quit());
  it("classifies a queen blunder and explains the refutation", async () => {
    await engine.init({ ...DEFAULT_SETTINGS, threads: 1, hashMb: 32 });
    // 1.e4 e5 2.Qh5 Nc6 3.Bc4 - Black must stop Qxf7#; ...Nf6?? allows mate.
    const fen = "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3";
    const r = await moveReport(engine, fen, "g8f6", 400);
    expect(r.classification).toBe("blunder");
    expect(r.refutation?.san).toBe("Qxf7#");
    expect(r.best).not.toBeNull();
    const text = moveText(r);
    expect(text).toMatch(/allows \*\*Qxf7#\*\* — checkmate/);
    expect(r.consequence.summary).toMatch(/checkmate/);
    const p = await positionReport(engine, fen, 300);
    expect(p.threats.white.some((m) => m.kind === "mate_threat")).toBe(true);
    expect(hintLevels(p)[0]).toMatch(/defend/i);
  }, 30000);
});
