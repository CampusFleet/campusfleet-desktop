const path = require("path");
const { app, BrowserWindow, Menu, dialog, shell } = require("electron");
const { autoUpdater } = require("electron-updater");

const WEB_URL = (process.env.CAMPUSFLEET_WEB_URL || "https://campusfleet.vercel.app").replace(/\/+$/, "");
const WEB_HOST = (() => {
  try {
    return new URL(WEB_URL).host;
  } catch {
    return "campusfleet.vercel.app";
  }
})();
const ALLOWED_HOSTS = new Set([WEB_HOST, "accounts.google.com"]);

let mainWindow = null;

function isAllowedInApp(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && u.hostname === "localhost")) return false;
    return ALLOWED_HOSTS.has(u.host) || u.host.endsWith(".google.com");
  } catch {
    return false;
  }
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
    if (!isAllowedInApp(url) && /^https?:\/\//i.test(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  win.webContents.on("did-fail-load", (_e, errorCode, _desc, _url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return; // ignore aborts
    win.loadFile(path.join(__dirname, "offline.html")).catch(() => {});
  });

  win.loadURL(WEB_URL).catch(() => {
    win.loadFile(path.join(__dirname, "offline.html")).catch(() => {});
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
    buildMenu();
    createWindow();
    checkForUpdates(false);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
