"use client";

import { Chess } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Board, { Arrow } from "./Board";
import Markdown from "./Markdown";
import { PieceDefs } from "./Pieces";
import SettingsPanel from "./SettingsPanel";
import ReviewPanel, { AccuracyMethod, QUALITY_META, ReviewState } from "./ReviewPanel";
import type { AnalyzedMove } from "@/lib/review/types";
import type { GameSummary } from "@/lib/review/summary";
import { MoveResult, PositionResult, api, streamJsonLines, streamText } from "@/lib/client";
import type { Classification } from "@/lib/analysis/report";

const START = new Chess().fen();

type Mode = "play" | "analyze" | "review";

interface Ply {
  san: string;
  uci: string;
  fenBefore: string;
  fen: string;
  color: "w" | "b";
}

interface Msg {
  id: number;
  role: "coach" | "user" | "note";
  tag?: string;
  title?: string;
  md: string;
  streaming?: boolean;
  /** Optional AI explanation for this message: shown on demand, cached by `key`. */
  ai?: { key: string; body: Record<string, unknown>; base: string; state: "idle" | "streaming" | "done" };
}

/** Moments worth the AI coach's time without being asked. */
const KEY_MOMENTS = ["blunder", "mistake", "miss", "brilliant", "great"];

interface Status {
  engine: string | null;
  enginePath: string | null;
  error: string | null;
  llm: string;
  provider: string;
  level: string;
  maia: { lc0: string | null; weights: string | null } | null;
}

const HEADLINE: Record<Classification, string> = {
  brilliant: "Brilliant",
  great: "Great move",
  best: "Best move",
  excellent: "Excellent",
  good: "Good",
  book: "Book move",
  inaccuracy: "Inaccuracy",
  miss: "Missed win",
  mistake: "Mistake",
  blunder: "Blunder",
};

const GLYPH: Partial<Record<Classification, string>> = {
  brilliant: "!!",
  great: "!",
  inaccuracy: "?!",
  miss: "×",
  mistake: "?",
  blunder: "??",
};

let msgId = 1;

type ShellApi = { minimize(): void; maximize(): void; close(): void };

/** Min / max / close for the frameless desktop window (hidden in the browser and on macOS). */
function WindowControls() {
  const [shell, setShell] = useState<ShellApi | null>(null);
  useEffect(() => {
    const w = (window as unknown as { cochess?: ShellApi & { platform: string } }).cochess;
    if (w && w.platform !== "darwin") setShell(w);
  }, []);
  if (!shell) return null;
  return (
    <div className="winctl">
      <button aria-label="Minimize" onClick={() => shell.minimize()}>
        <svg viewBox="0 0 10 10"><path d="M1 5h8" /></svg>
      </button>
      <button aria-label="Maximize" onClick={() => shell.maximize()}>
        <svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" /></svg>
      </button>
      <button aria-label="Close" className="x" onClick={() => shell.close()}>
        <svg viewBox="0 0 10 10"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" /></svg>
      </button>
    </div>
  );
}

function historyText(plies: Ply[], upto: number): string {
  const out: string[] = [];
  plies.slice(0, upto).forEach((p) => {
    const n = Number(p.fenBefore.split(" ")[5]);
    out.push(p.color === "w" ? `${n}.${p.san}` : out.length === 0 ? `${n}...${p.san}` : p.san);
  });
  return out.join(" ");
}

function gameOverText(fen: string): string | null {
  const c = new Chess(fen);
  if (c.isCheckmate()) return `Checkmate — ${c.turn() === "w" ? "Black" : "White"} wins.`;
  if (c.isStalemate()) return "Stalemate — draw.";
  if (c.isInsufficientMaterial()) return "Draw — insufficient material.";
  if (c.isThreefoldRepetition()) return "Draw by threefold repetition.";
  if (c.isDraw()) return "Draw.";
  return null;
}

export default function CoachApp() {
  const [mode, setMode] = useState<Mode>("play");
  const [playerColor, setPlayerColor] = useState<"w" | "b">("w");
  const [orientation, setOrientation] = useState<"w" | "b">("w");
  const [plies, setPlies] = useState<Ply[]>([]);
  const [cursor, setCursor] = useState(0);
  const [moveReports, setMoveReports] = useState<Record<number, MoveResult>>({});
  const [posReports, setPosReports] = useState<Record<string, PositionResult>>({});
  const [messages, setMessages] = useState<Msg[]>([
    {
      id: 0,
      role: "coach",
      tag: "COACH",
      md: "Welcome. Play a game against the bot and I'll explain every move: **why** it's good or bad, **what it leads to**, and **the plan** behind it. Switch to **Analyze** to explore freely, or **Review** to go through a finished game. Ask me anything below — e.g. _“why not Nxe5?”_",
    },
  ]);
  const [busy, setBusy] = useState(0);
  const [hintLevel, setHintLevel] = useState(0);
  const [showEngine, setShowEngine] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [pgnOpen, setPgnOpen] = useState(false);
  const [pgnText, setPgnText] = useState("");
  const [review, setReview] = useState<ReviewState | null>(null);
  const [accMethod, setAccMethod] = useState<AccuracyMethod>("chesscom");
  const [coachAuto, setCoachAuto] = useState<"key" | "always" | "ask">("key");
  /** AI answers already given, by position+move: revisiting a move never re-asks the LLM. */
  const aiCache = useRef(new Map<string, string>());
  /** The one AI request allowed to run at a time (local GPUs handle one well, a queue badly). */
  const aiRun = useRef<{ id: number; ctrl: AbortController } | null>(null);
  const msgsRef = useRef<Msg[]>([]);
  const [bot, setBot] = useState<{ engine: "stockfish" | "maia"; elo: number; maia: number }>({ engine: "stockfish", elo: 1500, maia: 1500 });
  const botElo = bot.engine === "maia" ? bot.maia : bot.elo;
  const botName = bot.engine === "maia" ? `Maia ${bot.maia}` : `Stockfish ${bot.elo}`;
  const feedRef = useRef<HTMLDivElement>(null);
  const botPending = useRef(false);

  const fen = cursor === 0 ? (plies[0]?.fenBefore ?? START) : plies[cursor - 1].fen;
  // In play mode the headline grades *your* latest move; elsewhere, the move at the cursor.
  let focusIdx = cursor - 1;
  if (mode === "play") while (focusIdx >= 0 && plies[focusIdx]?.color !== playerColor) focusIdx--;
  const currentMove = focusIdx >= 0 ? moveReports[focusIdx] : undefined;
  const pos = posReports[fen];
  const turn = fen.split(" ")[1] as "w" | "b";
  const over = useMemo(() => gameOverText(fen), [fen]);

  const refreshStatus = useCallback(() => {
    api.status().then(setStatus).catch(() => undefined);
    api
      .settings()
      .then((s) => {
        if (!s) return;
        setBot({ engine: s.botEngine === "maia" ? "maia" : "stockfish", elo: Number(s.botElo), maia: Number(s.maiaLevel) });
        if (s.accuracyMethod === "lichess" || s.accuracyMethod === "chesscom") setAccMethod(s.accuracyMethod);
        if (s.coachAuto === "key" || s.coachAuto === "always" || s.coachAuto === "ask") setCoachAuto(s.coachAuto);
      })
      .catch(() => undefined);
  }, []);
  useEffect(refreshStatus, [refreshStatus]);

  // Inside the desktop shell the title bar is hidden; our top bar becomes the drag region.
  useEffect(() => {
    const shell = new URLSearchParams(window.location.search).get("shell");
    if (shell) document.documentElement.dataset.shell = shell;
  }, []);

  const updateBot = useCallback((p: Partial<{ engine: "stockfish" | "maia"; elo: number; maia: number }>) => {
    setBot((b) => {
      const next = { ...b, ...p };
      void api.saveSettings({ botEngine: next.engine, botElo: next.elo, maiaLevel: next.maia });
      return next;
    });
  }, []);

  useEffect(() => {
    msgsRef.current = messages;
  }, [messages]);

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const track = useCallback(async <T,>(p: Promise<T>): Promise<T> => {
    setBusy((b) => b + 1);
    try {
      return await p;
    } finally {
      setBusy((b) => b - 1);
    }
  }, []);

  const push = useCallback((m: Omit<Msg, "id">) => {
    const id = msgId++;
    setMessages((ms) => [...ms, { ...m, id }]);
    return id;
  }, []);
  const patch = useCallback((id: number, p: Partial<Msg>) => {
    setMessages((ms) => ms.map((m) => (m.id === id ? { ...m, ...p } : m)));
  }, []);

  const chatHistory = useCallback(
    () =>
      messages
        .filter((m) => m.role !== "note" && m.md && !m.streaming)
        .slice(-10)
        .map((m) => ({ role: m.role === "user" ? ("user" as const) : ("assistant" as const), content: m.md })),
    [messages],
  );

  const aiEnabled = status?.provider && status.provider !== "none";

  /** Stop the running AI answer (if any). A half-written answer falls back to the engine text. */
  const stopAi = useCallback(() => {
    const run = aiRun.current;
    if (!run) return;
    aiRun.current = null;
    run.ctrl.abort();
    setMessages((ms) =>
      ms.map((m) =>
        m.id === run.id
          ? m.ai
            ? { ...m, md: m.ai.base, streaming: false, tag: "ENGINE", ai: { ...m.ai, state: "idle" } }
            : { ...m, streaming: false, md: m.md || "_Stopped._" }
          : m,
      ),
    );
  }, []);

  /** Stream the AI coach into message `id`. Only one runs at a time: a new one stops the previous. */
  const streamCoach = useCallback(
    async (id: number, body: Record<string, unknown>, cacheKey?: string) => {
      if (cacheKey && aiCache.current.has(cacheKey)) {
        setMessages((ms) => ms.map((m) => (m.id === id ? { ...m, md: aiCache.current.get(cacheKey)!, tag: "COACH · AI", ai: m.ai && { ...m.ai, state: "done" } } : m)));
        return;
      }
      stopAi();
      const ctrl = new AbortController();
      aiRun.current = { id, ctrl };
      setMessages((ms) => ms.map((m) => (m.id === id ? { ...m, streaming: true, ai: m.ai && { ...m.ai, state: "streaming" } } : m)));
      let full = "";
      try {
        full = await track(
          streamText("/api/coach", body, (t) => patch(id, { md: t, tag: aiEnabled ? "COACH · AI" : "COACH" }), ctrl.signal),
        );
        if (cacheKey && full.trim() && !full.includes("AI coach unavailable")) aiCache.current.set(cacheKey, full);
        setMessages((ms) => ms.map((m) => (m.id === id ? { ...m, streaming: false, ai: m.ai && { ...m.ai, state: "done" } } : m)));
      } catch (e) {
        if (ctrl.signal.aborted) return; // stopAi already restored the message
        patch(id, { md: `_Coach unavailable: ${(e as Error).message}_`, streaming: false });
      } finally {
        if (aiRun.current?.ctrl === ctrl) aiRun.current = null;
      }
    },
    [patch, track, aiEnabled, stopAi],
  );

  /** "Explain with AI" on an engine message. */
  const explainWithAi = useCallback(
    (m: Msg) => {
      if (m.ai) void streamCoach(m.id, m.ai.body, m.ai.key);
    },
    [streamCoach],
  );

  const analyzePosition = useCallback(
    async (f: string) => {
      if (posReports[f] || gameOverText(f)) return;
      try {
        const r = await track(api.analyze(f));
        setPosReports((p) => ({ ...p, [f]: r }));
      } catch (e) {
        push({ role: "note", md: `Engine error: ${(e as Error).message}` });
      }
    },
    [posReports, track, push],
  );

  /**
   * Engine report for ply `i`, explained instantly with the built-in text.
   * The AI only joins in when `auto` is set and the move deserves it
   * (see the "when the AI speaks" setting); otherwise the message gets an
   * "Explain with AI" button.
   */
  const explainMove = useCallback(
    async (allPlies: Ply[], i: number, opts: { auto: boolean; opponent?: boolean }) => {
      const ply = allPlies[i];
      let res = moveReports[i];
      if (!res) {
        try {
          res = await track(api.move(ply.fenBefore, ply.uci, allPlies.slice(0, i).map((p) => p.uci)));
        } catch (e) {
          push({ role: "note", md: `Engine error: ${(e as Error).message}` });
          return;
        }
        setMoveReports((m) => ({ ...m, [i]: res! }));
      }
      const r = res.report;
      if (opts.opponent) {
        const bits = [...r.played.tacticsCreated, ...r.played.threatsCreated];
        const bad = ["mistake", "blunder"].includes(r.classification);
        push({
          role: "coach",
          tag: "OPPONENT",
          md: bad
            ? `Your opponent played **${ply.san}** — that's a **${r.classification}**. There is something to punish here. Look for checks, captures and threats before you move.`
            : `Opponent played **${ply.san}**.${bits.length ? ` ${bits[0]}` : ""}${r.played.threatsCreated.length ? " Deal with that threat first." : ""}`,
        });
        return;
      }
      const key = `move:${ply.fenBefore}:${ply.uci}`;
      // Clicking the same move twice doesn't stack up duplicate explanations.
      const last = msgsRef.current[msgsRef.current.length - 1];
      let id = last?.ai?.key === key ? last.id : -1;
      if (id < 0) {
        const cached = aiCache.current.get(key);
        id = push({
          role: "coach",
          tag: cached ? "COACH · AI" : "ENGINE",
          title: ply.san,
          md: cached ?? res.text,
          ai: { key, base: res.text, body: { mode: "move", report: r, history: historyText(allPlies, i) }, state: cached ? "done" : "idle" },
        });
        if (cached) return;
      }
      const worth = coachAuto === "always" || (coachAuto === "key" && KEY_MOMENTS.includes(r.classification));
      if (opts.auto && aiEnabled && worth) await streamCoach(id, { mode: "move", report: r, history: historyText(allPlies, i) }, key);
    },
    [moveReports, track, push, aiEnabled, streamCoach, coachAuto],
  );

  const applyMove = useCallback(
    (uci: string, base: Ply[], at: number): Ply[] | null => {
      const fenBefore = at === 0 ? (base[0]?.fenBefore ?? START) : base[at - 1].fen;
      const c = new Chess(fenBefore);
      let mv;
      try {
        mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      } catch {
        return null;
      }
      const next = [...base.slice(0, at), { san: mv.san, uci, fenBefore, fen: mv.after, color: mv.color as "w" | "b" }];
      // Drop cached reports for plies we overwrote.
      setMoveReports((m) => Object.fromEntries(Object.entries(m).filter(([k]) => Number(k) < at)));
      setPlies(next);
      setCursor(next.length);
      setHintLevel(0);
      return next;
    },
    [],
  );

  const botTurn = useCallback(
    async (current: Ply[]) => {
      const f = current[current.length - 1]?.fen ?? START;
      if (gameOverText(f) || botPending.current) return;
      botPending.current = true;
      try {
        const { uci } = await track(api.bot(f, botElo));
        if (!uci) return;
        const next = applyMove(uci, current, current.length);
        if (!next) return;
        const over = gameOverText(next[next.length - 1].fen);
        if (over) push({ role: "note", md: `${over} Press **Review this game** for accuracy and the key moments.` });
        void explainMove(next, next.length - 1, { auto: false, opponent: true });
        void analyzePosition(next[next.length - 1].fen);
      } catch (e) {
        push({ role: "note", md: `Bot error: ${(e as Error).message}` });
        refreshStatus();
      } finally {
        botPending.current = false;
      }
    },
    [track, botElo, applyMove, push, explainMove, analyzePosition, refreshStatus],
  );

  const onUserMove = useCallback(
    (uci: string) => {
      if (mode === "review") return;
      const next = applyMove(uci, plies, cursor);
      if (!next) return;
      const idx = next.length - 1;
      const f = next[idx].fen;
      const end = gameOverText(f);
      if (mode === "play" && !end) void botTurn(next);
      void explainMove(next, idx, { auto: true });
      if (mode === "analyze") void analyzePosition(f);
      if (end) push({ role: "note", md: `${end} Press **Review this game** for accuracy and the key moments.` });
    },
    [mode, plies, cursor, applyMove, botTurn, explainMove, analyzePosition, push],
  );

  // In analyze/review mode keep the eval & engine lines in sync with the cursor.
  useEffect(() => {
    if (mode !== "play") void analyzePosition(fen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, mode]);

  const newGame = useCallback(
    (color: "w" | "b") => {
      setMode("play");
      setPlayerColor(color);
      setOrientation(color);
      setPlies([]);
      setCursor(0);
      setMoveReports({});
      setReview(null);
      setHintLevel(0);
      push({ role: "note", md: `New game — you play ${color === "w" ? "White" : "Black"} vs. ${botName}${bot.engine === "maia" ? " — a human-like bot that plays the moves real players at that rating play" : ""}.` });
      if (color === "b") void botTurn([]);
    },
    [push, botTurn, botName, bot.engine],
  );

  const takeBack = useCallback(() => {
    if (!plies.length) return;
    let n = cursor;
    if (mode === "play") {
      // Remove the bot's reply and the player's last move.
      n = plies.length;
      while (n > 0 && plies[n - 1].color !== playerColor) n--;
      if (n > 0) n--;
      setPlies(plies.slice(0, n));
      setMoveReports((m) => Object.fromEntries(Object.entries(m).filter(([k]) => Number(k) < n)));
    } else n = Math.max(0, n - 1);
    setCursor(n);
    setHintLevel(0);
  }, [plies, cursor, mode, playerColor, turn]);

  const hint = useCallback(async () => {
    if (!pos) {
      await analyzePosition(fen);
    }
    setHintLevel((h) => Math.min(3, h + 1));
  }, [pos, analyzePosition, fen]);

  useEffect(() => {
    if (!hintLevel || !pos) return;
    push({ role: "coach", tag: `HINT ${hintLevel}/3`, md: pos.hints[hintLevel - 1] ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hintLevel, !!pos]);

  const explainPosition = useCallback(async () => {
    let r = posReports[fen];
    if (!r) {
      try {
        r = await track(api.analyze(fen));
        setPosReports((p) => ({ ...p, [fen]: r! }));
      } catch (e) {
        push({ role: "note", md: `Engine error: ${(e as Error).message}` });
        return;
      }
    }
    const key = `pos:${fen}`;
    const body = { mode: "position", report: r.report, history: historyText(plies, cursor) };
    const id = push({ role: "coach", tag: "POSITION", md: r.text, ai: { key, base: r.text, body, state: "idle" } });
    if (aiEnabled) await streamCoach(id, body, key);
  }, [posReports, fen, track, push, aiEnabled, streamCoach, plies, cursor]);

  const ask = useCallback(async () => {
    const q = question.trim();
    if (!q) return;
    setQuestion("");
    const history = chatHistory();
    push({ role: "user", md: q });
    const id = push({ role: "coach", tag: "COACH", md: "", streaming: true });
    await streamCoach(id, { mode: "chat", fen, question: q, history: historyText(plies, cursor), chat: history });
  }, [question, chatHistory, push, streamCoach, fen, plies, cursor]);

  const startReview = useCallback(async (pgnOverride?: string) => {
    const pgn = pgnOverride ?? pgnText;
    setPgnOpen(false);
    setMode("review");
    setMoveReports({});
    const id = `g${Date.now()}`;
    setReview({ id, total: 0, depth: 0, headers: {}, moves: [], summary: null, running: true, progress: { done: 0, total: 0, stage: "starting" } });
    push({ role: "note", md: "Reviewing the game — each position is searched once, then moves are graded (ChessLens method)." });
    try {
      await track(
        streamJsonLines<Record<string, unknown>>("/api/review", { pgn }, (o) => {
          if (o.type === "start") {
            const ms = o.moves as { san: string; uci: string; before: string; after: string }[];
            const ps: Ply[] = ms.map((m) => ({ san: m.san, uci: m.uci, fenBefore: m.before, fen: m.after, color: m.before.split(" ")[1] as "w" | "b" }));
            setPlies(ps);
            setCursor(0);
            setOrientation("w");
            setReview((r) => (r ? { ...r, total: Number(o.total), depth: Number(o.depth), headers: (o.headers as Record<string, string>) ?? {} } : r));
          } else if (o.type === "progress") {
            setReview((r) => (r ? { ...r, progress: { done: Number(o.done), total: Number(o.total), stage: String(o.stage) } } : r));
          } else if (o.type === "move") {
            const m = o.move as AnalyzedMove;
            setReview((r) => (r ? { ...r, moves: [...r.moves, m] } : r));
          } else if (o.type === "done") {
            const sum = o.summary as GameSummary;
            setReview((r) => (r ? { ...r, moves: o.moves as AnalyzedMove[], summary: sum, running: false } : r));
            const a = sum.accuracy;
            const op = sum.opening ? ` Opening: **${sum.opening.eco} ${sum.opening.name}**.` : "";
            push({
              role: "coach",
              tag: "REVIEW",
              md: `Review complete.${op} Accuracy — **White ${a.chesscom.white.toFixed(1)}**, **Black ${a.chesscom.black.toFixed(1)}** (Chess.com-style; Lichess ${a.lichess.white.toFixed(1)} / ${a.lichess.black.toFixed(1)}). ACPL ${sum.acpl.white} / ${sum.acpl.black}. Click a key moment or the graph to see what happened and why.`,
            });
          } else if (o.type === "error") {
            push({ role: "note", md: `Review error: ${o.error}` });
          }
        }),
      );
    } catch (e) {
      push({ role: "note", md: (e as Error).message });
    }
    setReview((r) => (r ? { ...r, running: false } : r));
  }, [pgnText, push, track]);

  /** Review the game on the board (the one just played) without pasting a PGN. */
  const reviewThisGame = useCallback(() => {
    if (!plies.length) return;
    const g = new Chess(plies[0].fenBefore);
    for (const p of plies) g.move(p.san);
    const pc = playerColor === "w";
    if (mode === "play") {
      g.setHeader("White", pc ? "You" : botName);
      g.setHeader("Black", pc ? botName : "You");
    }
    const pgn = g.pgn();
    setPgnText(pgn);
    void startReview(pgn);
  }, [plies, playerColor, mode, botName, startReview]);

  const jumpToMove = useCallback(
    (i: number) => {
      setCursor(i + 1);
      void explainMove(plies, i, { auto: true });
    },
    [plies, explainMove],
  );

  // Keyboard navigation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (e.key === "ArrowLeft") setCursor((c) => Math.max(0, c - 1));
      if (e.key === "ArrowRight") setCursor((c) => Math.min(plies.length, c + 1));
      if (e.key === "f") setOrientation((o) => (o === "w" ? "b" : "w"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [plies.length]);

  // ----- derived view state -----
  const arrows: Arrow[] = [];
  if (pos && (mode !== "play" || showEngine) && pos.report.lines[0]) {
    const u = pos.report.lines[0].steps.length ? pos.report.bestMove?.uci : undefined;
    if (u) arrows.push({ from: u.slice(0, 2), to: u.slice(2, 4), kind: "best" });
  }
  if (pos && hintLevel >= 3 && pos.report.bestMove) {
    const u = pos.report.bestMove.uci;
    arrows.push({ from: u.slice(0, 2), to: u.slice(2, 4), kind: "hint" });
  }
  if (currentMove && focusIdx === cursor - 1 && ["inaccuracy", "mistake", "blunder"].includes(currentMove.report.classification) && currentMove.report.refutation) {
    const r = currentMove.report.refutation;
    arrows.push({ from: r.from, to: r.to, kind: "threat" });
  }
  const last = cursor > 0 ? { from: plies[cursor - 1].uci.slice(0, 2), to: plies[cursor - 1].uci.slice(2, 4) } : null;

  const myColor = mode === "play" ? playerColor : orientation;
  const whiteWin = pos ? pos.report.winPctWhite : currentMove ? (currentMove.report.mover === "White" ? currentMove.report.winAfter : 100 - currentMove.report.winAfter) : 50;
  const myWin = Math.round(myColor === "w" ? whiteWin : 100 - whiteWin);
  const showNumbers = mode !== "play" || showEngine || !!currentMove;

  const cls = currentMove?.report.classification;
  const headline = over ? (over.startsWith("Checkmate") ? "Checkmate" : "Draw") : cls ? HEADLINE[cls] : cursor === 0 ? "Coach" : "Thinking";
  const bad = cls && ["mistake", "blunder", "inaccuracy"].includes(cls);

  const movable = mode === "review" || over ? "none" : mode === "analyze" ? "both" : turn === playerColor && cursor === plies.length ? playerColor : "none";

  const reviewByIndex = new Map(review?.moves.map((m) => [m.index, m]) ?? []);

  const rows: { n: number; w?: { p: Ply; i: number }; b?: { p: Ply; i: number } }[] = [];
  plies.forEach((p, i) => {
    const n = Number(p.fenBefore.split(" ")[5]);
    if (p.color === "w" || !rows.length) rows.push({ n, [p.color]: { p, i } });
    else rows[rows.length - 1].b = { p, i };
  });

  const glyphFor = (i: number) => {
    const c = reviewByIndex.get(i)?.quality ?? moveReports[i]?.report.classification;
    return c ? { g: GLYPH[c] ?? "", c, color: QUALITY_META[c].color } : null;
  };

  return (
    <div className="app">
      <PieceDefs />
      <header className="topbar">
        <div className="brand">
          Cochess<span className="dot">.</span>
        </div>
        <nav className="tabs mono">
          {(["play", "analyze", "review"] as Mode[]).map((m) => (
            <button
              key={m}
              className={mode === m ? "on" : ""}
              onClick={() => {
                if (m === "review") setPgnOpen(true);
                else {
                  setMode(m);
                  if (m === "analyze") void analyzePosition(fen);
                }
              }}
            >
              {m}
            </button>
          ))}
          <button onClick={() => setSettingsOpen(true)}>settings</button>
        </nav>
        <div className="status mono">
          <span className={`led ${status?.engine ? "ok" : "bad"}`} />
          engine: {status?.engine ?? (status?.error ? "not found" : "…")}
          <span className="sep">/</span>
          coach: {status?.llm ?? "…"}
        </div>
        <WindowControls />
      </header>

      <main className="stage">
        {/* ---------------- the "device" ---------------- */}
        <section className="device">
          <div className="meter" aria-label="evaluation">
            <div className="meter-black" style={{ height: `${showNumbers ? 100 - whiteWin : 50}%` }} />
            <span className="meter-label mono">{showNumbers && pos ? pos.report.eval : ""}</span>
          </div>
          <Board fen={fen} orientation={orientation} movable={movable} lastMove={last} arrows={arrows} onMove={onUserMove} />
          <aside className="screen">
            <div className="screen-status mono">
              <span>{mode.toUpperCase()}</span>
              <span>{busy ? "THINKING" : "READY"}</span>
              <span className={`led ${busy ? "busy" : "ok"}`} />
            </div>
            <div className="screen-modes">
              <button className={`mode-tile ${mode === "play" ? "on" : ""}`} onClick={() => newGame(playerColor)}>
                <span className="glyph">◉</span>
                <span className="mono">{bot.engine === "maia" ? "MAIA" : "BOT"}</span>
                <span className="mono small">{botElo}</span>
              </button>
              <button className={`mode-tile ${mode === "analyze" ? "on" : ""}`} onClick={() => setMode("analyze")}>
                <span className="glyph">◎</span>
                <span className="mono">FREE</span>
                <span className="mono small">BOARD</span>
              </button>
            </div>
            {mode === "play" && (
              <div className="screen-row mono">
                <span>OPPONENT</span>
                <button className={bot.engine === "stockfish" ? "chip wide on" : "chip wide"} onClick={() => updateBot({ engine: "stockfish" })} title="Stockfish at limited strength">SF</button>
                <button className={bot.engine === "maia" ? "chip wide on" : "chip wide"} onClick={() => updateBot({ engine: "maia" })} title="Maia: human-like play (needs Lc0 + Maia weights)">MAIA</button>
              </div>
            )}
            {mode === "play" && (
              <div className="screen-row mono">
                <span>RATING</span>
                <button className="chip" onClick={() => updateBot(bot.engine === "maia" ? { maia: Math.max(1100, bot.maia - 100) } : { elo: Math.max(1320, bot.elo - 100) })}>−</button>
                <b className="rating">{botElo}</b>
                <button className="chip" onClick={() => updateBot(bot.engine === "maia" ? { maia: Math.min(1900, bot.maia + 100) } : { elo: Math.min(3190, bot.elo + 100) })}>+</button>
              </div>
            )}
            {mode === "play" && (
              <div className="screen-row mono">
                <span>PLAY AS</span>
                <button className={playerColor === "w" ? "chip on" : "chip"} onClick={() => newGame("w")}>W</button>
                <button className={playerColor === "b" ? "chip on" : "chip"} onClick={() => newGame("b")}>B</button>
              </div>
            )}
            <div className="menu mono">
              <button onClick={() => newGame(playerColor)}>New game</button>
              <button onClick={hint} disabled={!!over || mode === "review"}>Hint {hintLevel ? `${hintLevel}/3` : ""}</button>
              <button onClick={explainPosition}>Explain position</button>
              <button onClick={takeBack} disabled={!plies.length || mode === "review"}>Take back</button>
              <button onClick={() => setOrientation((o) => (o === "w" ? "b" : "w"))}>Flip board</button>
              <button onClick={() => setShowEngine((v) => !v)} className={showEngine ? "on" : ""}>
                Engine {showEngine ? "on" : "off"}
              </button>
              {mode !== "review" && plies.length > 1 ? (
                <button onClick={reviewThisGame} className={over ? "on" : ""}>Review this game</button>
              ) : (
                <button onClick={() => setPgnOpen(true)}>Review PGN</button>
              )}
            </div>
            {(mode !== "play" || showEngine) && pos && pos.report.lines.length > 0 && (
              <div className="eng mono" title={pos.report.engine}>
                {pos.report.lines.slice(0, 3).map((l, i) => (
                  <div key={i} className="eng-line">
                    <b>{l.eval}</b>
                    <span>{l.san.slice(0, 6).join(" ")}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="record">
              <div className="record-head mono">GAME RECORD</div>
              <div className="record-body mono">
                {rows.map((r) => (
                  <div key={r.n + (r.w ? "w" : "b")} className="rec-row">
                    <span className="num">{r.n}.</span>
                    {(["w", "b"] as const).map((c) => {
                      const cell = r[c];
                      if (!cell) return <span key={c} className="mv" />;
                      const g = glyphFor(cell.i);
                      return (
                        <button key={c} className={`mv ${cursor === cell.i + 1 ? "cur" : ""} ${g?.c ?? ""}`} onClick={() => (mode === "review" ? jumpToMove(cell.i) : setCursor(cell.i + 1))}>
                          {cell.p.san}
                          {g?.g && <i>{g.g}</i>}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
              <div className="nav mono">
                <button onClick={() => setCursor(0)}>«</button>
                <button onClick={() => setCursor((c) => Math.max(0, c - 1))}>‹</button>
                <button onClick={() => setCursor((c) => Math.min(plies.length, c + 1))}>›</button>
                <button onClick={() => setCursor(plies.length)}>»</button>
              </div>
            </div>
          </aside>
        </section>

        {/* ---------------- the coach card ---------------- */}
        <section className="card">
          <div className="cell head">
            <h1>
              {headline}
              <span className="dot">.</span>
            </h1>
            <p className="mono sub">
              {focusIdx >= 0 ? `${mode === "play" ? "your move" : "move"}: ${historyText(plies, focusIdx + 1).split(" ").slice(-1)[0]}` : "move: —"}
              {currentMove ? ` · ${currentMove.report.evalBefore} → ${currentMove.report.evalAfter}` : ""}
            </p>
          </div>
          <div className={`cell chrome ${busy ? "spin" : ""}`} title={busy ? "Engine thinking" : "Idle"}>
            <div className="disc" />
          </div>

          <div className={`cell score ${bad ? "alarm" : ""}`}>
            <div className="hatch" />
            <div className="big">{showNumbers ? myWin : "··"}</div>
            <div className="pct">%</div>
            <div className="mono score-label">win chance · {myColor === "w" ? "white" : "black"}</div>
          </div>

          <div className="cell coach">
            <div className="coach-nav mono">
              <button onClick={() => setCursor((c) => Math.max(0, c - 1))}>←</button>
              <span>
                {mode === "review" ? "review" : mode}: <b>{status?.level ?? "club"}</b>
              </span>
              <button onClick={() => setCursor((c) => Math.min(plies.length, c + 1))}>→</button>
            </div>
            <div className="feed" ref={feedRef}>
              {messages.map((m) => (
                <article key={m.id} className={`msg ${m.role}`}>
                  {m.tag && <span className="mono tag">{m.tag}</span>}
                  {m.md ? <Markdown text={m.md} /> : <p className="mono dim">thinking…</p>}
                  {m.streaming && <span className="caret" />}
                  {aiEnabled && m.ai && m.ai.state === "idle" && (
                    <button className="ai-btn mono" onClick={() => explainWithAi(m)}>
                      ✦ explain with ai
                    </button>
                  )}
                  {m.streaming && aiRun.current?.id === m.id && (
                    <button className="ai-btn mono" onClick={stopAi}>
                      ■ stop
                    </button>
                  )}
                </article>
              ))}
            </div>
            <form
              className="ask"
              onSubmit={(e) => {
                e.preventDefault();
                void ask();
              }}
            >
              <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask your coach — “why not Bxf7+?”, “what's my plan?”" />
              <button className="mono" type="submit">
                ASK →
              </button>
            </form>
          </div>
        </section>

        {/* ---------------- lower strip ---------------- */}
        <section className="strip">
          {review && (
            <ReviewPanel
              review={review}
              method={accMethod}
              onMethod={(m) => {
                setAccMethod(m);
                void api.saveSettings({ accuracyMethod: m });
              }}
              cursor={cursor - 1}
              onSelect={jumpToMove}
              onCalibrated={(sum) => setReview((r) => (r ? { ...r, summary: sum } : r))}
            />
          )}
          {status?.maia && (!status.maia.lc0 || !status.maia.weights) && (
            <div className="panel warn">
              <div className="panel-head mono">
                <span>maia setup</span>
              </div>
              <p>
                {!status.maia.lc0
                  ? "Maia runs on Lc0, which wasn't found. Install lc0 (lczero.org) and set its path in Settings, or put it in ./engines/."
                  : "Maia weights not found. Download maia-1100…1900.pb.gz from github.com/CSSLab/maia-chess (maia_weights) into ./engines/maia/, or set the folder in Settings."}
              </p>
            </div>
          )}
          {status && !status.engine && (
            <div className="panel warn">
              <div className="panel-head mono">
                <span>setup needed</span>
              </div>
              <p>{status.error ?? "No engine found."}</p>
              <p className="mono dim">Install Stockfish (CPU) or Lc0 (GPU), then set the path in Settings.</p>
            </div>
          )}
        </section>
      </main>

      {pgnOpen && (
        <div className="modal" onClick={() => setPgnOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h2>
              Review a game<span className="dot">.</span>
            </h2>
            <p className="mono dim">Paste a PGN (from Lichess, Chess.com, or your own notation).</p>
            <textarea value={pgnText} onChange={(e) => setPgnText(e.target.value)} rows={10} placeholder={'[Event "..."]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 ...'} />
            <div className="modal-actions">
              <button className="btn ghost mono" onClick={() => setPgnOpen(false)}>
                CANCEL
              </button>
              <button className="btn mono" onClick={() => void startReview()} disabled={!pgnText.trim()}>
                START REVIEW →
              </button>
            </div>
          </div>
        </div>
      )}
      {settingsOpen && (
        <SettingsPanel
          onClose={() => {
            setSettingsOpen(false);
            refreshStatus();
          }}
        />
      )}
    </div>
  );
}
