"use client";
/**
 * Game review summary (ChessLens method): accuracy (Chess.com-style or
 * Lichess), ACPL, per-phase accuracy, move-quality counts, eval graph,
 * key moments and accuracy calibration.
 */
import { useMemo, useRef, useState } from "react";
import type { AnalyzedMove, MoveQuality } from "@/lib/review/types";
import type { GameSummary } from "@/lib/review/summary";
import { QUALITY_ORDER } from "@/lib/review/summary";
import { evalToWinChance } from "@/lib/review/winchance";

export type AccuracyMethod = "chesscom" | "lichess";

export const QUALITY_META: Record<MoveQuality, { label: string; glyph: string; color: string }> = {
  brilliant: { label: "Brilliant", glyph: "!!", color: "#1b9e9a" },
  great: { label: "Great", glyph: "!", color: "#2f6fb0" },
  best: { label: "Best", glyph: "★", color: "#4f8a3a" },
  excellent: { label: "Excellent", glyph: "✓", color: "#6f9a4e" },
  good: { label: "Good", glyph: "·", color: "#7c8077" },
  book: { label: "Book", glyph: "bk", color: "#9a7b52" },
  inaccuracy: { label: "Inaccuracy", glyph: "?!", color: "#c98a12" },
  mistake: { label: "Mistake", glyph: "?", color: "#e06a1b" },
  miss: { label: "Miss", glyph: "×", color: "#c2410c" },
  blunder: { label: "Blunder", glyph: "??", color: "#c3261b" },
};

const KEY: MoveQuality[] = ["brilliant", "great", "miss", "mistake", "blunder"];

export interface ReviewState {
  id: string;
  total: number;
  depth: number;
  headers: Record<string, string>;
  moves: AnalyzedMove[];
  summary: GameSummary | null;
  running: boolean;
  progress: { done: number; total: number; stage: string };
}

function fmtEval(m: AnalyzedMove): string {
  const e = m.evalAfter;
  if (!e) return "—";
  if (e.mate !== null) return e.bestMove === null ? "#" : `#${e.mate > 0 ? "" : "-"}${Math.abs(e.mate)}`;
  const v = e.evaluation ?? 0;
  return (v > 0 ? "+" : "") + v.toFixed(2);
}

const moveLabel = (m: AnalyzedMove) => `${Math.floor(m.index / 2) + 1}${m.color === "w" ? "." : "..."}${m.san}`;

function EvalGraph({ moves, cursor, onSelect }: { moves: AnalyzedMove[]; cursor: number; onSelect: (i: number) => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 600;
  const H = 120;
  const pad = 4;
  const n = Math.max(moves.length, 1);
  const x = (i: number) => pad + ((W - 2 * pad) * (i + 0.5)) / n;
  const y = (win: number) => pad + ((H - 2 * pad) * (100 - win)) / 100;
  const wins = moves.map((m) => (m.evalAfter ? evalToWinChance(m.evalAfter) : 50));
  const line = wins.map((w, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(w).toFixed(1)}`).join(" ");
  const area = moves.length ? `M${x(0)} ${H} ${line.replace(/^M/, "L")} L${x(moves.length - 1)} ${H} Z` : "";

  const idxFromEvent = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * W;
    return Math.max(0, Math.min(moves.length - 1, Math.floor(((px - pad) / (W - 2 * pad)) * n)));
  };
  const h = hover !== null ? moves[hover] : null;

  return (
    <div className="graph">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Win chance for White after each move"
        onPointerMove={(e) => moves.length && setHover(idxFromEvent(e.clientX))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => moves.length && onSelect(idxFromEvent(e.clientX))}
      >
        <rect x="0" y="0" width={W} height={H} className="g-bg" />
        {area && <path d={area} className="g-area" />}
        <line x1="0" x2={W} y1={y(50)} y2={y(50)} className="g-mid" />
        {line && <path d={line} className="g-line" vectorEffect="non-scaling-stroke" />}
        {cursor >= 0 && cursor < moves.length && <line x1={x(cursor)} x2={x(cursor)} y1="0" y2={H} className="g-cursor" vectorEffect="non-scaling-stroke" />}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1="0" y2={H} className="g-hover" vectorEffect="non-scaling-stroke" />}
      </svg>
      {/* Key-moment markers as HTML so they stay round when the SVG stretches. */}
      {moves.map((m, i) =>
        KEY.includes(m.quality) ? (
          <span
            key={i}
            className="g-dot"
            style={{ left: `${(x(i) / W) * 100}%`, top: `${(y(wins[i]) / H) * 100}%`, background: QUALITY_META[m.quality].color }}
          />
        ) : null,
      )}
      {h && (
        <div className="g-tip mono" style={{ left: `${(x(hover!) / W) * 100}%` }}>
          <b>{moveLabel(h)}</b> {fmtEval(h)} · <span style={{ color: QUALITY_META[h.quality].color }}>{QUALITY_META[h.quality].label.toLowerCase()}</span>
        </div>
      )}
    </div>
  );
}

export default function ReviewPanel({
  review,
  method,
  onMethod,
  cursor,
  onSelect,
  onCalibrated,
}: {
  review: ReviewState;
  method: AccuracyMethod;
  onMethod: (m: AccuracyMethod) => void;
  cursor: number;
  onSelect: (i: number) => void;
  onCalibrated: (s: GameSummary) => void;
}) {
  const [calOpen, setCalOpen] = useState(false);
  const [cal, setCal] = useState({ white: "", black: "" });
  const [calMsg, setCalMsg] = useState("");
  const s = review.summary;
  const white = review.headers.White ?? "White";
  const black = review.headers.Black ?? "Black";
  const keyMoments = useMemo(() => review.moves.filter((m) => KEY.includes(m.quality)), [review.moves]);
  const pct = review.progress.total ? Math.round((review.progress.done / review.progress.total) * 100) : 0;

  async function calibrate() {
    setCalMsg("");
    try {
      const res = await fetch("/api/accuracy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: review.id, moves: review.moves, target: { white: Number(cal.white), black: Number(cal.black) } }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      onCalibrated(j.summary);
      setCalMsg(`Learned. The model now uses ${j.model.samples} calibration game${j.model.samples === 1 ? "" : "s"}.`);
    } catch (e) {
      setCalMsg((e as Error).message);
    }
  }

  return (
    <div className="panel review">
      <div className="panel-head mono">
        <span>game review{s?.opening ? ` · ${s.opening.eco} ${s.opening.name}` : ""}</span>
        <span>{review.running ? `${review.progress.stage} ${pct}%` : `depth ${review.depth}`}</span>
      </div>
      {review.running && (
        <div className="progress">
          <div style={{ width: `${pct}%` }} />
        </div>
      )}

      <div className="rv-top">
        <div className="rv-acc">
          <div className="seg mono" role="tablist" aria-label="Accuracy method">
            <button className={method === "chesscom" ? "on" : ""} onClick={() => onMethod("chesscom")} title="Chess.com-style (CAPS-like), self-calibrating">
              chess.com
            </button>
            <button className={method === "lichess" ? "on" : ""} onClick={() => onMethod("lichess")} title="Lichess accuracy (volatility-weighted)">
              lichess
            </button>
          </div>
          <div className="acc">
            {(["white", "black"] as const).map((c) => (
              <div key={c} className={c}>
                <span className="mono name" title={c === "white" ? white : black}>{c === "white" ? white : black}</span>
                <b>{s ? s.accuracy[method][c].toFixed(1) : "··"}</b>
                <span className="mono dim">acpl {s ? s.acpl[c] : "–"}</span>
              </div>
            ))}
          </div>
          {s && s.phases[method].length > 0 && (
            <table className="phases mono">
              <thead>
                <tr>
                  <th />
                  {s.phases[method].map((p) => (
                    <th key={p.phase}>{p.phase}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(["white", "black"] as const).map((c) => (
                  <tr key={c}>
                    <td>{c}</td>
                    {s.phases[method].map((p) => (
                      <td key={p.phase}>{p[c] == null ? "–" : p[c]!.toFixed(0)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <table className="counts mono">
          <thead>
            <tr>
              <th />
              <th>W</th>
              <th>B</th>
            </tr>
          </thead>
          <tbody>
            {QUALITY_ORDER.map((q) => {
              const w = s?.counts.w[q] ?? review.moves.filter((m) => m.color === "w" && m.quality === q).length;
              const b = s?.counts.b[q] ?? review.moves.filter((m) => m.color === "b" && m.quality === q).length;
              return (
                <tr key={q} className={w + b === 0 ? "zero" : ""}>
                  <td>
                    <i className="q" style={{ background: QUALITY_META[q].color }}>{QUALITY_META[q].glyph}</i>
                    {QUALITY_META[q].label}
                  </td>
                  <td>{w}</td>
                  <td>{b}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <EvalGraph moves={review.moves} cursor={cursor} onSelect={onSelect} />

      <div className="moments">
        {keyMoments.map((m) => (
          <button key={m.index} className="moment" onClick={() => onSelect(m.index)}>
            <span className="mono">{Math.floor(m.index / 2) + 1}{m.color === "w" ? "." : "..."}</span>
            <b style={{ color: QUALITY_META[m.quality].color }}>{m.san}</b>
            <span className="mono">{QUALITY_META[m.quality].label.toLowerCase()}</span>
            {m.evalBefore?.bestMove && m.quality !== "brilliant" && m.quality !== "great" && <span className="mono dim">{fmtEval(m)}</span>}
          </button>
        ))}
        {!keyMoments.length && <p className="mono dim">{review.running ? "analysing…" : "No key moments — a clean game."}</p>}
      </div>

      {s && method === "chesscom" && (
        <div className="calib">
          <button className="mono link-dark" onClick={() => setCalOpen((v) => !v)}>
            {calOpen ? "− " : "+ "}know the real chess.com accuracy? teach the model ({s.model.samples} game{s.model.samples === 1 ? "" : "s"} learned)
          </button>
          {calOpen && (
            <div className="calib-row">
              <input inputMode="decimal" placeholder="white %" value={cal.white} onChange={(e) => setCal({ ...cal, white: e.target.value })} />
              <input inputMode="decimal" placeholder="black %" value={cal.black} onChange={(e) => setCal({ ...cal, black: e.target.value })} />
              <button className="btn mono" onClick={calibrate}>TEACH →</button>
              {calMsg && <span className="mono dim">{calMsg}</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
