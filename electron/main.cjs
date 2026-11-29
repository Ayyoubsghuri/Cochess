// Electron shell for Cochess: a native desktop window around the Next.js app.
const { app, BrowserWindow, shell } = require("electron");
const path = require("node:path");
const { startServer } = require("./server.cjs");

let win;

async function createWindow() {
  let url = "http://localhost:3000";
  if (!process.env.COCHESS_DEV) {
    // Run from the project root so ./engines and .next resolve.
    process.chdir(path.join(__dirname, ".."));
    const { port } = await startServer();
    url = `http://127.0.0.1:${port}`;
  }
  win = new BrowserWindow({
    width: 1500,
    height: 960,
    minWidth: 1000,
    minHeight: 700,
    backgroundColor: "#e6e6e3",
    title: "Cochess",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  // Open external links in the browser, never inside the app window.
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    shell.openExternal(u);
    return { action: "deny" };
  });
  await win.loadURL(url);
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
