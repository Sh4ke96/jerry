import { describe, expect, it } from 'vitest';
import { countCrossings, layoutMap, MAP_COLUMN_ORDER, wrapLabel, type LayoutBox } from '../src/lib/map-layout';
import { sampleEdges, sampleNodes } from './map-fixture';

const overlaps = (a: LayoutBox, b: LayoutBox): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('layoutMap', () => {
  const nodes = sampleNodes();
  const edges = sampleEdges();

  it('puts every kind in its own column, from pages to tables', () => {
    const layout = layoutMap(nodes, edges);
    expect(layout.columns.map((column) => column.kind)).toEqual(MAP_COLUMN_ORDER.filter((kind) => nodes.some((node) => node.kind === kind)));
    for (const box of layout.boxes) expect(layout.columns[box.column]!.kind).toBe(box.kind);
    // Columns go left to right in the fixed order.
    const xs = layout.columns.map((column) => column.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    expect(layout.boxes).toHaveLength(nodes.length);
  });

  it('is deterministic whatever order the input comes in', () => {
    const first = layoutMap(nodes, edges);
    const second = layoutMap([...nodes].reverse(), [...edges].reverse());
    expect(second).toEqual(first);
    expect(JSON.stringify(layoutMap(nodes, edges))).toBe(JSON.stringify(first));
  });

  it('never overlaps boxes and keeps them inside the drawing', () => {
    const layout = layoutMap(nodes, edges);
    for (const [index, box] of layout.boxes.entries()) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(layout.width);
      expect(box.y + box.height).toBeLessThanOrEqual(layout.height);
      for (const other of layout.boxes.slice(index + 1)) expect(overlaps(box, other), `${box.id} / ${other.id}`).toBe(false);
    }
  });

  it('orders rows to reduce crossings', () => {
    // a1 links to b2 and a2 to b1: alphabetical rows cross once, the barycentre order does not.
    const crossing = [
      { id: 'a1', kind: 'route', name: 'a1' },
      { id: 'a2', kind: 'route', name: 'a2' },
      { id: 'b1', kind: 'action', name: 'b1' },
      { id: 'b2', kind: 'action', name: 'b2' },
    ];
    const links = [
      { from: 'a1', to: 'b2' },
      { from: 'a2', to: 'b1' },
    ];
    expect(countCrossings(layoutMap(crossing, links, { passes: 0 }))).toBe(1);
    expect(countCrossings(layoutMap(crossing, links))).toBe(0);
  });

  it('ends on cycles, self links and links to missing items', () => {
    const cycle = [
      { id: 'x', kind: 'class', name: 'X' },
      { id: 'y', kind: 'class', name: 'Y' },
    ];
    const layout = layoutMap(cycle, [
      { from: 'x', to: 'y' },
      { from: 'y', to: 'x' },
      { from: 'x', to: 'x' },
      { from: 'x', to: 'nowhere' },
    ]);
    expect(layout.boxes.map((box) => box.row).sort()).toEqual([0, 1]);
    expect(layout.links).toHaveLength(3);
    for (const link of layout.links) expect(link.d).toMatch(/^M [\d.]+ [\d.-]+ C /);
    expect(layoutMap([], [])).toEqual({ width: 0, height: 0, columns: [], boxes: [], links: [] });
  });

  it('keeps the least certain of parallel links', () => {
    const pair = [
      { id: 'r', kind: 'route', name: 'r' },
      { id: 'a', kind: 'action', name: 'a' },
    ];
    const layout = layoutMap(pair, [
      { from: 'r', to: 'a', kind: 'handled-by', certainty: 'exact' },
      { from: 'r', to: 'a', kind: 'handled-by', certainty: 'uncertain' },
    ]);
    expect(layout.links.map((link) => link.certainty)).toEqual(['uncertain']);
  });

  it('wraps long names onto two lines and truncates the rest without measuring text', () => {
    expect(wrapLabel('Order', 24)).toEqual({ lines: ['Order'], truncated: false });
    const wrapped = wrapLabel('App\\Http\\Modules\\AdminApi\\Recipes', 24);
    expect(wrapped.truncated).toBe(false);
    expect(wrapped.lines).toHaveLength(2);
    expect(wrapped.lines.join('')).toBe('App\\Http\\Modules\\AdminApi\\Recipes');
    const long = wrapLabel('Zamówienia/szczegóły/pozycje/rabaty/kupony/historia/zmian', 24);
    expect(long.truncated).toBe(true);
    expect(long.lines).toHaveLength(2);
    expect(long.lines.every((line) => line.length <= 24)).toBe(true);
    expect(long.lines[1]!.endsWith('…')).toBe(true);
  });
});
