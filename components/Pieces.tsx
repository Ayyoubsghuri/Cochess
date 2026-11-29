/**
 * Cochess geometric piece set - flat, architectural shapes in a 100x100 box.
 * White pieces are brushed "chrome", black pieces are graphite with a silver
 * rim so they read on dark squares (inspired by the monochrome smart board).
 */
import type { JSX } from "react";

export type PieceCode = "wp" | "wn" | "wb" | "wr" | "wq" | "wk" | "bp" | "bn" | "bb" | "br" | "bq" | "bk";

export function PieceDefs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
      <defs>
        <linearGradient id="cc-white" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="0.55" stopColor="#E4E4E2" />
          <stop offset="1" stopColor="#A9A9A7" />
        </linearGradient>
        <linearGradient id="cc-black" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4A4A4A" />
          <stop offset="0.5" stopColor="#1F1F1F" />
          <stop offset="1" stopColor="#090909" />
        </linearGradient>
      </defs>
    </svg>
  );
}

const BASE = (
  <>
    <rect x="22" y="80" width="56" height="9" rx="3" />
    <rect x="28" y="74" width="44" height="7" rx="2" />
  </>
);

const SHAPES: Record<string, (detail: string) => JSX.Element> = {
  p: () => (
    <>
      <circle cx="50" cy="34" r="12" />
      <path d="M40 74 L43 52 L57 52 L60 74 Z" />
      <rect x="36" y="48" width="28" height="6" rx="3" />
      {BASE}
    </>
  ),
  r: (d) => (
    <>
      <path d="M28 18 h10 v8 h7 v-8 h10 v8 h7 v-8 h10 v20 h-44 Z" />
      <path d="M33 38 h34 l2 36 h-38 Z" />
      <rect x="44" y="48" width="12" height="14" rx="1" fill={d} stroke="none" />
      {BASE}
    </>
  ),
  n: (d) => (
    <>
      <path d="M32 74 L35 60 L27 52 Q24 46 30 41 L45 30 L46 16 L56 25 Q73 33 71 56 L68 74 Z" />
      <circle cx="47" cy="38" r="3.4" fill={d} stroke="none" />
      <path d="M56 25 L50 34" stroke={d} strokeWidth="2.5" fill="none" />
      {BASE}
    </>
  ),
  b: (d) => (
    <>
      <circle cx="50" cy="11" r="4.5" />
      <path d="M50 17 C67 30 66 50 58 58 L42 58 C34 50 33 30 50 17 Z" />
      <path d="M56 30 L46 44" stroke={d} strokeWidth="4" strokeLinecap="round" fill="none" />
      <path d="M41 74 L44 58 L56 58 L59 74 Z" />
      {BASE}
    </>
  ),
  q: () => (
    <>
      <path d="M31 66 L22 30 L37 50 L37 24 L46 46 L50 18 L54 46 L63 24 L63 50 L78 30 L69 66 Z" />
      <circle cx="22" cy="28" r="4.5" />
      <circle cx="37" cy="21" r="4.5" />
      <circle cx="50" cy="15" r="4.5" />
      <circle cx="63" cy="21" r="4.5" />
      <circle cx="78" cy="28" r="4.5" />
      <path d="M31 66 h38 l-2 8 h-34 Z" />
      {BASE}
    </>
  ),
  k: () => (
    <>
      <rect x="46.5" y="6" width="7" height="22" rx="1.5" />
      <rect x="39" y="12" width="22" height="7" rx="1.5" />
      <path d="M30 68 Q24 40 50 31 Q76 40 70 68 Z" />
      <path d="M30 68 h40 l-2 6 h-36 Z" />
      {BASE}
    </>
  ),
};

export function PieceSvg({ code, size = "100%" }: { code: PieceCode; size?: number | string }) {
  const white = code[0] === "w";
  const fill = white ? "url(#cc-white)" : "url(#cc-black)";
  const stroke = white ? "#111111" : "#8C8C8A";
  const detail = white ? "#111111" : "#9C9C9A";
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className="piece" aria-hidden>
      <g fill={fill} stroke={stroke} strokeWidth={white ? 3 : 2.6} strokeLinejoin="round">
        {SHAPES[code[1]](detail)}
      </g>
    </svg>
  );
}
