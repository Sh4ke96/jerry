/**
 * Zoom arithmetic of a diagram viewport, kept pure so it can be tested without a browser layout: the
 * zoom steps and their limits, the zoom that fits a whole diagram into the visible area, and the
 * scroll offset that keeps one point of the drawing under the pointer while zooming.
 */

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 3;
/** One zoom step multiplies or divides by this. */
export const ZOOM_STEP = 1.25;

export interface Size {
  width: number;
  height: number;
}

/** The zoom within its limits, rounded so repeated steps land back on 100% exactly. */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 1;
  const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
  const rounded = Math.round(clamped * 10_000) / 10_000;
  return Math.abs(rounded - 1) < 0.001 ? 1 : rounded;
}

export function zoomIn(zoom: number): number {
  return clampZoom(zoom * ZOOM_STEP);
}

export function zoomOut(zoom: number): number {
  return clampZoom(zoom / ZOOM_STEP);
}

/** The zoom as a whole percentage, for people. */
export function zoomPercent(zoom: number): number {
  return Math.round(zoom * 100);
}

/**
 * The zoom that shows the whole diagram in the visible area; never above 100% (a small diagram stays
 * at its natural size). 100% when the area has no size yet.
 */
export function fitZoom(content: Size, view: Size): number {
  if (content.width <= 0 || content.height <= 0 || view.width <= 0 || view.height <= 0) return 1;
  return clampZoom(Math.min(view.width / content.width, view.height / content.height, 1));
}

/**
 * The scroll offset after zooming from `zoom` to `next` so that the drawing's point under `point`
 * (relative to the visible area's top-left corner) stays under it. Never negative.
 */
export function scrollAfterZoom(scroll: { left: number; top: number }, point: { x: number; y: number }, zoom: number, next: number): { left: number; top: number } {
  const ratio = next / zoom;
  return {
    left: Math.max(0, (scroll.left + point.x) * ratio - point.x),
    top: Math.max(0, (scroll.top + point.y) * ratio - point.y),
  };
}
