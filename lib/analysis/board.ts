/**
 * Lightweight position model for *analysis* (attack maps, exchanges, pins).
 * chess.js is used for legality, SAN and move generation; this module answers
 * the questions a coach asks about a position ("who attacks e5?", "is that
 * knight pinned?", "what does capturing on d4 actually win?").
 *
 * Squares are 0..63 with a1 = 0, h1 = 7, a8 = 56.
 */

export type Color = "w" | "b";
export type PieceType = "p" | "n" | "b" | "r" | "q" | "k";
export interface Piece {
  type: PieceType;
  color: Color;
}

export const VALUE: Record<PieceType, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };
export const NAME: Record<PieceType, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};
export const COLOR_NAME: Record<Color, string> = { w: "White", b: "Black" };

export const other = (c: Color): Color => (c === "w" ? "b" : "w");
export const fileOf = (s: number) => s & 7;
export const rankOf = (s: number) => s >> 3;
export const sq = (f: number, r: number) => r * 8 + f;
export const sqName = (s: number) => "abcdefgh"[fileOf(s)] + (rankOf(s) + 1);
export const parseSq = (n: string) => sq(n.charCodeAt(0) - 97, Number(n[1]) - 1);
export const onBoard = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;

const KNIGHT_D = [
  [1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2],
];
const KING_D = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
];
export const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
export const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export class Pos {
  board: (Piece | null)[] = new Array(64).fill(null);
  turn: Color = "w";
  castling = "";
  ep: number | null = null;
  fullmove = 1;

  static fromFen(fen: string): Pos {
    const p = new Pos();
    const [placement, turn, castling, ep, , full] = fen.trim().split(/\s+/);
    let r = 7;
    let f = 0;
    for (const ch of placement) {
      if (ch === "/") {
        r--;
        f = 0;
      } else if (/\d/.test(ch)) {
        f += Number(ch);
      } else {
        const color: Color = ch === ch.toUpperCase() ? "w" : "b";
        p.board[sq(f, r)] = { type: ch.toLowerCase() as PieceType, color };
        f++;
      }
    }
    p.turn = (turn as Color) ?? "w";
    p.castling = castling && castling !== "-" ? castling : "";
    p.ep = ep && ep !== "-" ? parseSq(ep) : null;
    p.fullmove = Number(full ?? 1) || 1;
    return p;
  }

  clone(): Pos {
    const p = new Pos();
    p.board = this.board.slice();
    p.turn = this.turn;
    p.castling = this.castling;
    p.ep = this.ep;
    p.fullmove = this.fullmove;
    return p;
  }

  at(s: number) {
    return this.board[s];
  }

  pieces(color: Color, type?: PieceType): number[] {
    const out: number[] = [];
    for (let s = 0; s < 64; s++) {
      const p = this.board[s];
      if (p && p.color === color && (!type || p.type === type)) out.push(s);
    }
    return out;
  }

  king(color: Color): number | null {
    for (let s = 0; s < 64; s++) {
      const p = this.board[s];
      if (p && p.color === color && p.type === "k") return s;
    }
    return null;
  }

  /** Squares attacked (controlled) by the piece on `s`. */
  attacksFrom(s: number): number[] {
    const p = this.board[s];
    if (!p) return [];
    const f = fileOf(s);
    const r = rankOf(s);
    const out: number[] = [];
    const step = (dirs: number[][], slide: boolean) => {
      for (const [df, dr] of dirs) {
        let nf = f + df;
        let nr = r + dr;
        while (onBoard(nf, nr)) {
          const t = sq(nf, nr);
          out.push(t);
          if (!slide || this.board[t]) break;
          nf += df;
          nr += dr;
        }
      }
    };
    switch (p.type) {
      case "p": {
        const dr = p.color === "w" ? 1 : -1;
        for (const df of [-1, 1]) if (onBoard(f + df, r + dr)) out.push(sq(f + df, r + dr));
        break;
      }
      case "n":
        step(KNIGHT_D, false);
        break;
      case "k":
        step(KING_D, false);
        break;
      case "b":
        step(DIAG, true);
        break;
      case "r":
        step(ORTHO, true);
        break;
      case "q":
        step([...DIAG, ...ORTHO], true);
        break;
    }
    return out;
  }

  attackers(target: number, color: Color): number[] {
    const out: number[] = [];
    for (let s = 0; s < 64; s++) {
      const p = this.board[s];
      if (p && p.color === color && this.attacksFrom(s).includes(target)) out.push(s);
    }
    return out;
  }

  attackedBy(color: Color): Set<number> {
    const set = new Set<number>();
    for (let s = 0; s < 64; s++) {
      const p = this.board[s];
      if (p && p.color === color) for (const t of this.attacksFrom(s)) set.add(t);
    }
    return set;
  }

  /** If the piece on `s` is absolutely pinned to its king, return the pin line squares. */
  pinLine(s: number): number[] | null {
    const p = this.board[s];
    if (!p || p.type === "k") return null;
    const k = this.king(p.color);
    if (k === null) return null;
    const df = Math.sign(fileOf(s) - fileOf(k));
    const dr = Math.sign(rankOf(s) - rankOf(k));
    const aligned =
      fileOf(s) === fileOf(k) || rankOf(s) === rankOf(k) ||
      Math.abs(fileOf(s) - fileOf(k)) === Math.abs(rankOf(s) - rankOf(k));
    if (!aligned) return null;
    const diagonal = df !== 0 && dr !== 0;
    // Squares between king and piece must be empty.
    let f = fileOf(k) + df;
    let r = rankOf(k) + dr;
    const line: number[] = [];
    while (sq(f, r) !== s) {
      if (this.board[sq(f, r)]) return null;
      line.push(sq(f, r));
      f += df;
      r += dr;
    }
    line.push(s);
    f += df;
    r += dr;
    while (onBoard(f, r)) {
      const t = sq(f, r);
      line.push(t);
      const q = this.board[t];
      if (q) {
        if (q.color !== p.color && (q.type === "q" || (diagonal ? q.type === "b" : q.type === "r"))) return line;
        return null;
      }
      f += df;
      r += dr;
    }
    return null;
  }
}

function leastValuableAttacker(pos: Pos, target: number, color: Color): number | null {
  let best: number | null = null;
  for (const s of pos.attackers(target, color)) {
    const pin = pos.pinLine(s);
    if (pin && !pin.includes(target)) continue;
    if (best === null || VALUE[pos.at(s)!.type] < VALUE[pos.at(best)!.type]) best = s;
  }
  return best;
}

/**
 * Static exchange evaluation: material `by` expects to win by starting a
 * capture sequence on `target` (both sides recapture with their cheapest
 * piece and may stop at any time). Returns 0 when there is nothing to take.
 */
export function see(pos: Pos, target: number, by: Color): number {
  const victim = pos.at(target);
  if (!victim || victim.color === by) return 0;
  const b = pos.clone();
  const gains: number[] = [];
  let side = by;
  let captured = VALUE[victim.type];
  for (;;) {
    const from = leastValuableAttacker(b, target, side);
    if (from === null) break;
    const piece = b.at(from)!;
    if (piece.type === "k") {
      // The king may only take if the square is no longer defended.
      const tmp = b.clone();
      tmp.board[target] = piece;
      tmp.board[from] = null;
      if (tmp.attackers(target, other(side)).length > 0) break;
    }
    gains.push(captured);
    captured = VALUE[piece.type];
    b.board[target] = piece;
    b.board[from] = null;
    side = other(side);
  }
  if (!gains.length) return 0;
  let score = 0;
  for (let i = gains.length - 1; i >= 1; i--) score = Math.max(0, gains[i] - score);
  return gains[0] - score;
}

export function material(pos: Pos, color: Color): number {
  let m = 0;
  for (const p of pos.board) if (p && p.color === color && p.type !== "k") m += VALUE[p.type];
  return m;
}

export function nonPawnMaterial(pos: Pos, color: Color): number {
  let m = 0;
  for (const p of pos.board) if (p && p.color === color && p.type !== "k" && p.type !== "p") m += VALUE[p.type];
  return m;
}

/** Material from White's point of view, in centipawns. */
export const materialBalance = (pos: Pos) => material(pos, "w") - material(pos, "b");

export function label(pos: Pos, s: number): string {
  const p = pos.at(s);
  return p ? `${NAME[p.type]} on ${sqName(s)}` : sqName(s);
}

export function kingZone(pos: Pos, color: Color): Set<number> {
  const k = pos.king(color);
  const zone = new Set<number>();
  if (k === null) return zone;
  const fwd = color === "w" ? 1 : -1;
  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 2; dr++) {
      const f = fileOf(k) + df;
      const r = rankOf(k) + dr * fwd;
      if (onBoard(f, r)) zone.add(sq(f, r));
    }
  }
  return zone;
}

export type Phase = "opening" | "middlegame" | "endgame";

export function gamePhase(pos: Pos): Phase {
  const npm = nonPawnMaterial(pos, "w") + nonPawnMaterial(pos, "b");
  if (npm <= 2 * (VALUE.r + VALUE.b)) return "endgame";
  // Opening: early, and most minor pieces still at home.
  let homeMinors = 0;
  for (const s of [1, 2, 5, 6]) if (pos.at(s)?.color === "w" && "nb".includes(pos.at(s)!.type)) homeMinors++;
  for (const s of [57, 58, 61, 62]) if (pos.at(s)?.color === "b" && "nb".includes(pos.at(s)!.type)) homeMinors++;
  if (pos.fullmove <= 12 && homeMinors >= 3) return "opening";
  if (pos.fullmove <= 8) return "opening";
  return "middlegame";
}
