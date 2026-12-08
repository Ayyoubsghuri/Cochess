import { NextResponse } from "next/server";
import { getEngine } from "@/lib/engine/uci";
import { moveReport } from "@/lib/analysis/report";
import { moveText } from "@/lib/coach/template";
import { loadSettings } from "@/lib/settings";
import { errorResponse } from "@/lib/api";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const { fen, uci, movetime, history } = await req.json();
    const s = loadSettings();
    const engine = await getEngine();
    const report = await moveReport(engine, fen, uci, movetime ?? s.analysisMs, s.multipv, Array.isArray(history) ? history : undefined);
    return NextResponse.json({ report, text: moveText(report) });
  } catch (e) {
    return errorResponse(e);
  }
}
