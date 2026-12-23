/**
 * Minimal preload (sandboxed, context-isolated).
 *
 * Platform pages get `window.campusfleetDesktop` with version info and one call,
 * focusWindow(), used so that clicking a web notification brings the app forward.
 * The local offline page gets read access to the saved snapshot and a retry call.
 * Nothing else is exposed: no Node, no generic IPC, no file or token access.
 * The main process re-checks the sender of every IPC message.
 */
const { contextBridge, ipcRenderer } = require("electron");

function argValue(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => typeof a === "string" && a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : "";
}

const WEB_ORIGIN = argValue("cf-web-origin");
const VERSION = argValue("cf-version");
const OFFLINE_PAGE = "cf-shell://local/offline.html";

const isPlatformPage = Boolean(WEB_ORIGIN) && window.location.origin === WEB_ORIGIN;
const isOfflinePage = window.location.href.startsWith(OFFLINE_PAGE);

if (isPlatformPage) {
  contextBridge.exposeInMainWorld(
    "campusfleetDesktop",
    Object.freeze({
      isDesktop: true,
      version: VERSION,
      platform: process.platform,
      focusWindow: () => ipcRenderer.send("cf:focus-window"),
    })
  );

  // Electron shows web notifications natively but does nothing on click.
  // Subclass Notification in the page so a click also focuses the window.
  try {
    contextBridge.executeInMainWorld({
      func: () => {
        const Native = window.Notification;
        const bridge = /** @type {any} */ (window).campusfleetDesktop;
        if (typeof Native !== "function" || !bridge) return;
        class DesktopNotification extends Native {
          constructor(title, options) {
            super(title, options);
            this.addEventListener("click", () => {
              try {
                bridge.focusWindow();
              } catch {
                // ignore
              }
            });
          }
        }
        try {
          // Static members (permission, requestPermission) must still work.
          void DesktopNotification.permission;
        } catch {
          return;
        }
        Object.defineProperty(window, "Notification", { value: DesktopNotification, writable: true, configurable: true });
      },
    });
  } catch {
    // Older Electron without executeInMainWorld: notifications still show, click does nothing.
  }
} else if (isOfflinePage) {
  contextBridge.exposeInMainWorld(
    "campusfleetOffline",
    Object.freeze({
      getSnapshot: () => ipcRenderer.invoke("cf:get-snapshot"),
      clearSnapshot: () => ipcRenderer.invoke("cf:clear-snapshot"),
      retryOnline: () => ipcRenderer.invoke("cf:retry-online"),
      onSnapshotUpdated: (callback) => {
        if (typeof callback !== "function") return () => {};
        const handler = (_event, snapshot) => callback(snapshot);
        ipcRenderer.on("cf:snapshot-updated", handler);
        return () => ipcRenderer.removeListener("cf:snapshot-updated", handler);
      },
    })
  );
}
