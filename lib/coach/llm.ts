/**
 * LLM backends for the coach's voice. All of them stream plain text.
 *  - anthropic:         Claude via the official SDK (cloud)
 *  - ollama:            local model on your GPU (http://127.0.0.1:11434)
 *  - openai-compatible: any local server speaking /v1/chat/completions
 *                       (LM Studio, llama.cpp server, vLLM, ...)
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Settings } from "../settings";
import { COACH_SYSTEM } from "./prompts";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export async function* streamCoach(s: Settings, messages: ChatTurn[]): AsyncGenerator<string> {
  switch (s.llmProvider) {
    case "anthropic":
      yield* streamAnthropic(s, messages);
      return;
    case "ollama":
      yield* streamOllama(s, messages);
      return;
    case "openai-compatible":
      yield* streamOpenAICompatible(s, messages);
      return;
    default:
      return;
  }
}

async function* streamAnthropic(s: Settings, messages: ChatTurn[]): AsyncGenerator<string> {
  const client = new Anthropic(s.anthropicApiKey ? { apiKey: s.anthropicApiKey } : {});
  const stream = client.beta.messages.stream({
    model: s.anthropicModel || "claude-opus-5-5",
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { effort: s.anthropicEffort || "medium" },
    // If a safety classifier declines, the API retries on a fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [{ type: "text", text: COACH_SYSTEM, cache_control: { type: "ephemeral" } }],
    messages,
  });
  for await (const ev of stream) {
    if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") yield ev.delta.text;
  }
  const final = await stream.finalMessage();
  if (final.stop_reason === "refusal") yield "\n\n_(The model declined to answer this one.)_";
  if (final.stop_reason === "max_tokens") yield "\n\n_(Answer truncated.)_";
}

async function* readLines(res: Response): AsyncGenerator<string> {
  if (!res.body) return;
  const reader = res.body.getReader();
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
      if (line) yield line;
    }
  }
  if (buf.trim()) yield buf.trim();
}

async function* streamOllama(s: Settings, messages: ChatTurn[]): AsyncGenerator<string> {
  const res = await fetch(`${s.ollamaUrl.replace(/\/$/, "")}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: s.ollamaModel,
      stream: true,
      think: false,
      messages: [{ role: "system", content: COACH_SYSTEM }, ...messages],
      options: { temperature: 0.4, num_ctx: 16384 },
    }),
  });
  if (!res.ok) throw new Error(`Ollama error ${res.status}: ${await res.text()}`);
  for await (const line of readLines(res)) {
    try {
      const j = JSON.parse(line);
      if (j.message?.content) yield j.message.content as string;
      if (j.error) throw new Error(j.error);
    } catch (e) {
      if (e instanceof SyntaxError) continue;
      throw e;
    }
  }
}

async function* streamOpenAICompatible(s: Settings, messages: ChatTurn[]): AsyncGenerator<string> {
  const res = await fetch(`${s.openaiBaseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(s.openaiApiKey ? { authorization: `Bearer ${s.openaiApiKey}` } : {}),
    },
    body: JSON.stringify({
      model: s.openaiModel,
      stream: true,
      temperature: 0.4,
      messages: [{ role: "system", content: COACH_SYSTEM }, ...messages],
    }),
  });
  if (!res.ok) throw new Error(`LLM server error ${res.status}: ${await res.text()}`);
  for await (const line of readLines(res)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "[DONE]") return;
    try {
      const delta = JSON.parse(data).choices?.[0]?.delta?.content;
      if (delta) yield delta as string;
    } catch {
      /* ignore keep-alives */
    }
  }
}
