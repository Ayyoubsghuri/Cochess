// Electron shell for Cochess: a native desktop window around the Next.js app.
// The OS title bar and menu bar are hidden; the app's own top bar is the
// drag region and the native window buttons are drawn on top of it.
const { app, BrowserWindow, Menu, shell } = require("electron");
const path = require("node:path");
const { startServer } = require("./server.cjs");

let win;

const BAR_HEIGHT = 52;

async function createWindow() {
  let url = "http://localhost:3000";
  if (!process.env.COCHESS_DEV) {
    // Run from the project root so ./engines and .next resolve.
    process.chdir(path.join(__dirname, ".."));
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
    // No OS header: keep only the window controls, blended into the app's top bar.
    titleBarStyle: mac ? "hiddenInset" : "hidden",
    ...(mac
      ? { trafficLightPosition: { x: 18, y: 18 } }
      : { titleBarOverlay: { color: "#e6e6e3", symbolColor: "#151515", height: BAR_HEIGHT } }),
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  // Open external links in the browser, never inside the app window.
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    shell.openExternal(u);
    return { action: "deny" };
  });
  await win.loadURL(`${url}/?shell=${process.platform}`);
}

// No File/Edit/View menu bar on Windows/Linux (macOS keeps its system menu).
if (process.platform !== "darwin") Menu.setApplicationMenu(null);

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
