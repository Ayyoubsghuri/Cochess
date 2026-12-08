/**
 * Builds the structured, engine-verified "facts" the coach talks about.
 *
 *  - MoveReport:     why a played move is good/bad, what it does, what it
 *                    allows, what it leads to, and what was better.
 *  - PositionReport: who stands better and why, threats, plans, best lines.
 *
 * Every concrete claim here comes from the engine or from deterministic
 * board analysis, so an LLM narrating it cannot invent variations.
 */
import { Chess } from "chess.js";
import { COLOR_NAME, Color, NAME, Pos, VALUE, label, materialBalance, other, parseSq, see } from "./board";
import { PositionFeatures, positionFeatures, positionalChanges } from "./positional";
import { Motif, allMotifs, discoveredAttacks, threats } from "./tactics";
import type { EngineLine, UciEngine } from "../engine/uci";
import type { AnalyzedMove, EngineEval, MoveQuality } from "../review/types";
import { evalToWinChance, lineToEval } from "../review/winchance";
import { classifyMove, isOnlyMove, onlyMoveCandidate } from "../review/classify";
import { BookWalker } from "../review/openings";
import { moveAccuracy as chesscomMoveAccuracy } from "../review/accuracy-model";

// ---------------------------------------------------------------------------
// Evaluation helpers
// ---------------------------------------------------------------------------

/** Win probability (0-100) for White, from a line's WDL or centipawns. */
export function whiteWinPct(line: Pick<EngineLine, "cp" | "mate" | "wdl">): number {
  if (line.mate !== null && line.mate !== undefined) return line.mate > 0 ? 100 : 0;
  if (line.wdl) return (line.wdl[0] + line.wdl[1] / 2) / 10;
  const cp = Math.max(-1500, Math.min(1500, line.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export const povWin = (line: Pick<EngineLine, "cp" | "mate" | "wdl">, c: Color) =>
  c === "w" ? whiteWinPct(line) : 100 - whiteWinPct(line);

export function evalText(line: Pick<EngineLine, "cp" | "mate">): string {
  if (line.mate !== null && line.mate !== undefined) return line.mate > 0 ? `#${line.mate}` : `#-${Math.abs(line.mate)}`;
  const v = (line.cp ?? 0) / 100;
  return (v > 0 ? "+" : "") + v.toFixed(2);
}

export function verdict(line: Pick<EngineLine, "cp" | "mate">): string {
  if (line.mate !== null && line.mate !== undefined)
    return `${line.mate > 0 ? "White" : "Black"} has a forced mate in ${Math.abs(line.mate)}`;
  const cp = line.cp ?? 0;
  const a = Math.abs(cp);
  const who = cp > 0 ? "White" : "Black";
  if (a < 30) return "The position is equal";
  if (a < 80) return `${who} is slightly better`;
  if (a < 170) return `${who} is clearly better`;
  if (a < 400) return `${who} is winning`;
  return `${who} is completely winning`;
}

/** Lichess-style per-move accuracy from the mover's win% drop. */
export const moveAccuracy = (drop: number) =>
  Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, drop)) - 3.1669));

// ---------------------------------------------------------------------------
// Move facts
// ---------------------------------------------------------------------------

export interface MoveFacts {
  san: string;
  uci: string;
  side: string;
  piece: string;
  from: string;
  to: string;
  capture: string | null;
  /** Net material the capture wins after the exchange settles (cp). */
  exchangeGain: number;
  check: boolean;
  mate: boolean;
  castle: boolean;
  promotion: string | null;
  /** The moved piece can be won after the move (sacrifice / blunder). */
  piecePutEnPrise: number;
  attacksNow: string[];
  threatsCreated: string[];
  tacticsCreated: string[];
  tacticsAllowed: string[];
  positional: string[];
}

function uciToMove(fen: string, uci: string) {
  const c = new Chess(fen);
  return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
}

const motifKey = (m: Motif) => `${m.kind}|${m.side}|${m.squares.join(",")}`;

export function describeMove(fen: string, uci: string, featuresBefore?: PositionFeatures): MoveFacts {
  const mv = uciToMove(fen, uci);
  const mover = mv.color as Color;
  const after = Pos.fromFen(mv.after);
  const to = parseSq(mv.to);

  let exchangeGain = 0;
  if (mv.captured) exchangeGain = VALUE[mv.captured as keyof typeof VALUE] - Math.max(0, see(after, to, other(mover)));
  if (mv.promotion) exchangeGain += VALUE[mv.promotion as keyof typeof VALUE] - VALUE.p;
  const enPrise = mv.piece === "k" ? 0 : Math.max(0, see(after, to, other(mover)));

  const attacksNow = after
    .attacksFrom(to)
    .filter((t) => after.at(t) && after.at(t)!.color !== mover && after.at(t)!.type !== "p")
    .map((t) => label(after, t));

  const motifsBefore = new Set(allMotifs(fen).map(motifKey));
  const motifsAfter = allMotifs(mv.after);
  const fresh = motifsAfter.filter((m) => !motifsBefore.has(motifKey(m)));
  const created = fresh.filter((m) => m.side === mover && m.kind !== "hanging").map((m) => m.text);
  created.push(...discoveredAttacks(fen, mv.after, mv.from, mv.to).map((m) => m.text));
  const allowed = fresh.filter((m) => m.side !== mover).map((m) => m.text);

  const threatList = mv.san.endsWith("#") ? [] : threats(mv.after, mover).map((m) => m.text);

  const fb = featuresBefore ?? positionFeatures(fen);
  const fa = positionFeatures(mv.after);

  return {
    san: mv.san,
    uci,
    side: COLOR_NAME[mover],
    piece: NAME[mv.piece as keyof typeof NAME],
    from: mv.from,
    to: mv.to,
    capture: mv.captured ? `${NAME[mv.captured as keyof typeof NAME]} on ${mv.to}` : null,
    exchangeGain,
    check: mv.san.includes("+") || mv.san.includes("#"),
    mate: mv.san.includes("#"),
    castle: mv.isKingsideCastle() || mv.isQueensideCastle(),
    promotion: mv.promotion ? NAME[mv.promotion as keyof typeof NAME] : null,
    piecePutEnPrise: mv.captured ? 0 : enPrise,
    attacksNow,
    threatsCreated: threatList,
    tacticsCreated: [...new Set(created)],
    tacticsAllowed: [...new Set(allowed)],
    positional: positionalChanges(fb, fa, mover),
  };
}

// ---------------------------------------------------------------------------
// Line narration - "what it leads to"
// ---------------------------------------------------------------------------

export interface LineStep {
  ply: number;
  san: string;
  side: string;
  notes: string[];
}

export interface NarratedLine {
  san: string[];
  eval: string;
  winPctWhite: number;
  verdict: string;
  steps: LineStep[];
  /** Material change over the line from White's POV (cp). */
  materialSwing: number;
  summary: string;
}

function materialSummary(swing: number): string {
  const a = Math.abs(swing);
  if (a < 80) return "material stays balanced";
  const who = swing > 0 ? "White" : "Black";
  if (a < 200) return `${who} comes out a pawn up`;
  if (a < 280) return `${who} comes out about two pawns up`;
  if (a < 400) return `${who} wins a minor piece's worth of material`;
  if (a < 700) return `${who} wins about a rook's worth of material`;
  return `${who} wins heavy material (queen-level)`;
}

export function narrateLine(fen: string, line: EngineLine, maxPlies = 8): NarratedLine {
  const c = new Chess(fen);
  const start = materialBalance(Pos.fromFen(fen));
  const steps: LineStep[] = [];
  const mats: number[] = [start];
  const captures: boolean[] = [];
  let ply = 0;
  for (const u of line.pv.slice(0, maxPlies)) {
    const fenBefore = c.fen();
    let mv;
    try {
      mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    } catch {
      break;
    }
    const notes: string[] = [];
    if (mv.captured) notes.push(`takes the ${NAME[mv.captured as keyof typeof NAME]}`);
    if (mv.promotion) notes.push(`promotes to a ${NAME[mv.promotion as keyof typeof NAME]}`);
    if (mv.san.endsWith("#")) notes.push("checkmate");
    else if (mv.san.endsWith("+")) notes.push("check");
    if (mv.isKingsideCastle() || mv.isQueensideCastle()) notes.push("castles");
    // Tactical patterns that appear for the mover right after this move.
    const beforeKeys = new Set(allMotifs(fenBefore).map(motifKey));
    for (const m of allMotifs(mv.after)) {
      if (m.side === mv.color && !beforeKeys.has(motifKey(m)) && (m.kind === "fork" || m.kind === "pin" || m.kind === "skewer" || m.kind === "trapped" || m.kind === "overloaded"))
        notes.push(m.text);
    }
    for (const d of discoveredAttacks(fenBefore, mv.after, mv.from, mv.to)) notes.push(d.text);
    steps.push({ ply: ply++, san: mv.san, side: COLOR_NAME[mv.color as Color], notes });
    mats.push(materialBalance(Pos.fromFen(c.fen())));
    captures.push(!!mv.captured);
    if (c.isGameOver()) break;
  }
  // Don't judge material in the middle of an exchange: step back over
  // trailing captures (the recapture is usually just beyond the horizon).
  let k = steps.length;
  while (k > 0 && captures[k - 1] && !c.isCheckmate()) k--;
  const swing = mats[k] - start;
  const v = verdict(line);
  const mated = c.isCheckmate();
  const summary = mated
    ? `the line ends in checkmate - ${c.turn() === "w" ? "Black" : "White"} wins.`
    : `${materialSummary(swing)}; at the end of the line: ${v.toLowerCase()} (${evalText(line)}).`;
  return {
    san: line.san.length ? line.san : steps.map((s) => s.san),
    eval: evalText(line),
    winPctWhite: Math.round(whiteWinPct(line) * 10) / 10,
    verdict: v,
    steps,
    materialSwing: swing,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

/** Same labels as the ChessLens game review (incl. book and miss). */
export type Classification = MoveQuality;

export interface MoveReport {
  kind: "move";
  fenBefore: string;
  fenAfter: string;
  mover: string;
  moveNumber: number;
  played: MoveFacts;
  classification: Classification;
  missedWin: boolean;
  winBefore: number; // mover POV, best play
  winAfter: number; // mover POV, after the played move
  winDrop: number;
  accuracy: number;
  evalBefore: string;
  evalAfter: string;
  /** Engine continuation after the played move - what it leads to. */
  consequence: NarratedLine;
  /** The opponent's best reply to the played move. */
  refutation: MoveFacts | null;
  best: { facts: MoveFacts; line: NarratedLine } | null;
  alternatives: NarratedLine[];
  plansAfter: string[];
  opponentPlansAfter: string[];
  engine: string;
}

export interface PositionReport {
  kind: "position";
  fen: string;
  sideToMove: string;
  moveNumber: number;
  eval: string;
  winPctWhite: number;
  verdict: string;
  lines: NarratedLine[];
  bestMove: MoveFacts | null;
  features: PositionFeatures;
  motifs: Motif[];
  threats: { white: Motif[]; black: Motif[] };
  inCheck: boolean;
  gameOver: string | null;
  engine: string;
}

/**
 * @param history UCI moves from the standard start up to `fen` (optional) -
 *                used to recognise book moves, as in the game review.
 */
export async function moveReport(engine: UciEngine, fen: string, uci: string, movetime: number, multipv = 3, history?: string[]): Promise<MoveReport> {
  const mover = fen.split(" ")[1] === "b" ? "b" : "w";
  const lines = await engine.analyse(fen, { movetime, multipv });
  let playedLine = lines.find((l) => l.pv[0] === uci);
  if (!playedLine) {
    const r = await engine.analyse(fen, { movetime: Math.round(movetime * 0.7), multipv: 1, searchmoves: [uci] });
    playedLine = r[0];
  }
  const bestLine = lines[0];
  const featuresBefore = positionFeatures(fen);
  const played = describeMove(fen, uci, featuresBefore);
  const mv = uciToMove(fen, uci);

  // Classification: the ChessLens classifier (same as the full-game review).
  const evBefore = lineToEval(fen, bestLine)!;
  const evAfter: EngineEval = { ...lineToEval(fen, playedLine)!, fen: mv.after, bestMove: playedLine.pv[1] ?? null, continuation: playedLine.pv.slice(1).join(" ") };
  let isBook = false;
  if (history) {
    const walker = new BookWalker();
    isBook = [...history, uci].every((u) => walker.step(u));
  }
  const cls = classifyMove(evBefore, evAfter, uci, mover, isBook, fen);
  let quality = cls.quality;
  if (quality === "best" && lines[1]) {
    const am: AnalyzedMove = {
      index: 0, color: mover, san: mv.san, uci, fenBefore: fen, fenAfter: mv.after, evalBefore: evBefore, evalAfter: evAfter,
      quality, evalDelta: cls.delta, evalLoss: cls.evalLoss, winPercentLoss: cls.winPercentLoss, isBestMove: cls.isBest, isCheck: false, opening: null,
    };
    if (onlyMoveCandidate(am, undefined) && isOnlyMove(evBefore, lineToEval(fen, lines[1])!, mover)) quality = "great";
  }
  const winBefore = mover === "w" ? evalToWinChance(evBefore) : 100 - evalToWinChance(evBefore);
  const winAfter = mover === "w" ? evalToWinChance(evAfter) : 100 - evalToWinChance(evAfter);
  const drop = cls.rawWinLoss;
  const isBest = cls.isBest;

  // "What it leads to": the engine's continuation after the played move.
  const consequenceLine: EngineLine = { ...playedLine, pv: playedLine.pv.slice(1), san: playedLine.san.slice(1) };
  const consequence = narrateLine(mv.after, consequenceLine);
  const refutation = playedLine.pv[1] && !mv.san.endsWith("#") ? describeMove(mv.after, playedLine.pv[1]) : null;

  const best = !isBest && bestLine.pv.length
    ? { facts: describeMove(fen, bestLine.pv[0], featuresBefore), line: narrateLine(fen, bestLine) }
    : null;
  const fa = positionFeatures(mv.after);

  return {
    kind: "move",
    fenBefore: fen,
    fenAfter: mv.after,
    mover: COLOR_NAME[mover],
    moveNumber: Number(fen.split(" ")[5] ?? 1),
    played,
    classification: quality,
    missedWin: quality === "miss" || (winBefore >= 80 && winAfter < 60),
    winBefore: Math.round(winBefore * 10) / 10,
    winAfter: Math.round(winAfter * 10) / 10,
    winDrop: Math.round(drop * 10) / 10,
    accuracy: Math.round(chesscomMoveAccuracy(drop)),
    evalBefore: evalText(bestLine),
    evalAfter: evalText(playedLine),
    consequence,
    refutation,
    best,
    alternatives: lines.slice(1).filter((l) => l.pv[0] !== uci).map((l) => narrateLine(fen, l, 6)),
    plansAfter: mover === "w" ? fa.plans.white : fa.plans.black,
    opponentPlansAfter: mover === "w" ? fa.plans.black : fa.plans.white,
    engine: engine.name,
  };
}

export async function positionReport(engine: UciEngine, fen: string, movetime: number, multipv = 3): Promise<PositionReport> {
  const c = new Chess(fen);
  const gameOver = c.isCheckmate()
    ? `Checkmate - ${c.turn() === "w" ? "Black" : "White"} wins`
    : c.isStalemate()
      ? "Stalemate - draw"
      : c.isInsufficientMaterial()
        ? "Draw by insufficient material"
        : c.isThreefoldRepetition()
          ? "Draw by repetition"
          : c.isDraw()
            ? "Draw"
            : null;
  const lines = gameOver ? [] : await engine.analyse(fen, { movetime, multipv });
  const top = lines[0] ?? { cp: 0, mate: null, wdl: null };
  const stm = c.turn() as Color;
  const motifs = allMotifs(fen);
  return {
    kind: "position",
    fen,
    sideToMove: COLOR_NAME[stm],
    moveNumber: Number(fen.split(" ")[5] ?? 1),
    eval: gameOver ? "-" : evalText(top),
    winPctWhite: Math.round(whiteWinPct(top) * 10) / 10,
    verdict: gameOver ?? verdict(top),
    lines: lines.map((l) => narrateLine(fen, l)),
    bestMove: lines[0]?.pv[0] ? describeMove(fen, lines[0].pv[0]) : null,
    features: positionFeatures(fen),
    motifs,
    threats: {
      // The side to move has "threats" = what it can do now; the other side's
      // threats are what it would do if we passed. Both matter.
      white: threats(fen, "w"),
      black: threats(fen, "b"),
    },
    inCheck: c.inCheck(),
    gameOver,
    engine: engine.name,
  };
}

// ---------------------------------------------------------------------------
// Hints - graded, so the student still does the thinking
// ---------------------------------------------------------------------------

export function hintLevels(report: PositionReport): string[] {
  const best = report.bestMove;
  if (!best) return ["No moves available."];
  const stm = report.sideToMove;
  const mine = report.motifs.filter((m) => m.side.startsWith(stm[0].toLowerCase()));
  const oppThreat = (stm === "White" ? report.threats.black : report.threats.white)[0];
  const h1 = best.mate
    ? "There is a checkmate on the board. Look at every check."
    : best.tacticsCreated.length || best.exchangeGain >= 100
      ? "There is a tactic here. Look at checks, captures and threats - in that order."
      : oppThreat
        ? `First, defend: ${oppThreat.text}`
        : mine.length
          ? `Something is already in your favour: ${mine[0].text}`
          : "No immediate tactics - think about your worst-placed piece and the plan.";
  const h2 = `Consider a move with your ${best.piece} (from ${best.from}).`;
  const why = best.tacticsCreated[0] ?? best.threatsCreated[0] ?? best.positional[0] ?? "";
  const h3 = `The engine's choice is ${best.san}${why ? ` - ${why}` : ""}.`;
  return [h1, h2, h3];
}
