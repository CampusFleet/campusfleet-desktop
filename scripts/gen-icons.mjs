#!/usr/bin/env node
/**
 * Desktop icons from the CampusFleet mark (Option 1 for the app icon, Option 2 for the tray) (same drawing as campusfleet-mobile/scripts/gen-icons.mjs).
 *   npm i --no-save @resvg/resvg-js@2 && node scripts/gen-icons.mjs
 * - assets/icon.png (1024): macOS icon grid (824 px rounded square, transparent margin); electron-builder makes
 *   .icns / .ico from it. Also the window icon on Windows and Linux.
 * - assets/trayTemplate.png (+ @2x): macOS menu-bar template image (black + alpha; macOS tints it).
 * - assets/tray.png: Windows / Linux tray (the full-colour mark, 32 px).
 */
import { Resvg } from "@resvg/resvg-js";
import { writeFileSync } from "node:fs";

// CampusFleet mark geometry (shared by the three generators; copied into each repo's script).
const BUS = (ink, light = "#fbbf24") => `<rect x="382" y="300" width="260" height="250" rx="52" fill="${ink}"/><rect x="414" y="334" width="196" height="96" rx="22" fill="#fff"/><rect x="452" y="312" width="120" height="12" rx="6" fill="${light}"/><circle cx="432" cy="496" r="20" fill="${light}"/><circle cx="592" cy="496" r="20" fill="${light}"/><rect x="404" y="540" width="52" height="46" rx="14" fill="${ink}"/><rect x="568" y="540" width="52" height="46" rx="14" fill="${ink}"/>`;
/** Option 1 (app icons, large logos) and Option 2 (small icons: favicon, tray, header logo). */
const MARKS = {
  large: { pin: "M212 470 A300 300 0 0 1 812 470 C 812 656 638 815 512 905 C 386 815 212 656 212 470 Z", bus: 1.4, centre: 547 },
  small: { pin: "M182 470 A330 330 0 0 1 842 470 C 842 674.6 650.6 806.6 512 905.6 C 373.4 806.6 182 674.6 182 470 Z", bus: 1.55, centre: 553 },
};
const markSvg = (m, ink, light) => `<path d="${m.pin}" fill="#fff"/><g transform="translate(512 470) scale(${m.bus}) translate(-512 -443)">${BUS(ink, light)}</g>`;
/** Mark centred in a 1024 box at `scale`. */
const placedMark = (m, ink, scale, light) => `<g transform="translate(512 512) scale(${scale}) translate(-512 -${m.centre})">${markSvg(m, ink, light)}</g>`;
const mark = markSvg(MARKS.large, "#6d28d9");
const placed = (inner, scale, m = MARKS.large) => `<g transform="translate(512 512) scale(${scale}) translate(-512 -${m.centre})">${inner}</g>`;
const grad = `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b5cf6"/><stop offset="1" stop-color="#5b21b6"/></linearGradient>`;
const svg = (body, defs = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs>${defs}</defs>${body}</svg>`;
const png = (s, size) => new Resvg(s, { fitTo: { mode: "width", value: size } }).render().asPng();

const app = svg(
  `<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#bg)"/>${placed(mark, 0.66)}`,
  grad + `<filter id="sh" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="12" stdDeviation="14" flood-color="#000" flood-opacity="0.25"/></filter>`
).replace('<rect x="100"', '<rect filter="url(#sh)" x="100"');
writeFileSync("assets/icon.png", png(app, 1024));

// Menu-bar template: pin silhouette with the bus cut out (black + alpha).
const tmpl = svg(
  `<mask id="m"><rect width="1024" height="1024" fill="#000"/>${placed(`<path d="${MARKS.small.pin}" fill="#fff"/><g transform="translate(512 470) scale(${MARKS.small.bus}) translate(-512 -443)">${BUS("#000", "#000")}</g>`, 1.12, { ...MARKS.small, centre: 523 })}</mask><rect width="1024" height="1024" fill="#000" mask="url(#m)"/>`
);
writeFileSync("assets/trayTemplate.png", png(tmpl, 16));
writeFileSync("assets/trayTemplate@2x.png", png(tmpl, 32));
writeFileSync("assets/tray.png", png(svg(`<rect width="1024" height="1024" rx="230" fill="url(#bg)"/>${placedMark(MARKS.small, "#6d28d9", 0.86)}`, grad), 32));
console.log("desktop icons written");
