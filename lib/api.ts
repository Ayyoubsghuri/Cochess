import { NextResponse } from "next/server";

export function errorResponse(e: unknown, status = 500) {
  const message = e instanceof Error ? e.message : String(e);
  return NextResponse.json({ error: message }, { status });
}

/**
 * Wrap an async generator of strings as a streaming text response.
 * The generator gets an AbortSignal that fires when the client goes away
 * (e.g. the user moved on), so an LLM call upstream can be stopped too.
 */
export function textStream(gen: (signal: AbortSignal) => AsyncGenerator<string>, reqSignal?: AbortSignal): Response {
  const enc = new TextEncoder();
  const ac = new AbortController();
  reqSignal?.addEventListener("abort", () => ac.abort(), { once: true });
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of gen(ac.signal)) {
          if (ac.signal.aborted) break;
          controller.enqueue(enc.encode(chunk));
        }
      } catch (e) {
        if (!ac.signal.aborted) controller.enqueue(enc.encode(`\n\n[coach error] ${e instanceof Error ? e.message : String(e)}`));
      } finally {
        try {
          controller.close();
        } catch {
          /* already cancelled */
        }
      }
    },
    cancel() {
      ac.abort();
    },
  });
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
