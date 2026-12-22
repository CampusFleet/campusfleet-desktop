const { contextBridge, ipcRenderer } = require("electron");
const pkg = require("./package.json");

contextBridge.exposeInMainWorld("campusfleetDesktop", {
  isDesktop: true,
  version: pkg.version,
  platform: process.platform,
  getOfflineSnapshot: () => ipcRenderer.invoke("cf:get-snapshot"),
  clearOfflineSnapshot: () => ipcRenderer.invoke("cf:clear-snapshot"),
  retryOnline: () => ipcRenderer.invoke("cf:retry-online"),
  onSnapshotUpdated: (listener) => {
    if (typeof listener !== "function") return () => {};
    const handler = (_event, snapshot) => listener(snapshot);
    ipcRenderer.on("cf:snapshot-updated", handler);
    return () => ipcRenderer.removeListener("cf:snapshot-updated", handler);
  },
});
