"use client";

import { Chess, Square } from "chess.js";
import { useMemo, useRef, useState } from "react";
import { PieceCode, PieceSvg } from "./Pieces";

export interface Arrow {
  from: string;
  to: string;
  kind: "best" | "threat" | "hint" | "played";
}

interface Props {
  fen: string;
  orientation: "w" | "b";
  /** Which colours the user may move. */
  movable: "w" | "b" | "both" | "none";
  lastMove?: { from: string; to: string } | null;
  arrows?: Arrow[];
  onMove: (uci: string) => void;
}

const FILES = "abcdefgh";

function squareAt(orientation: "w" | "b", col: number, row: number): string {
  const f = orientation === "w" ? col : 7 - col;
  const r = orientation === "w" ? 7 - row : row;
  return FILES[f] + (r + 1);
}

function center(orientation: "w" | "b", sq: string) {
  const f = sq.charCodeAt(0) - 97;
  const r = Number(sq[1]) - 1;
  const col = orientation === "w" ? f : 7 - f;
  const row = orientation === "w" ? 7 - r : r;
  return { x: col * 12.5 + 6.25, y: row * 12.5 + 6.25 };
}

export default function Board({ fen, orientation, movable, lastMove, arrows = [], onMove }: Props) {
  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: string; x: number; y: number } | null>(null);
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const turn = chess.turn();
  const canMove = movable === "both" || movable === turn;
  const targets = useMemo(() => {
    if (!selected) return new Map<string, boolean>();
    const m = new Map<string, boolean>();
    for (const mv of chess.moves({ square: selected as Square, verbose: true })) m.set(mv.to, !!mv.captured);
    return m;
  }, [chess, selected]);

  const checkSq = useMemo(() => {
    if (!chess.inCheck()) return null;
    for (const row of chess.board()) for (const p of row) if (p && p.type === "k" && p.color === turn) return p.square;
    return null;
  }, [chess, turn]);

  function tryMove(from: string, to: string) {
    const legal = chess.moves({ square: from as Square, verbose: true }).filter((m) => m.to === to);
    if (!legal.length) return false;
    if (legal.some((m) => m.promotion)) {
      setPromo({ from, to });
      return true;
    }
    onMove(from + to);
    return true;
  }

  function sqFromPoint(clientX: number, clientY: number): string | null {
    const el = ref.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const col = Math.floor(((clientX - r.left) / r.width) * 8);
    const row = Math.floor(((clientY - r.top) / r.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return squareAt(orientation, col, row);
  }

  function onPointerDown(e: React.PointerEvent, sq: string) {
    if (promo) return;
    const piece = chess.get(sq as Square);
    if (selected && targets.has(sq)) {
      tryMove(selected, sq);
      setSelected(null);
      return;
    }
    if (piece && canMove && piece.color === turn) {
      setSelected(sq);
      setDrag({ from: sq, x: e.clientX, y: e.clientY });
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    } else {
      setSelected(null);
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    if (!drag) return;
    const to = sqFromPoint(e.clientX, e.clientY);
    if (to && to !== drag.from && tryMove(drag.from, to)) setSelected(null);
    setDrag(null);
  }

  const squares = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = squareAt(orientation, col, row);
      const dark = (col + row) % 2 === 1;
      const piece = chess.get(sq as Square);
      const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
      const dragging = drag?.from === sq;
      squares.push(
        <div
          key={sq}
          className={`sq ${dark ? "dark" : "light"}${isLast ? " last" : ""}${selected === sq ? " sel" : ""}${checkSq === sq ? " check" : ""}`}
          onPointerDown={(e) => onPointerDown(e, sq)}
          data-square={sq}
        >
          {col === 0 && <span className="coord rank">{sq[1]}</span>}
          {row === 7 && <span className="coord file">{sq[0]}</span>}
          {targets.has(sq) && <span className={targets.get(sq) ? "target cap" : "target"} />}
          {piece && !dragging && <PieceSvg code={(piece.color + piece.type) as PieceCode} />}
        </div>,
      );
    }
  }

  const dragPiece = drag ? chess.get(drag.from as Square) : null;

  return (
    <div
      className="board"
      ref={ref}
      onPointerMove={(e) => drag && setDrag({ ...drag, x: e.clientX, y: e.clientY })}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDrag(null)}
    >
      {squares}
      <svg className="arrows" viewBox="0 0 100 100" aria-hidden>
        <defs>
          {(["best", "threat", "hint", "played"] as const).map((k) => (
            <marker key={k} id={`ah-${k}`} viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" className={`ah ${k}`} />
            </marker>
          ))}
        </defs>
        {arrows.map((a, i) => {
          const s = center(orientation, a.from);
          const t = center(orientation, a.to);
          const dx = t.x - s.x;
          const dy = t.y - s.y;
          const len = Math.hypot(dx, dy) || 1;
          const ex = t.x - (dx / len) * 3.2;
          const ey = t.y - (dy / len) * 3.2;
          return (
            <g key={i}>
              {a.kind === "threat" && <line x1={s.x} y1={s.y} x2={ex} y2={ey} className="arrow-under" />}
              <line x1={s.x} y1={s.y} x2={ex} y2={ey} className={`arrow ${a.kind}`} markerEnd={`url(#ah-${a.kind})`} />
            </g>
          );
        })}
      </svg>
      {drag && dragPiece && ref.current && (
        <div
          className="drag-piece"
          style={{
            left: drag.x - ref.current.getBoundingClientRect().left,
            top: drag.y - ref.current.getBoundingClientRect().top,
            width: ref.current.getBoundingClientRect().width / 8,
            height: ref.current.getBoundingClientRect().width / 8,
          }}
        >
          <PieceSvg code={(dragPiece.color + dragPiece.type) as PieceCode} />
        </div>
      )}
      {promo && (
        <div className="promo" onPointerDown={(e) => e.stopPropagation()}>
          <span className="mono">PROMOTE TO</span>
          <div className="promo-row">
            {(["q", "r", "b", "n"] as const).map((p) => (
              <button
                key={p}
                onClick={() => {
                  onMove(promo.from + promo.to + p);
                  setPromo(null);
                }}
              >
                <PieceSvg code={(turn + p) as PieceCode} />
              </button>
            ))}
          </div>
          <button className="mono link" onClick={() => setPromo(null)}>
            CANCEL
          </button>
        </div>
      )}
    </div>
  );
}
