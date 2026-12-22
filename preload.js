const { contextBridge, ipcRenderer } = require("electron");
const pkg = require("./package.json");

const sub = (channel, listener) => {
  if (typeof listener !== "function") return () => {};
  const handler = (_event, payload) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("campusfleetDesktop", {
  isDesktop: true,
  version: pkg.version,
  platform: process.platform,
  apiBaseUrl: "https://campusfleet.vercel.app",
  // Auth
  getSessionUser: () => ipcRenderer.invoke("cf:auth-get"),
  sendOtp: (email) => ipcRenderer.invoke("cf:auth-send-otp", email),
  verifyOtp: (email, otp) => ipcRenderer.invoke("cf:auth-verify-otp", { email, otp }),
  startGoogleSignIn: () => ipcRenderer.invoke("cf:auth-google-start"),
  logout: () => ipcRenderer.invoke("cf:auth-logout"),
  onAuthChanged: (cb) => sub("cf:auth-changed", cb),
  onAuthError: (cb) => sub("cf:auth-error", cb),
  // API proxy (attaches encrypted Bearer JWT + single-flight refresh)
  api: (path, init) => ipcRenderer.invoke("cf:api", path, init),
  // Theme
  getTheme: () => ipcRenderer.invoke("cf:theme-get"),
  setTheme: (theme) => ipcRenderer.invoke("cf:theme-set", theme),
  getSystemDark: () => ipcRenderer.invoke("cf:system-dark"),
  onSystemThemeChanged: (cb) => sub("cf:system-theme-changed", cb),
  // Navigation & shortcuts
  onNavigate: (cb) => sub("cf:navigate", cb),
  onCommandPalette: (cb) => sub("cf:command-palette", cb),
  onRefresh: (cb) => sub("cf:refresh", cb),
  // Offline snapshot & system
  getOfflineSnapshot: () => ipcRenderer.invoke("cf:get-snapshot"),
  clearOfflineSnapshot: () => ipcRenderer.invoke("cf:clear-snapshot"),
  refreshOfflineSnapshot: () => ipcRenderer.invoke("cf:refresh-snapshot"),
  onSnapshotUpdated: (cb) => sub("cf:snapshot-updated", cb),
  openExternal: (url) => ipcRenderer.invoke("cf:open-external", url),
  checkUpdates: () => ipcRenderer.invoke("cf:check-updates"),
});
