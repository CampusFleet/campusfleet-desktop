/**
 * Pure permission policy for the web shell (no Electron imports).
 *
 * Only the platform origin may get anything. It gets:
 *  - notifications (chat and alerts via the web Notification API),
 *  - geolocation (chat location sharing, onboarding pin),
 *  - media, camera only (face capture, gate camera); microphone and screen capture are refused,
 *  - fullscreen (bus monitor video player) and clipboard-sanitized-write (copy buttons).
 *    These two are not device access; without them those buttons fail silently.
 *  - serial, only on the door display page (lib/serial-policy.js SERIAL_PAGE_PATHS) in a
 *    main frame, and then only for ESP32 USB-serial chips the user picks in the native picker.
 * Every other permission (clipboard read, MIDI, HID, USB, Bluetooth, display capture,
 * window management, pointer lock, openExternal, ...) is denied.
 */
const { isSerialPageUrl, isAllowedSerialDevice, serialDeviceKey } = require("./serial-policy");

const ALWAYS_ALLOWED = new Set(["notifications", "geolocation", "fullscreen", "clipboard-sanitized-write"]);

function originOf(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/** Only video. Empty, audio or mixed requests are refused. */
function isCameraOnly(mediaTypes) {
  return Array.isArray(mediaTypes) && mediaTypes.length > 0 && mediaTypes.every((t) => t === "video");
}

/** Web Serial: a platform main frame showing a serial page. */
function isSerialFrame(pageUrl, isMainFrame, webOrigin) {
  return isMainFrame === true && isSerialPageUrl(pageUrl, webOrigin);
}

/**
 * Decision for session.setPermissionRequestHandler.
 * Returns "allow", "deny", or "camera" (allow after the OS camera prompt on macOS).
 */
function decidePermissionRequest(permission, details, webOrigin) {
  const origin = originOf(details && details.requestingUrl);
  if (origin !== webOrigin) return "deny";
  if (ALWAYS_ALLOWED.has(permission)) return "allow";
  if (permission === "media") return isCameraOnly(details.mediaTypes) ? "camera" : "deny";
  // Electron 35 never asks for "serial" here (Web Serial uses the check below plus the
  // port picker). If a later version does, the same page rule applies.
  if (permission === "serial") return isSerialFrame(details.requestingUrl, details.isMainFrame, webOrigin) ? "allow" : "deny";
  return "deny";
}

/**
 * Decision for session.setPermissionCheckHandler (synchronous checks such as Notification.permission).
 * `contentsUrl` is the requesting webContents' URL; the serial rule uses it when Electron
 * does not send details.requestingUrl.
 */
function decidePermissionCheck(permission, requestingOrigin, details, webOrigin, contentsUrl) {
  const origin = originOf(requestingOrigin) || originOf(details && details.requestingUrl);
  if (origin !== webOrigin) return false;
  if (ALWAYS_ALLOWED.has(permission)) return true;
  if (permission === "media") return Boolean(details && details.mediaType === "video");
  if (permission === "serial") {
    // Checked before navigator.serial.requestPort() opens the picker.
    const requestingUrl = details && typeof details.requestingUrl === "string" ? details.requestingUrl : "";
    return isSerialFrame(requestingUrl || contentsUrl, details && details.isMainFrame, webOrigin);
  }
  return false;
}

/**
 * Decision for session.setDevicePermissionHandler (navigator.serial.getPorts(), port.open(),
 * connect events). Allowed only for deviceType "serial" on the platform origin, an ESP32
 * USB-serial chip, and a port the user clicked in the picker during this run
 * (`grantedSerialKeys` holds serialDeviceKey values). HID and USB devices are always refused.
 */
function decideDevicePermission(details, webOrigin, grantedSerialKeys) {
  if (!details || details.deviceType !== "serial") return false;
  if (originOf(details.origin) !== webOrigin) return false;
  if (!isAllowedSerialDevice(details.device)) return false;
  const key = serialDeviceKey(details.device);
  return Boolean(key && grantedSerialKeys && grantedSerialKeys.has(key));
}

module.exports = { decidePermissionRequest, decidePermissionCheck, decideDevicePermission, isCameraOnly };
