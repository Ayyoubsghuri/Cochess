// Tiny bridge for the frameless window: the page's own min/max/close buttons.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cochess", {
  platform: process.platform,
  minimize: () => ipcRenderer.send("win", "minimize"),
  maximize: () => ipcRenderer.send("win", "maximize"),
  close: () => ipcRenderer.send("win", "close"),
});
