# CampusFleet Desktop

The CampusFleet web platform (`https://campusfleet.vercel.app`) in a locked-down Electron window, with native extras: Google sign-in through the system browser, tray icon, app menu, notifications, remembered window size, auto-update, an offline page with a saved fleet summary, and `campusfleet-desktop://` deep links. Windows, macOS (Apple Silicon and Intel) and Linux builds come from GitHub Actions.

Slack, Notion and Teams use the same approach. Every role and page works because the window shows the real website, so new website features reach the desktop app without a desktop release.

## How it works

| Part | File |
| --- | --- |
| Main process: window, guards, sign-in, tray, menu, updates, offline, deep links | `main.js` |
| URL rules (platform origin, external links, deep links, Google) | `lib/url-policy.js` |
| Permission rules | `lib/permissions.js` |
| Web Serial rules (door display page, ESP32 USB chips, picker labels) | `lib/serial-policy.js` |
| Window size/position memory | `lib/window-state.js` |
| Offline snapshot sanitizer | `lib/snapshot.js` |
| Preload (sandboxed, minimal bridge) | `preload.js` |
| Offline page | `offline.html`, `offline.js` |
| Unit tests (`node --test`) | `test/policy.test.js`, `test/serial-policy.test.js` |

- **Main window** loads `CAMPUSFLEET_WEB_URL` (default `https://campusfleet.vercel.app`). The URL must be https; plain http is accepted only for `localhost`/`127.0.0.1`. `/` is the login page, which sends a signed-in user to their role's home.
- **Email sign-in (OTP)** is the website's own form. The server sets the `campusfleet_session` cookie in the window's session like in any browser.
- **Google sign-in**: Google blocks sign-in inside embedded browsers, so the app never loads `accounts.google.com`. When the page starts Google sign-in (`/api/auth/google`, as a popup or a redirect), the shell blocks it and opens `<web>/api/auth/google?mode=desktop` in the default browser instead. After the user picks an account, the server redirects to `campusfleet-desktop://auth/callback?code=<60 s one-time code>`. The app then:
  1. accepts the callback only if this app started a Google sign-in in the last 10 minutes (this blocks login CSRF through a crafted link),
  2. posts the code to `POST /api/mobile/auth/google/exchange`,
  3. sets the returned `accessToken` as the `campusfleet_session` cookie (HttpOnly, Secure, SameSite=Lax, expiry from the JWT's `exp`). The exchange signs this JWT with the same `signToken` (key, issuer, audience) as the web cookie, so the website accepts it as a normal session. `/api/auth/session` re-issues the cookie with the full profile on the first page load,
  4. revokes the 30-day mobile refresh token from the exchange (`POST /api/mobile/auth/logout`) instead of storing it, so no long-lived token stays on disk,
  5. reloads `/`, which redirects to the role's home.

  macOS delivers the link through `open-url`. Windows and Linux deliver it as an argument to a second launch (`second-instance`). A single-instance lock makes sure one app handles it.
- **Sign-out** is the website's own button. It clears the cookie, and the app then deletes the offline snapshot.
- **Sessions** last 24 hours, the same as in a browser (the web cookie's lifetime).

## Native extras

- **Tray**: Show/Hide, Portal Home, Chat, Check for Updates, Quit. On Windows, closing the window hides it to the tray (a one-time notification explains this). On macOS, closing hides the window and the Dock icon brings it back. On Linux, closing quits, because many Linux desktops do not show tray icons.
- **Menu**: View → Reload (Cmd/Ctrl+R), Force Reload, zoom in/out/reset, full screen. Go → Back (Cmd+[ / Alt+Left), Forward, Portal Home (Cmd/Ctrl+Shift+H), Chat (Cmd/Ctrl+Shift+C). Help → Open This Page in Browser. Developer tools appear in unpackaged runs only. Right-click gives cut/copy/paste, spelling suggestions and link actions.
- **Notifications**: the website's `new Notification(...)` (for example, chat messages while the window is hidden) shows as a native notification. Clicking it brings the window forward: the preload subclasses `Notification` in the page to add this. Background throttling is off so chat polling keeps running while the app sits in the tray.
- **Window state**: size, position and maximized state are saved in `prefs.json` in the user data folder. A position that is no longer on any screen is dropped.
- **Auto-update**: electron-updater checks GitHub Releases at start and every 6 hours, downloads in the background, and offers "Restart now / Later". The update also installs on the next quit. Help/app menu → Check for Updates shows the result.
- **Offline**: when the platform cannot be reached (DNS, connection, timeout and similar network errors on the main page), the window shows `offline.html`. It retries every 10 seconds and returns to the last page when the server answers.
- **Offline fleet snapshot** (kept from the previous app): every 5 minutes while signed in, the main process reads `/api/client-state` with the session cookie's JWT as a Bearer token. It strips names, emails, phones and trip codes (`lib/snapshot.js`) and saves the result to `offline-snapshot.json` with a hash of the user id. The offline page shows it read-only with a filter. The snapshot is deleted on sign-out and replaced when a different user signs in.
- **Deep links**: `campusfleet-desktop://open?path=/portal/ride` opens that platform page. The path must be relative (`/...`, not `//`, no backslashes or control characters, at most 2048 characters) and must not be an `/api/` route. It is resolved against the platform origin and re-checked.

## Door display setup (USB serial)

The website page `/engineer/bus-displays` installs the firmware on an ESP32 door display and sends it its sealed key over USB (Web Serial). In the desktop app:

1. Connect the board with a USB data cable. Charge-only cables carry no data, so the board does not show up.
2. Open `/engineer/bus-displays` as an engineer and start the install or key step.
3. The app shows a native list of the connected ESP32 boards with their port names, for example `CP2102N USB to UART Bridge Controller (COM3)`. Click your board. Cancel, Esc and Enter cancel.
4. If no supported board is connected, the app shows "No ESP32 board found". Check the cable and the driver, then try again.

- **macOS**: the first time, macOS may ask whether CampusFleet may use Bluetooth, because Chromium also looks for Bluetooth serial ports when it lists ports. The board list opens after you answer. CampusFleet never lists Bluetooth ports.
- **Windows**: CP210x and CH340 drivers usually come from Windows Update. If the board is missing under "Ports (COM & LPT)" in Device Manager, install the driver from Silicon Labs or WCH.
- **Linux**: your user needs access to `/dev/ttyUSB*` and `/dev/ttyACM*`. On Ubuntu and Debian, run `sudo usermod -aG dialout $USER`, then sign out and back in.
- Only ESP32 USB-serial chips are listed (vendor ids under "Web Serial" in the security model). Other boards, such as an Arduino, are not offered, and other website pages cannot open the list.
- To allow another page later (for example an RFID reader page), add its path to `SERIAL_PAGE_PATHS` in `lib/serial-policy.js`, and its chip's vendor id to `ESP_SERIAL_VENDORS` if it is a different chip.

## Security model

Follows the [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security).

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` (plus `app.enableSandbox()` for every renderer), `webSecurity` on, no insecure content, no `<webview>` (`will-attach-webview` is blocked), no remote module (removed from Electron).
- **Preload** exposes only:
  - platform pages: `window.campusfleetDesktop = { isDesktop, version, platform, focusWindow() }`,
  - the local offline page: `window.campusfleetOffline = { getSnapshot, clearSnapshot, retryOnline, onSnapshotUpdated }`.

  There is no generic IPC, Node, file or token access. The main process checks the sender frame of every IPC message: offline calls must come from the main frame of `cf-shell://local/offline.html` in the main window, and `focusWindow` must come from a platform main frame and is rate-limited.
- **Navigation**: main frames may only show the platform origin (exact scheme, host and port) and platform `blob:` URLs. Any other navigation or server redirect is cancelled. http(s), `mailto:` and `tel:` links open in the default browser; every other scheme (`file:`, `javascript:`, `smb:`, `ms-*:`, ...) is dropped.
- **Pop-ups** (`window.open`, `target=_blank`): platform URLs open in a child window with the same locked-down settings and guards, so they keep the session. Anything else opens in the default browser or is dropped.
- **Google**: `accounts.google.com` is blocked in every frame by a `webRequest` rule, besides the navigation guard.
- **Permissions** (`setPermissionRequestHandler` + `setPermissionCheckHandler`): the platform origin only. It may use notifications, geolocation, camera (video-only `getUserMedia`; microphone and screen capture are refused), fullscreen (bus monitor video player) and clipboard write (copy buttons). Fullscreen and clipboard write go beyond "camera, notifications, geolocation" because those website buttons fail without them. Neither gives device access. On macOS the system camera prompt is shown first. Everything else is denied, including WebUSB, WebHID and Web Bluetooth devices. The one exception is Web Serial for the door display setup, below.
- **Web Serial (door display setup only)**, rules in `lib/serial-policy.js`. A port is opened only when all of these hold:
  1. `navigator.serial.requestPort()` runs in a platform main frame (exact origin, the same rule as navigation, so plain http only on localhost) whose page is `/engineer/bus-displays` or below it. This is the `serial` permission check. Other pages are refused before any picker appears. The allowed pages are the list `SERIAL_PAGE_PATHS`.
  2. The port is a USB-serial chip used on ESP32 boards, by USB vendor id: `0x10C4` (Silicon Labs CP210x), `0x1A86` (WCH CH340/CH343/CH9102), `0x0403` (FTDI) or `0x303A` (Espressif native USB). Other chips and Bluetooth serial ports are never listed.
  3. The user clicks the port in the app's native picker (`select-serial-port`). The picker has one button per board plus Cancel and no default board: Enter and Esc cancel. The app never picks a port by itself, even when only one board is connected.

  After the click, `setDevicePermissionHandler` lets the platform origin open only the ports the user clicked during this run (`open()`, `getPorts()`), at most until the app quits or the page calls `port.forget()`. It refuses every WebUSB and WebHID device. Web Bluetooth stays off because the app has no `select-bluetooth-device` handler, so Electron cancels every request.

  The page rule decides where the picker can appear. It does not separate platform pages from each other: script on the platform origin can change its own URL with `history.pushState`, and Chromium gives the device check only the origin. The security boundaries are the origin, the vendor list and the user's click.
- **Local pages** are served from a private `cf-shell://local/` scheme, not `file://`, with only three files allowed. They carry the CSP `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` (header and meta tag). There is no inline script. Data is written with `textContent`.
- **Secrets**: no tokens are stored by the app. The session is the website's HttpOnly cookie in Chromium's cookie store, encrypted with the OS key store (Keychain, DPAPI, libsecret). The `enableCookieEncryption` fuse turns this on for all platforms. The mobile refresh token from the Google exchange is revoked right away.
- **Electron fuses** (set at build time): `RunAsNode` off, `NODE_OPTIONS` and `--inspect` ignored, app code only from `app.asar`, no extra `file://` privileges, cookie encryption on.

## Run locally

```bash
npm ci            # once, in a normal checkout (this worktree's node_modules is a symlink)
npm start         # electron .
npm run check     # node --check on every main-process file, unit tests, typecheck
CAMPUSFLEET_WEB_URL=http://localhost:3000 npm start   # against a local platform
```

Google sign-in against a local platform needs the platform's `GOOGLE_CLIENT_ID` and a redirect URI for that origin. The `campusfleet-desktop://` scheme is registered for the dev Electron binary by `setAsDefaultProtocolClient`.

## Release

1. Merge to `main`. `.github/workflows/build-pc.yml` runs `npm run check` on Windows, macOS (macos-15-intel, which builds both arm64 and x64) and Ubuntu. It sets the version to `1.0.<run number>`, builds, and publishes the GitHub release `v1.0.<run number>`.
2. Release assets (the names `platform/src/lib/downloads.ts` expects): `CampusFleet-win-x64.exe`, `CampusFleet-mac-arm64.dmg`, `CampusFleet-mac-x64.dmg`, the matching `.zip` files (used by macOS auto-update), `CampusFleet-linux-x86_64.AppImage`, plus `latest*.yml` and `.blockmap` files for electron-updater.
3. Installed apps pick up the release within 6 hours, or at once through Check for Updates.

Pull requests and other branches run `.github/workflows/verify.yml` (`npm run check` + `electron-builder --dir`).

## Server and web changes (optional, none required)

The app works with the platform as it is. These would make it cleaner:

1. **Desktop session endpoint.** Add `POST /api/desktop/auth/google/session { code }`. It would consume the same `mobile:oauth:<code>` handoff and answer with `Set-Cookie: campusfleet_session=...` built by `createSessionCookie` with the full web payload (`campus`, `photoUrl`). The app could then use `session.fetch` and skip both the copy of the JWT into the cookie and the extra `mobile_refresh_tokens` row, which today is created and revoked straight away. Until `/api/auth/session` re-issues the cookie, the desktop JWT lacks `campus` and `photoUrl`, the same as the phone apps' tokens.
2. **Web Push.** Electron has no push service, so `pushManager.subscribe` fails (`src/lib/client/push.ts`). In-page notifications (chat) work. The web could hide the "Enable push" option when `window.campusfleetDesktop?.isDesktop` is true.
3. **Google popup.** When `window.campusfleetDesktop?.isDesktop` is true, `startGoogleSignIn` in `src/lib/client/auth-navigation.ts` could go straight to `/api/auth/google?mode=desktop`. The shell already turns both the popup and the redirect into the browser flow; this would only remove one blocked `window.open`.

## Known limits

- macOS builds are ad-hoc signed (`identity: "-"`). Squirrel.Mac checks the code signature of updates, so automatic updates on macOS may fail until the app is signed with a Developer ID. Users can then install the new `.dmg` from the download page. Windows (unsigned NSIS) and Linux AppImage updates work.
- Geolocation on Windows and Linux uses Chromium's network location service, which Electron ships without an API key. Location sharing may fail there ("position unavailable"). On macOS it uses Core Location.
- Linux deep links (Google sign-in callback, `open?path=`) need the AppImage to be integrated with the desktop (for example with AppImageLauncher) so the `x-scheme-handler/campusfleet-desktop` entry exists. Without it, use email sign-in.
- If the app is quit while the browser is finishing Google sign-in, the callback that launches the app again is ignored on purpose (no sign-in was started by that run). Start Google sign-in again from the app.

## Icons

`assets/icon.png` (app icon; electron-builder makes .icns/.ico), `assets/trayTemplate.png` (+@2x, macOS menu bar) and `assets/tray.png` (Windows/Linux tray) come from the CampusFleet mark (map pin + bus front, same as the phone apps). Regenerate with `npm i --no-save @resvg/resvg-js@2 && node scripts/gen-icons.mjs`.
