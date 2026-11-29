// Starts the Next.js app (UI + API routes + engine bridge) inside this process
// on a free localhost port. Used by the Electron shell.
const http = require("node:http");
const path = require("node:path");

async function startServer(dir = path.join(__dirname, "..")) {
  const next = require("next");
  const app = next({ dev: false, dir });
  await app.prepare();
  const handle = app.getRequestHandler();
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port };
}

module.exports = { startServer };

if (require.main === module) {
  startServer().then(({ port }) => console.log(`Cochess running at http://127.0.0.1:${port}`));
}
