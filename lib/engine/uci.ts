/**
 * Minimal, robust UCI client. Runs Stockfish (CPU) or Lc0 (GPU) as a child
 * process. All commands are serialised through a queue, so one engine
 * instance can safely serve every API route.
 */
import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Chess } from "chess.js";
import { MAIA_LEVELS, dir as cochessHome, loadSettings, Settings } from "../settings";

export interface EngineLine {
  /** Moves in UCI notation. */
  pv: string[];
  /** Same moves in SAN, from the analysed position. */
  san: string[];
  /** Centipawns from White's point of view (null if mate). */
  cp: number | null;
  /** Mate in N from White's point of view (+ = White mates). */
  mate: number | null;
  /** Win/draw/loss permille from White's POV, if the engine reports it. */
  wdl: [number, number, number] | null;
  depth: number;
  nodes: number;
}

export interface AnalyseOptions {
  movetime?: number;
  depth?: number;
  nodes?: number;
  multipv?: number;
  searchmoves?: string[];
}

type Listener = (line: string) => void;

// Make sure engine processes never outlive the app.
const live = new Set<ChildProcessWithoutNullStreams>();
let exitHook = false;
function registerExitHook() {
  if (exitHook) return;
  exitHook = true;
  const killAll = () => live.forEach((p) => p.kill());
  process.once("exit", killAll);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => { killAll(); process.exit(0); });
}

export class UciEngine {
  name = "engine";
  options = new Set<string>();
  private proc: ChildProcessWithoutNullStreams;
  private buf = "";
  private listeners = new Set<Listener>();
  private chain: Promise<unknown> = Promise.resolve();
  private currentMultipv = 1;
  dead = false;

  constructor(public binary: string) {
    this.proc = spawn(binary, [], { stdio: "pipe", cwd: path.dirname(binary) });
    live.add(this.proc);
    registerExitHook();
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk: string) => {
      this.buf += chunk;
      let i;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (line) for (const l of [...this.listeners]) l(line);
      }
    });
    this.proc.on("exit", () => {
      this.dead = true;
      live.delete(this.proc);
    });
    this.proc.on("error", () => (this.dead = true));
  }

  send(cmd: string) {
    if (!this.dead) this.proc.stdin.write(cmd + "\n");
  }

  private waitFor(pred: (l: string) => boolean, onLine?: Listener, timeoutMs = 120000): Promise<string> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.listeners.delete(fn);
        reject(new Error("engine timeout"));
      }, timeoutMs);
      const fn: Listener = (l) => {
        onLine?.(l);
        if (pred(l)) {
          clearTimeout(t);
          this.listeners.delete(fn);
          resolve(l);
        }
      };
      this.listeners.add(fn);
    });
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.chain.then(job, job);
    this.chain = run.catch(() => undefined);
    return run;
  }

  async init(s: Settings, extra: Record<string, string | number> = {}) {
    return this.enqueue(async () => {
      const done = this.waitFor((l) => l === "uciok", (l) => {
        if (l.startsWith("id name ")) this.name = l.slice(8);
        const m = l.match(/^option name (.+?) type /);
        if (m) this.options.add(m[1]);
      }, 20000);
      this.send("uci");
      await done;
      this.setOption("Threads", s.threads);
      this.setOption("Hash", s.hashMb);
      this.setOption("UCI_ShowWDL", "true");
      if (s.lc0Weights) this.setOption("WeightsFile", s.lc0Weights);
      if (s.lc0Backend) this.setOption("Backend", s.lc0Backend);
      for (const [k, v] of Object.entries(extra)) this.setOption(k, v);
      await this.ready();
    });
  }

  setOption(name: string, value: string | number) {
    if (this.options.has(name)) this.send(`setoption name ${name} value ${value}`);
  }

  private async ready() {
    const p = this.waitFor((l) => l === "readyok", undefined, 60000);
    this.send("isready");
    await p;
  }

  get isLc0() {
    return /lc0|leela/i.test(this.name);
  }

  analyse(fen: string, opts: AnalyseOptions = {}): Promise<EngineLine[]> {
    return this.enqueue(async () => {
      const multipv = Math.max(1, opts.multipv ?? 1);
      if (multipv !== this.currentMultipv) {
        this.setOption("MultiPV", multipv);
        this.currentMultipv = multipv;
      }
      await this.ready();
      const whiteToMove = fen.split(" ")[1] !== "b";
      const lines = new Map<number, EngineLine>();
      this.send(`position fen ${fen}`);
      let go = "go";
      if (opts.depth) go += ` depth ${opts.depth}`;
      if (opts.nodes) go += ` nodes ${opts.nodes}`;
      if (opts.movetime || (!opts.depth && !opts.nodes)) go += ` movetime ${opts.movetime ?? 1000}`;
      if (opts.searchmoves?.length) go += ` searchmoves ${opts.searchmoves.join(" ")}`;
      const done = this.waitFor((l) => l.startsWith("bestmove"), (l) => {
        if (!l.startsWith("info") || !l.includes(" pv ")) return;
        const parsed = parseInfo(l, whiteToMove);
        if (parsed) lines.set(parsed.idx, parsed.line);
      });
      this.send(go);
      const best = await done;
      const out = [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l);
      if (!out.length) {
        const mv = best.split(" ")[1];
        if (mv && mv !== "(none)") out.push({ pv: [mv], san: [], cp: 0, mate: null, wdl: null, depth: 0, nodes: 0 });
      }
      for (const l of out) l.san = toSan(fen, l.pv);
      return out;
    });
  }

  /** A move for the sparring bot, at a limited strength. */
  botMove(fen: string, elo: number): Promise<string | null> {
    return this.enqueue(async () => {
      const limit = elo < 3000;
      if (this.options.has("UCI_LimitStrength")) {
        this.setOption("UCI_LimitStrength", limit ? "true" : "false");
        if (limit) this.setOption("UCI_Elo", Math.max(1320, Math.min(3190, Math.round(elo))));
      }
      if (this.currentMultipv !== 1) {
        this.setOption("MultiPV", 1);
        this.currentMultipv = 1;
      }
      await this.ready();
      this.send(`position fen ${fen}`);
      // Engines without Elo limiting (e.g. Lc0) are throttled by node count.
      const go = this.options.has("UCI_LimitStrength")
        ? `go movetime ${Math.round(300 + Math.min(elo, 2500) / 3)}`
        : `go nodes ${Math.max(1, Math.round(Math.pow(10, (elo - 800) / 600)))}`;
      const done = this.waitFor((l) => l.startsWith("bestmove"));
      this.send(go);
      const best = (await done).split(" ")[1];
      if (this.options.has("UCI_LimitStrength")) this.setOption("UCI_LimitStrength", "false");
      return best && best !== "(none)" ? best : null;
    });
  }

  /** Move from a fixed node budget - Maia is meant to be played at 1 node (pure policy). */
  nodesMove(fen: string, nodes: number): Promise<string | null> {
    return this.enqueue(async () => {
      if (this.currentMultipv !== 1) {
        this.setOption("MultiPV", 1);
        this.currentMultipv = 1;
      }
      await this.ready();
      this.send(`position fen ${fen}`);
      const done = this.waitFor((l) => l.startsWith("bestmove"));
      this.send(`go nodes ${nodes}`);
      const best = (await done).split(" ")[1];
      return best && best !== "(none)" ? best : null;
    });
  }

  quit() {
    this.send("quit");
    setTimeout(() => this.proc.kill(), 500);
  }
}

function parseInfo(l: string, whiteToMove: boolean): { idx: number; line: EngineLine } | null {
  const tok = l.split(/\s+/);
  const get = (k: string) => {
    const i = tok.indexOf(k);
    return i >= 0 ? tok[i + 1] : undefined;
  };
  if (tok.includes("upperbound") || tok.includes("lowerbound")) return null;
  const pvIdx = tok.indexOf("pv");
  const sign = whiteToMove ? 1 : -1;
  const scoreI = tok.indexOf("score");
  if (scoreI < 0) return null;
  const kind = tok[scoreI + 1];
  const val = Number(tok[scoreI + 2]);
  const wdlI = tok.indexOf("wdl");
  let wdl: [number, number, number] | null = null;
  if (wdlI >= 0) {
    const w = Number(tok[wdlI + 1]);
    const d = Number(tok[wdlI + 2]);
    const lo = Number(tok[wdlI + 3]);
    wdl = whiteToMove ? [w, d, lo] : [lo, d, w];
  }
  return {
    idx: Number(get("multipv") ?? 1),
    line: {
      pv: tok.slice(pvIdx + 1),
      san: [],
      cp: kind === "cp" ? val * sign : null,
      mate: kind === "mate" ? val * sign : null,
      wdl,
      depth: Number(get("depth") ?? 0),
      nodes: Number(get("nodes") ?? 0),
    },
  };
}

export function toSan(fen: string, pv: string[]): string[] {
  const c = new Chess(fen);
  const out: string[] = [];
  for (const u of pv) {
    try {
      const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      out.push(mv.san);
    } catch {
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Engine discovery + singleton
// ---------------------------------------------------------------------------

const CANDIDATES = [
  "/usr/games/stockfish",
  "/usr/bin/stockfish",
  "/usr/local/bin/stockfish",
  "/opt/homebrew/bin/stockfish",
  "/opt/homebrew/bin/lc0",
  "/usr/local/bin/lc0",
  "C:\\Program Files\\Stockfish\\stockfish.exe",
];

function isExecutable(t: string): boolean {
  try {
    const st = fs.statSync(t);
    const exec = process.platform === "win32" ? /\.exe$/i.test(t) : (st.mode & 0o111) !== 0;
    return st.isFile() && exec;
  } catch {
    return false;
  }
}

export function findEngine(s: Settings): string | null {
  const tries = [s.enginePath, process.env.COCHESS_ENGINE ?? ""].filter(Boolean);
  const exe = process.platform === "win32" ? [".exe", ""] : [""];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    for (const name of ["stockfish", "lc0"]) for (const e of exe) tries.push(path.join(dir, name + e));
  }
  const local = path.join(process.cwd(), "engines");
  if (fs.existsSync(local))
    for (const f of fs.readdirSync(local).sort()) if (!f.startsWith(".") && !/\.(txt|md|pb|gz|onnx)$/i.test(f)) tries.push(path.join(local, f));
  tries.push(...CANDIDATES);
  for (const t of tries) {
    try {
      const st = fs.statSync(t);
      const executable = process.platform === "win32" ? /\.exe$/i.test(t) : (st.mode & 0o111) !== 0;
      if (st.isFile() && executable) return t;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

const g = globalThis as unknown as { __cochessEngine?: { key: string; engine: UciEngine; ready: Promise<void> } };

export async function getEngine(): Promise<UciEngine> {
  const s = loadSettings();
  const bin = findEngine(s);
  if (!bin) {
    throw new Error(
      "No UCI engine found. Install Stockfish (or Lc0 for GPU) and set its path in Settings, or put the binary in ./engines/.",
    );
  }
  const key = JSON.stringify([bin, s.threads, s.hashMb, s.lc0Weights, s.lc0Backend]);
  if (!g.__cochessEngine || g.__cochessEngine.key !== key || g.__cochessEngine.engine.dead) {
    g.__cochessEngine?.engine.quit();
    const engine = new UciEngine(bin);
    g.__cochessEngine = { key, engine, ready: engine.init(s) };
  }
  await g.__cochessEngine.ready;
  return g.__cochessEngine.engine;
}

// ---------------------------------------------------------------------------
// Maia (human-like bot): Lc0 + Maia weights, one instance per rating level
// ---------------------------------------------------------------------------

export function findLc0(s: Settings): string | null {
  const exe = process.platform === "win32" ? ["lc0.exe"] : ["lc0"];
  const tries = [s.maiaLc0Path, process.env.COCHESS_LC0 ?? "", /lc0|leela/i.test(s.enginePath) ? s.enginePath : ""].filter(Boolean);
  for (const d of (process.env.PATH ?? "").split(path.delimiter)) for (const e of exe) tries.push(path.join(d, e));
  for (const base of [path.join(process.cwd(), "engines"), path.join(process.cwd(), "engines", "lc0")])
    for (const e of exe) tries.push(path.join(base, e));
  tries.push("/usr/local/bin/lc0", "/opt/homebrew/bin/lc0", "C:\\lc0\\lc0.exe");
  return tries.find(isExecutable) ?? null;
}

export function maiaWeights(s: Settings, level: number): string | null {
  const lvl = MAIA_LEVELS.reduce((a, b) => (Math.abs(b - level) < Math.abs(a - level) ? b : a));
  const dirs = [s.maiaWeightsDir, process.env.COCHESS_MAIA_DIR ?? "", path.join(process.cwd(), "engines", "maia"), path.join(cochessHome, "maia")].filter(Boolean);
  for (const d of dirs) {
    for (const name of [`maia-${lvl}.pb.gz`, `maia-${lvl}.pb`]) {
      const f = path.join(d, name);
      if (fs.existsSync(f)) return f;
    }
  }
  return null;
}

const gm = globalThis as unknown as { __cochessMaia?: { key: string; engine: UciEngine; ready: Promise<void> } };

export async function getMaiaEngine(level: number): Promise<UciEngine> {
  const s = loadSettings();
  const lc0 = findLc0(s);
  if (!lc0) throw new Error("Maia needs Lc0. Install lc0 (lczero.org) and set its path in Settings, or put it in ./engines/.");
  const weights = maiaWeights(s, level);
  if (!weights)
    throw new Error(
      `Maia weights not found. Download maia-1100…1900.pb.gz (github.com/CSSLab/maia-chess, folder maia_weights) into ./engines/maia/ or ${path.join(cochessHome, "maia")}, or set the folder in Settings.`,
    );
  const key = JSON.stringify([lc0, weights, s.lc0Backend]);
  if (!gm.__cochessMaia || gm.__cochessMaia.key !== key || gm.__cochessMaia.engine.dead) {
    gm.__cochessMaia?.engine.quit();
    const engine = new UciEngine(lc0);
    // A single node needs no search threads; the network does all the work.
    gm.__cochessMaia = { key, engine, ready: engine.init({ ...s, threads: 1, lc0Weights: weights }) };
  }
  await gm.__cochessMaia.ready;
  return gm.__cochessMaia.engine;
}
