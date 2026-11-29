import { NextResponse } from "next/server";
import { getEngine } from "@/lib/engine/uci";
import { loadSettings } from "@/lib/settings";
import { errorResponse } from "@/lib/api";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const { fen, elo } = await req.json();
    const engine = await getEngine();
    const uci = await engine.botMove(fen, Number(elo ?? loadSettings().botElo));
    return NextResponse.json({ uci });
  } catch (e) {
    return errorResponse(e);
  }
}
