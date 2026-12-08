import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api";
import { addSample, loadModel, resetCalibration } from "@/lib/review/calibration";
import { buildSummary } from "@/lib/review/summary";
import type { AnalyzedMove } from "@/lib/review/types";

export const runtime = "nodejs";

/** Current accuracy model (how many calibration games it has learned from). */
export async function GET() {
  return NextResponse.json({ model: loadModel() });
}

/**
 * Calibrate the Chess.com-style accuracy with a game's real Chess.com numbers,
 * then return the re-computed summary for that game.
 * Body: { id, moves: AnalyzedMove[], target: {white, black} }  or  { reset: true }
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    if (body.reset) return NextResponse.json({ model: resetCalibration() });
    const moves = body.moves as AnalyzedMove[];
    const target = { white: Number(body.target?.white), black: Number(body.target?.black) };
    if (!Array.isArray(moves) || !moves.length) throw new Error("No analysed moves to calibrate with.");
    if (!(target.white > 0 && target.white <= 100 && target.black > 0 && target.black <= 100))
      throw new Error("Enter both accuracies (1-100).");
    const model = addSample(String(body.id ?? Date.now()), moves, target);
    return NextResponse.json({ model, summary: buildSummary(moves, model) });
  } catch (e) {
    return errorResponse(e, 400);
  }
}
