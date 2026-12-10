import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type LlmProvider = "anthropic" | "ollama" | "openai-compatible" | "none";
export type BotEngine = "stockfish" | "maia";
export const MAIA_LEVELS = [1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900];

export type CoachLevel = "beginner" | "club" | "advanced" | "master";

export interface Settings {
  /** Path to a UCI engine binary (Stockfish, Lc0, ...). Empty = auto-detect. */
  enginePath: string;
  /** Lc0 only: path to a network weights file. */
  lc0Weights: string;
  /** Lc0 only: backend, e.g. "cuda-auto", "cudnn", "opencl", "metal", "onnx-dml", "blas". */
  lc0Backend: string;
  threads: number;
  hashMb: number;
  /** Time budget for analysing one position (ms). */
  analysisMs: number;
  multipv: number;
  /** Engine depth for full-game review (each position searched once). */
  reviewDepth: number;
  /** Which accuracy to show first: Chess.com-style (CAPS-like) or Lichess. */
  accuracyMethod: "chesscom" | "lichess";
  /** Bot strength when playing against the coach (Elo, 1320-3190 for Stockfish). */
  botElo: number;
  /** Sparring bot: limited-strength engine, or Maia (human-like play, needs Lc0). */
  botEngine: BotEngine;
  /** Maia rating: 1100-1900 in steps of 100. */
  maiaLevel: number;
  /** Path to the lc0 binary used to run Maia. Empty = auto-detect. */
  maiaLc0Path: string;
  /** Folder holding maia-1100.pb.gz ... maia-1900.pb.gz. Empty = ./engines/maia or ~/.cochess/maia. */
  maiaWeightsDir: string;

  llmProvider: LlmProvider;
  anthropicModel: string;
  anthropicEffort: "low" | "medium" | "high" | "xhigh" | "max";
  /** Optional - ANTHROPIC_API_KEY or an `ant auth login` profile also work. */
  anthropicApiKey: string;
  ollamaUrl: string;
  ollamaModel: string;
  openaiBaseUrl: string;
  openaiModel: string;
  openaiApiKey: string;

  coachLevel: CoachLevel;
  /**
   * When the AI coach speaks on its own: "key" = only for key moments
   * (blunders, mistakes, misses, brilliant/great moves), "always" = every one
   * of your moves, "ask" = never by itself (press "Explain with AI").
   * The instant engine explanation is always shown.
   */
  coachAuto: "key" | "always" | "ask";
}

export const DEFAULT_SETTINGS: Settings = {
  enginePath: "",
  lc0Weights: "",
  lc0Backend: "",
  threads: Math.max(1, Math.min(8, os.cpus().length - 1)),
  hashMb: 256,
  analysisMs: 1500,
  multipv: 3,
  reviewDepth: 16,
  accuracyMethod: "chesscom",
  botElo: 1500,
  botEngine: "stockfish",
  maiaLevel: 1500,
  maiaLc0Path: "",
  maiaWeightsDir: "",
  llmProvider: "anthropic",
  anthropicModel: "claude-opus-5-5",
  anthropicEffort: "medium",
  anthropicApiKey: "",
  ollamaUrl: "http://127.0.0.1:11434",
  ollamaModel: "qwen3:14b",
  openaiBaseUrl: "http://127.0.0.1:1234/v1",
  openaiModel: "local-model",
  openaiApiKey: "",
  coachLevel: "club",
  coachAuto: "key",
};

export const dir = process.env.COCHESS_HOME || path.join(os.homedir(), ".cochess");
const file = path.join(dir, "settings.json");

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return { ...DEFAULT_SETTINGS, ...raw };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...loadSettings(), ...patch };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}

/** Settings safe to send to the browser (secrets masked). */
export function publicSettings(s: Settings) {
  return {
    ...s,
    anthropicApiKey: s.anthropicApiKey ? "••••" + s.anthropicApiKey.slice(-4) : "",
    openaiApiKey: s.openaiApiKey ? "••••" + s.openaiApiKey.slice(-4) : "",
  };
}
