"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";

type S = Record<string, string | number>;

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span className="mono">{label}</span>
      {children}
      {hint && <small className="dim">{hint}</small>}
    </label>
  );
}

export default function SettingsPanel({ onClose }: { onClose: () => void }) {
  const [s, setS] = useState<S | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api.settings().then(setS);
  }, []);

  if (!s) return null;
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setS({ ...s, [k]: e.target.value });
  const text = (k: string, placeholder = "", type = "text") => <input type={type} value={String(s[k] ?? "")} placeholder={placeholder} onChange={set(k)} />;

  async function save() {
    setSaving(true);
    setMsg("");
    try {
      await api.saveSettings(s!);
      const st = await api.status();
      setMsg(st.engine ? `Saved. Engine: ${st.engine}` : `Saved. ${st.error ?? "Engine not found."}`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <h2>
          Settings<span className="dot">.</span>
        </h2>
        <div className="settings-grid">
          <div>
            <h3 className="mono">engine</h3>
            <Field label="engine path" hint="Stockfish (CPU) or Lc0 (GPU). Empty = auto-detect.">
              {text("enginePath", "/usr/bin/stockfish  or  C:\\lc0\\lc0.exe")}
            </Field>
            <Field label="lc0 weights" hint="Lc0 only, e.g. a BT4 / T2 network file.">
              {text("lc0Weights", "path/to/network.pb.gz")}
            </Field>
            <Field label="lc0 backend" hint="cuda-auto (NVIDIA), metal (Apple), onnx-dml (Windows), opencl.">
              {text("lc0Backend", "cuda-auto")}
            </Field>
            <div className="two">
              <Field label="threads">{text("threads", "", "number")}</Field>
              <Field label="hash (MB)">{text("hashMb", "", "number")}</Field>
            </div>
            <div className="two">
              <Field label="think time (ms)" hint="Per analysed position.">{text("analysisMs", "", "number")}</Field>
              <Field label="lines (multipv)">{text("multipv", "", "number")}</Field>
            </div>
            <h3 className="mono">sparring bot</h3>
            <Field label="opponent" hint="Maia is trained on millions of human games: it plays (and errs) like a real player of that rating.">
              <select value={String(s.botEngine)} onChange={set("botEngine")}>
                <option value="stockfish">Stockfish (limited strength)</option>
                <option value="maia">Maia (human-like, runs on Lc0)</option>
              </select>
            </Field>
            {s.botEngine === "maia" ? (
              <>
                <Field label={`maia rating: ${s.maiaLevel}`}>
                  <input type="range" min={1100} max={1900} step={100} value={Number(s.maiaLevel)} onChange={set("maiaLevel")} />
                </Field>
                <Field label="lc0 path for maia" hint="Empty = auto-detect (PATH, ./engines/).">
                  {text("maiaLc0Path", "/usr/local/bin/lc0  or  C:\\lc0\\lc0.exe")}
                </Field>
                <Field label="maia weights folder" hint="Holds maia-1100.pb.gz … maia-1900.pb.gz (github.com/CSSLab/maia-chess → maia_weights). Empty = ./engines/maia or ~/.cochess/maia.">
                  {text("maiaWeightsDir", "path/to/maia_weights")}
                </Field>
              </>
            ) : (
              <Field label={`bot strength: ${s.botElo} elo`}>
                <input type="range" min={1320} max={3190} step={10} value={Number(s.botElo)} onChange={set("botElo")} />
              </Field>
            )}
          </div>
          <div>
            <h3 className="mono">coach</h3>
            <Field label="your level">
              <select value={String(s.coachLevel)} onChange={set("coachLevel")}>
                <option value="beginner">Beginner (&lt;1000)</option>
                <option value="club">Club (1000-1800)</option>
                <option value="advanced">Advanced (1800-2200)</option>
                <option value="master">Master (2200+)</option>
              </select>
            </Field>
            <Field label="voice of the coach (llm)" hint="The engine always does the chess; the LLM explains it.">
              <select value={String(s.llmProvider)} onChange={set("llmProvider")}>
                <option value="anthropic">Claude (cloud)</option>
                <option value="ollama">Ollama (local GPU)</option>
                <option value="openai-compatible">LM Studio / llama.cpp / vLLM (local)</option>
                <option value="none">Built-in only (offline, no LLM)</option>
              </select>
            </Field>
            {s.llmProvider !== "none" && (
              <Field label="when the ai speaks" hint="Every move always gets the instant engine explanation. The AI adds to it.">
                <select value={String(s.coachAuto ?? "key")} onChange={set("coachAuto")}>
                  <option value="key">Key moments only (recommended)</option>
                  <option value="always">Every one of my moves</option>
                  <option value="ask">Only when I ask</option>
                </select>
              </Field>
            )}
            {s.llmProvider === "anthropic" && (
              <>
                <Field label="model">{text("anthropicModel", "claude-opus-5-5")}</Field>
                <Field label="effort">
                  <select value={String(s.anthropicEffort)} onChange={set("anthropicEffort")}>
                    {["low", "medium", "high", "xhigh", "max"].map((e) => (
                      <option key={e}>{e}</option>
                    ))}
                  </select>
                </Field>
                <Field label="api key" hint="Optional if ANTHROPIC_API_KEY is set. Stored in ~/.cochess/settings.json.">
                  {text("anthropicApiKey", "sk-ant-…", "password")}
                </Field>
              </>
            )}
            {s.llmProvider === "ollama" && (
              <>
                <Field label="ollama url">{text("ollamaUrl")}</Field>
                <Field label="model" hint="e.g. qwen3:14b, qwen3:32b, llama3.3:70b, gemma3:27b">
                  {text("ollamaModel")}
                </Field>
              </>
            )}
            {s.llmProvider === "openai-compatible" && (
              <>
                <Field label="base url">{text("openaiBaseUrl")}</Field>
                <Field label="model">{text("openaiModel")}</Field>
                <Field label="api key (optional)">{text("openaiApiKey", "", "password")}</Field>
              </>
            )}
          </div>
        </div>
        <div className="modal-actions">
          <span className="mono dim">{msg}</span>
          <button className="btn ghost mono" onClick={onClose}>
            CLOSE
          </button>
          <button className="btn mono" onClick={save} disabled={saving}>
            {saving ? "SAVING…" : "SAVE →"}
          </button>
        </div>
      </div>
    </div>
  );
}
