import { getEngine } from "@/lib/engine/uci";
import { loadSettings } from "@/lib/settings";
import { errorResponse } from "@/lib/api";
import { analyzeGame, movesFromPgn } from "@/lib/review/analyze-game";
import { buildSummary } from "@/lib/review/summary";
import { loadModel } from "@/lib/review/calibration";

export const runtime = "nodejs";

/**
 * Full-game review (ChessLens method). Streams NDJSON:
 *   {type:"start", total, headers, moves}
 *   {type:"progress", done, total, stage}
 *   {type:"move", move}                       one AnalyzedMove as soon as it is classified
 *   {type:"done", moves, summary}            final moves (with "great" upgrades) + accuracy summary
 */
export async function POST(req: Request) {
  const { pgn, depth } = await req.json();
  let parsed;
  try {
    parsed = movesFromPgn(pgn);
  } catch (e) {
    return errorResponse(new Error(`Could not read PGN: ${e instanceof Error ? e.message : e}`), 400);
  }
  if (!parsed.moves.length) return errorResponse(new Error("The PGN has no moves."), 400);
  const s = loadSettings();
  const d = Math.max(6, Math.min(30, Number(depth ?? s.reviewDepth)));
  const enc = new TextEncoder();

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      try {
        const engine = await getEngine();
        send({ type: "start", total: parsed.moves.length, headers: parsed.headers, moves: parsed.moves, depth: d });
        const moves = await analyzeGame(engine, parsed.moves, d, {
          onMove: (move) => send({ type: "move", move }),
          onProgress: (done, total, stage) => send({ type: "progress", done, total, stage }),
          aborted: () => req.signal.aborted,
        });
        send({ type: "done", moves, summary: buildSummary(moves, loadModel()) });
      } catch (e) {
        send({ type: "error", error: e instanceof Error ? e.message : String(e) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
}
