import { describe, expect, it } from 'vitest';
import { clampZoom, fitZoom, scrollAfterZoom, ZOOM_MAX, ZOOM_MIN, zoomIn, zoomOut, zoomPercent } from '../src/lib/diagram-zoom';

describe('diagram zoom', () => {
  it('steps in and out within 25% and 300%, and comes back to exactly 100%', () => {
    let zoom = 1;
    for (let index = 0; index < 20; index += 1) zoom = zoomIn(zoom);
    expect(zoom).toBe(ZOOM_MAX);
    for (let index = 0; index < 20; index += 1) zoom = zoomOut(zoom);
    expect(zoom).toBe(ZOOM_MIN);
    expect(zoomOut(zoomIn(1))).toBe(1);
    expect(zoomIn(zoomIn(zoomOut(zoomOut(1))))).toBe(1);
    expect(zoomPercent(zoomIn(1))).toBe(125);
  });

  it('treats a broken zoom as 100%', () => {
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(0)).toBe(1);
    expect(clampZoom(-2)).toBe(1);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('fits a wide or tall diagram into the area, and never enlarges a small one', () => {
    expect(fitZoom({ width: 2000, height: 500 }, { width: 1000, height: 600 })).toBe(0.5);
    expect(fitZoom({ width: 400, height: 1200 }, { width: 1000, height: 600 })).toBe(0.5);
    expect(fitZoom({ width: 300, height: 200 }, { width: 1000, height: 600 })).toBe(1);
    expect(fitZoom({ width: 20_000, height: 100 }, { width: 1000, height: 600 })).toBe(ZOOM_MIN);
    expect(fitZoom({ width: 300, height: 200 }, { width: 0, height: 0 })).toBe(1);
  });

  it('keeps the point under the pointer in place while zooming', () => {
    const scroll = { left: 100, top: 50 };
    const point = { x: 200, y: 120 };
    const next = scrollAfterZoom(scroll, point, 1, 2);
    // The drawing's point (300, 170) at zoom 1 is (600, 340) at zoom 2, still under the pointer.
    expect(next).toEqual({ left: 400, top: 220 });
    expect((next.left + point.x) / 2).toBe((scroll.left + point.x) / 1);
    expect(scrollAfterZoom({ left: 0, top: 0 }, { x: 10, y: 10 }, 2, 1)).toEqual({ left: 0, top: 0 });
  });
});
