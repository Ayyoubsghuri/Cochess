import { NextResponse } from "next/server";
import { getEngine, getMaiaEngine } from "@/lib/engine/uci";
import { loadSettings } from "@/lib/settings";
import { errorResponse } from "@/lib/api";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const { fen, elo } = await req.json();
    const s = loadSettings();
    if (s.botEngine === "maia") {
      const maia = await getMaiaEngine(s.maiaLevel);
      return NextResponse.json({ uci: await maia.nodesMove(fen, 1), bot: `Maia ${s.maiaLevel}` });
    }
    const engine = await getEngine();
    const uci = await engine.botMove(fen, Number(elo ?? s.botElo));
    return NextResponse.json({ uci });
  } catch (e) {
    return errorResponse(e);
  }
}
