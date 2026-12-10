# Cochess.

A desktop chess coach that explains **why**: why a move is good or bad, **what it leads to**, what the opponent is threatening, and **the plan** for both sides. It aims to explain moves the way a real trainer would, not just print "best move: Nf3".

Built with **Next.js** and wrapped in **Electron**. It runs a native engine: **Stockfish** on CPU, or **Lc0** on your GPU. An LLM gives the coach its voice: **Claude** in the cloud, or a **local model on your GPU** through Ollama, LM Studio or llama.cpp.

## How the coaching works

```
 your move ─► Engine (Stockfish / Lc0)   multi-line search, WDL win chances
          ─► Board analyser              tactics + positional features + plans
          ─► Move report (facts)         classification, refutation, consequences
          ─► Coach voice (LLM)           explains the facts like a trainer
```

The LLM never calculates chess. Every concrete line it may mention comes from the engine, and every motif comes from deterministic board analysis. That is what keeps the explanations trustworthy instead of hallucinated.

What the analyser detects:

- **Tactics:** forks, absolute and relative pins, skewers, discovered attacks and checks, hanging pieces (with a static exchange evaluation), trapped pieces, overloaded defenders, back-rank weaknesses, and mate and material threats. The threat check asks the question every coach drills: *"what is my opponent threatening?"*
- **Positional features:** isolated, doubled, backward and passed pawns, pawn islands, king safety (pawn shield, open files near the king, attackers on the king zone), outposts, bad bishops, the bishop pair, rooks on open files and the 7th rank, knights on the rim, development, centre control, space, and imbalances.
- **Plans:** for example finishing development, attacking an exposed king, targeting an isolated pawn, blockading a passed pawn, seizing an open file, rerouting pieces, simplifying when ahead, activating the king in endgames, or a minority attack.
- **Per-move report:** a classification (brilliant, great, best, excellent, good, inaccuracy, mistake or blunder) based on the drop in win chance. It also covers what the move does, which tactics it creates or allows, the opponent's best reply, the engine line it leads to (narrated ply by ply), the better move with its idea, and the plans for both sides afterwards.

## Modes

- **Play:** spar against the bot (1320 to 3190 Elo). Every move you make gets coached. When the bot blunders, the coach tells you there is something to punish without giving away the move. Hints come in 3 levels: the kind of idea, then the piece, then the move.
- **Maia opponent:** pick **Maia** instead of Stockfish as the sparring bot. Maia is a neural network trained on millions of human games (1100–1900). It plays the moves a real player of that rating would play, including their typical mistakes, so the practice transfers to real games. It runs on Lc0 at 1 node, which is instant on CPU or GPU. You can switch between SF and Maia, and step the rating, right on the side screen.
- **Analyze:** a free board with engine lines, an eval meter, threats and plans.
- **Review:** paste a PGN for a full game review: the opening (ECO + name), accuracy for both sides, ACPL, per-phase accuracy (opening / middlegame / endgame), move counts by quality and a clickable win-chance graph. Every move is graded *book, brilliant, great, best, excellent, good, inaccuracy, mistake, miss* or *blunder*. Click a key moment or the graph for the full explanation.
- **Ask:** chat with the coach, for example *"why not Bxf7+?"* or *"what's my plan here?"*. Any move you mention gets analysed by the engine before the coach answers.

## Coach speed (local LLMs)

The engine explanation for every move appears instantly. The LLM is only asked when it's worth it:

- **When the AI speaks** (Settings → coach): *Key moments only* (default: blunders, mistakes, misses, brilliant and great moves), *Every one of my moves*, or *Only when I ask*. Any explanation can be expanded with **✦ Explain with AI**.
- Stepping through moves (arrows, game record, review graph) never calls the LLM. Answers are cached, so revisiting a move is instant.
- Only one AI answer runs at a time. Starting another, or pressing **■ stop**, cancels the previous one at the model too, so a local GPU never works through a queue of stale requests.
- Local models (Ollama, LM Studio, llama.cpp) get a compact prompt: the engine's own notes in plain words plus a short instruction. That is about 340 tokens instead of about 1,500, with a 4k context, a ~150-word answer cap, no "thinking" pass, and Ollama's `keep_alive` so the model stays loaded between moves.
- **Review this game** reviews the game you just played, with no PGN pasting.

## Game review & accuracy

The review engine is ported from [ChessLens](https://github.com/Ayyoubsghuri/Chesslens):

- Each position is searched once at `reviewDepth` (Settings, default 16), so move *i*'s "before" eval is move *i-1*'s "after" eval.
- Moves are graded by win% lost (thresholds 0.4 / 1.2 / 2.5 / 6 / 12, with ×1.25 depth compensation). Book moves come from the lichess `chess-openings` set (CC0). *Miss* means a winning chance slipped away. *Brilliant* means a sound sacrifice. *Great* means the only good move (a second pass with two lines checks that every alternative is at least 15% worse) or a crushing blow.
- **Chess.com-style accuracy** (CAPS-like): per-move `100·exp(-k·loss^p)` combined by a harmonic/arithmetic mix. It is self-calibrating: enter a game's real Chess.com numbers under the review and the model refits from your games (stored in `~/.cochess/accuracy.json`, reset with `POST /api/accuracy {"reset":true}`).
- **Lichess accuracy**: volatility-weighted mean plus harmonic mean, the same formula lichess uses.
- Phases use the Lichess Divider. ACPL caps each move at 10 pawns, so a missed mate doesn't swamp the average.
- Live play uses the same classifier, so moves are graded the same way while you play.

Not ported: the Maia-based game-rating estimate (it needs the Maia-3 ONNX model).

## Setup

1. **Install Node 20+**, then run:
   ```bash
   npm install
   ```
2. **Install an engine.** Use either one, or both:
   - Stockfish (CPU): `apt install stockfish`, `brew install stockfish`, or download from stockfishchess.org.
   - **Lc0 (GPU):** download from lczero.org along with a network file (for example a BT4 net). In Settings, set the engine path to the lc0 binary, set the weights file, and set the backend: `cuda-auto` for NVIDIA, `metal` for Apple, `onnx-dml` for Windows DirectML.
   - You can also drop the binary into `./engines/`. Auto-detect looks there, on your `PATH`, and in common install locations.
3. **Optional: Maia, the human-like bot.** You need `lc0` (see above) plus the Maia weights `maia-1100.pb.gz` … `maia-1900.pb.gz` from [CSSLab/maia-chess](https://github.com/CSSLab/maia-chess) (`maia_weights/` folder). Put them in `./engines/maia/` or `~/.cochess/maia/`, or point Settings → *maia weights folder* at them. Then choose **MAIA** on the side screen.
4. **Choose the coach's voice** in Settings:
   - **Claude** (default, model `claude-opus-5-5`): set `ANTHROPIC_API_KEY` or paste a key in Settings. Requests use adaptive thinking and server-side refusal fallback.
   - **Ollama** (local GPU): `ollama pull qwen3:14b`. Use a bigger model (`qwen3:32b`, `llama3.3:70b`) if you have the VRAM.
   - **LM Studio, llama.cpp or vLLM:** any OpenAI-compatible `/v1` server.
   - **Built-in:** no LLM. You get structured, engine-grounded explanations, fully offline.

## Run



```bash
npm run desktop       # build + open the desktop window (Electron)
npm run dev           # or develop in the browser at http://localhost:3000
npm run desktop:dev   # Electron window pointed at the dev server
npm test              # analysis tests (engine tests run if Stockfish is installed)
```

Settings live in `~/.cochess/settings.json`. Override the location with `COCHESS_HOME`.

## Windows .exe

```bash
npm run dist:win
```

This builds `dist/Cochess-Setup-<version>.exe` (installer) and `dist/Cochess-<version>-portable.exe` (a single file, no install needed). Stockfish 17.1, Lc0 0.31.2 (CPU) and the nine Maia networks are downloaded and bundled, so analysis and the Maia bot work out of the box. Building the installer on Linux needs Wine. The **Desktop build** GitHub Action builds both on a Windows runner: run it from the Actions tab (tick **Publish as a GitHub Release** to release it as `v<version>`, or untick it for just a build artifact), or push a `v*` tag (e.g. `git tag v0.1.0 && git push origin v0.1.0`) to publish them as a GitHub Release.

The window has no OS title bar or menu bar. The app's top bar is the drag region, with its own minimize, maximize and close buttons. On macOS the traffic lights are kept, inset into the bar.

## Project layout

```
app/                 Next.js UI + API routes (analyze, move, bot, coach, review, settings)
components/          Board (custom geometric pieces), coach card, settings
lib/engine/uci.ts    UCI bridge for Stockfish / Lc0 (serialised, WDL, multipv)
lib/analysis/        board model + SEE, tactics, positional features, reports
lib/coach/           prompts, LLM backends (Claude / Ollama / OpenAI-compatible), built-in text
electron/            desktop shell (runs the Next server in-process)
```
