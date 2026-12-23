/**
 * Pure helpers for remembering the main window's size and position.
 */

const DEFAULT_SIZE = { width: 1320, height: 860 };
const MIN_SIZE = { width: 860, height: 600 };
// How much of the window must be on a screen for the saved position to be reused.
const MIN_VISIBLE = 120;

function isFiniteNumber(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return { w, h };
}

/**
 * Turn saved prefs into BrowserWindow bounds.
 * `workAreas` is screen.getAllDisplays().map((d) => d.workArea).
 * Drops the saved position when it is off every screen (monitor unplugged),
 * and clamps the size to the largest screen.
 */
function restoreBounds(saved, workAreas) {
  const areas = Array.isArray(workAreas) ? workAreas.filter((a) => a && isFiniteNumber(a.width)) : [];
  const largest = areas.reduce(
    (acc, a) => ({ width: Math.max(acc.width, a.width), height: Math.max(acc.height, a.height) }),
    { width: 0, height: 0 }
  );
  const s = saved && typeof saved === "object" ? saved : {};
  let width = isFiniteNumber(s.width) ? Math.round(s.width) : DEFAULT_SIZE.width;
  let height = isFiniteNumber(s.height) ? Math.round(s.height) : DEFAULT_SIZE.height;
  width = Math.max(MIN_SIZE.width, width);
  height = Math.max(MIN_SIZE.height, height);
  if (largest.width > 0) width = Math.min(width, Math.max(MIN_SIZE.width, largest.width));
  if (largest.height > 0) height = Math.min(height, Math.max(MIN_SIZE.height, largest.height));

  const out = { width, height };
  if (isFiniteNumber(s.x) && isFiniteNumber(s.y)) {
    const rect = { x: Math.round(s.x), y: Math.round(s.y), width, height };
    const visible = areas.some((a) => {
      const { w, h } = overlap(rect, a);
      return w >= MIN_VISIBLE && h >= MIN_VISIBLE;
    });
    if (visible) {
      out.x = rect.x;
      out.y = rect.y;
    }
  }
  return out;
}

/** Reduce a BrowserWindow state to what we store. */
function serializeState(normalBounds, isMaximized) {
  if (!normalBounds || !isFiniteNumber(normalBounds.width) || !isFiniteNumber(normalBounds.height)) return null;
  return {
    x: Math.round(normalBounds.x),
    y: Math.round(normalBounds.y),
    width: Math.round(normalBounds.width),
    height: Math.round(normalBounds.height),
    maximized: Boolean(isMaximized),
  };
}

module.exports = { restoreBounds, serializeState, DEFAULT_SIZE, MIN_SIZE };
