/**
 * Positional features - the vocabulary of a real coach: pawn structure,
 * king safety, piece activity, outposts, open files, space, development,
 * and the strategic plans that follow from them.
 */
import {
  COLOR_NAME,
  Color,
  NAME,
  Phase,
  Pos,
  VALUE,
  fileOf,
  gamePhase,
  kingZone,
  label,
  material,
  other,
  rankOf,
  sq,
  sqName,
} from "./board";

const FILES = "abcdefgh";

export interface SideFeatures {
  material: number;
  bishopPair: boolean;
  pawns: {
    isolated: string[];
    doubled: string[]; // files
    backward: string[];
    passed: string[];
    islands: number;
  };
  king: {
    square: string | null;
    castled: boolean;
    canCastle: boolean;
    shieldPawns: number;
    openFilesNearKing: string[];
    attackersOnZone: number;
    /** 0 (safe) .. 10 (in grave danger) */
    danger: number;
  };
  activity: {
    mobility: number;
    knightsOnRim: string[];
    outposts: string[];
    badBishops: string[];
    rooksOnOpenFiles: string[];
    rooksOnSemiOpenFiles: string[];
    rooksOnSeventh: string[];
    undevelopedMinors: string[];
  };
  centerControl: number;
  space: number;
}

export interface PositionFeatures {
  phase: Phase;
  materialBalance: number; // cp, white POV
  openFiles: string[];
  white: SideFeatures;
  black: SideFeatures;
  imbalances: string[];
  plans: { white: string[]; black: string[] };
}

const pawnFiles = (pos: Pos, c: Color) => pos.pieces(c, "p").map(fileOf);

function isPassed(pos: Pos, s: number, c: Color): boolean {
  const f = fileOf(s);
  const r = rankOf(s);
  for (const e of pos.pieces(other(c), "p")) {
    if (Math.abs(fileOf(e) - f) > 1) continue;
    if (c === "w" ? rankOf(e) > r : rankOf(e) < r) return false;
  }
  return true;
}

function isBackward(pos: Pos, s: number, c: Color): boolean {
  const f = fileOf(s);
  const r = rankOf(s);
  const own = pos.pieces(c, "p");
  // No friendly pawn on adjacent files level or behind it to support it...
  const supported = own.some(
    (o) => Math.abs(fileOf(o) - f) === 1 && (c === "w" ? rankOf(o) <= r : rankOf(o) >= r),
  );
  if (supported) return false;
  const hasNeighbours = own.some((o) => Math.abs(fileOf(o) - f) === 1);
  if (!hasNeighbours) return false; // that is "isolated" instead
  // ...and the square in front is controlled by an enemy pawn.
  const front = c === "w" ? r + 1 : r - 1;
  if (front < 0 || front > 7) return false;
  const stop = sq(f, front);
  return pos.attackers(stop, other(c)).some((a) => pos.at(a)!.type === "p");
}

function canBeAttackedByPawn(pos: Pos, s: number, byColor: Color): boolean {
  // Could an enemy pawn ever reach a square that attacks `s`?
  const f = fileOf(s);
  const r = rankOf(s);
  return pos.pieces(byColor, "p").some((p) => {
    if (Math.abs(fileOf(p) - f) !== 1) return false;
    return byColor === "w" ? rankOf(p) < r : rankOf(p) > r;
  });
}

function sideFeatures(pos: Pos, c: Color, openFiles: Set<number>): SideFeatures {
  const enemy = other(c);
  const myPawns = pos.pieces(c, "p");
  const files = pawnFiles(pos, c);
  const enemyFiles = new Set(pawnFiles(pos, enemy));

  const isolated: string[] = [];
  const backward: string[] = [];
  const passed: string[] = [];
  for (const p of myPawns) {
    const f = fileOf(p);
    if (!files.includes(f - 1) && !files.includes(f + 1)) isolated.push(sqName(p));
    else if (isBackward(pos, p, c)) backward.push(sqName(p));
    if (isPassed(pos, p, c)) passed.push(sqName(p));
  }
  const doubled = [...new Set(files.filter((f, i) => files.indexOf(f) !== i))].map((f) => FILES[f]);
  const fileSet = [...new Set(files)].sort();
  let islands = 0;
  for (let i = 0; i < fileSet.length; i++) if (i === 0 || fileSet[i] !== fileSet[i - 1] + 1) islands++;

  // King safety
  const k = pos.king(c);
  const homeRank = c === "w" ? 0 : 7;
  const castled = k !== null && rankOf(k) === homeRank && (fileOf(k) >= 6 || fileOf(k) <= 2);
  const canCastle = c === "w" ? /[KQ]/.test(pos.castling) : /[kq]/.test(pos.castling);
  let shieldPawns = 0;
  const openNear: string[] = [];
  let attackersOnZone = 0;
  if (k !== null) {
    const fwd = c === "w" ? 1 : -1;
    for (let df = -1; df <= 1; df++) {
      const f = fileOf(k) + df;
      if (f < 0 || f > 7) continue;
      for (const dr of [1, 2]) {
        const r = rankOf(k) + dr * fwd;
        if (r < 0 || r > 7) continue;
        const p = pos.at(sq(f, r));
        if (p && p.type === "p" && p.color === c) {
          shieldPawns++;
          break;
        }
      }
      if (!files.includes(f)) openNear.push(FILES[f]);
    }
    const zone = kingZone(pos, c);
    const seen = new Set<number>();
    for (const z of zone) for (const a of pos.attackers(z, enemy)) if (pos.at(a)!.type !== "p") seen.add(a);
    attackersOnZone = seen.size;
  }
  const enemyQueen = pos.pieces(enemy, "q").length > 0;
  let danger = 0;
  if (k !== null && gamePhase(pos) !== "endgame") {
    danger += Math.max(0, 3 - shieldPawns) * 1.2;
    danger += openNear.length * (enemyQueen ? 1.2 : 0.6);
    danger += attackersOnZone * (enemyQueen ? 1.3 : 0.8);
    if (!castled && !canCastle && rankOf(k) === homeRank && fileOf(k) >= 3 && fileOf(k) <= 4) danger += 1.5;
    if (rankOf(k) !== homeRank) danger += 1;
  }
  danger = Math.min(10, Math.round(danger * 10) / 10);

  // Activity
  let mobility = 0;
  const myAtt = new Set<number>();
  const enemyPawnAtt = new Set<number>();
  for (const e of pos.pieces(enemy, "p")) for (const t of pos.attacksFrom(e)) enemyPawnAtt.add(t);
  const knightsOnRim: string[] = [];
  const outposts: string[] = [];
  const badBishops: string[] = [];
  const rooksOpen: string[] = [];
  const rooksSemi: string[] = [];
  const rooks7: string[] = [];
  const undeveloped: string[] = [];
  for (const s of pos.pieces(c)) {
    const p = pos.at(s)!;
    const att = pos.attacksFrom(s);
    att.forEach((t) => myAtt.add(t));
    if (p.type !== "p" && p.type !== "k") {
      mobility += att.filter((t) => pos.at(t)?.color !== c && !enemyPawnAtt.has(t)).length;
    }
    const relRank = c === "w" ? rankOf(s) : 7 - rankOf(s);
    if (p.type === "n" && (fileOf(s) === 0 || fileOf(s) === 7)) knightsOnRim.push(sqName(s));
    if ((p.type === "n" || p.type === "b") && relRank >= 3 && relRank <= 5) {
      const supported = pos.attackers(s, c).some((a) => pos.at(a)!.type === "p");
      if (supported && !canBeAttackedByPawn(pos, s, enemy)) outposts.push(label(pos, s));
    }
    if (p.type === "b") {
      // "Bad" bishop: several of its own central pawns are fixed (blocked by a pawn) on its colour.
      const light = (fileOf(s) + rankOf(s)) % 2 === 1;
      const fixed = myPawns.filter((q) => {
        if (((fileOf(q) + rankOf(q)) % 2 === 1) !== light || fileOf(q) < 2 || fileOf(q) > 5) return false;
        const rel = c === "w" ? rankOf(q) : 7 - rankOf(q);
        const front = pos.at(sq(fileOf(q), rankOf(q) + (c === "w" ? 1 : -1)));
        return rel >= 2 && front?.type === "p";
      });
      if (fixed.length >= 2 && gamePhase(pos) !== "opening") badBishops.push(sqName(s));
    }
    if (p.type === "r") {
      if (openFiles.has(fileOf(s))) rooksOpen.push(sqName(s));
      else if (!files.includes(fileOf(s)) && enemyFiles.has(fileOf(s))) rooksSemi.push(sqName(s));
      if (relRank === 6) rooks7.push(sqName(s));
    }
    if ((p.type === "n" || p.type === "b") && relRank === 0) undeveloped.push(label(pos, s));
  }

  const center = [sq(3, 3), sq(4, 3), sq(3, 4), sq(4, 4)];
  let centerControl = 0;
  for (const s of center) {
    centerControl += pos.attackers(s, c).length;
    if (pos.at(s)?.color === c && pos.at(s)!.type === "p") centerControl += 2;
  }
  let space = 0;
  for (const t of myAtt) {
    const rr = c === "w" ? rankOf(t) : 7 - rankOf(t);
    if (rr >= 3 && rr <= 5 && fileOf(t) >= 2 && fileOf(t) <= 5) space++;
  }

  return {
    material: material(pos, c),
    bishopPair: pos.pieces(c, "b").length >= 2,
    pawns: { isolated, doubled, backward, passed, islands },
    king: {
      square: k === null ? null : sqName(k),
      castled,
      canCastle,
      shieldPawns,
      openFilesNearKing: openNear,
      attackersOnZone,
      danger,
    },
    activity: {
      mobility,
      knightsOnRim,
      outposts,
      badBishops,
      rooksOnOpenFiles: rooksOpen,
      rooksOnSemiOpenFiles: rooksSemi,
      rooksOnSeventh: rooks7,
      undevelopedMinors: undeveloped,
    },
    centerControl,
    space,
  };
}

function imbalances(pos: Pos, w: SideFeatures, b: SideFeatures): string[] {
  const out: string[] = [];
  const count = (c: Color, t: "n" | "b" | "r" | "q" | "p") => pos.pieces(c, t).length;
  if (w.bishopPair && !b.bishopPair) out.push("White has the bishop pair - it grows stronger as the position opens.");
  if (b.bishopPair && !w.bishopPair) out.push("Black has the bishop pair - it grows stronger as the position opens.");
  const minorsW = count("w", "n") + count("w", "b");
  const minorsB = count("b", "n") + count("b", "b");
  const rooksW = count("w", "r");
  const rooksB = count("b", "r");
  if (rooksW > rooksB && minorsB > minorsW) out.push("White has rook vs. minor piece (the exchange).");
  if (rooksB > rooksW && minorsW > minorsB) out.push("Black has rook vs. minor piece (the exchange).");
  if (count("w", "q") && !count("b", "q")) out.push("Only White has a queen.");
  if (count("b", "q") && !count("w", "q")) out.push("Only Black has a queen.");
  if (count("w", "b") === 1 && count("b", "b") === 1 && minorsW === 1 && minorsB === 1) {
    const wb = pos.pieces("w", "b")[0];
    const bb = pos.pieces("b", "b")[0];
    if ((fileOf(wb) + rankOf(wb)) % 2 !== (fileOf(bb) + rankOf(bb)) % 2)
      out.push("Opposite-coloured bishops: drawish in endgames, but they favour the attacker in the middlegame.");
  }
  if (w.space - b.space >= 5) out.push("White has more space.");
  if (b.space - w.space >= 5) out.push("Black has more space.");
  return out;
}

function plansFor(pos: Pos, c: Color, me: SideFeatures, them: SideFeatures, phase: Phase, balance: number, openFiles: string[]): string[] {
  const plans: string[] = [];
  const name = COLOR_NAME[c];
  const mat = c === "w" ? balance : -balance;

  if (phase === "opening") {
    if (me.activity.undevelopedMinors.length) plans.push(`Finish development: bring out the ${me.activity.undevelopedMinors.join(", ")}.`);
    if (!me.king.castled && me.king.canCastle) plans.push("Castle soon to connect the rooks and secure the king.");
    if (me.centerControl < them.centerControl) plans.push("Contest the centre - aim for a pawn break or piece pressure on d4/e4/d5/e5.");
  }
  if (them.king.danger >= 5) plans.push(`The enemy king is exposed (danger ${them.king.danger}/10): bring more pieces toward it before opening lines.`);
  if (me.king.danger >= 5) plans.push(`Your king is the priority (danger ${me.king.danger}/10): trade attacking pieces, add defenders, avoid further pawn moves near it.`);
  if (mat >= 200) plans.push("You are ahead in material: simplify by trading pieces (not pawns) and head for a winning endgame.");
  if (mat <= -200) plans.push("You are behind in material: avoid trades, keep pieces on, and create complications or king-side play.");
  for (const p of me.pawns.passed) {
    const s = sq(p.charCodeAt(0) - 97, Number(p[1]) - 1);
    const rel = c === "w" ? rankOf(s) : 7 - rankOf(s);
    if (rel >= 4 || phase === "endgame") plans.push(`Push and support the passed pawn on ${p} ("passed pawns must be pushed").`);
  }
  for (const p of them.pawns.passed) plans.push(`Blockade the enemy passed pawn on ${p} - ideally with a knight on the square in front of it.`);
  if (them.pawns.isolated.length) plans.push(`Target the isolated pawn${them.pawns.isolated.length > 1 ? "s" : ""} on ${them.pawns.isolated.join(", ")}: pile up on it and occupy the square in front.`);
  if (them.pawns.backward.length) plans.push(`The backward pawn${them.pawns.backward.length > 1 ? "s" : ""} on ${them.pawns.backward.join(", ")} and the hole in front of ${them.pawns.backward.length > 1 ? "them" : "it"} are long-term targets.`);
  if (openFiles.length && !me.activity.rooksOnOpenFiles.length && pos.pieces(c, "r").length)
    plans.push(`Seize the open ${openFiles.join("/")}-file${openFiles.length > 1 ? "s" : ""} with a rook.`);
  if (me.activity.knightsOnRim.length) plans.push(`Re-route the knight from ${me.activity.knightsOnRim.join(", ")} - "a knight on the rim is dim".`);
  if (me.activity.badBishops.length) plans.push(`Your bishop on ${me.activity.badBishops.join(", ")} is hemmed in by its own pawns: trade it or free it with pawn breaks.`);
  if (me.activity.outposts.length) plans.push(`Keep the strong ${me.activity.outposts.join(", ")} - it sits on an outpost no pawn can challenge.`);
  if (phase === "endgame") plans.push("Activate the king - in the endgame it is a strong piece; centralise it.");
  // Minority attack signature: my 2 pawns vs their 3 on the queenside, with a c-file structure.
  const qsMine = pos.pieces(c, "p").filter((s) => fileOf(s) <= 2).length;
  const qsTheirs = pos.pieces(other(c), "p").filter((s) => fileOf(s) <= 2).length;
  if (phase === "middlegame" && qsMine === 2 && qsTheirs === 3) plans.push("Consider a minority attack (b-pawn advance) to create a weakness in the opponent's queenside.");
  if (!plans.length) plans.push(`${name}: improve the worst-placed piece and look for a pawn break.`);
  return plans;
}

export function positionFeatures(fen: string): PositionFeatures {
  const pos = Pos.fromFen(fen);
  const wf = pawnFiles(pos, "w");
  const bf = pawnFiles(pos, "b");
  const open = new Set<number>();
  for (let f = 0; f < 8; f++) if (!wf.includes(f) && !bf.includes(f)) open.add(f);
  const white = sideFeatures(pos, "w", open);
  const black = sideFeatures(pos, "b", open);
  const phase = gamePhase(pos);
  const balance = white.material - black.material;
  const openFiles = [...open].map((f) => FILES[f]);
  return {
    phase,
    materialBalance: balance,
    openFiles,
    white,
    black,
    imbalances: imbalances(pos, white, black),
    plans: {
      white: plansFor(pos, "w", white, black, phase, balance, openFiles),
      black: plansFor(pos, "b", black, white, phase, balance, openFiles),
    },
  };
}

/**
 * What changed positionally because of a move - the "quiet" consequences a
 * coach points out (new weaknesses, an outpost occupied, the king opened...).
 */
export function positionalChanges(before: PositionFeatures, after: PositionFeatures, mover: Color): string[] {
  const out: string[] = [];
  const key = mover === "w" ? "white" : "black";
  const opp = mover === "w" ? "black" : "white";
  const diff = (a: string[], b: string[]) => b.filter((x) => !a.includes(x));
  const mb = before[key];
  const ma = after[key];
  const ob = before[opp];
  const oa = after[opp];

  for (const p of diff(mb.pawns.isolated, ma.pawns.isolated)) out.push(`creates an isolated pawn on ${p} for itself`);
  for (const p of diff(mb.pawns.backward, ma.pawns.backward)) out.push(`leaves a backward pawn on ${p}`);
  for (const f of diff(mb.pawns.doubled, ma.pawns.doubled)) out.push(`accepts doubled pawns on the ${f}-file`);
  for (const p of diff(mb.pawns.passed, ma.pawns.passed)) out.push(`creates a passed pawn on ${p}`);
  for (const p of diff(ob.pawns.isolated, oa.pawns.isolated)) out.push(`leaves the opponent with an isolated pawn on ${p}`);
  for (const f of diff(ob.pawns.doubled, oa.pawns.doubled)) out.push(`gives the opponent doubled pawns on the ${f}-file`);
  for (const o of diff(mb.activity.outposts, ma.activity.outposts)) out.push(`plants a ${o} on an outpost`);
  for (const r of diff(mb.activity.rooksOnOpenFiles, ma.activity.rooksOnOpenFiles)) out.push(`puts a rook on the open file (${r})`);
  for (const r of diff(mb.activity.rooksOnSeventh, ma.activity.rooksOnSeventh)) out.push(`invades the 7th rank with the rook on ${r}`);
  if (!mb.king.castled && ma.king.castled) out.push("castles, tucking the king away and connecting the rooks");
  if (mb.king.canCastle && !ma.king.canCastle && !ma.king.castled) out.push("gives up the right to castle");
  if (mb.king.castled && ma.king.castled && ma.king.shieldPawns < mb.king.shieldPawns)
    out.push("weakens the pawn shield in front of its own king");
  if (ma.king.danger - mb.king.danger >= 1.5) out.push(`makes its own king less safe (danger ${mb.king.danger} -> ${ma.king.danger})`);
  if (oa.king.danger - ob.king.danger >= 1.5) out.push(`increases pressure on the enemy king (danger ${ob.king.danger} -> ${oa.king.danger})`);
  if (mb.bishopPair && !ma.bishopPair) out.push("gives up the bishop pair");
  if (ob.bishopPair && !oa.bishopPair) out.push("takes away the opponent's bishop pair");
  if (ma.activity.undevelopedMinors.length < mb.activity.undevelopedMinors.length) out.push("develops a piece");
  if (ma.centerControl - mb.centerControl >= 2) out.push("increases control of the centre");
  if (ma.activity.mobility - mb.activity.mobility >= 4) out.push("activates its pieces (more mobility)");
  if (mb.activity.mobility - ma.activity.mobility >= 5) out.push("makes its pieces more passive");
  for (const n of diff(mb.activity.knightsOnRim, ma.activity.knightsOnRim)) out.push(`puts a knight on the rim (${n})`);
  return out;
}

export { NAME, VALUE };
