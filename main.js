const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, net, shell } = require("electron");
const { autoUpdater } = require("electron-updater");
const { sanitizeClientState } = require("./lib/snapshot");

const WEB_URL = (process.env.CAMPUSFLEET_WEB_URL || "https://campusfleet.vercel.app").replace(/\/+$/, "");
const WEB_ORIGIN = (() => {
  try {
    return new URL(WEB_URL).origin;
  } catch {
    return "https://campusfleet.vercel.app";
  }
})();
const WEB_HOST = new URL(WEB_ORIGIN).host;
const ALLOWED_HOSTS = new Set([WEB_HOST, "accounts.google.com"]);
const OFFLINE_HTML_PATH = path.join(__dirname, "offline.html");
const OFFLINE_HTML_URL = pathToFileURL(OFFLINE_HTML_PATH).href;
const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;

// 16x16 violet rounded-square icon generated inline so tray works without external asset bundling issues.
const TRAY_ICON_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWElEQVR42mNkYGBg+A+EjAxkY2R4D8R8QAwH0P/QARcQ/wdiDiD+jw+DAAMDw38kP5I5kMWA5gP1f1wGYAEY6G9G0oB/SAZkMqIbgE884E042A1gIAYDAwMA0h4YARyV7pEAAAAASUVORK5CYII=";

let mainWindow = null;
let tray = null;
let syncTimer = null;

function snapshotFilePath() {
  return path.join(app.getPath("userData"), "offline-snapshot.json");
}

function isAllowedInApp(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && u.hostname === "localhost")) return false;
    return ALLOWED_HOSTS.has(u.host) || u.host.endsWith(".google.com");
  } catch {
    return false;
  }
}

function isTrustedOfflineSender(event) {
  const frameUrl = event?.senderFrame?.url || "";
  return frameUrl === OFFLINE_HTML_URL || frameUrl.startsWith(WEB_ORIGIN);
}

function readSnapshot() {
  try {
    const p = snapshotFilePath();
    if (!fs.existsSync(p)) return null;
    const raw = fs.readFileSync(p, "utf8");
    const parsed = JSON.parse(raw);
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
    // Non-fatal: app stays usable without cache write.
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

function fetchWithSession(url) {
  return new Promise((resolve, reject) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      reject(new Error("No window"));
      return;
    }
    const request = net.request({
      method: "GET",
      url,
      session: mainWindow.webContents.session,
      useSessionCookies: true,
    });
    const timer = setTimeout(() => {
      request.abort();
      reject(new Error("Timeout"));
    }, 10_000);
    const chunks = [];
    request.on("response", (response) => {
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        clearTimeout(timer);
        resolve({
          statusCode: response.statusCode,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
      response.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    request.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    request.end();
  });
}

async function syncOfflineSnapshot() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const currentUrl = mainWindow.webContents.getURL();
  if (!currentUrl.startsWith(WEB_ORIGIN)) return;
  if (currentUrl.includes("/login")) {
    clearSnapshot();
    return;
  }

  try {
    const res = await fetchWithSession(`${WEB_ORIGIN}/api/client-state`);
    if (res.statusCode === 401 || res.statusCode === 403) {
      clearSnapshot();
      return;
    }
    if (res.statusCode !== 200) return;
    const parsed = JSON.parse(res.body);
    const snapshot = sanitizeClientState(parsed);
    if (snapshot) writeSnapshot(snapshot);
  } catch {
    // Keep last saved snapshot when offline or unreachable.
  }
}

function startSnapshotTimer() {
  if (syncTimer) clearInterval(syncTimer);
  syncTimer = setInterval(() => {
    void syncOfflineSnapshot();
  }, SNAPSHOT_INTERVAL_MS);
}

function registerIpc() {
  ipcMain.handle("cf:get-snapshot", (event) => {
    if (!isTrustedOfflineSender(event)) return null;
    return readSnapshot();
  });

  ipcMain.handle("cf:clear-snapshot", (event) => {
    if (!isTrustedOfflineSender(event)) return false;
    clearSnapshot();
    return true;
  });

  ipcMain.handle("cf:retry-online", async (event) => {
    if (!isTrustedOfflineSender(event)) return false;
    try {
      const res = await fetchWithSession(`${WEB_ORIGIN}/login`);
      if (res.statusCode >= 200 && res.statusCode < 400) {
        if (mainWindow && !mainWindow.isDestroyed()) {
          void mainWindow.loadURL(WEB_URL);
        }
        return true;
      }
      return false;
    } catch {
      return false;
    }
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 380,
    minHeight: 560,
    title: "CampusFleet",
    backgroundColor: "#f5f3ff",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedInApp(url)) {
      win.loadURL(url).catch(() => {});
      return { action: "deny" };
    }
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    if (url === OFFLINE_HTML_URL) return;
    if (!isAllowedInApp(url) && /^https?:\/\//i.test(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  win.webContents.on("did-navigate", (_event, url) => {
    if (url.startsWith(`${WEB_ORIGIN}/login`)) {
      clearSnapshot();
    }
  });

  win.webContents.on("did-finish-load", () => {
    const url = win.webContents.getURL();
    if (url.startsWith(WEB_ORIGIN) && !url.includes("/login")) {
      void syncOfflineSnapshot();
    }
  });

  win.webContents.on("did-fail-load", (_e, errorCode, _desc, _url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return; // ignore aborts
    win.loadFile(OFFLINE_HTML_PATH).catch(() => {});
  });

  win.loadURL(WEB_URL).catch(() => {
    win.loadFile(OFFLINE_HTML_PATH).catch(() => {});
  });

  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  mainWindow = win;
  return win;
}

function buildMenu() {
  const template = [
    ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
    {
      label: "CampusFleet",
      submenu: [
        { label: "Home", accelerator: "CmdOrCtrl+Shift+H", click: () => mainWindow?.loadURL(WEB_URL) },
        { label: "Reload", accelerator: "CmdOrCtrl+R", click: () => mainWindow?.reload() },
        { label: "View offline snapshot", click: () => mainWindow?.loadFile(OFFLINE_HTML_PATH) },
        { label: "Refresh offline cache", click: () => void syncOfflineSnapshot() },
        { label: "Clear offline cache", click: () => clearSnapshot() },
        {
          label: "Check for updates",
          click: () => checkForUpdates(true),
        },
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
    const icon = nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
    tray = new Tray(icon);
    tray.setToolTip("CampusFleet");
    const menu = Menu.buildFromTemplate([
      {
        label: "Open CampusFleet",
        click: () => {
          if (!mainWindow) createWindow();
          mainWindow.show();
          mainWindow.focus();
        },
      },
      { label: "Offline snapshot", click: () => mainWindow?.loadFile(OFFLINE_HTML_PATH) },
      { label: "Check for updates", click: () => checkForUpdates(true) },
      { type: "separator" },
      { label: "Clear offline cache", click: () => clearSnapshot() },
      { role: "quit" },
    ]);
    tray.setContextMenu(menu);
    tray.on("click", () => {
      if (!mainWindow) createWindow();
      mainWindow.show();
      mainWindow.focus();
    });
  } catch {
    // Some minimal Linux environments omit system tray support.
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
    return;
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
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) createWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    registerIpc();
    buildMenu();
    createTray();
    createWindow();
    startSnapshotTimer();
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
