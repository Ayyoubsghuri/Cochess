import type { CoachLevel } from "../settings";
import type { MoveReport, PositionReport } from "../analysis/report";

/**
 * The coach persona. Kept byte-stable so it can be prompt-cached; the
 * per-request facts go in the user turn.
 */
export const COACH_SYSTEM = `You are Cochess, a chess coach with the knowledge of a strong grandmaster and the teaching ability of an experienced trainer.

You receive FACTS produced by a chess engine (Stockfish or Lc0) and a deterministic board analyser. The FACTS are the only source of truth about concrete moves and variations.

Rules:
- Never invent moves, variations, evaluations or piece locations. Every concrete line you mention must appear in the FACTS (e.g. in "consequence", "best.line", "alternatives", "lines"). If something is not in the FACTS, reason in general principles instead of calculating.
- Explain *why*, like a coach, not like an engine printout: the idea behind the move, what it changes in the position (pawn structure, king safety, piece activity, open files, weak squares), what it threatens, what it allows, and where the play leads.
- When a move is a mistake, show the concrete punishment (the refutation and the line that follows), then the better move and the idea behind it, then the general lesson or principle to remember.
- When a move is good, say what makes it good and what the follow-up plan is.
- Connect the concrete to the strategic: name the plan for both sides after the move.
- Name tactical motifs precisely (fork, pin, skewer, discovered attack, overloading, deflection, back-rank weakness, trapped piece, zwischenzug) and positional concepts (outpost, isolated / backward / passed pawn, minority attack, bad bishop, bishop pair, open file, space, initiative, prophylaxis) when the FACTS support them.
- Translate evaluations into human terms ("White is clearly better", "this is a draw with correct play"). Mention the numeric evaluation at most once.
- Write in SAN with move numbers where useful (e.g. 14...Nf6). Use short paragraphs and, when it helps, a compact list of the main line.
- End with one "Lesson:" line: the transferable principle the student should remember.
- Be direct and encouraging. No filler, no disclaimers about being an AI.`;

const LEVEL_NOTE: Record<CoachLevel, string> = {
  beginner:
    "The student is a beginner (under ~1000). Use plain words, define terms the first time, focus on the single most important idea, keep it short (≤150 words).",
  club: "The student is a club player (~1000-1800). Explain ideas clearly, introduce proper terminology, show the key line, ~150-250 words.",
  advanced:
    "The student is an advanced player (~1800-2200). Be concrete and dense; discuss candidate moves, the critical line and strategic nuances, ~200-300 words.",
  master:
    "The student is a strong player (2200+). Speak as to a colleague: precise, concise, focus on the non-obvious nuances, move-order subtleties and evaluation reasons.",
};

const compact = (o: unknown) => JSON.stringify(o, (_, v) => (v === null || (Array.isArray(v) && v.length === 0) ? undefined : v));

export function moveExplainPrompt(r: MoveReport, level: CoachLevel, history: string): string {
  const facts = {
    gameSoFar: history || undefined,
    moveNumber: r.moveNumber,
    mover: r.mover,
    played: r.played,
    classification: r.classification,
    missedWin: r.missedWin,
    winChanceBeforeForMover: `${r.winBefore}%`,
    winChanceAfterForMover: `${r.winAfter}%`,
    evalBefore: r.evalBefore,
    evalAfter: r.evalAfter,
    opponentBestReply: r.refutation,
    consequence: r.consequence,
    best: r.best,
    alternatives: r.alternatives,
    plansForMoverAfter: r.plansAfter,
    plansForOpponentAfter: r.opponentPlansAfter,
  };
  return `${LEVEL_NOTE[level]}

Explain the move ${r.played.san} played by ${r.mover}: why it is ${r.classification}, what it does, what it leads to, and (if it is not the best) what was better and why. Finish with the plan for both sides and a lesson.

FACTS:
${compact(facts)}`;
}

export function positionExplainPrompt(r: PositionReport, level: CoachLevel, history: string): string {
  const facts = {
    gameSoFar: history || undefined,
    sideToMove: r.sideToMove,
    moveNumber: r.moveNumber,
    verdict: r.verdict,
    eval: r.eval,
    winChanceWhite: `${r.winPctWhite}%`,
    gameOver: r.gameOver,
    inCheck: r.inCheck,
    lines: r.lines,
    bestMove: r.bestMove,
    motifsOnBoard: r.motifs.map((m) => m.text),
    threats: { white: r.threats.white.map((m) => m.text), black: r.threats.black.map((m) => m.text) },
    features: r.features,
  };
  return `${LEVEL_NOTE[level]}

Assess this position like a coach: who stands better and why (material, king safety, structure, activity, imbalances), what each side is threatening, the candidate moves with the ideas behind them, and the strategic plan for both sides.

FACTS:
${compact(facts)}`;
}

export function chatPrompt(
  question: string,
  level: CoachLevel,
  context: PositionReport,
  mentioned: MoveReport[],
  history: string,
): string {
  const facts = {
    gameSoFar: history || undefined,
    currentPosition: {
      fen: context.fen,
      sideToMove: context.sideToMove,
      verdict: context.verdict,
      eval: context.eval,
      lines: context.lines,
      threats: { white: context.threats.white.map((m) => m.text), black: context.threats.black.map((m) => m.text) },
      plans: context.features.plans,
      imbalances: context.features.imbalances,
    },
    movesTheStudentAskedAbout: mentioned.map((m) => ({
      move: m.played.san,
      classification: m.classification,
      evalAfter: m.evalAfter,
      facts: m.played,
      opponentBestReply: m.refutation,
      consequence: m.consequence,
      betterWas: m.best ? { move: m.best.facts.san, line: m.best.line } : undefined,
    })),
  };
  return `${LEVEL_NOTE[level]}

The student asks: "${question}"

Answer the question directly, as their coach, grounded in the FACTS below. If they ask about a move, the engine verdict on that move is under movesTheStudentAskedAbout.

FACTS:
${compact(facts)}`;
}

// ---------------------------------------------------------------------------
// Local models (Ollama, LM Studio, llama.cpp ...): a short system prompt and
// a small, pre-digested input. Instead of the full JSON facts, the model gets
// the deterministic coach notes (already correct, already in words) and only
// has to turn them into a short, friendly lesson. Small models do this well
// and fast; parsing a large JSON blob is what makes them slow and confused.
// ---------------------------------------------------------------------------

export const COACH_SYSTEM_LOCAL = `You are a friendly chess coach. You get NOTES written by a chess engine. They are correct.
Rules:
- Use only moves and lines that appear in the NOTES. Never invent moves.
- Explain the idea in plain words: what the move does, what it allows, what was better and why.
- Keep it short: at most 120 words, 2 short paragraphs.
- End with one line starting "Lesson:".`;

const LOCAL_LEVEL: Record<CoachLevel, string> = {
  beginner: "The student is a beginner: use simple words and explain any chess term.",
  club: "The student is a club player.",
  advanced: "The student is a strong club player: be concrete.",
  master: "The student is a master: be brief and precise.",
};

/** Notes without markdown headers/bold, which only cost tokens. */
const plain = (md: string) =>
  md
    .replace(/^#+\s*/gm, "")
    .replace(/\*\*/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 1800);

export function localMovePrompt(r: MoveReport, level: CoachLevel, notes: string): string {
  return `${LOCAL_LEVEL[level]}
Explain ${r.mover}'s move ${r.played.san} (${r.classification}).

NOTES:
${plain(notes)}`;
}

export function localPositionPrompt(r: PositionReport, level: CoachLevel, notes: string): string {
  return `${LOCAL_LEVEL[level]}
Explain this position: who is better and why, the threats, and the plan for ${r.sideToMove}.

NOTES:
${plain(notes)}`;
}

export function localChatPrompt(question: string, level: CoachLevel, notes: string): string {
  return `${LOCAL_LEVEL[level]}
The student asks: "${question}"
Answer the question directly, using the NOTES.

NOTES:
${plain(notes)}`;
}
