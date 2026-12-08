// Prepares the self-contained server for the desktop build:
//   .next/standalone  ->  build/server   (+ .next/static, minus sources and Linux-only binaries)
// and, for Windows, downloads Stockfish into build/engines (skipped if already there).
// Usage: node scripts/prepare-desktop.mjs [--win]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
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

if (process.argv.includes("--win")) {
  const engines = path.join(out, "engines");
  fs.mkdirSync(engines, { recursive: true });
  if (!fs.readdirSync(engines).some((n) => /^stockfish.*\.exe$/i.test(n))) {
    const url = "https://github.com/official-stockfish/Stockfish/releases/download/sf_17.1/stockfish-windows-x86-64-avx2.zip";
    const zip = path.join(out, "stockfish.zip");
    console.log("Downloading Stockfish for Windows…");
    execFileSync("curl", ["-sSL", "--fail", "-o", zip, url], { stdio: "inherit" });
    const tmp = path.join(out, "sf-unzip");
    fs.rmSync(tmp, { recursive: true, force: true });
    execFileSync("unzip", ["-q", zip, "-d", tmp]);
    const find = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? find(path.join(d, e.name)) : [path.join(d, e.name)]));
    const exe = find(tmp).find((f) => /stockfish.*\.exe$/i.test(f));
    if (!exe) throw new Error("stockfish.exe not found in the download");
    fs.copyFileSync(exe, path.join(engines, "stockfish.exe"));
    const license = find(tmp).find((f) => /copying|license/i.test(path.basename(f)));
    if (license) fs.copyFileSync(license, path.join(engines, "Stockfish-COPYING.txt"));
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(zip, { force: true });
  }
}
console.log("Desktop build prepared in", out);
