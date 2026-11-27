/**
 * The layered layout of the project map's diagram: one column per kind of node in a fixed order
 * (from the page a person uses to the table the data lands in), rows ordered by a few barycentre
 * passes so links cross less. Pure and deterministic: the same nodes and edges always give the same
 * boxes, whatever order they come in. Text is never measured: every box has the same width, and a
 * long name is wrapped onto two lines or truncated (the caller shows the full name as a title).
 * The result is drawn with SVG attributes only (x, y, width, height, path d), never inline styles.
 */

/** Columns from left to right; kinds outside the list go after it, alphabetically. */
export const MAP_COLUMN_ORDER: readonly string[] = ['page', 'module', 'request', 'endpoint', 'route', 'action', 'controller', 'class', 'model', 'table'];

export interface LayoutNodeInput {
  id: string;
  kind: string;
  name: string;
}

export interface LayoutEdgeInput {
  from: string;
  to: string;
  kind?: string;
  certainty?: string;
}

export interface LayoutOptions {
  nodeWidth?: number;
  nodeHeight?: number;
  columnGap?: number;
  rowGap?: number;
  padding?: number;
  /** Barycentre sweeps (alternating left-to-right and right-to-left). */
  passes?: number;
  /** Characters per label line. */
  lineLength?: number;
}

export interface LayoutBox {
  id: string;
  kind: string;
  column: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** The name on at most two lines; the last ends with "…" when the name did not fit. */
  lines: string[];
  truncated: boolean;
}

export interface LayoutLink {
  from: string;
  to: string;
  kind: string;
  certainty: string;
  /** An SVG path from the right edge of `from` to the left edge of `to`. */
  d: string;
  /** The middle of the curve, where a word about the link (e.g. "uncertain") goes. */
  labelX: number;
  labelY: number;
}

export interface MapLayout {
  width: number;
  height: number;
  columns: Array<{ kind: string; x: number }>;
  boxes: LayoutBox[];
  links: LayoutLink[];
}

const DEFAULTS: Required<LayoutOptions> = { nodeWidth: 176, nodeHeight: 52, columnGap: 64, rowGap: 16, padding: 16, passes: 4, lineLength: 24 };

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function columnRank(kind: string): number {
  const index = MAP_COLUMN_ORDER.indexOf(kind);
  return index === -1 ? MAP_COLUMN_ORDER.length : index;
}

/** A name on at most two lines of `length` characters, broken after "/", "\\", " " or "_" where possible. */
export function wrapLabel(name: string, length: number): { lines: string[]; truncated: boolean } {
  const text = name.trim();
  if (text.length <= length) return { lines: [text], truncated: false };
  const breakAt = (value: string): number => {
    for (let index = Math.min(length, value.length) - 1; index > length / 2; index -= 1) {
      if ('/\\ _.@'.includes(value[index]!)) return index + 1;
    }
    return length;
  };
  const cut = breakAt(text);
  const first = text.slice(0, cut).trimEnd();
  const rest = text.slice(cut).trimStart();
  if (rest.length <= length) return { lines: [first, rest], truncated: false };
  return { lines: [first, `${rest.slice(0, length - 1)}…`], truncated: true };
}

const round = (value: number): number => Math.round(value * 10) / 10;

/** Lays out the nodes and edges; edges whose ends are not among the nodes are left out. */
export function layoutMap(nodes: readonly LayoutNodeInput[], edges: readonly LayoutEdgeInput[], options: LayoutOptions = {}): MapLayout {
  const settings = { ...DEFAULTS, ...options };
  const byId = new Map<string, LayoutNodeInput>();
  for (const node of nodes) if (!byId.has(node.id)) byId.set(node.id, node);

  const links = new Map<string, LayoutEdgeInput>();
  for (const edge of edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) continue;
    const key = `${edge.from}\u0000${edge.to}\u0000${edge.kind ?? ''}`;
    const known = links.get(key);
    // The least certain of parallel links wins, so an uncertain one is never hidden behind an exact one.
    if (known === undefined || certaintyRank(edge.certainty) > certaintyRank(known.certainty)) links.set(key, edge);
  }
  const edgeList = [...links.values()].sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to) || compare(a.kind ?? '', b.kind ?? ''));

  // Columns: the kinds present, in the fixed order.
  const kinds = [...new Set([...byId.values()].map((node) => node.kind))].sort((a, b) => columnRank(a) - columnRank(b) || compare(a, b));
  const columnOf = new Map(kinds.map((kind, index) => [kind, index]));
  const columns: string[][] = kinds.map((kind) =>
    [...byId.values()]
      .filter((node) => node.kind === kind)
      .sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id))
      .map((node) => node.id),
  );

  const neighbours = new Map<string, string[]>();
  for (const edge of edgeList) {
    if (edge.from === edge.to) continue;
    neighbours.set(edge.from, [...(neighbours.get(edge.from) ?? []), edge.to]);
    neighbours.set(edge.to, [...(neighbours.get(edge.to) ?? []), edge.from]);
  }
  const rowOf = new Map<string, number>();
  const index = (): void => {
    for (const column of columns) column.forEach((id, row) => rowOf.set(id, row));
  };
  index();
  const columnOfNode = (id: string): number => columnOf.get(byId.get(id)!.kind)!;

  // Barycentre sweeps: a fixed number, so cycles and odd graphs always end.
  for (let pass = 0; pass < settings.passes; pass += 1) {
    const forward = pass % 2 === 0;
    const order = columns.map((_, position) => position);
    if (!forward) order.reverse();
    for (const position of order) {
      const reference = forward ? position - 1 : position + 1;
      if (reference < 0 || reference >= columns.length) continue;
      const column = columns[position]!;
      const keys = new Map<string, number>();
      for (const id of column) {
        const rows = (neighbours.get(id) ?? []).filter((other) => columnOfNode(other) === reference).map((other) => rowOf.get(other)!);
        keys.set(id, rows.length === 0 ? rowOf.get(id)! : rows.reduce((sum, row) => sum + row, 0) / rows.length);
      }
      column.sort((a, b) => keys.get(a)! - keys.get(b)! || rowOf.get(a)! - rowOf.get(b)!);
      column.forEach((id, row) => rowOf.set(id, row));
    }
  }

  const { nodeWidth: width, nodeHeight: height, columnGap, rowGap, padding } = settings;
  const tallest = Math.max(0, ...columns.map((column) => column.length));
  const boxes: LayoutBox[] = [];
  const boxOf = new Map<string, LayoutBox>();
  columns.forEach((column, position) => {
    // Shorter columns are centred against the tallest one.
    const offset = ((tallest - column.length) * (height + rowGap)) / 2;
    column.forEach((id, row) => {
      const node = byId.get(id)!;
      const label = wrapLabel(node.name, settings.lineLength);
      const box: LayoutBox = { id, kind: node.kind, column: position, row, x: padding + position * (width + columnGap), y: round(padding + offset + row * (height + rowGap)), width, height, lines: label.lines, truncated: label.truncated };
      boxes.push(box);
      boxOf.set(id, box);
    });
  });

  const linkList: LayoutLink[] = edgeList.map((edge) => {
    const from = boxOf.get(edge.from)!;
    const to = boxOf.get(edge.to)!;
    const forward = to.column > from.column;
    return {
      from: edge.from,
      to: edge.to,
      kind: edge.kind ?? '',
      certainty: edge.certainty ?? 'exact',
      d: linkPath(from, to, columnGap),
      // A symmetric curve passes through the middle of its ends; a loop's middle is its outer edge.
      labelX: round(forward ? (from.x + from.width + to.x) / 2 : Math.max(from.x, to.x) + width + (columnGap * 3) / 8),
      labelY: round((from.y + to.y + height) / 2),
    };
  });

  return {
    width: columns.length === 0 ? 0 : padding * 2 + columns.length * width + (columns.length - 1) * columnGap,
    height: tallest === 0 ? 0 : padding * 2 + tallest * height + (tallest - 1) * rowGap,
    columns: kinds.map((kind, position) => ({ kind, x: padding + position * (width + columnGap) })),
    boxes,
    links: linkList,
  };
}

function certaintyRank(certainty: string | undefined): number {
  return certainty === 'uncertain' ? 2 : certainty === 'inferred' ? 1 : 0;
}

/** A curve between two boxes: forward to the next columns, or a loop on the right for links within a column or backwards. */
function linkPath(from: LayoutBox, to: LayoutBox, gap: number): string {
  const startY = round(from.y + from.height / 2);
  const endY = round(to.y + to.height / 2);
  const startX = from.x + from.width;
  if (to.column > from.column) {
    const endX = to.x;
    const bend = round((endX - startX) / 2);
    return `M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}`;
  }
  const endX = to.x + to.width;
  const loop = round(gap / 2);
  if (from.id === to.id) return `M ${startX} ${startY - 8} C ${startX + loop} ${startY - 8}, ${startX + loop} ${startY + 8}, ${startX} ${startY + 8}`;
  const outer = Math.max(startX, endX) + loop;
  return `M ${startX} ${startY} C ${outer} ${startY}, ${outer} ${endY}, ${endX} ${endY}`;
}

/** How many pairs of links between neighbouring columns cross (for tests and tuning). */
export function countCrossings(layout: MapLayout): number {
  const boxOf = new Map(layout.boxes.map((box) => [box.id, box]));
  const spans = layout.links
    .map((link) => [boxOf.get(link.from)!, boxOf.get(link.to)!] as const)
    .filter(([from, to]) => to.column === from.column + 1)
    .map(([from, to]) => ({ column: from.column, a: from.row, b: to.row }));
  let crossings = 0;
  for (let first = 0; first < spans.length; first += 1) {
    for (let second = first + 1; second < spans.length; second += 1) {
      const x = spans[first]!;
      const y = spans[second]!;
      if (x.column === y.column && (x.a - y.a) * (x.b - y.b) < 0) crossings += 1;
    }
  }
  return crossings;
}
