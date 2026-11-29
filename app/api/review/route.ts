import { Chess } from "chess.js";
import { getEngine } from "@/lib/engine/uci";
import { moveReport } from "@/lib/analysis/report";
import { loadSettings } from "@/lib/settings";
import { errorResponse } from "@/lib/api";

export const runtime = "nodejs";

/**
 * Full-game review. Streams one JSON object per line (NDJSON):
 *   {type:"start", total, headers}
 *   {type:"move", index, ...summary}
 *   {type:"done", accuracy:{white,black}, counts}
 */
export async function POST(req: Request) {
  const { pgn, movetime } = await req.json();
  const game = new Chess();
  try {
    game.loadPgn(pgn);
  } catch (e) {
    return errorResponse(new Error(`Could not read PGN: ${e instanceof Error ? e.message : e}`), 400);
  }
  const moves = game.history({ verbose: true });
  const s = loadSettings();
  const ms = Number(movetime ?? Math.max(300, Math.round(s.analysisMs / 2)));
  const enc = new TextEncoder();

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      try {
        const engine = await getEngine();
        send({ type: "start", total: moves.length, headers: game.getHeaders(), moves: moves.map((m) => ({ san: m.san, uci: m.from + m.to + (m.promotion ?? ""), before: m.before, after: m.after })) });
        const acc: Record<"w" | "b", number[]> = { w: [], b: [] };
        const counts: Record<string, Record<string, number>> = { w: {}, b: {} };
        for (let i = 0; i < moves.length; i++) {
          if (req.signal.aborted) break;
          const m = moves[i];
          const r = await moveReport(engine, m.before, m.from + m.to + (m.promotion ?? ""), ms, 2);
          acc[m.color].push(r.accuracy);
          counts[m.color][r.classification] = (counts[m.color][r.classification] ?? 0) + 1;
          const whiteWin = m.color === "w" ? r.winAfter : 100 - r.winAfter;
          send({
            type: "move",
            index: i,
            san: m.san,
            color: m.color,
            classification: r.classification,
            missedWin: r.missedWin,
            accuracy: r.accuracy,
            winDrop: r.winDrop,
            whiteWin,
            evalAfter: r.evalAfter,
            best: r.best?.facts.san ?? null,
            bestUci: r.best?.facts.uci ?? null,
          });
        }
        const mean = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);
        send({ type: "done", accuracy: { white: mean(acc.w), black: mean(acc.b) }, counts });
      } catch (e) {
        send({ type: "error", error: e instanceof Error ? e.message : String(e) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
}
