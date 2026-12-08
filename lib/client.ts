"use client";
/** Browser-side helpers for talking to the Cochess API routes. */
import type { MoveReport, PositionReport } from "./analysis/report";

export interface MoveResult {
  report: MoveReport;
  text: string;
}
export interface PositionResult {
  report: PositionReport;
  text: string;
  hints: string[];
}

async function post<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const j = await res.json();
  if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
  return j as T;
}

export const api = {
  analyze: (fen: string, signal?: AbortSignal) => post<PositionResult>("/api/analyze", { fen }, signal),
  move: (fen: string, uci: string, history?: string[]) => post<MoveResult>("/api/move", { fen, uci, history }),
  bot: (fen: string, elo?: number) => post<{ uci: string | null }>("/api/bot", { fen, elo }),
  settings: () => fetch("/api/settings").then((r) => r.json()),
  saveSettings: (patch: Record<string, unknown>) => post<Record<string, unknown>>("/api/settings", patch),
  status: () => fetch("/api/status").then((r) => r.json()),
};

/** POST and stream a text response chunk by chunk. */
export async function streamText(url: string, body: unknown, onChunk: (full: string) => void, signal?: AbortSignal) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.body) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let full = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    full += dec.decode(value, { stream: true });
    onChunk(full);
  }
  return full;
}

/** POST and stream NDJSON objects. */
export async function streamJsonLines<T>(url: string, body: unknown, onObj: (o: T) => void, signal?: AbortSignal) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error ?? `HTTP ${res.status}`);
  }
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onObj(JSON.parse(line));
    }
  }
}
