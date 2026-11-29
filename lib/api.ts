import { NextResponse } from "next/server";

export function errorResponse(e: unknown, status = 500) {
  const message = e instanceof Error ? e.message : String(e);
  return NextResponse.json({ error: message }, { status });
}

/** Wrap an async generator of strings as a streaming text response. */
export function textStream(gen: () => AsyncGenerator<string>): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of gen()) controller.enqueue(enc.encode(chunk));
      } catch (e) {
        controller.enqueue(enc.encode(`\n\n[coach error] ${e instanceof Error ? e.message : String(e)}`));
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
