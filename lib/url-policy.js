/**
 * Pure URL rules for the web shell. No Electron imports, so `node --test` can cover them.
 *
 * Everything that decides "may this URL load inside the app?" lives here, so the
 * navigation guards, the window.open handler, deep links and the tray all agree.
 */

const DESKTOP_SCHEME = "campusfleet-desktop";
const DEFAULT_WEB_URL = "https://campusfleet.vercel.app";

// Schemes we hand to the operating system. Anything else (file:, javascript:,
// smb:, ms-*: handlers and other custom schemes) is dropped.
const EXTERNAL_SCHEMES = new Set(["https:", "http:", "mailto:", "tel:"]);

const MAX_PATH_LENGTH = 2048;

/**
 * Resolve the platform origin from CAMPUSFLEET_WEB_URL.
 * https is required; plain http is accepted only for localhost development.
 * Returns the origin string (no trailing slash) or throws.
 */
function resolveWebOrigin(raw) {
  const value = typeof raw === "string" && raw.trim() ? raw.trim() : DEFAULT_WEB_URL;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`CAMPUSFLEET_WEB_URL is not a valid URL: ${value}`);
  }
  const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) {
    throw new Error("CAMPUSFLEET_WEB_URL must use https (http is allowed for localhost only).");
  }
  if (url.username || url.password) {
    throw new Error("CAMPUSFLEET_WEB_URL must not contain credentials.");
  }
  return url.origin;
}

function parseUrl(raw) {
  if (typeof raw !== "string" || raw.length > 8192) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** True when `raw` is on exactly the platform origin (scheme + host + port). */
function isPlatformUrl(raw, webOrigin) {
  const url = parseUrl(raw);
  return Boolean(url && url.origin === webOrigin);
}

/** blob: URLs created by the platform page itself (CSV exports, snapshots). */
function isPlatformBlobUrl(raw, webOrigin) {
  if (typeof raw !== "string" || !raw.startsWith("blob:")) return false;
  return isPlatformUrl(raw.slice("blob:".length), webOrigin);
}

/**
 * The platform's "Sign in with Google" entry point (GET /api/auth/google, any mode).
 * Inside the app we never follow it; the shell restarts it in the system browser
 * with ?mode=desktop instead.
 */
function isGoogleSignInStart(raw, webOrigin) {
  const url = parseUrl(raw);
  return Boolean(url && url.origin === webOrigin && url.pathname.replace(/\/+$/, "") === "/api/auth/google");
}

/** Google's account pages must never render inside the app (Google blocks embedded sign-in). */
function isGoogleAccountsUrl(raw) {
  const url = parseUrl(raw);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  return host === "accounts.google.com" || host.endsWith(".accounts.google.com");
}

/** May this URL be handed to shell.openExternal? */
function isSafeExternalUrl(raw) {
  const url = parseUrl(raw);
  if (!url || !EXTERNAL_SCHEMES.has(url.protocol)) return false;
  if ((url.protocol === "https:" || url.protocol === "http:") && !url.hostname) return false;
  return true;
}

/**
 * Validate a platform path from a deep link or menu item.
 * Accepts only a same-site relative path ("/portal/x?y=1#z"), never a scheme,
 * protocol-relative URL, backslash trick, control character or API route.
 * Returns the absolute platform URL, or null.
 */
function platformUrlForPath(rawPath, webOrigin) {
  if (typeof rawPath !== "string") return null;
  const path = rawPath.trim();
  if (!path || path.length > MAX_PATH_LENGTH) return null;
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  if (path.includes("\\")) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) return null;
  let url;
  try {
    url = new URL(path, webOrigin);
  } catch {
    return null;
  }
  if (url.origin !== webOrigin) return null;
  // GET on an API route from a link could trigger side effects; pages only.
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return null;
  return url.toString();
}

/**
 * Parse a campusfleet-desktop:// link.
 *   campusfleet-desktop://auth/callback?code=...   -> { kind: "auth", code } | { kind: "auth-error", error }
 *   campusfleet-desktop://open?path=/portal/...    -> { kind: "open", path }
 * Anything else -> null.
 */
function parseDeepLink(raw) {
  if (typeof raw !== "string" || raw.length > 4096) return null;
  if (!raw.toLowerCase().startsWith(`${DESKTOP_SCHEME}://`)) return null;
  const url = parseUrl(raw);
  if (!url || url.protocol !== `${DESKTOP_SCHEME}:`) return null;
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname.replace(/\/+$/, "");

  if (host === "auth" && pathname === "/callback") {
    const error = url.searchParams.get("error");
    if (error) {
      // Server error codes are snake_case words (e.g. csrf_state_mismatch).
      return { kind: "auth-error", error: /^[a-z0-9_]{1,64}$/.test(error) ? error : "oauth_failed" };
    }
    const code = url.searchParams.get("code") || "";
    // Server mints 32 random bytes as base64url (43 chars); exchange accepts 32-128.
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(code)) return null;
    return { kind: "auth", code };
  }

  if (host === "open" && pathname === "") {
    const path = url.searchParams.get("path");
    if (typeof path !== "string") return null;
    return { kind: "open", path };
  }

  return null;
}

/** Find the first campusfleet-desktop:// argument in a process argv list (Windows/Linux). */
function findDeepLinkArg(argv) {
  if (!Array.isArray(argv)) return null;
  const hit = argv.find((arg) => typeof arg === "string" && arg.toLowerCase().startsWith(`${DESKTOP_SCHEME}://`));
  return hit || null;
}

/**
 * Read the payload of a JWT without verifying it. Used only for local
 * bookkeeping (cookie expiry, which user owns the offline snapshot), never to
 * make an access decision: the server verifies every request.
 */
function decodeJwtPayload(token) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(json);
    return payload && typeof payload === "object" ? payload : null;
  } catch {
    return null;
  }
}

module.exports = {
  DESKTOP_SCHEME,
  DEFAULT_WEB_URL,
  resolveWebOrigin,
  isPlatformUrl,
  isPlatformBlobUrl,
  isGoogleSignInStart,
  isGoogleAccountsUrl,
  isSafeExternalUrl,
  platformUrlForPath,
  parseDeepLink,
  findDeepLinkArg,
  decodeJwtPayload,
};
