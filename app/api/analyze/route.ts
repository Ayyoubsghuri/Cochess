import { NextResponse } from "next/server";
import { getEngine } from "@/lib/engine/uci";
import { hintLevels, positionReport } from "@/lib/analysis/report";
import { positionText } from "@/lib/coach/template";
import { loadSettings } from "@/lib/settings";
import { errorResponse } from "@/lib/api";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const { fen, movetime } = await req.json();
    const s = loadSettings();
    const engine = await getEngine();
    const report = await positionReport(engine, fen, movetime ?? s.analysisMs, s.multipv);
    return NextResponse.json({ report, text: positionText(report), hints: hintLevels(report) });
  } catch (e) {
    return errorResponse(e);
  }
}
