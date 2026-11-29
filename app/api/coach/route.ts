import { Chess } from "chess.js";
import { getEngine } from "@/lib/engine/uci";
import { MoveReport, PositionReport, moveReport, positionReport } from "@/lib/analysis/report";
import { chatPrompt, moveExplainPrompt, positionExplainPrompt } from "@/lib/coach/prompts";
import { ChatTurn, streamCoach } from "@/lib/coach/llm";
import { moveText, positionText } from "@/lib/coach/template";
import { loadSettings } from "@/lib/settings";
import { textStream } from "@/lib/api";

export const runtime = "nodejs";

interface Body {
  mode: "move" | "position" | "chat";
  report?: MoveReport | PositionReport;
  fen?: string;
  question?: string;
  /** Moves so far in SAN, e.g. "1.e4 e5 2.Nf3". */
  history?: string;
  /** Earlier conversation (plain text, no facts). */
  chat?: ChatTurn[];
}

const SAN_RE = /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)[+#]?/g;

/** Legal moves the student mentions in their question ("why not Nxe5?"). */
function mentionedMoves(fen: string, question: string): string[] {
  const out: string[] = [];
  for (const m of question.matchAll(SAN_RE)) {
    try {
      const c = new Chess(fen);
      const mv = c.move(m[1]);
      const uci = mv.from + mv.to + (mv.promotion ?? "");
      if (!out.includes(uci)) out.push(uci);
    } catch {
      /* not legal here */
    }
    if (out.length >= 3) break;
  }
  return out;
}

export async function POST(req: Request) {
  const body = (await req.json()) as Body;
  const s = loadSettings();
  const history = body.history ?? "";
  const prior = (body.chat ?? []).slice(-12);

  return textStream(async function* () {
    let prompt: string;
    let fallback: string;
    if (body.mode === "move" && body.report?.kind === "move") {
      prompt = moveExplainPrompt(body.report, s.coachLevel, history);
      fallback = moveText(body.report);
    } else if (body.mode === "position" && body.report?.kind === "position") {
      prompt = positionExplainPrompt(body.report, s.coachLevel, history);
      fallback = positionText(body.report);
    } else {
      const fen = body.fen!;
      const engine = await getEngine();
      const ctx = await positionReport(engine, fen, Math.min(s.analysisMs, 1200), s.multipv);
      const mentioned: MoveReport[] = [];
      for (const uci of mentionedMoves(fen, body.question ?? "")) {
        mentioned.push(await moveReport(engine, fen, uci, Math.min(s.analysisMs, 1000), 2));
      }
      prompt = chatPrompt(body.question ?? "", s.coachLevel, ctx, mentioned, history);
      fallback = mentioned.length
        ? mentioned.map(moveText).join("\n\n---\n\n")
        : positionText(ctx);
    }

    if (s.llmProvider === "none") {
      yield fallback;
      return;
    }
    // Keep the conversation well-formed: alternate roles, start with user.
    const msgs: ChatTurn[] = [];
    for (const t of prior) {
      if (!t.content?.trim()) continue;
      if (msgs.length === 0 && t.role !== "user") continue;
      if (msgs.length && msgs[msgs.length - 1].role === t.role) msgs[msgs.length - 1].content += "\n\n" + t.content;
      else msgs.push({ role: t.role, content: t.content });
    }
    if (msgs.length && msgs[msgs.length - 1].role === "user") msgs.pop();
    msgs.push({ role: "user", content: prompt });
    try {
      yield* streamCoach(s, msgs);
    } catch (e) {
      yield `_AI coach unavailable (${e instanceof Error ? e.message : String(e)}). Showing the built-in analysis:_\n\n${fallback}`;
    }
  });
}
