// Unit tests for the pure main-process rules. Run with `npm test` (node --test, no extra deps).
const test = require("node:test");
const assert = require("node:assert/strict");
const policy = require("../lib/url-policy");
const { decidePermissionRequest, decidePermissionCheck } = require("../lib/permissions");
const { restoreBounds, serializeState } = require("../lib/window-state");
const { sanitizeClientState } = require("../lib/snapshot");

const WEB = "https://campusfleet.vercel.app";

test("resolveWebOrigin: default, https only, localhost http allowed", () => {
  assert.equal(policy.resolveWebOrigin(undefined), WEB);
  assert.equal(policy.resolveWebOrigin("https://campusfleet.vercel.app/"), WEB);
  assert.equal(policy.resolveWebOrigin("http://localhost:3000"), "http://localhost:3000");
  assert.throws(() => policy.resolveWebOrigin("http://campusfleet.vercel.app"));
  assert.throws(() => policy.resolveWebOrigin("file:///etc/passwd"));
  assert.throws(() => policy.resolveWebOrigin("https://user:pw@campusfleet.vercel.app"));
  assert.throws(() => policy.resolveWebOrigin("not a url"));
});

test("isPlatformUrl: exact origin only", () => {
  assert.ok(policy.isPlatformUrl(`${WEB}/portal`, WEB));
  assert.ok(!policy.isPlatformUrl("https://campusfleet.vercel.app.evil.com/", WEB));
  assert.ok(!policy.isPlatformUrl("http://campusfleet.vercel.app/", WEB));
  assert.ok(!policy.isPlatformUrl("https://other.vercel.app/", WEB));
  assert.ok(!policy.isPlatformUrl("javascript:alert(1)", WEB));
  assert.ok(!policy.isPlatformUrl(null, WEB));
  assert.ok(policy.isPlatformBlobUrl(`blob:${WEB}/123e4567`, WEB));
  assert.ok(!policy.isPlatformBlobUrl("blob:https://evil.com/1", WEB));
});

test("Google sign-in start and Google accounts detection", () => {
  assert.ok(policy.isGoogleSignInStart(`${WEB}/api/auth/google`, WEB));
  assert.ok(policy.isGoogleSignInStart(`${WEB}/api/auth/google?mode=popup`, WEB));
  assert.ok(!policy.isGoogleSignInStart(`${WEB}/api/auth/google/callback?code=x`, WEB));
  assert.ok(!policy.isGoogleSignInStart("https://evil.com/api/auth/google", WEB));
  assert.ok(policy.isGoogleAccountsUrl("https://accounts.google.com/o/oauth2/v2/auth?x=1"));
  assert.ok(!policy.isGoogleAccountsUrl("https://maps.googleapis.com/maps/api/js"));
  assert.ok(!policy.isGoogleAccountsUrl("https://accounts.google.com.evil.com/"));
});

test("isSafeExternalUrl: web, mail and phone only", () => {
  assert.ok(policy.isSafeExternalUrl("https://maps.google.com/?q=1,2"));
  assert.ok(policy.isSafeExternalUrl("mailto:help@example.com"));
  assert.ok(policy.isSafeExternalUrl("tel:+911234567890"));
  assert.ok(!policy.isSafeExternalUrl("file:///C:/Windows/System32/calc.exe"));
  assert.ok(!policy.isSafeExternalUrl("javascript:alert(1)"));
  assert.ok(!policy.isSafeExternalUrl("ms-msdt:/id PCWDiagnostic"));
  assert.ok(!policy.isSafeExternalUrl("smb://host/share"));
  assert.ok(!policy.isSafeExternalUrl("campusfleet-desktop://open?path=/x"));
});

test("platformUrlForPath: relative platform pages only", () => {
  assert.equal(policy.platformUrlForPath("/portal/ride", WEB), `${WEB}/portal/ride`);
  assert.equal(policy.platformUrlForPath("/chat?c=1#m", WEB), `${WEB}/chat?c=1#m`);
  for (const bad of [
    "https://evil.com/",
    "//evil.com/x",
    "/\\evil.com",
    "\\\\evil.com",
    "portal",
    "",
    "/api/auth/logout",
    "/api",
    "/portal\nx",
    "javascript:alert(1)",
    "/" + "a".repeat(3000),
    42,
  ]) {
    assert.equal(policy.platformUrlForPath(bad, WEB), null, `should refuse ${String(bad).slice(0, 40)}`);
  }
  // Dot segments are resolved by URL and stay on the origin.
  assert.equal(policy.platformUrlForPath("/portal/../admin", WEB), `${WEB}/admin`);
  assert.equal(policy.platformUrlForPath("/../api/x", WEB), null);
});

test("parseDeepLink", () => {
  const code = "A".repeat(43);
  assert.deepEqual(policy.parseDeepLink(`campusfleet-desktop://auth/callback?code=${code}`), { kind: "auth", code });
  assert.deepEqual(policy.parseDeepLink("campusfleet-desktop://auth/callback?error=csrf_state_mismatch"), {
    kind: "auth-error",
    error: "csrf_state_mismatch",
  });
  assert.deepEqual(policy.parseDeepLink("campusfleet-desktop://auth/callback?error=<script>"), {
    kind: "auth-error",
    error: "oauth_failed",
  });
  assert.equal(policy.parseDeepLink("campusfleet-desktop://auth/callback?code=short"), null);
  assert.equal(policy.parseDeepLink("campusfleet-desktop://auth/callback?code=" + "A".repeat(40) + "%2F%2F"), null);
  assert.deepEqual(policy.parseDeepLink("campusfleet-desktop://open?path=%2Fportal%2Fride"), { kind: "open", path: "/portal/ride" });
  assert.deepEqual(policy.parseDeepLink("campusfleet-desktop://open/?path=/chat"), { kind: "open", path: "/chat" });
  assert.equal(policy.parseDeepLink("campusfleet-desktop://open"), null);
  assert.equal(policy.parseDeepLink("campusfleet-desktop://other?path=/x"), null);
  assert.equal(policy.parseDeepLink("https://campusfleet.vercel.app/"), null);
  assert.equal(policy.parseDeepLink(null), null);
  assert.equal(policy.findDeepLinkArg(["app.exe", "--flag", "campusfleet-desktop://open?path=/x"]), "campusfleet-desktop://open?path=/x");
  assert.equal(policy.findDeepLinkArg(["app.exe"]), null);
});

test("decodeJwtPayload", () => {
  const payload = { userId: "u1", exp: 123 };
  const token = `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;
  assert.deepEqual(policy.decodeJwtPayload(token), payload);
  assert.equal(policy.decodeJwtPayload("nope"), null);
  assert.equal(policy.decodeJwtPayload("a.!!!.c"), null);
});

test("permissions: platform origin, allowed set, camera only", () => {
  const req = (permission, extra = {}) =>
    decidePermissionRequest(permission, { requestingUrl: `${WEB}/chat`, ...extra }, WEB);
  assert.equal(req("notifications"), "allow");
  assert.equal(req("geolocation"), "allow");
  assert.equal(req("fullscreen"), "allow");
  assert.equal(req("clipboard-sanitized-write"), "allow");
  assert.equal(req("media", { mediaTypes: ["video"] }), "camera");
  assert.equal(req("media", { mediaTypes: ["audio"] }), "deny");
  assert.equal(req("media", { mediaTypes: ["video", "audio"] }), "deny");
  assert.equal(req("media", { mediaTypes: [] }), "deny");
  assert.equal(req("clipboard-read"), "deny");
  assert.equal(req("display-capture"), "deny");
  assert.equal(req("openExternal"), "deny");
  assert.equal(decidePermissionRequest("notifications", { requestingUrl: "https://maps.google.com/" }, WEB), "deny");
  assert.equal(decidePermissionRequest("notifications", {}, WEB), "deny");

  assert.equal(decidePermissionCheck("notifications", WEB, {}, WEB), true);
  assert.equal(decidePermissionCheck("notifications", "https://evil.com", {}, WEB), false);
  assert.equal(decidePermissionCheck("media", WEB, { mediaType: "video" }, WEB), true);
  assert.equal(decidePermissionCheck("media", WEB, { mediaType: "audio" }, WEB), false);
  assert.equal(decidePermissionCheck("hid", WEB, {}, WEB), false);
});

test("window state: restore on screen, drop off-screen position, clamp size", () => {
  const screens = [{ x: 0, y: 0, width: 1920, height: 1080 }];
  assert.deepEqual(restoreBounds({ x: 100, y: 50, width: 1200, height: 800 }, screens), { x: 100, y: 50, width: 1200, height: 800 });
  assert.deepEqual(restoreBounds({ x: 5000, y: 50, width: 1200, height: 800 }, screens), { width: 1200, height: 800 });
  assert.deepEqual(restoreBounds({ width: 5000, height: 5000 }, screens), { width: 1920, height: 1080 });
  assert.deepEqual(restoreBounds({ width: 10, height: 10 }, screens), { width: 860, height: 600 });
  assert.deepEqual(restoreBounds(null, screens), { width: 1320, height: 860 });
  assert.deepEqual(serializeState({ x: 1.4, y: 2, width: 900, height: 700 }, true), { x: 1, y: 2, width: 900, height: 700, maximized: true });
  assert.equal(serializeState(null, false), null);
});

test("snapshot sanitizer strips personal data", () => {
  const snap = sanitizeClientState(
    {
      success: true,
      data: {
        scope: "manage",
        buses: [{ id: "b1", busNumber: 7, registrationNo: "KA01", capacity: 40, status: "active", driverPhone: "999" }],
        trips: [{ busId: "b1", tripCode: "SECRET", tripDate: "2026-01-01", status: "planned" }],
        students: [{ email: "a@b.c" }],
      },
    },
    "2026-01-01T00:00:00.000Z"
  );
  assert.equal(snap.scope, "manage");
  assert.equal(snap.buses[0].busNumber, 7);
  assert.equal(snap.trips[0].busNumber, 7);
  const text = JSON.stringify(snap);
  assert.ok(!text.includes("SECRET"));
  assert.ok(!text.includes("a@b.c"));
  assert.ok(!text.includes("999"));
});
