// Electron shell for Cochess: a native desktop window around the Next.js app.
// Windows/Linux: fully frameless (no OS title bar, no menu bar); the app's top
// bar is the drag region and carries its own minimize/maximize/close buttons.
// macOS keeps its traffic lights inset into the top bar.
const { app, BrowserWindow, Menu, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { startServer } = require("./server.cjs");

let win;

// Bundled Stockfish (Windows build ships it in resources/engines).
function bundledEngine() {
  if (!process.resourcesPath) return null;
  const dir = path.join(process.resourcesPath, "engines");
  try {
    const f = fs.readdirSync(dir).find((n) => /^stockfish/i.test(n) && (process.platform === "win32") === /\.exe$/i.test(n));
    return f ? path.join(dir, f) : null;
  } catch {
    return null;
  }
}

async function createWindow() {
  const eng = bundledEngine();
  if (eng && !process.env.COCHESS_ENGINE) process.env.COCHESS_ENGINE = eng;
  // Bundled Maia: Lc0 + the nine Maia networks (Windows build).
  if (process.resourcesPath) {
    const lc0 = path.join(process.resourcesPath, "engines", "lc0", process.platform === "win32" ? "lc0.exe" : "lc0");
    const maia = path.join(process.resourcesPath, "engines", "maia");
    if (fs.existsSync(lc0) && !process.env.COCHESS_LC0) process.env.COCHESS_LC0 = lc0;
    if (fs.existsSync(maia) && !process.env.COCHESS_MAIA_DIR) process.env.COCHESS_MAIA_DIR = maia;
  }

  let url = "http://localhost:3000";
  if (!process.env.COCHESS_DEV) {
    const { port } = await startServer();
    url = `http://127.0.0.1:${port}`;
  }
  const mac = process.platform === "darwin";
  win = new BrowserWindow({
    width: 1500,
    height: 960,
    minWidth: 1000,
    minHeight: 700,
    backgroundColor: "#e6e6e3",
    title: "Cochess",
    show: false,
    ...(mac ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 18 } } : { frame: false }),
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, "preload.cjs") },
  });
  win.once("ready-to-show", () => win.show());
  // Open external links in the browser, never inside the app window.
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    shell.openExternal(u);
    return { action: "deny" };
  });
  await win.loadURL(`${url}/?shell=${process.platform}`);
}

ipcMain.on("win", (e, action) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return;
  if (action === "minimize") w.minimize();
  else if (action === "maximize") (w.isMaximized() ? w.unmaximize() : w.maximize());
  else if (action === "close") w.close();
});

// No File/Edit/View menu bar on Windows/Linux (macOS keeps its system menu).
if (process.platform !== "darwin") Menu.setApplicationMenu(null);

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
