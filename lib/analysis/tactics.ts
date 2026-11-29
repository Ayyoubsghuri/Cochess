/**
 * Tactical motif detection. Static pattern recognition only - the engine
 * decides what is actually good; these detectors *name* what is going on so
 * the coach can explain it like a trainer ("the knight forks king and rook").
 */
import { Chess } from "chess.js";
import {
  COLOR_NAME,
  Color,
  DIAG,
  ORTHO,
  Pos,
  VALUE,
  fileOf,
  label,
  onBoard,
  other,
  rankOf,
  see,
  sq,
  sqName,
} from "./board";

export type MotifKind =
  | "hanging"
  | "fork"
  | "pin"
  | "skewer"
  | "discovered"
  | "mate_threat"
  | "threat"
  | "back_rank"
  | "trapped"
  | "overloaded";

export interface Motif {
  kind: MotifKind;
  /** The side that benefits. */
  side: Color;
  text: string;
  squares: string[];
  /** Rough material at stake (centipawns). */
  stake: number;
}

const m = (kind: MotifKind, side: Color, text: string, squares: number[], stake: number): Motif => ({
  kind,
  side,
  text,
  squares: squares.map(sqName),
  stake,
});

export function hangingPieces(pos: Pos, victim: Color): Motif[] {
  const out: Motif[] = [];
  const attacker = other(victim);
  for (const s of pos.pieces(victim)) {
    const p = pos.at(s)!;
    if (p.type === "k" || pos.attackers(s, attacker).length === 0) continue;
    const gain = see(pos, s, attacker);
    if (gain > 50) {
      const defended = pos.attackers(s, victim).length > 0;
      const how = defended ? "insufficiently defended" : "undefended";
      out.push(
        m("hanging", attacker, `${COLOR_NAME[victim]}'s ${label(pos, s)} is ${how} - ${COLOR_NAME[attacker]} can win about ${(gain / 100).toFixed(0)} pawn(s) of material there.`, [s], gain),
      );
    }
  }
  return out;
}

export function forks(pos: Pos, side: Color): Motif[] {
  const out: Motif[] = [];
  const enemy = other(side);
  for (const s of pos.pieces(side)) {
    const me = pos.at(s)!;
    const targets = pos.attacksFrom(s).filter((t) => {
      const v = pos.at(t);
      if (!v || v.color !== enemy) return false;
      if (me.type === "p" || me.type === "k") return v.type !== "p";
      return v.type === "k" || VALUE[v.type] > VALUE[me.type] || pos.attackers(t, enemy).length === 0;
    });
    if (targets.length < 2) continue;
    const hitsKing = targets.some((t) => pos.at(t)!.type === "k");
    // If the forker can just be taken profitably by the side to move, it's no fork.
    if (pos.turn === enemy && !hitsKing && see(pos, s, enemy) > 0) continue;
    const stakes = targets
      .filter((t) => pos.at(t)!.type !== "k")
      .map((t) => VALUE[pos.at(t)!.type])
      .sort((a, b) => b - a);
    const stake = hitsKing ? stakes[0] ?? 0 : stakes[1] ?? 0;
    out.push(
      m("fork", side, `${COLOR_NAME[side]}'s ${label(pos, s)} forks the ${targets.map((t) => label(pos, t)).join(" and the ")}.`, [s, ...targets], stake),
    );
  }
  return out;
}

export function lineTactics(pos: Pos, side: Color): Motif[] {
  const out: Motif[] = [];
  const enemy = other(side);
  for (const s of pos.pieces(side)) {
    const p = pos.at(s)!;
    const dirs = p.type === "b" ? DIAG : p.type === "r" ? ORTHO : p.type === "q" ? [...DIAG, ...ORTHO] : null;
    if (!dirs) continue;
    for (const [df, dr] of dirs) {
      let f = fileOf(s) + df;
      let r = rankOf(s) + dr;
      let first: number | null = null;
      let second: number | null = null;
      while (onBoard(f, r)) {
        const t = sq(f, r);
        const q = pos.at(t);
        if (q) {
          if (first === null) {
            if (q.color !== enemy) break;
            first = t;
          } else {
            if (q.color === enemy) second = t;
            break;
          }
        }
        f += df;
        r += dr;
      }
      if (first === null || second === null) continue;
      const fp = pos.at(first)!;
      const bp = pos.at(second)!;
      const fv = VALUE[fp.type];
      const bv = VALUE[bp.type];
      if (bp.type === "k") {
        out.push(m("pin", side, `${COLOR_NAME[side]}'s ${label(pos, s)} pins the ${label(pos, first)} to the king - it cannot legally leave the line.`, [s, first, second], fv));
      } else if (fp.type === "k" || (fv > bv && fv > VALUE[p.type] && bp.type !== "p")) {
        out.push(m("skewer", side, `${COLOR_NAME[side]}'s ${label(pos, s)} skewers the ${label(pos, first)}: once it moves, the ${label(pos, second)} behind it is exposed.`, [s, first, second], bv));
      } else if (bv > fv && bv > VALUE[p.type] && fp.type !== "p") {
        out.push(m("pin", side, `${COLOR_NAME[side]}'s ${label(pos, s)} pins the ${label(pos, first)} to the ${label(pos, second)} (moving it would lose the more valuable piece).`, [s, first, second], bv - fv));
      }
    }
  }
  return out;
}

export function backRankWeakness(pos: Pos, color: Color): Motif[] {
  const k = pos.king(color);
  if (k === null) return [];
  const back = color === "w" ? 0 : 7;
  if (rankOf(k) !== back) return [];
  const enemy = other(color);
  const enemyAtt = pos.attackedBy(enemy);
  const fwd = color === "w" ? 1 : -1;
  for (let df = -1; df <= 1; df++) {
    for (const r of [back + fwd]) {
      const f = fileOf(k) + df;
      if (!onBoard(f, r) || sq(f, r) === k) continue;
      const t = sq(f, r);
      const q = pos.at(t);
      if ((!q || q.color !== color) && !enemyAtt.has(t)) return [];
    }
  }
  if (pos.pieces(enemy, "r").length + pos.pieces(enemy, "q").length === 0) return [];
  return [
    m("back_rank", enemy, `${COLOR_NAME[color]}'s king on ${sqName(k)} has no escape square ("luft"): back-rank mates are in the air.`, [k], 0),
  ];
}

function legalMovesFrom(fen: string, from: string) {
  try {
    return new Chess(fen).moves({ square: from as never, verbose: true });
  } catch {
    return [];
  }
}

function fenWithTurn(fen: string, turn: Color): string {
  const parts = fen.split(" ");
  parts[1] = turn;
  parts[3] = "-";
  return parts.join(" ");
}

export function trappedPieces(pos: Pos, fen: string, color: Color): Motif[] {
  const out: Motif[] = [];
  const enemy = other(color);
  for (const s of pos.pieces(color)) {
    const p = pos.at(s)!;
    if (p.type === "p" || p.type === "k") continue;
    if (see(pos, s, enemy) <= 0) continue;
    const moves = legalMovesFrom(fenWithTurn(fen, color), sqName(s));
    const safe = moves.some((mv) => {
      const after = Pos.fromFen(mv.after);
      const to = sq(mv.to.charCodeAt(0) - 97, Number(mv.to[1]) - 1);
      const lost = see(after, to, enemy);
      const won = mv.captured ? VALUE[mv.captured as keyof typeof VALUE] : 0;
      return won - Math.max(0, lost) >= 0;
    });
    if (!safe) {
      out.push(m("trapped", enemy, `${COLOR_NAME[color]}'s ${label(pos, s)} is trapped - it is attacked and every escape square loses it.`, [s], VALUE[p.type]));
    }
  }
  return out;
}

export function overloadedDefenders(pos: Pos, color: Color): Motif[] {
  const enemy = other(color);
  const duties = new Map<number, number[]>();
  for (const s of pos.pieces(color)) {
    if (pos.at(s)!.type === "k" || pos.attackers(s, enemy).length === 0) continue;
    const defenders = pos.attackers(s, color);
    if (defenders.length === 1) duties.set(defenders[0], [...(duties.get(defenders[0]) ?? []), s]);
  }
  const out: Motif[] = [];
  for (const [d, guarded] of duties) {
    if (guarded.length < 2) continue;
    out.push(
      m("overloaded", enemy, `${COLOR_NAME[color]}'s ${label(pos, d)} is overloaded: it alone guards the ${guarded.map((g) => label(pos, g)).join(" and the ")}.`, [d, ...guarded], Math.min(...guarded.map((g) => VALUE[pos.at(g)!.type]))),
    );
  }
  return out;
}

/**
 * "What is my opponent threatening?" - the null-move question every coach
 * drills. Returns what `side` could do if it were allowed to move right now.
 */
export function threats(fen: string, side: Color): Motif[] {
  let chess: Chess;
  try {
    chess = new Chess(fenWithTurn(fen, side));
  } catch {
    return [];
  }
  // A side to move that is in check cannot "pass"; also skip illegal null positions.
  if (chess.turn() !== side) return [];
  const out: Motif[] = [];
  const moves = chess.moves({ verbose: true });
  for (const mv of moves) {
    if (mv.san.endsWith("#")) {
      out.push({ kind: "mate_threat", side, text: `${COLOR_NAME[side]} threatens mate with ${mv.san}.`, squares: [mv.from, mv.to], stake: 10000 });
    }
  }
  let best: { san: string; gain: number; from: string; to: string; victim: string } | null = null;
  for (const mv of moves) {
    if (!mv.captured) continue;
    const after = Pos.fromFen(mv.after);
    const to = sq(mv.to.charCodeAt(0) - 97, Number(mv.to[1]) - 1);
    const gain = VALUE[mv.captured as keyof typeof VALUE] - Math.max(0, see(after, to, other(side)));
    if (gain >= 100 && (!best || gain > best.gain)) {
      const before = Pos.fromFen(fen);
      best = { san: mv.san, gain, from: mv.from, to: mv.to, victim: label(before, to) };
    }
  }
  if (best) {
    out.push({ kind: "threat", side, text: `${COLOR_NAME[side]} threatens ${best.san}, winning the ${best.victim}.`, squares: [best.from, best.to], stake: best.gain });
  }
  return out;
}

/** Slider attacks unmasked by a move (discovered attacks / checks). */
export function discoveredAttacks(fenBefore: string, fenAfter: string, from: string, to: string): Motif[] {
  const before = Pos.fromFen(fenBefore);
  const after = Pos.fromFen(fenAfter);
  const side = before.turn;
  const out: Motif[] = [];
  const toSq = sq(to.charCodeAt(0) - 97, Number(to[1]) - 1);
  for (const s of after.pieces(side)) {
    const p = after.at(s)!;
    if (s === toSq || !"brq".includes(p.type)) continue;
    const old = new Set(before.attacksFrom(s));
    for (const t of after.attacksFrom(s)) {
      if (old.has(t)) continue;
      const v = after.at(t);
      if (!v || v.color === side) continue;
      if (v.type === "k" || VALUE[v.type] >= VALUE.r || after.attackers(t, other(side)).length === 0) {
        const kind = v.type === "k" ? "discovered check" : "discovered attack";
        out.push(m("discovered", side, `Moving off ${from} unleashes a ${kind}: the ${label(after, s)} now hits the ${label(after, t)}.`, [s, t], v.type === "k" ? 0 : VALUE[v.type]));
      }
    }
  }
  return out;
}

/** Every static motif in a position, for both sides. */
export function allMotifs(fen: string): Motif[] {
  const pos = Pos.fromFen(fen);
  const out: Motif[] = [];
  for (const side of ["w", "b"] as Color[]) {
    const enemy = other(side);
    out.push(...forks(pos, side), ...lineTactics(pos, side), ...hangingPieces(pos, enemy));
    out.push(...overloadedDefenders(pos, enemy), ...trappedPieces(pos, fen, enemy), ...backRankWeakness(pos, enemy));
  }
  return out;
}
