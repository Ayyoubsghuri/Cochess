import { NextResponse } from "next/server";
import { findEngine, findLc0, getEngine, maiaWeights } from "@/lib/engine/uci";
import { loadSettings } from "@/lib/settings";

export const runtime = "nodejs";

export async function GET() {
  const s = loadSettings();
  const path = findEngine(s);
  let engine: string | null = null;
  let error: string | null = null;
  try {
    engine = path ? (await getEngine()).name : null;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const llm =
    s.llmProvider === "anthropic"
      ? `Claude · ${s.anthropicModel}`
      : s.llmProvider === "ollama"
        ? `Ollama · ${s.ollamaModel}`
        : s.llmProvider === "openai-compatible"
          ? `Local · ${s.openaiModel}`
          : "Built-in";
  const maia =
    s.botEngine === "maia"
      ? { lc0: findLc0(s), weights: maiaWeights(s, s.maiaLevel) }
      : null;
  return NextResponse.json({ enginePath: path, engine, error, llm, provider: s.llmProvider, level: s.coachLevel, maia });
}
