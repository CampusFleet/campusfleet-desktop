/**
 * Pure permission policy for the web shell (no Electron imports).
 *
 * Only the platform origin may get anything. It gets:
 *  - notifications (chat and alerts via the web Notification API),
 *  - geolocation (chat location sharing, onboarding pin),
 *  - media, camera only (face capture, gate camera); microphone and screen capture are refused,
 *  - fullscreen (bus monitor video player) and clipboard-sanitized-write (copy buttons).
 *    These two are not device access; without them those buttons fail silently.
 * Every other permission (clipboard read, MIDI, HID/serial/USB, display capture,
 * window management, pointer lock, openExternal, ...) is denied.
 */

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

/**
 * Decision for session.setPermissionRequestHandler.
 * Returns "allow", "deny", or "camera" (allow after the OS camera prompt on macOS).
 */
function decidePermissionRequest(permission, details, webOrigin) {
  const origin = originOf(details && details.requestingUrl);
  if (origin !== webOrigin) return "deny";
  if (ALWAYS_ALLOWED.has(permission)) return "allow";
  if (permission === "media") return isCameraOnly(details.mediaTypes) ? "camera" : "deny";
  return "deny";
}

/** Decision for session.setPermissionCheckHandler (synchronous checks such as Notification.permission). */
function decidePermissionCheck(permission, requestingOrigin, details, webOrigin) {
  const origin = originOf(requestingOrigin) || originOf(details && details.requestingUrl);
  if (origin !== webOrigin) return false;
  if (ALWAYS_ALLOWED.has(permission)) return true;
  if (permission === "media") return Boolean(details && details.mediaType === "video");
  return false;
}

module.exports = { decidePermissionRequest, decidePermissionCheck, isCameraOnly };
