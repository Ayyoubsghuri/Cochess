// Starts the Next.js app (UI + API routes + engine bridge) inside the Electron
// process on a free localhost port.
//  - Packaged app: runs the self-contained build in resources/server
//    (.next/standalone, prepared by scripts/prepare-desktop.mjs).
//  - From a checkout: uses .next/standalone if present, else `next` itself.
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function waitUp(port, ms = 30000) {
  const until = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get({ host: "127.0.0.1", port, path: "/api/status", timeout: 2000 }, (res) => {
        res.resume();
        resolve();
      });
      req.on("error", () => (Date.now() > until ? reject(new Error("Cochess server did not start")) : setTimeout(tick, 150)));
      req.end();
    };
    tick();
  });
}

async function startServer(root = path.join(__dirname, "..")) {
  const packaged = process.resourcesPath && fs.existsSync(path.join(process.resourcesPath, "server", "server.js"));
  const standalone = packaged ? path.join(process.resourcesPath, "server") : path.join(root, ".next", "standalone");
  if (fs.existsSync(path.join(standalone, "server.js"))) {
    const port = await freePort();
    process.env.PORT = String(port);
    process.env.HOSTNAME = "127.0.0.1";
    require(path.join(standalone, "server.js")); // chdirs into `standalone` and listens on PORT
    await waitUp(port);
    return { port };
  }
  process.chdir(root);
  const next = require("next");
  const app = next({ dev: false, dir: root });
  await app.prepare();
  const handle = app.getRequestHandler();
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: server.address().port };
}

module.exports = { startServer };

if (require.main === module) {
  startServer().then(({ port }) => console.log(`Cochess running at http://127.0.0.1:${port}`));
}
