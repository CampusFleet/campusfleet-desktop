const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  safeStorage,
  shell,
} = require("electron");
const { autoUpdater } = require("electron-updater");
const { sanitizeClientState } = require("./lib/snapshot");

const API_BASE_URL = (process.env.CAMPUSFLEET_WEB_URL || "https://campusfleet.vercel.app").replace(/\/+$/, "");
const DESKTOP_SCHEME = "campusfleet-desktop";
const RENDERER_HTML = path.join(__dirname, "dist-renderer", "index.html");
const OFFLINE_HTML = path.join(__dirname, "offline.html");
const ICON_PATH = path.join(__dirname, "assets", "icon.png");
const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;

let mainWindow = null;
let tray = null;
let syncTimer = null;
let currentSession = null;
let inFlightRefresh = null;

function sessionFilePath() {
  return path.join(app.getPath("userData"), "session.bin");
}

function prefsFilePath() {
  return path.join(app.getPath("userData"), "prefs.json");
}

function snapshotFilePath() {
  return path.join(app.getPath("userData"), "offline-snapshot.json");
}

function deviceLabel() {
  const plat = process.platform === "darwin" ? "macOS" : process.platform === "win32" ? "Windows" : "Linux";
  return `${plat} Desktop (${os.arch()})`.slice(0, 120);
}

function readPrefs() {
  try {
    const p = prefsFilePath();
    if (!fs.existsSync(p)) return {};
    const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writePrefs(patch) {
  try {
    const next = { ...readPrefs(), ...patch };
    const p = prefsFilePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(next), "utf8");
    return next;
  } catch {
    return readPrefs();
  }
}

function loadSession() {
  try {
    const p = sessionFilePath();
    if (!fs.existsSync(p)) return null;
    const raw = fs.readFileSync(p);
    let jsonStr;
    if (safeStorage.isEncryptionAvailable()) {
      jsonStr = safeStorage.decryptString(raw);
    } else {
      jsonStr = raw.toString("utf8");
    }
    const parsed = JSON.parse(jsonStr);
    if (!parsed?.accessToken || !parsed?.refreshToken || !parsed?.user) return null;
    currentSession = parsed;
    return parsed;
  } catch {
    currentSession = null;
    return null;
  }
}

function saveSession(session) {
  currentSession = session;
  try {
    const p = sessionFilePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const serialized = JSON.stringify(session);
    const data = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(serialized)
      : Buffer.from(serialized, "utf8");
    fs.writeFileSync(p, data);
  } catch {
    // Non-fatal: keep in memory for current run.
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("cf:auth-changed", session?.user || null);
  }
}

function clearSession() {
  currentSession = null;
  try {
    const p = sessionFilePath();
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {
    // Ignore cleanup errors.
  }
  clearSnapshot();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("cf:auth-changed", null);
  }
}

function readSnapshot() {
  try {
    const p = snapshotFilePath();
    if (!fs.existsSync(p)) return null;
    const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeSnapshot(snapshot) {
  try {
    const p = snapshotFilePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(snapshot), "utf8");
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("cf:snapshot-updated", snapshot);
    }
  } catch {
    // Ignore cache write errors.
  }
}

function clearSnapshot() {
  try {
    const p = snapshotFilePath();
    if (fs.existsSync(p)) fs.unlinkSync(p);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("cf:snapshot-updated", null);
    }
  } catch {
    // Ignore cleanup errors.
  }
}

async function refreshSession() {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    const rt = currentSession?.refreshToken;
    if (!rt) return null;
    try {
      const res = await fetch(`${API_BASE_URL}/api/mobile/auth/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refreshToken: rt, deviceLabel: deviceLabel() }),
        signal: AbortSignal.timeout(12_000),
      });
      if (res.status === 401 || res.status === 403) {
        clearSession();
        return null;
      }
      if (!res.ok) return null;
      const data = await res.json().catch(() => ({}));
      if (!data.success || !data.accessToken || !data.refreshToken || !data.user) return null;
      const next = {
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        user: data.user,
      };
      saveSession(next);
      return next;
    } catch {
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();
  return inFlightRefresh;
}

function sanitizeApiPath(rawPath) {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/api/") || trimmed.startsWith("//") || trimmed.includes("..")) {
    return null;
  }
  return trimmed;
}

async function apiRequest(rawPath, init = {}) {
  const safePath = sanitizeApiPath(rawPath);
  if (!safePath) return { ok: false, status: 400, data: { error: "Invalid API path." } };

  const method = typeof init.method === "string" ? init.method.toUpperCase() : "GET";
  const hasBody = init.body !== undefined && init.body !== null && method !== "GET" && method !== "HEAD";
  const bodyStr = hasBody
    ? typeof init.body === "string"
      ? init.body
      : JSON.stringify(init.body)
    : undefined;

  const doFetch = async (token) => {
    const headers = {
      accept: "application/json",
      ...(hasBody ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
    const res = await fetch(`${API_BASE_URL}${safePath}`, {
      method,
      headers,
      body: bodyStr,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text().catch(() => "");
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  };

  try {
    let result = await doFetch(currentSession?.accessToken || null);
    if (result.status === 401 && currentSession?.refreshToken) {
      const refreshed = await refreshSession();
      if (refreshed?.accessToken) {
        result = await doFetch(refreshed.accessToken);
      }
    }
    return result;
  } catch (err) {
    return { ok: false, status: 0, offline: true, data: { error: err?.message || "Network unavailable." } };
  }
}

async function syncOfflineSnapshot() {
  if (!currentSession?.accessToken) return;
  const res = await apiRequest("/api/client-state");
  if (res.ok && res.data) {
    const snap = sanitizeClientState(res.data);
    if (snap) writeSnapshot(snap);
  }
}

async function handleOAuthCallbackUrl(rawUrl) {
  if (!rawUrl || !rawUrl.startsWith(`${DESKTOP_SCHEME}://`)) return;
  try {
    const parsed = new URL(rawUrl);
    const errCode = parsed.searchParams.get("error");
    if (errCode) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("cf:auth-error", errCode);
        mainWindow.show();
        mainWindow.focus();
      }
      return;
    }
    const code = parsed.searchParams.get("code");
    if (!code) return;

    const res = await fetch(`${API_BASE_URL}/api/mobile/auth/google/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, deviceLabel: deviceLabel() }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success || !data.accessToken || !data.refreshToken || !data.user) {
      mainWindow?.webContents.send("cf:auth-error", data.error || "Could not finish Google sign-in.");
      return;
    }
    saveSession({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      user: data.user,
    });
    void syncOfflineSnapshot();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  } catch {
    mainWindow?.webContents.send("cf:auth-error", "Could not reach server to finish Google sign-in.");
  }
}

function registerIpc() {
  ipcMain.handle("cf:auth-get", () => currentSession?.user || null);

  ipcMain.handle("cf:auth-send-otp", async (_e, email) => {
    const clean = String(email || "").trim().toLowerCase();
    const res = await fetch(`${API_BASE_URL}/api/auth/send-otp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: clean }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      return { ok: false, error: data.error || data.message || "Could not send sign-in code." };
    }
    return { ok: true };
  });

  ipcMain.handle("cf:auth-verify-otp", async (_e, payload) => {
    const email = String(payload?.email || "").trim().toLowerCase();
    const otp = String(payload?.otp || "").trim();
    const res = await fetch(`${API_BASE_URL}/api/mobile/auth/verify-otp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, otp, deviceLabel: deviceLabel() }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success || !data.accessToken || !data.refreshToken || !data.user) {
      return { ok: false, error: data.error || "Invalid or expired code." };
    }
    saveSession({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      user: data.user,
    });
    void syncOfflineSnapshot();
    return { ok: true, user: data.user };
  });

  ipcMain.handle("cf:auth-google-start", async () => {
    await shell.openExternal(`${API_BASE_URL}/api/auth/google?mode=desktop`);
    return { ok: true };
  });

  ipcMain.handle("cf:auth-logout", async () => {
    const rt = currentSession?.refreshToken;
    if (rt) {
      await fetch(`${API_BASE_URL}/api/mobile/auth/logout`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refreshToken: rt }),
      }).catch(() => {});
    }
    clearSession();
    return { ok: true };
  });

  ipcMain.handle("cf:api", async (_e, rawPath, init) => apiRequest(rawPath, init));

  ipcMain.handle("cf:get-snapshot", () => readSnapshot());
  ipcMain.handle("cf:clear-snapshot", () => {
    clearSnapshot();
    return true;
  });
  ipcMain.handle("cf:refresh-snapshot", async () => {
    await syncOfflineSnapshot();
    return readSnapshot();
  });

  ipcMain.handle("cf:open-external", async (_e, rawUrl) => {
    if (typeof rawUrl !== "string") return false;
    if (/^(https:\/\/|http:\/\/localhost[:/]|tel:)/i.test(rawUrl)) {
      await shell.openExternal(rawUrl);
      return true;
    }
    return false;
  });

  ipcMain.handle("cf:theme-get", () => {
    const prefs = readPrefs();
    return prefs.theme === "light" || prefs.theme === "dark" ? prefs.theme : "system";
  });

  ipcMain.handle("cf:theme-set", (_e, theme) => {
    const next = theme === "light" || theme === "dark" ? theme : "system";
    writePrefs({ theme: next });
    nativeTheme.themeSource = next;
    return next;
  });

  ipcMain.handle("cf:system-dark", () => nativeTheme.shouldUseDarkColors);

  ipcMain.handle("cf:check-updates", () => checkForUpdates(true));
}

function createWindow() {
  const prefs = readPrefs();
  const isMac = process.platform === "darwin";
  const initialBounds = prefs.bounds || { width: 1320, height: 860 };

  const win = new BrowserWindow({
    width: initialBounds.width || 1320,
    height: initialBounds.height || 860,
    x: typeof initialBounds.x === "number" ? initialBounds.x : undefined,
    y: typeof initialBounds.y === "number" ? initialBounds.y : undefined,
    minWidth: 860,
    minHeight: 600,
    title: "CampusFleet",
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#000000" : "#f8fafc",
    titleBarStyle: isMac ? "hiddenInset" : "default",
    trafficLightPosition: isMac ? { x: 16, y: 17 } : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const persistBounds = () => {
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    writePrefs({ bounds: win.getBounds() });
  };
  win.on("resize", persistBounds);
  win.on("move", persistBounds);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https:\/\/|tel:)/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  if (fs.existsSync(RENDERER_HTML)) {
    void win.loadFile(RENDERER_HTML);
  } else {
    void win.loadFile(OFFLINE_HTML);
  }

  nativeTheme.on("updated", () => {
    if (!win.isDestroyed()) {
      win.webContents.send("cf:system-theme-changed", nativeTheme.shouldUseDarkColors);
    }
  });

  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  mainWindow = win;
  return win;
}

function buildMenu() {
  const sendNav = (view) => mainWindow?.webContents.send("cf:navigate", view);
  const template = [
    ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
    {
      label: "CampusFleet",
      submenu: [
        { label: "Home", accelerator: "CmdOrCtrl+1", click: () => sendNav("home") },
        { label: "Command Palette", accelerator: "CmdOrCtrl+K", click: () => mainWindow?.webContents.send("cf:command-palette") },
        { label: "Reload Data", accelerator: "CmdOrCtrl+R", click: () => mainWindow?.webContents.send("cf:refresh") },
        { label: "Offline Snapshot", click: () => mainWindow?.loadFile(OFFLINE_HTML) },
        { label: "Check for Updates", click: () => checkForUpdates(true) },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createTray() {
  try {
    const img = fs.existsSync(ICON_PATH)
      ? nativeImage.createFromPath(ICON_PATH).resize({ width: 18, height: 18 })
      : nativeImage.createEmpty();
    tray = new Tray(img);
    tray.setToolTip("CampusFleet");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: "Open CampusFleet",
          click: () => {
            if (!mainWindow) createWindow();
            mainWindow.show();
            mainWindow.focus();
          },
        },
        { label: "Refresh cache", click: () => void syncOfflineSnapshot() },
        { label: "Check for updates", click: () => checkForUpdates(true) },
        { type: "separator" },
        { role: "quit" },
      ])
    );
    tray.on("click", () => {
      if (!mainWindow) createWindow();
      mainWindow.show();
      mainWindow.focus();
    });
  } catch {
    tray = null;
  }
}

function checkForUpdates(manual = false) {
  if (!app.isPackaged) {
    if (manual) {
      void dialog.showMessageBox({
        type: "info",
        title: "Updates",
        message: "Update checks run in packaged releases only.",
      });
    }
    return { ok: false, message: "Development build" };
  }
  autoUpdater.autoDownload = true;
  autoUpdater.checkForUpdatesAndNotify().catch((err) => {
    if (manual) {
      void dialog.showMessageBox({
        type: "error",
        title: "Update check failed",
        message: String(err?.message || err),
      });
    }
  });
  return { ok: true };
}

// Register deep-link handler for Google OAuth (campusfleet-desktop://auth/callback)
if (process.defaultApp && process.argv.length >= 2) {
  app.setAsDefaultProtocolClient(DESKTOP_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
} else {
  app.setAsDefaultProtocolClient(DESKTOP_SCHEME);
}

app.on("open-url", (event, url) => {
  event.preventDefault();
  void handleOAuthCallbackUrl(url);
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const deepLink = argv.find((arg) => typeof arg === "string" && arg.startsWith(`${DESKTOP_SCHEME}://`));
    if (deepLink) void handleOAuthCallbackUrl(deepLink);
    if (!mainWindow) createWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    const prefs = readPrefs();
    if (prefs.theme === "light" || prefs.theme === "dark") {
      nativeTheme.themeSource = prefs.theme;
    }
    loadSession();
    registerIpc();
    buildMenu();
    createTray();
    createWindow();

    if (currentSession) void syncOfflineSnapshot();
    if (syncTimer) clearInterval(syncTimer);
    syncTimer = setInterval(() => void syncOfflineSnapshot(), SNAPSHOT_INTERVAL_MS);

    const startupLink = process.argv.find((arg) => typeof arg === "string" && arg.startsWith(`${DESKTOP_SCHEME}://`));
    if (startupLink) void handleOAuthCallbackUrl(startupLink);

    checkForUpdates(false);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("before-quit", () => {
    if (syncTimer) clearInterval(syncTimer);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
