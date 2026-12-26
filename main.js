/**
 * CampusFleet desktop: a hardened Electron shell around the production web app.
 *
 * The main window loads the platform (CAMPUSFLEET_WEB_URL) so every role and page
 * works exactly as on the website. The shell adds native extras: Google sign-in via
 * the system browser, tray, menu, notifications focus, window state, auto-update,
 * offline page with a saved fleet snapshot, and campusfleet-desktop:// deep links.
 *
 * Security model: see README.md ("Security model").
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  net,
  protocol,
  screen,
  session,
  shell,
  systemPreferences,
} = require("electron");
const { autoUpdater } = require("electron-updater");
const { sanitizeClientState } = require("./lib/snapshot");
const policy = require("./lib/url-policy");
const { decidePermissionRequest, decidePermissionCheck, decideDevicePermission } = require("./lib/permissions");
const { isSerialPageUrl, isAllowedSerialDevice, serialDeviceKey, portLabel } = require("./lib/serial-policy");
const { restoreBounds, serializeState, MIN_SIZE } = require("./lib/window-state");

// ─── Configuration ─────────────────────────────────────────────────────────

let WEB_ORIGIN;
try {
  WEB_ORIGIN = policy.resolveWebOrigin(process.env.CAMPUSFLEET_WEB_URL);
} catch (err) {
  dialog.showErrorBox("CampusFleet", String(err && err.message ? err.message : err));
  app.exit(1);
}
const WEB_HOST = WEB_ORIGIN ? new URL(WEB_ORIGIN).hostname : "";
const DESKTOP_SCHEME = policy.DESKTOP_SCHEME;
// Must match COOKIE_NAME in platform src/lib/jwt.ts.
const SESSION_COOKIE = "campusfleet_session";

// Local pages are served from a private, privileged scheme instead of file://.
const LOCAL_SCHEME = "cf-shell";
const LOCAL_HOST = "local";
const OFFLINE_URL = `${LOCAL_SCHEME}://${LOCAL_HOST}/offline.html`;
const LOCAL_FILES = {
  "/offline.html": { file: "offline.html", type: "text/html; charset=utf-8" },
  "/offline.js": { file: "offline.js", type: "text/javascript; charset=utf-8" },
  "/icon.png": { file: path.join("assets", "icon.png"), type: "image/png" },
};
const LOCAL_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const ICON_PATH = path.join(__dirname, "assets", "icon.png");
const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const GOOGLE_SIGNIN_WINDOW_MS = 10 * 60 * 1000;
const isMac = process.platform === "darwin";
const isWindows = process.platform === "win32";

// Chromium network errors that mean "can't reach the server" (net/base/net_error_list.h).
// -3 ABORTED (a newer navigation replaced this one) and -20 BLOCKED_BY_CLIENT (our own
// Google block) are deliberately not here.
const OFFLINE_ERRORS = new Set([-7, -21, -100, -101, -102, -103, -104, -105, -106, -109, -118, -130, -137, -324]);

/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {Tray | null} */
let tray = null;
let quitting = false;
/** @type {string | null} */
let lastPlatformUrl = null;
/** @type {NodeJS.Timeout | null} */
let snapshotTimer = null;
/** @type {NodeJS.Timeout | null} */
let snapshotSoonTimer = null;
/** @type {NodeJS.Timeout | null} */
let updateTimer = null;
let manualUpdateCheck = false;
let googleSignInStartedAt = 0;
let lastGoogleOpenAt = 0;
/** @type {string[]} */
const pendingDeepLinks = [];
// Serial ports the user clicked in the picker this run (serialDeviceKey values).
/** @type {Set<string>} */
const grantedSerialKeys = new Set();

// ─── Small file stores in userData ─────────────────────────────────────────

const prefsFile = () => path.join(app.getPath("userData"), "prefs.json");
const snapshotFile = () => path.join(app.getPath("userData"), "offline-snapshot.json");

function readJson(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value), "utf8");
    fs.renameSync(tmp, file);
  } catch (err) {
    console.warn("[store] write failed:", err && err.message);
  }
}

function readPrefs() {
  return readJson(prefsFile()) || {};
}

function writePrefs(patch) {
  writeJson(prefsFile(), { ...readPrefs(), ...patch });
}

// ─── Window helpers ────────────────────────────────────────────────────────

function liveWindow() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

function showMainWindow() {
  const win = liveWindow() || createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  updateTrayMenu();
  return win;
}

function toggleMainWindow() {
  const win = liveWindow();
  if (win && win.isVisible() && !win.isMinimized()) {
    win.hide();
    updateTrayMenu();
  } else {
    showMainWindow();
  }
}

/** Load a platform URL in the main window (validated by the caller). */
function openPlatformUrl(url) {
  if (!policy.isPlatformUrl(url, WEB_ORIGIN)) return;
  const win = showMainWindow();
  void win.loadURL(url).catch(() => {});
}

function openPlatformPath(rawPath) {
  const url = policy.platformUrlForPath(rawPath, WEB_ORIGIN);
  if (url) openPlatformUrl(url);
  else console.warn("[nav] refused path:", String(rawPath).slice(0, 200));
}

function openExternalSafe(url) {
  if (policy.isSafeExternalUrl(url)) void shell.openExternal(url).catch(() => {});
}

function isOnOfflinePage(win) {
  return Boolean(win && win.webContents.getURL().startsWith(OFFLINE_URL));
}

function showOfflinePage() {
  const win = liveWindow();
  if (!win || isOnOfflinePage(win)) return;
  void win.loadURL(OFFLINE_URL).catch(() => {});
}

function reloadMain(ignoreCache) {
  const win = liveWindow();
  if (!win) return;
  if (isOnOfflinePage(win)) {
    void retryOnline();
  } else if (ignoreCache) {
    win.webContents.reloadIgnoringCache();
  } else {
    win.webContents.reload();
  }
}

function goBack() {
  const win = liveWindow();
  if (win && win.webContents.navigationHistory.canGoBack()) win.webContents.navigationHistory.goBack();
}

function goForward() {
  const win = liveWindow();
  if (win && win.webContents.navigationHistory.canGoForward()) win.webContents.navigationHistory.goForward();
}

// ─── Online probe and offline page ─────────────────────────────────────────

async function probeOnline() {
  if (!net.isOnline()) return false;
  try {
    const res = await net.fetch(`${WEB_ORIGIN}/manifest.webmanifest`, {
      method: "HEAD",
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(8000),
    });
    return res.status < 500;
  } catch {
    return false;
  }
}

async function retryOnline() {
  const ok = await probeOnline();
  const win = liveWindow();
  if (ok && win) {
    const target = lastPlatformUrl && policy.isPlatformUrl(lastPlatformUrl, WEB_ORIGIN) ? lastPlatformUrl : `${WEB_ORIGIN}/`;
    void win.loadURL(target).catch(() => {});
  }
  return ok;
}

// ─── Session cookie and offline snapshot ───────────────────────────────────

async function readSessionToken() {
  try {
    const cookies = await session.defaultSession.cookies.get({ url: `${WEB_ORIGIN}/`, name: SESSION_COOKIE });
    const value = cookies[0] && cookies[0].value;
    return typeof value === "string" && value ? value : null;
  } catch {
    return null;
  }
}

/** Hash of the user id so the snapshot file never holds the raw id. */
function ownerIdFromToken(token) {
  const payload = policy.decodeJwtPayload(token);
  const userId = payload && typeof payload.userId === "string" ? payload.userId : null;
  return userId ? crypto.createHash("sha256").update(userId).digest("hex").slice(0, 32) : null;
}

function readSnapshot() {
  return readJson(snapshotFile());
}

function broadcastSnapshot(snapshot) {
  const win = liveWindow();
  if (win && isOnOfflinePage(win)) win.webContents.send("cf:snapshot-updated", snapshot);
}

function clearSnapshot() {
  try {
    if (fs.existsSync(snapshotFile())) fs.unlinkSync(snapshotFile());
  } catch {
    // ignore
  }
  broadcastSnapshot(null);
}

async function syncSnapshot() {
  const token = await readSessionToken();
  if (!token) return;
  const payload = policy.decodeJwtPayload(token);
  if (!payload || (typeof payload.exp === "number" && payload.exp * 1000 <= Date.now())) return;
  try {
    // The platform middleware accepts the session JWT as a Bearer token on /api/*.
    const res = await net.fetch(`${WEB_ORIGIN}/api/client-state`, {
      headers: { accept: "application/json", authorization: `Bearer ${token}` },
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return;
    const body = await res.json().catch(() => null);
    if (!body || body.success === false) return;
    const snap = sanitizeClientState(body);
    if (!snap) return;
    snap.ownerId = ownerIdFromToken(token);
    writeJson(snapshotFile(), snap);
    broadcastSnapshot(snap);
  } catch {
    // Offline or server error: keep the previous snapshot.
  }
}

function scheduleSnapshotSoon() {
  if (snapshotSoonTimer) clearTimeout(snapshotSoonTimer);
  snapshotSoonTimer = setTimeout(() => void syncSnapshot(), 5000);
}

function watchSessionCookie() {
  session.defaultSession.cookies.on("changed", (_event, cookie, cause, removed) => {
    if (!cookie || cookie.name !== SESSION_COOKIE) return;
    if (String(cookie.domain || "").replace(/^\./, "") !== WEB_HOST) return;
    if (removed) {
      // Sign-out (Max-Age=0 -> expired-overwrite) or an explicit delete: drop the saved data.
      if (cause === "explicit" || cause === "expired-overwrite") clearSnapshot();
      return;
    }
    // New or re-issued session. A different user must not see the previous user's snapshot.
    const snap = readSnapshot();
    const owner = ownerIdFromToken(cookie.value);
    if (snap && snap.ownerId && owner && snap.ownerId !== owner) clearSnapshot();
    scheduleSnapshotSoon();
  });
}

// ─── Google sign-in through the system browser ─────────────────────────────

function startGoogleSignIn() {
  googleSignInStartedAt = Date.now();
  // The web calls window.open and then falls back to a redirect; open the browser once.
  if (Date.now() - lastGoogleOpenAt < 3000) return;
  lastGoogleOpenAt = Date.now();
  void shell.openExternal(`${WEB_ORIGIN}/api/auth/google?mode=desktop`).catch(() => {});
  if (Notification.isSupported()) {
    new Notification({
      title: "Continue in your browser",
      body: "Choose your Google account in the browser. CampusFleet signs you in when you're done.",
      silent: true,
    }).show();
  }
}

async function finishGoogleSignIn(code) {
  // Only accept a callback for a sign-in this app started, so a crafted link
  // cannot sign this computer into someone else's account.
  const started = googleSignInStartedAt;
  googleSignInStartedAt = 0;
  if (!started || Date.now() - started > GOOGLE_SIGNIN_WINDOW_MS) {
    console.warn("[auth] ignored Google callback that this app did not start");
    showMainWindow();
    return;
  }
  const win = showMainWindow();
  try {
    const res = await net.fetch(`${WEB_ORIGIN}/api/mobile/auth/google/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ code, deviceLabel: deviceLabel() }),
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    const token = data && typeof data.accessToken === "string" ? data.accessToken : "";
    if (!res.ok || !data.success || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
      showSignInError(typeof data.error === "string" ? data.error : "Could not finish Google sign-in.");
      return;
    }

    // The exchange returns a session JWT signed exactly like the web cookie
    // (same key, issuer and audience), so it becomes the window's session cookie.
    const payload = policy.decodeJwtPayload(token);
    const expiresIn = Number(data.expiresIn) > 0 ? Number(data.expiresIn) : 24 * 3600;
    const exp = payload && typeof payload.exp === "number" ? payload.exp : Math.floor(Date.now() / 1000) + expiresIn;
    await session.defaultSession.cookies.set({
      url: `${WEB_ORIGIN}/`,
      name: SESSION_COOKIE,
      value: token,
      path: "/",
      secure: WEB_ORIGIN.startsWith("https:"),
      httpOnly: true,
      sameSite: "lax",
      expirationDate: exp,
    });
    await session.defaultSession.cookies.flushStore();

    // The exchange also mints a 30-day refresh token for phone apps. The window
    // uses the web cookie like any browser, so revoke it instead of storing it.
    if (typeof data.refreshToken === "string" && data.refreshToken) {
      void net
        .fetch(`${WEB_ORIGIN}/api/mobile/auth/logout`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ refreshToken: data.refreshToken }),
          credentials: "omit",
          signal: AbortSignal.timeout(10_000),
        })
        .catch(() => {});
    }

    // "/" is the login page; it sees the session and replaces itself with the role's home.
    void win.loadURL(`${WEB_ORIGIN}/`).catch(() => {});
  } catch {
    showSignInError("Could not reach CampusFleet to finish Google sign-in. Check your connection and try again.");
  }
}

function showSignInError(message) {
  /** @type {Electron.MessageBoxOptions} */
  const options = {
    type: "error",
    title: "Google sign-in",
    message: "Google sign-in did not finish.",
    detail: String(message).slice(0, 300),
  };
  const win = liveWindow();
  void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
}

function deviceLabel() {
  const plat = isMac ? "macOS" : isWindows ? "Windows" : "Linux";
  return `${plat} Desktop (${process.arch})`;
}

// ─── Deep links ────────────────────────────────────────────────────────────

function handleDeepLink(raw) {
  if (!app.isReady()) {
    if (pendingDeepLinks.length < 5) pendingDeepLinks.push(raw);
    return;
  }
  if (!liveWindow()) createWindow();
  const link = policy.parseDeepLink(raw);
  if (!link) {
    console.warn("[deeplink] ignored:", String(raw).slice(0, 200));
    showMainWindow();
    return;
  }
  if (link.kind === "auth") {
    void finishGoogleSignIn(link.code);
  } else if (link.kind === "auth-error") {
    const wasPending = googleSignInStartedAt && Date.now() - googleSignInStartedAt < GOOGLE_SIGNIN_WINDOW_MS;
    googleSignInStartedAt = 0;
    if (wasPending) openPlatformUrl(`${WEB_ORIGIN}/login?error=${encodeURIComponent(String(link.error))}`);
    else showMainWindow();
  } else if (link.kind === "open") {
    openPlatformPath(link.path);
  }
}

function flushDeepLinks() {
  while (pendingDeepLinks.length) handleDeepLink(pendingDeepLinks.shift());
}

// ─── Guards applied to every webContents ───────────────────────────────────

function isGoogleOAuthUrl(url) {
  if (!policy.isGoogleAccountsUrl(url)) return false;
  try {
    return /\/o\/oauth2\//.test(new URL(url).pathname) || new URL(url).pathname.startsWith("/signin");
  } catch {
    return false;
  }
}

/** Shared rule for will-navigate / will-redirect on main frames. Returns true when blocked. */
function blockNavigation(event, url) {
  if (policy.isGoogleSignInStart(url, WEB_ORIGIN)) {
    event.preventDefault();
    startGoogleSignIn();
    return true;
  }
  if (policy.isPlatformUrl(url, WEB_ORIGIN) || policy.isPlatformBlobUrl(url, WEB_ORIGIN)) return false;
  event.preventDefault();
  if (isGoogleOAuthUrl(url)) startGoogleSignIn();
  else openExternalSafe(url);
  return true;
}

function secureWebPreferences() {
  return {
    preload: path.join(__dirname, "preload.js"),
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    navigateOnDragDrop: false,
    safeDialogs: true,
    spellcheck: true,
    additionalArguments: [`--cf-web-origin=${WEB_ORIGIN}`, `--cf-version=${app.getVersion()}`],
  };
}

function attachGuards(contents) {
  contents.on("will-attach-webview", (event) => event.preventDefault());

  contents.on("will-navigate", (event, url) => {
    blockNavigation(event, event.url || url);
  });

  contents.on("will-redirect", (event, url, _inPlace, isMainFrame) => {
    const mainFrame = typeof event.isMainFrame === "boolean" ? event.isMainFrame : isMainFrame;
    if (mainFrame) blockNavigation(event, event.url || url);
  });

  contents.setWindowOpenHandler(({ url }) => {
    if (policy.isGoogleSignInStart(url, WEB_ORIGIN)) {
      startGoogleSignIn();
      return { action: "deny" };
    }
    // Same-origin pop-ups (target=_blank pages, exported files) need the session cookie,
    // so they open as child windows with the same locked-down settings.
    if (policy.isPlatformUrl(url, WEB_ORIGIN) || policy.isPlatformBlobUrl(url, WEB_ORIGIN)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 1100,
          height: 800,
          autoHideMenuBar: true,
          icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
          webPreferences: secureWebPreferences(),
        },
      };
    }
    if (isGoogleOAuthUrl(url)) startGoogleSignIn();
    else openExternalSafe(url);
    return { action: "deny" };
  });

  contents.on("context-menu", (_event, params) => showContextMenu(contents, params));
}

function showContextMenu(contents, params) {
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const items = [];
  if (Array.isArray(params.dictionarySuggestions) && params.misspelledWord) {
    for (const word of params.dictionarySuggestions.slice(0, 5)) {
      items.push({ label: word, click: () => contents.replaceMisspelling(word) });
    }
    if (items.length) items.push({ type: "separator" });
  }
  if (params.linkURL && policy.isSafeExternalUrl(params.linkURL)) {
    items.push({ label: "Open link in browser", click: () => openExternalSafe(params.linkURL) });
    items.push({ label: "Copy link address", click: () => clipboard.writeText(params.linkURL) });
    items.push({ type: "separator" });
  }
  const f = params.editFlags || {};
  if (params.isEditable) {
    items.push({ role: "undo", enabled: f.canUndo }, { role: "redo", enabled: f.canRedo }, { type: "separator" });
    items.push({ role: "cut", enabled: f.canCut });
  }
  if (params.isEditable || params.selectionText) items.push({ role: "copy", enabled: f.canCopy });
  if (params.isEditable) items.push({ role: "paste", enabled: f.canPaste });
  items.push({ role: "selectAll" });
  if (!app.isPackaged) {
    items.push({ type: "separator" }, { label: "Inspect element", click: () => contents.inspectElement(params.x, params.y) });
  }
  Menu.buildFromTemplate(items).popup();
}

// ─── Web Serial picker (door display setup, see lib/serial-policy.js) ─────

function isOnSerialPage(contents) {
  return Boolean(contents && !contents.isDestroyed() && isSerialPageUrl(contents.getURL(), WEB_ORIGIN));
}

/**
 * Native picker for navigator.serial.requestPort(). Resolves to the portId the user
 * clicked, or "" (cancel). Only ESP32 USB-serial chips are listed, and there is no
 * default port: Enter and Esc both cancel.
 * @param {Electron.SerialPort[]} portList
 * @param {Electron.WebContents} contents
 */
async function pickSerialPort(portList, contents) {
  if (!isOnSerialPage(contents)) return "";
  const ports = (Array.isArray(portList) ? portList : []).filter(
    (port) => port && typeof port.portId === "string" && port.portId !== "" && isAllowedSerialDevice(port)
  );
  const owner = BrowserWindow.fromWebContents(contents);
  const parent = owner && !owner.isDestroyed() ? owner : null;
  /** @param {Electron.MessageBoxOptions} options */
  const show = (options) => (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));

  if (ports.length === 0) {
    await show({
      type: "info",
      title: "Door display setup",
      message: "No ESP32 board found",
      detail: "Connect the board with a USB data cable and try again. Charge-only cables do not work.",
      buttons: ["OK"],
    });
    return "";
  }

  const cancelId = ports.length;
  const { response } = await show({
    type: "question",
    title: "Door display setup",
    message: "Choose the ESP32 board",
    detail: "Click the board this page may use. Only ESP32 USB-serial chips are listed.",
    // "&&" shows a literal "&" on every platform once access keys are normalized.
    buttons: [...ports.map((port) => portLabel(port).replace(/&/g, "&&")), "Cancel"],
    normalizeAccessKeys: true,
    defaultId: cancelId,
    cancelId,
  });
  const port = response >= 0 && response < cancelId ? ports[response] : null;
  // The page may have navigated away while the picker was open.
  if (!port || !isOnSerialPage(contents)) return "";
  const key = serialDeviceKey(port);
  if (key) grantedSerialKeys.add(key);
  return port.portId;
}

function configureSession() {
  const ses = session.defaultSession;

  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const decision = decidePermissionRequest(permission, details || {}, WEB_ORIGIN);
    if (decision === "allow") return callback(true);
    if (decision === "camera") {
      if (isMac && systemPreferences.getMediaAccessStatus("camera") !== "granted") {
        systemPreferences
          .askForMediaAccess("camera")
          .then((granted) => callback(Boolean(granted)))
          .catch(() => callback(false));
        return;
      }
      return callback(true);
    }
    return callback(false);
  });

  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) =>
    decidePermissionCheck(permission, requestingOrigin, details || {}, WEB_ORIGIN, wc && !wc.isDestroyed() ? wc.getURL() : "")
  );

  // Device access: only ESP32 USB-serial ports the user clicked in the picker below, for the
  // platform origin. No WebUSB or WebHID device is ever allowed. Web Bluetooth stays off
  // because there is no select-bluetooth-device handler (Electron then cancels every request).
  ses.setDevicePermissionHandler((details) => decideDevicePermission(details, WEB_ORIGIN, grantedSerialKeys));

  // navigator.serial.requestPort() on the door display page. Electron would otherwise cancel
  // the request; we show a native picker and never choose a port without the user's click.
  ses.on("select-serial-port", (event, portList, webContents, callback) => {
    event.preventDefault();
    pickSerialPort(portList, webContents).then(
      (portId) => callback(portId),
      () => callback("")
    );
  });

  // port.forget() from the page: drop the grant so the device check refuses the port again.
  ses.on("serial-port-revoked", (_event, details) => {
    const key = serialDeviceKey(details && details.port);
    if (key) grantedSerialKeys.delete(key);
  });

  // Backstop: Google's account pages never load in any frame of the app.
  ses.webRequest.onBeforeRequest(
    { urls: ["*://accounts.google.com/*", "*://*.accounts.google.com/*"] },
    (_details, callback) => callback({ cancel: true })
  );
}

// ─── Local pages (cf-shell://local/...) ────────────────────────────────────

function registerLocalProtocol() {
  protocol.handle(LOCAL_SCHEME, async (request) => {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    const entry = url.host === LOCAL_HOST ? LOCAL_FILES[url.pathname] : null;
    if (!entry || request.method !== "GET") return new Response("Not found", { status: 404 });
    try {
      const body = await fs.promises.readFile(path.join(__dirname, entry.file));
      return new Response(body, {
        status: 200,
        headers: {
          "content-type": entry.type,
          "content-security-policy": LOCAL_CSP,
          "x-content-type-options": "nosniff",
          "cache-control": "no-store",
        },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

// ─── IPC (offline page and the platform bridge) ────────────────────────────

function senderUrl(event) {
  const frame = event.senderFrame;
  return frame && typeof frame.url === "string" ? frame.url : "";
}

function fromOfflinePage(event) {
  const win = liveWindow();
  const frame = event.senderFrame;
  return Boolean(win && event.sender === win.webContents && frame && !frame.parent && senderUrl(event).startsWith(OFFLINE_URL));
}

function fromPlatformPage(event) {
  const frame = event.senderFrame;
  return Boolean(frame && !frame.parent && policy.isPlatformUrl(senderUrl(event), WEB_ORIGIN));
}

function registerIpc() {
  ipcMain.handle("cf:get-snapshot", (event) => (fromOfflinePage(event) ? readSnapshot() : null));
  ipcMain.handle("cf:clear-snapshot", (event) => {
    if (!fromOfflinePage(event)) return false;
    clearSnapshot();
    return true;
  });
  ipcMain.handle("cf:retry-online", async (event) => (fromOfflinePage(event) ? retryOnline() : false));

  // Clicking a web notification brings the window forward (see preload.js).
  let lastFocus = 0;
  ipcMain.on("cf:focus-window", (event) => {
    if (!fromPlatformPage(event)) return;
    if (Date.now() - lastFocus < 1000) return;
    lastFocus = Date.now();
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      updateTrayMenu();
    }
  });
}

// ─── Main window ───────────────────────────────────────────────────────────

function createWindow() {
  const prefs = readPrefs();
  const bounds = restoreBounds(prefs.window, screen.getAllDisplays().map((d) => d.workArea));

  const win = new BrowserWindow({
    ...bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: "CampusFleet",
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
    autoHideMenuBar: true,
    webPreferences: {
      ...secureWebPreferences(),
      // Keep chat polling and notifications timely while hidden in the tray.
      backgroundThrottling: false,
    },
  });
  mainWindow = win;

  if (prefs.window && prefs.window.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());
  // A failed first load may never paint; show the window anyway.
  setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible() && !quitting) win.show();
  }, 5000);

  /** @type {NodeJS.Timeout | null} */
  let saveTimer = null;
  const saveState = () => {
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    const state = serializeState(win.getNormalBounds(), win.isMaximized());
    if (state) writePrefs({ window: state });
  };
  const saveSoon = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveState, 500);
  };
  win.on("resize", saveSoon);
  win.on("move", saveSoon);
  win.on("maximize", saveSoon);
  win.on("unmaximize", saveSoon);

  win.on("close", (event) => {
    saveState();
    // macOS: closing hides (Dock reopens). Windows: hide to the tray. Linux: quit,
    // because many desktops do not show tray icons and the app would be unreachable.
    if (!quitting && (isMac || (isWindows && tray))) {
      event.preventDefault();
      win.hide();
      updateTrayMenu();
      if (isWindows && !readPrefs().trayHintShown && Notification.isSupported()) {
        writePrefs({ trayHintShown: true });
        new Notification({ title: "CampusFleet is still running", body: "Open it again from the tray icon. Use Quit in the tray menu to close it." }).show();
      }
    }
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.on("show", updateTrayMenu);
  win.on("hide", updateTrayMenu);

  const wc = win.webContents;
  wc.on("did-navigate", (_e, url) => {
    if (policy.isPlatformUrl(url, WEB_ORIGIN)) lastPlatformUrl = url;
  });
  wc.on("did-navigate-in-page", (_e, url, isMainFrame) => {
    if (isMainFrame && policy.isPlatformUrl(url, WEB_ORIGIN)) lastPlatformUrl = url;
  });
  wc.on("did-fail-load", (_e, code, _desc, validatedURL, isMainFrame) => {
    if (!isMainFrame || !OFFLINE_ERRORS.has(code)) return;
    if (!policy.isPlatformUrl(validatedURL, WEB_ORIGIN)) return;
    lastPlatformUrl = validatedURL;
    showOfflinePage();
  });

  void win.loadURL(`${WEB_ORIGIN}/`).catch(() => {});
  return win;
}

// ─── Menu and tray ─────────────────────────────────────────────────────────

const portalHome = () => openPlatformUrl(`${WEB_ORIGIN}/`);
const openChat = () => openPlatformUrl(`${WEB_ORIGIN}/chat`);

function buildMenu() {
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const macAppMenu = isMac
    ? [
        {
          label: app.name,
          submenu: [
            { role: "about" },
            { label: "Check for Updates…", click: () => checkForUpdates(true) },
            { type: "separator" },
            { role: "services" },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "unhide" },
            { type: "separator" },
            { role: "quit" },
          ],
        },
      ]
    : [];
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const fileItems = isMac
    ? [{ role: "close" }]
    : [{ label: "Check for Updates…", click: () => checkForUpdates(true) }, { type: "separator" }, { role: "quit" }];
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const devItems = app.isPackaged ? [] : [{ type: "separator" }, { role: "toggleDevTools" }];
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const helpUpdateItems = isMac ? [] : [{ label: "Check for Updates…", click: () => checkForUpdates(true) }];

  /** @type {Electron.MenuItemConstructorOptions[]} */
  const template = [
    ...macAppMenu,
    { label: "File", submenu: fileItems },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Reload", accelerator: "CmdOrCtrl+R", click: () => reloadMain(false) },
        { label: "Force Reload", accelerator: "Shift+CmdOrCtrl+R", click: () => reloadMain(true) },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomIn", accelerator: "CmdOrCtrl+=", visible: false, acceleratorWorksWhenHidden: true },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...devItems,
      ],
    },
    {
      label: "Go",
      submenu: [
        { label: "Back", accelerator: isMac ? "Cmd+[" : "Alt+Left", click: goBack },
        { label: "Forward", accelerator: isMac ? "Cmd+]" : "Alt+Right", click: goForward },
        { type: "separator" },
        { label: "Portal Home", accelerator: "CmdOrCtrl+Shift+H", click: portalHome },
        { label: "Chat", accelerator: "CmdOrCtrl+Shift+C", click: openChat },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        {
          label: "Open This Page in Browser",
          click: () => {
            const win = liveWindow();
            const url = win && win.webContents.getURL();
            openExternalSafe(policy.isPlatformUrl(url, WEB_ORIGIN) ? url : `${WEB_ORIGIN}/`);
          },
        },
        ...helpUpdateItems,
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function updateTrayMenu() {
  if (!tray) return;
  const win = liveWindow();
  const visible = Boolean(win && win.isVisible() && !win.isMinimized());
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const items = [
      { label: visible ? "Hide CampusFleet" : "Show CampusFleet", click: toggleMainWindow },
      { type: "separator" },
      { label: "Portal Home", click: portalHome },
      { label: "Chat", click: openChat },
      { type: "separator" },
      { label: "Check for Updates…", click: () => checkForUpdates(true) },
      { label: "Quit CampusFleet", click: () => app.quit() },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

function createTray() {
  try {
    if (!fs.existsSync(ICON_PATH)) return;
    const size = isMac ? 18 : 16;
    // macOS: black template image (the menu bar tints it; @2x is picked up automatically). Others: colour mark.
    const trayFile = path.join(__dirname, "assets", isMac ? "trayTemplate.png" : "tray.png");
    const trayImage = fs.existsSync(trayFile)
      ? nativeImage.createFromPath(trayFile)
      : nativeImage.createFromPath(ICON_PATH).resize({ width: size, height: size });
    if (isMac && fs.existsSync(trayFile)) trayImage.setTemplateImage(true);
    tray = new Tray(isMac ? trayImage : trayImage.resize({ width: size, height: size }));
    tray.setToolTip("CampusFleet");
    // macOS shows the menu on click; Windows/Linux toggle the window on click.
    if (!isMac) tray.on("click", toggleMainWindow);
    updateTrayMenu();
  } catch {
    tray = null;
  }
}

// ─── Auto-update (electron-updater, GitHub releases) ───────────────────────

function setupUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("update-not-available", () => {
    if (!manualUpdateCheck) return;
    manualUpdateCheck = false;
    void dialog.showMessageBox({ type: "info", title: "Updates", message: `CampusFleet ${app.getVersion()} is up to date.` });
  });
  autoUpdater.on("update-available", () => {
    if (!manualUpdateCheck) return;
    manualUpdateCheck = false;
    void dialog.showMessageBox({ type: "info", title: "Updates", message: "An update is downloading. You'll be asked to restart when it's ready." });
  });
  autoUpdater.on("error", (err) => {
    console.warn("[updater]", err && err.message);
    if (!manualUpdateCheck) return;
    manualUpdateCheck = false;
    void dialog.showMessageBox({ type: "error", title: "Update check failed", message: String((err && err.message) || err).slice(0, 300) });
  });
  autoUpdater.on("update-downloaded", async (info) => {
    const { response } = await dialog.showMessageBox({
      type: "info",
      buttons: ["Restart now", "Later"],
      defaultId: 0,
      cancelId: 1,
      title: "Update ready",
      message: `CampusFleet ${info && info.version ? info.version : ""} is ready to install.`,
      detail: "Restart now, or it installs the next time you quit.",
    });
    if (response === 0) {
      quitting = true;
      autoUpdater.quitAndInstall();
    }
  });
  checkForUpdates(false);
  updateTimer = setInterval(() => checkForUpdates(false), UPDATE_INTERVAL_MS);
}

function checkForUpdates(manual) {
  if (!app.isPackaged) {
    if (manual) void dialog.showMessageBox({ type: "info", title: "Updates", message: "Update checks run in installed releases only." });
    return;
  }
  manualUpdateCheck = Boolean(manual);
  autoUpdater.checkForUpdates().catch(() => {
    // Reported through the "error" event.
  });
}

// ─── App lifecycle ─────────────────────────────────────────────────────────

if (WEB_ORIGIN) {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
  } else {
    app.enableSandbox();
    protocol.registerSchemesAsPrivileged([
      { scheme: LOCAL_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false } },
    ]);

    if (process.defaultApp && process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(DESKTOP_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
    } else {
      app.setAsDefaultProtocolClient(DESKTOP_SCHEME);
    }

    // macOS delivers links here, possibly before "ready".
    app.on("open-url", (event, url) => {
      event.preventDefault();
      handleDeepLink(url);
    });

    // Windows/Linux deliver links as argv of a second launch.
    app.on("second-instance", (_event, argv) => {
      const link = policy.findDeepLinkArg(argv);
      if (link) handleDeepLink(link);
      else showMainWindow();
    });

    app.on("web-contents-created", (_event, contents) => attachGuards(contents));

    app.whenReady().then(() => {
      configureSession();
      registerLocalProtocol();
      registerIpc();
      watchSessionCookie();
      buildMenu();
      createTray();
      createWindow();

      const startupLink = policy.findDeepLinkArg(process.argv);
      if (startupLink) pendingDeepLinks.push(startupLink);
      flushDeepLinks();

      void syncSnapshot();
      snapshotTimer = setInterval(() => void syncSnapshot(), SNAPSHOT_INTERVAL_MS);
      setupUpdater();

      app.on("activate", () => showMainWindow());
    });

    app.on("before-quit", () => {
      quitting = true;
      if (snapshotTimer) clearInterval(snapshotTimer);
      if (snapshotSoonTimer) clearTimeout(snapshotSoonTimer);
      if (updateTimer) clearInterval(updateTimer);
    });

    app.on("window-all-closed", () => {
      if (!isMac) app.quit();
    });
  }
}
