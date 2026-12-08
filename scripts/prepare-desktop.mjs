// Prepares the self-contained desktop build:
//   .next/standalone  ->  build/server   (+ .next/static, minus sources and unused binaries)
// and with --win, downloads the bundled engines into build/engines:
//   stockfish.exe          Stockfish 17.1 (GPL-3.0)
//   lc0/                   Lc0 0.31.2 CPU build (GPL-3.0), runs Maia
//   maia/maia-XXXX.pb.gz   Maia 1100-1900 networks (CSSLab, GPL-3.0)
// Downloads are skipped when the files are already there.
// Usage: node scripts/prepare-desktop.mjs [--win]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "build");
const standalone = path.join(root, ".next", "standalone");
if (!fs.existsSync(path.join(standalone, "server.js"))) throw new Error("Run `next build` first (output: standalone).");

const server = path.join(out, "server");
fs.rmSync(server, { recursive: true, force: true });
fs.mkdirSync(server, { recursive: true });
for (const f of ["server.js", "package.json", ".next", "node_modules"]) fs.cpSync(path.join(standalone, f), path.join(server, f), { recursive: true });
fs.cpSync(path.join(root, ".next", "static"), path.join(server, ".next", "static"), { recursive: true });
if (fs.existsSync(path.join(root, "public"))) fs.cpSync(path.join(root, "public"), path.join(server, "public"), { recursive: true });
// Not needed at runtime: image optimisation binaries (unused) and the TypeScript compiler.
for (const d of ["node_modules/@img", "node_modules/sharp", "node_modules/typescript", ".next/cache"]) fs.rmSync(path.join(server, d), { recursive: true, force: true });

async function download(url, file) {
  console.log("  ↓", url);
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      return;
    } catch (e) {
      if (attempt >= 4) throw new Error(`Download failed: ${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

function unzip(zip, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  // Windows 10+ ships bsdtar, which reads zip files; elsewhere use unzip.
  if (process.platform === "win32") execFileSync("tar", ["-xf", zip, "-C", dir]);
  else execFileSync("unzip", ["-q", zip, "-d", dir]);
}

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

if (process.argv.includes("--win")) {
  const engines = path.join(out, "engines");
  fs.mkdirSync(engines, { recursive: true });
  const tmp = path.join(out, "tmp");
  fs.mkdirSync(tmp, { recursive: true });

  // Stockfish
  if (!fs.existsSync(path.join(engines, "stockfish.exe"))) {
    console.log("Stockfish for Windows");
    const zip = path.join(tmp, "sf.zip");
    await download("https://github.com/official-stockfish/Stockfish/releases/download/sf_17.1/stockfish-windows-x86-64-avx2.zip", zip);
    unzip(zip, path.join(tmp, "sf"));
    const files = walk(path.join(tmp, "sf"));
    const exe = files.find((f) => /stockfish.*\.exe$/i.test(f));
    if (!exe) throw new Error("stockfish.exe not found in the download");
    fs.copyFileSync(exe, path.join(engines, "stockfish.exe"));
    const lic = files.find((f) => /^(copying|license)/i.test(path.basename(f)));
    if (lic) fs.copyFileSync(lic, path.join(engines, "Stockfish-COPYING.txt"));
  }

  // Lc0 (CPU build: Maia only needs one node per move, so no GPU is required)
  const lc0Dir = path.join(engines, "lc0");
  if (!fs.existsSync(path.join(lc0Dir, "lc0.exe"))) {
    console.log("Lc0 for Windows");
    const zip = path.join(tmp, "lc0.zip");
    await download("https://github.com/LeelaChessZero/lc0/releases/download/v0.31.2/lc0-v0.31.2-windows-cpu-dnnl.zip", zip);
    unzip(zip, path.join(tmp, "lc0"));
    const exe = walk(path.join(tmp, "lc0")).find((f) => /(^|[\\/])lc0\.exe$/i.test(f));
    if (!exe) throw new Error("lc0.exe not found in the download");
    // Keep the exe together with its DLLs and licence files; drop bundled nets (Maia brings its own).
    fs.cpSync(path.dirname(exe), lc0Dir, { recursive: true, filter: (f) => !/\.pb(\.gz)?$/i.test(f) });
  }

  // Maia networks
  const maiaDir = path.join(engines, "maia");
  fs.mkdirSync(maiaDir, { recursive: true });
  for (let lvl = 1100; lvl <= 1900; lvl += 100) {
    const f = path.join(maiaDir, `maia-${lvl}.pb.gz`);
    if (!fs.existsSync(f)) await download(`https://github.com/CSSLab/maia-chess/releases/download/v1.0/maia-${lvl}.pb.gz`, f);
  }
  fs.writeFileSync(
    path.join(engines, "THIRD-PARTY.txt"),
    [
      "Engines bundled with Cochess (all GPL-3.0; sources at the links below):",
      "  Stockfish 17.1  https://github.com/official-stockfish/Stockfish",
      "  Lc0 0.31.2      https://github.com/LeelaChessZero/lc0",
      "  Maia networks   https://github.com/CSSLab/maia-chess",
      "",
    ].join("\n"),
  );
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log("Desktop build prepared in", out);
