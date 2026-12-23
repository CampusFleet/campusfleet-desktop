#!/usr/bin/env node
/**
 * Desktop icons from the CampusFleet mark (same drawing as campusfleet-mobile/scripts/gen-icons.mjs).
 *   npm i --no-save @resvg/resvg-js@2 && node scripts/gen-icons.mjs
 * - assets/icon.png (1024): macOS icon grid (824 px rounded square, transparent margin); electron-builder makes
 *   .icns / .ico from it. Also the window icon on Windows and Linux.
 * - assets/trayTemplate.png (+ @2x): macOS menu-bar template image (black + alpha; macOS tints it).
 * - assets/tray.png: Windows / Linux tray (the full-colour mark, 32 px).
 */
import { Resvg } from "@resvg/resvg-js";
import { writeFileSync } from "node:fs";

const PIN = "M512 900 C 420 770 252 630 252 440 A 260 260 0 1 1 772 440 C 772 630 604 770 512 900 Z";
const bus = (ink, light, glass = "#fff") => `
  <rect x="382" y="300" width="260" height="250" rx="52" fill="${ink}"/>
  <rect x="414" y="334" width="196" height="96" rx="22" fill="${glass}"/>
  <rect x="452" y="312" width="120" height="12" rx="6" fill="${light}"/>
  <circle cx="432" cy="496" r="20" fill="${light}"/><circle cx="592" cy="496" r="20" fill="${light}"/>
  <rect x="404" y="540" width="52" height="46" rx="14" fill="${ink}"/><rect x="568" y="540" width="52" height="46" rx="14" fill="${ink}"/>`;
const mark = `<path d="${PIN}" fill="#fff"/>${bus("#6d28d9", "#fbbf24")}`;
const placed = (inner, scale) => `<g transform="translate(512 512) scale(${scale}) translate(-512 -540)">${inner}</g>`;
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
  `<mask id="m"><rect width="1024" height="1024" fill="#000"/>${placed(`<path d="${PIN}" fill="#fff"/>${bus("#000", "#000", "#fff")}`, 1.3)}</mask><rect width="1024" height="1024" fill="#000" mask="url(#m)"/>`
);
writeFileSync("assets/trayTemplate.png", png(tmpl, 16));
writeFileSync("assets/trayTemplate@2x.png", png(tmpl, 32));
writeFileSync("assets/tray.png", png(svg(`<rect width="1024" height="1024" rx="230" fill="url(#bg)"/>${placed(mark, 0.85)}`, grad), 32));
console.log("desktop icons written");
