/**
 * Deterministic coach text built straight from the reports. Shown instantly
 * (and used when no LLM is configured); the LLM version streams in after.
 */
import type { MoveReport, NarratedLine, PositionReport } from "../analysis/report";

/** Strip a trailing period so sentences can be joined cleanly. */
const c = (t: string) => t.replace(/[.\s]+$/, "");

const LABEL: Record<string, string> = {
  brilliant: "Brilliant!!",
  great: "Great move!",
  best: "Best move",
  excellent: "Excellent",
  good: "Good",
  book: "Book move",
  miss: "Miss — a win slipped away",
  inaccuracy: "Inaccuracy ?!",
  mistake: "Mistake ?",
  blunder: "Blunder ??",
};

function lineText(l: NarratedLine, startPly = 0, moveNo = 1, blackFirst = false): string {
  const out: string[] = [];
  let n = moveNo;
  let black = blackFirst;
  l.steps.forEach((s, i) => {
    if (!black) out.push(`${n}.${s.san}`);
    else out.push(i === 0 ? `${n}...${s.san}` : s.san);
    if (black) n++;
    black = !black;
  });
  void startPly;
  return out.join(" ");
}

function stepNotes(l: NarratedLine, max = 3): string[] {
  return l.steps
    .filter((s) => s.notes.some((n) => n.length > 12))
    .slice(0, max)
    .map((s) => `**${s.san}**: ${s.notes.filter((n) => n.length > 12).join("; ")}`);
}

export function moveText(r: MoveReport): string {
  const p = r.played;
  const parts: string[] = [];
  const moveNo = r.moveNumber;
  const isBlack = r.mover === "Black";
  const sanNum = `${moveNo}${isBlack ? "..." : "."}${p.san}`;
  parts.push(`### ${sanNum} — ${LABEL[r.classification]}${r.missedWin ? " (missed win)" : ""}`);
  parts.push(`Win chance for ${r.mover}: **${r.winBefore}% → ${r.winAfter}%** (eval ${r.evalBefore} → ${r.evalAfter}, accuracy ${r.accuracy}%).`);

  const does: string[] = [];
  if (p.mate) does.push("delivers checkmate");
  else if (p.check) does.push("gives check");
  if (p.castle) does.push("castles");
  if (p.capture) does.push(`captures the ${p.capture}${p.exchangeGain >= 100 ? " and wins material" : p.exchangeGain <= -100 ? " but loses material in the exchange" : ""}`);
  if (p.promotion) does.push(`promotes to a ${p.promotion}`);
  if (p.attacksNow.length) does.push(`now hits the ${p.attacksNow.join(", ")}`);
  does.push(...p.positional);
  if (does.length) parts.push(`**What it does:** ${does.join("; ")}.`);
  if (p.tacticsCreated.length && !p.mate) parts.push(`**Tactics:** ${p.tacticsCreated.join(" ")}`);
  if (p.threatsCreated.length) parts.push(`**Threat:** ${p.threatsCreated.join(" ")}`);
  if (p.piecePutEnPrise >= 200 && r.classification !== "brilliant") parts.push(`**Careful:** the ${p.piece} on ${p.to} can be taken.`);
  if (r.classification === "brilliant") parts.push(`**Sacrifice:** the ${p.piece} is offered, but the engine confirms it works.`);

  if (r.refutation && ["inaccuracy", "mistake", "blunder"].includes(r.classification)) {
    const ref = r.refutation;
    const why = ref.mate
      ? "checkmate"
      : ref.exchangeGain >= 100
        ? `winning the ${ref.capture}`
        : [...ref.tacticsCreated, ...ref.threatsCreated].map(c)[0] ?? "";
    parts.push(`**The problem:** it allows **${ref.san}**${why ? ` — ${why}` : ""}.`);
  } else if (p.tacticsAllowed.length && ["inaccuracy", "mistake", "blunder"].includes(r.classification)) {
    parts.push(`**It allows:** ${p.tacticsAllowed.join(" ")}`);
  }
  if (r.consequence.steps.length) {
    parts.push(`**Where it leads:** ${lineText(r.consequence, 0, isBlack ? moveNo + 1 : moveNo, !isBlack)} — ${r.consequence.summary}`);
    parts.push(...stepNotes(r.consequence).map((x) => `- ${x}`));
  }
  if (r.best) {
    const b = r.best.facts;
    const idea = b.mate ? "checkmate" : [...b.tacticsCreated, ...b.threatsCreated, ...b.positional].slice(0, 2).map(c).join("; ");
    parts.push(`**Better was ${b.san}**${idea ? ` — ${idea}` : ""}. Line: ${lineText(r.best.line, 0, moveNo, isBlack)} — ${r.best.line.summary}`);
  }
  if (r.plansAfter.length) parts.push(`**Plan for ${r.mover}:** ${r.plansAfter.slice(0, 3).join(" ")}`);
  if (r.opponentPlansAfter.length) parts.push(`**Opponent's plan:** ${r.opponentPlansAfter.slice(0, 2).join(" ")}`);
  return parts.join("\n\n");
}

export function positionText(r: PositionReport): string {
  const parts: string[] = [];
  parts.push(`### ${r.verdict}${r.eval !== "-" ? ` (${r.eval})` : ""}`);
  if (r.gameOver) return parts.join("\n\n");
  const f = r.features;
  const stm = r.sideToMove;
  const isBlack = stm === "Black";
  parts.push(`Phase: ${f.phase}. ${stm} to move. Material: ${f.materialBalance === 0 ? "equal" : `${f.materialBalance > 0 ? "White" : "Black"} +${(Math.abs(f.materialBalance) / 100).toFixed(1)}`}.`);
  const threats = [...r.threats.white, ...r.threats.black];
  if (threats.length) parts.push(`**Threats:** ${threats.map((t) => t.text).join(" ")}`);
  if (r.motifs.length) parts.push(`**On the board:** ${r.motifs.slice(0, 4).map((m) => m.text).join(" ")}`);
  if (f.imbalances.length) parts.push(`**Imbalances:** ${f.imbalances.join(" ")}`);
  const ks = (c: "white" | "black") => `${c === "white" ? "White" : "Black"} king danger ${f[c].king.danger}/10`;
  parts.push(`**King safety:** ${ks("white")}, ${ks("black")}.`);
  const pw = (c: "white" | "black") => {
    const p = f[c].pawns;
    const x = [
      p.isolated.length && `isolated ${p.isolated.join(",")}`,
      p.doubled.length && `doubled ${p.doubled.join(",")}-file`,
      p.backward.length && `backward ${p.backward.join(",")}`,
      p.passed.length && `passed ${p.passed.join(",")}`,
    ].filter(Boolean);
    return x.length ? `${c === "white" ? "White" : "Black"}: ${x.join("; ")}` : "";
  };
  const structure = [pw("white"), pw("black")].filter(Boolean);
  if (structure.length) parts.push(`**Pawn structure:** ${structure.join(". ")}.`);
  r.lines.forEach((l, i) => {
    parts.push(`**${i === 0 ? "Best" : `Option ${i + 1}`}: ${lineText(l, 0, r.moveNumber, isBlack)}** (${l.eval}) — ${l.summary}`);
  });
  parts.push(`**Plans — White:** ${f.plans.white.slice(0, 3).join(" ")}`);
  parts.push(`**Plans — Black:** ${f.plans.black.slice(0, 3).join(" ")}`);
  return parts.join("\n\n");
}
