import { wrapLabel } from './map-layout';

/**
 * The top-down layout of a business flow's flowchart: blocks in ranks from the start at the top,
 * forward arrows as elbow paths from the bottom of a block to the top of the next, and arrows that
 * lead back (loops) routed on lanes of their own at the right margin. Pure and deterministic: the
 * same blocks and arrows give the same drawing whatever order the blocks come in, and arrows keep
 * only their order among the arrows of one block (a decision's answers stay in the order written).
 * Text is never measured: every kind of block has a fixed size, a long text is wrapped onto two
 * lines or truncated (the caller shows it in full), and label widths are estimated from their
 * characters. The result is drawn with SVG attributes only (x, y, width, height, path d).
 *
 * How it works: a depth-first walk from the start block (or the first block), following arrows in
 * their order, marks an arrow to a block still on the walk's path as one that leads back. The other
 * arrows form a graph without cycles; each block's rank is the longest path to it from the start.
 * Blocks the start does not reach are placed after the rest. Within a rank, blocks start in the
 * walk's order (so a decision's answers sit side by side in arrow order) and a few barycentre passes
 * move them towards the blocks they are joined to. Every loop of the walk is bounded by the number
 * of blocks and arrows, so cycles, self-arrows and arrows to missing blocks always end.
 */

export interface FlowLayoutBlockInput {
  id: string;
  kind: string;
  text: string;
}

export interface FlowLayoutArrowInput {
  from: string;
  to: string;
  label?: string | undefined;
}

export interface FlowLayoutOptions {
  padding?: number;
  /** Vertical room between ranks, where the arrows bend and their labels sit. */
  rankGap?: number;
  /** Horizontal room between blocks of one rank. */
  columnGap?: number;
  /** Barycentre passes (alternating downwards and upwards). */
  passes?: number;
  /** The distance between two lanes of arrows that lead back. */
  laneGap?: number;
  /** The text drawn on an arrow, to size its label; the arrow's own label by default. */
  labelOf?: (arrow: FlowLayoutArrowInput, back: boolean) => string | undefined;
}

export interface FlowLayoutBlock {
  id: string;
  kind: string;
  /** 0 for the start, growing downwards. */
  rank: number;
  /** Left to right within the rank. */
  position: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** The text on at most two lines; the last ends with "…" when the text did not fit. */
  lines: string[];
  truncated: boolean;
}

export interface FlowLayoutArrow {
  from: string;
  to: string;
  /** Leads back up (a loop, or an arrow from a block the start does not reach): dashed, on its own lane. */
  back: boolean;
  label?: string;
  /** An SVG path: forward from the bottom of `from` to the top of `to`, back from the right of `from` to the right of `to`. */
  d: string;
  /** The centre of the arrow's label, on the arrow near its source. */
  labelX: number;
  labelY: number;
  /** The label's estimated width (0 without a label); its height is FLOW_LABEL_HEIGHT. */
  labelWidth: number;
}

export interface FlowLayout {
  width: number;
  height: number;
  blocks: FlowLayoutBlock[];
  arrows: FlowLayoutArrow[];
}

/** The size of a block per kind and how many characters fit a line of its text; unknown kinds are drawn as actions. */
export const FLOW_SHAPES: Readonly<Record<string, { width: number; height: number; lineLength: number }>> = {
  start: { width: 208, height: 60, lineLength: 26 },
  end: { width: 208, height: 60, lineLength: 26 },
  input: { width: 208, height: 60, lineLength: 26 },
  action: { width: 208, height: 60, lineLength: 28 },
  // A diamond has room for text in its middle only: wider and taller, shorter lines.
  decision: { width: 240, height: 104, lineLength: 22 },
};

/** How far an input block's parallelogram leans: its top edge starts this far right of its bottom edge. */
export const FLOW_INPUT_SLANT = 14;

/** The height of an arrow's label background. */
export const FLOW_LABEL_HEIGHT = 16;

const DEFAULTS = { padding: 24, rankGap: 64, columnGap: 40, passes: 4, laneGap: 14 };

/** Room above the first rank when an arrow leads back to it. */
const TOP_CORRIDOR = 16;
/** How far right of a block an arrow that leads back turns. */
const SIDE_EXIT = 12;
/** The first lane's distance from the widest rank. */
const LANE_OFFSET = 28;

const round = (value: number): number => Math.round(value * 10) / 10;

/** Estimated width of a label at the chart's 11px: no text is measured. */
function labelWidth(text: string): number {
  return Math.ceil(text.length * 6.4) + 12;
}

function shapeOf(kind: string): { width: number; height: number; lineLength: number } {
  return FLOW_SHAPES[kind] ?? FLOW_SHAPES['action']!;
}

/** B2 before B10; other ids after the block ids, alphabetically. */
function compareIds(a: string, b: string): number {
  const first = /^B(\d+)$/.exec(a);
  const second = /^B(\d+)$/.exec(b);
  if (first !== null && second !== null) return Number(first[1]) - Number(second[1]);
  if (first !== null) return -1;
  if (second !== null) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

interface KeptArrow {
  arrow: FlowLayoutArrowInput;
  /** Position in the caller's list. */
  index: number;
}

interface Analysis {
  ids: string[];
  byId: Map<string, FlowLayoutBlockInput>;
  /** Arrows between known blocks, by source block and then in the caller's order. */
  kept: KeptArrow[];
  back: boolean[];
  rank: Map<string, number>;
  /** The order the walk first reached each block. */
  preorder: Map<string, number>;
}

/** Back arrows, ranks and the walk's order: the part of the layout the flow page's story shares. */
function analyse(blocks: readonly FlowLayoutBlockInput[], arrows: readonly FlowLayoutArrowInput[]): Analysis {
  const byId = new Map<string, FlowLayoutBlockInput>();
  for (const block of blocks) if (!byId.has(block.id)) byId.set(block.id, block);
  const ids = [...byId.keys()].sort(compareIds);
  const kept = arrows
    .map((arrow, index) => ({ arrow, index }))
    .filter(({ arrow }) => byId.has(arrow.from) && byId.has(arrow.to))
    .sort((a, b) => compareIds(a.arrow.from, b.arrow.from) || a.index - b.index);
  const outgoing = new Map<string, number[]>();
  kept.forEach(({ arrow }, position) => outgoing.set(arrow.from, [...(outgoing.get(arrow.from) ?? []), position]));

  // Depth-first walk, iterative; 1 = on the walk's path, 2 = finished.
  const back = kept.map(() => false);
  const state = new Map<string, 1 | 2>();
  const preorder = new Map<string, number>();
  const start = ids.find((id) => byId.get(id)!.kind === 'start') ?? ids[0];
  const roots = start === undefined ? [] : [start, ...ids.filter((id) => id !== start)];
  let reached = 0;
  for (const [rootIndex, root] of roots.entries()) {
    if (state.has(root)) continue;
    state.set(root, 1);
    preorder.set(root, preorder.size);
    const stack: Array<{ id: string; next: number }> = [{ id: root, next: 0 }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const out = outgoing.get(top.id) ?? [];
      if (top.next >= out.length) {
        state.set(top.id, 2);
        stack.pop();
        continue;
      }
      const position = out[top.next]!;
      top.next += 1;
      const to = kept[position]!.arrow.to;
      const seen = state.get(to);
      if (seen === 1) back[position] = true;
      else if (seen === undefined) {
        state.set(to, 1);
        preorder.set(to, preorder.size);
        stack.push({ id: to, next: 0 });
      }
    }
    if (rootIndex === 0) reached = preorder.size;
  }
  const reachable = new Set([...preorder.entries()].filter(([, order]) => order < reached).map(([id]) => id));

  // Longest path over the forward arrows, first among the blocks the start reaches, then among the rest below them.
  const rank = new Map<string, number>();
  const rankWithin = (members: Set<string>, base: number): void => {
    const inDegree = new Map<string, number>([...members].map((id) => [id, 0]));
    const forward = kept.filter(({ arrow }, position) => !back[position] && members.has(arrow.from) && members.has(arrow.to));
    for (const { arrow } of forward) inDegree.set(arrow.to, inDegree.get(arrow.to)! + 1);
    const queue = ids.filter((id) => members.has(id) && inDegree.get(id) === 0);
    for (const id of members) rank.set(id, base);
    for (let head = 0; head < queue.length; head += 1) {
      const id = queue[head]!;
      for (const { arrow } of forward) {
        if (arrow.from !== id) continue;
        rank.set(arrow.to, Math.max(rank.get(arrow.to)!, rank.get(id)! + 1));
        inDegree.set(arrow.to, inDegree.get(arrow.to)! - 1);
        if (inDegree.get(arrow.to) === 0) queue.push(arrow.to);
      }
    }
  };
  rankWithin(reachable, 0);
  const unreached = new Set(ids.filter((id) => !reachable.has(id)));
  if (unreached.size > 0) rankWithin(unreached, reachable.size === 0 ? 0 : Math.max(...[...reachable].map((id) => rank.get(id)!)) + 1);
  // An arrow that still points up (from a block the start does not reach) is drawn as one that leads back.
  kept.forEach(({ arrow }, position) => {
    if (!back[position] && rank.get(arrow.to)! <= rank.get(arrow.from)!) back[position] = true;
  });
  return { ids, byId, kept, back, rank, preorder };
}

/**
 * For each arrow in the caller's order: whether the chart draws it leading back (a loop, or up from a
 * block the start does not reach). Arrows to missing blocks are false. The same answer as the layout's.
 */
export function flowArrowsBack(blocks: readonly FlowLayoutBlockInput[], arrows: readonly FlowLayoutArrowInput[]): boolean[] {
  const { kept, back } = analyse(blocks, arrows);
  const result = arrows.map(() => false);
  kept.forEach(({ index }, position) => (result[index] = back[position]!));
  return result;
}

/** A path through the points, as horizontal and vertical segments; repeated points and points on a straight run are left out. */
function pathOf(points: ReadonlyArray<readonly [number, number]>): string {
  const kept: Array<readonly [number, number]> = [];
  for (const point of points) {
    const last = kept[kept.length - 1];
    if (last !== undefined && last[0] === point[0] && last[1] === point[1]) continue;
    const before = kept[kept.length - 2];
    // The last point lies on the run from the one before it to this one: the run goes on.
    if (before !== undefined && last !== undefined && ((before[0] === last[0] && last[0] === point[0]) || (before[1] === last[1] && last[1] === point[1]))) kept.pop();
    kept.push(point);
  }
  const [first, ...rest] = kept;
  if (first === undefined) return '';
  let [x, y] = first;
  const parts = [`M ${round(x)} ${round(y)}`];
  for (const [nextX, nextY] of rest) {
    parts.push(nextX === x ? `V ${round(nextY)}` : nextY === y ? `H ${round(nextX)}` : `L ${round(nextX)} ${round(nextY)}`);
    x = nextX;
    y = nextY;
  }
  return parts.join(' ');
}

/** Lays out the blocks and arrows; arrows whose ends are not among the blocks are left out. */
export function layoutFlow(blocks: readonly FlowLayoutBlockInput[], arrows: readonly FlowLayoutArrowInput[], options: FlowLayoutOptions = {}): FlowLayout {
  const settings = { ...DEFAULTS, ...options };
  const { padding, rankGap, columnGap, laneGap } = settings;
  const { ids, byId, kept, back, rank, preorder } = analyse(blocks, arrows);
  if (ids.length === 0) return { width: 0, height: 0, blocks: [], arrows: [] };

  // Ranks as rows, each in the walk's order to begin with.
  const lastRank = Math.max(...ids.map((id) => rank.get(id)!));
  const rows: string[][] = Array.from({ length: lastRank + 1 }, () => []);
  for (const id of [...ids].sort((a, b) => preorder.get(a)! - preorder.get(b)!)) rows[rank.get(id)!]!.push(id);

  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  kept.forEach(({ arrow }, position) => {
    if (back[position]) return;
    parents.set(arrow.to, [...(parents.get(arrow.to) ?? []), arrow.from]);
    children.set(arrow.from, [...(children.get(arrow.from) ?? []), arrow.to]);
  });
  // A block's place in its row, centred on 0, so rows of different lengths compare.
  const place = new Map<string, number>();
  const index = (row: string[]): void => row.forEach((id, position) => place.set(id, position - (row.length - 1) / 2));
  rows.forEach(index);
  for (let pass = 0; pass < settings.passes; pass += 1) {
    const downwards = pass % 2 === 0;
    const order = rows.map((_, position) => position);
    if (!downwards) order.reverse();
    for (const position of order) {
      const row = rows[position]!;
      if (row.length < 2) continue;
      const keys = new Map<string, number>();
      for (const id of row) {
        const joined = (downwards ? parents : children).get(id) ?? [];
        keys.set(id, joined.length === 0 ? place.get(id)! : joined.reduce((sum, other) => sum + place.get(other)!, 0) / joined.length);
      }
      const before = new Map(row.map((id, at) => [id, at]));
      row.sort((a, b) => keys.get(a)! - keys.get(b)! || before.get(a)! - before.get(b)!);
      index(row);
    }
  }

  const rowHeights = rows.map((row) => Math.max(...row.map((id) => shapeOf(byId.get(id)!.kind).height)));
  const rowWidths = rows.map((row) => row.reduce((sum, id) => sum + shapeOf(byId.get(id)!.kind).width, 0) + (row.length - 1) * columnGap);
  const contentWidth = Math.max(...rowWidths);
  const anyBack = back.some(Boolean);
  const rowTops: number[] = [];
  let top = padding + (anyBack ? TOP_CORRIDOR : 0);
  for (const height of rowHeights) {
    rowTops.push(top);
    top += height + rankGap;
  }
  const rowBottom = (row: number): number => rowTops[row]! + rowHeights[row]!;

  const placed = new Map<string, FlowLayoutBlock>();
  rows.forEach((row, rowIndex) => {
    let x = padding + (contentWidth - rowWidths[rowIndex]!) / 2;
    row.forEach((id, position) => {
      const block = byId.get(id)!;
      const shape = shapeOf(block.kind);
      const label = wrapLabel(block.text, shape.lineLength);
      placed.set(id, { id, kind: block.kind, rank: rowIndex, position, x: round(x), y: round(rowTops[rowIndex]! + (rowHeights[rowIndex]! - shape.height) / 2), width: shape.width, height: shape.height, lines: label.lines, truncated: label.truncated });
      x += shape.width + columnGap;
    });
  });

  const centreX = (block: FlowLayoutBlock): number => block.x + block.width / 2;
  const rightX = (block: FlowLayoutBlock): number => block.x + block.width - (block.kind === 'input' ? FLOW_INPUT_SLANT / 2 : 0);

  /** An x a long forward arrow can run down at without crossing a block of the ranks in between. */
  const freeX = (from: number, to: number, startX: number, endX: number): number => {
    const between = rows.slice(from + 1, to).flatMap((row) => row.map((id) => placed.get(id)!));
    const candidates = [startX, endX, ...between.flatMap((block) => [block.x - columnGap / 2, block.x + block.width + columnGap / 2])].map((x) => Math.max(4, x));
    const free = candidates.filter((x) => between.every((block) => x <= block.x - 6 || x >= block.x + block.width + 6));
    return [...free].sort((a, b) => Math.abs(a - startX) + Math.abs(a - endX) - (Math.abs(b - startX) + Math.abs(b - endX)) || a - b)[0] ?? 4;
  };

  // Lanes: one per arrow that leads back, the shortest loops nearest to the blocks.
  const laneLeft = padding + contentWidth + LANE_OFFSET;
  const lanes = new Map<number, number>();
  kept
    .map((_, position) => position)
    .filter((position) => back[position])
    .sort((a, b) => {
      const span = (position: number): number => rank.get(kept[position]!.arrow.from)! - rank.get(kept[position]!.arrow.to)!;
      return span(a) - span(b) || a - b;
    })
    .forEach((position, lane) => lanes.set(position, laneLeft + lane * laneGap));
  const outerLane = laneLeft + Math.max(0, lanes.size - 1) * laneGap;

  let right = padding + contentWidth;
  let bottom = rowBottom(rows.length - 1);
  const arrowsOut: FlowLayoutArrow[] = kept.map(({ arrow }, position) => {
    const from = placed.get(arrow.from)!;
    const to = placed.get(arrow.to)!;
    const isBack = back[position]!;
    const text = settings.labelOf === undefined ? arrow.label : settings.labelOf(arrow, isBack);
    const width = text === undefined || text === '' ? 0 : labelWidth(text);
    let points: Array<readonly [number, number]>;
    let labelX: number;
    let labelY: number;
    if (isBack) {
      const startX = rightX(from);
      const startY = from.y + from.height / 2;
      const exit = startX + SIDE_EXIT;
      const below = rowBottom(from.rank) + (rankGap * 3) / 4;
      const lane = lanes.get(position)!;
      const endX = rightX(to);
      const endY = to.y + to.height / 2;
      const entry = endX + SIDE_EXIT;
      const above = rowTops[to.rank]! - TOP_CORRIDOR + 2;
      points = [[startX, startY], [exit, startY], [exit, below], [lane, below], [lane, above], [entry, above], [entry, endY], [endX, endY]];
      // Right of every lane, just above where this arrow turns up: it hides no line, and other back labels are moved apart below.
      labelX = outerLane + 8 + width / 2;
      labelY = below - 12;
      right = Math.max(right, lane);
      bottom = Math.max(bottom, below + FLOW_LABEL_HEIGHT / 2);
    } else {
      const startX = centreX(from);
      const startY = from.y + from.height;
      const endX = centreX(to);
      const below = rowBottom(from.rank) + rankGap / 2;
      if (to.rank === from.rank + 1) {
        points = [[startX, startY], [startX, below], [endX, below], [endX, to.y]];
      } else {
        const runX = freeX(from.rank, to.rank, startX, endX);
        const above = rowTops[to.rank]! - rankGap / 2;
        points = [[startX, startY], [startX, below], [runX, below], [runX, above], [endX, above], [endX, to.y]];
      }
      const turn = points[2]![0] - startX;
      // On the first horizontal run when there is one, else on the line just below the block.
      labelX = turn === 0 ? startX : startX + Math.sign(turn) * (8 + width / 2);
      labelY = turn === 0 ? startY + 14 : below;
      // A long label running left stays inside the drawing.
      labelX = Math.max(labelX, 4 + width / 2);
    }
    right = Math.max(right, labelX + width / 2);
    return {
      from: arrow.from,
      to: arrow.to,
      back: isBack,
      ...(arrow.label === undefined || arrow.label === '' ? {} : { label: arrow.label }),
      d: pathOf(points),
      labelX: round(labelX),
      labelY: round(labelY),
      labelWidth: width,
    };
  });

  // Labels of arrows that lead back share the column right of the lanes: move any that would touch the one above it down.
  let previous = -Infinity;
  for (const link of arrowsOut.filter((candidate) => candidate.back && candidate.labelWidth > 0).sort((a, b) => a.labelY - b.labelY)) {
    link.labelY = round(Math.max(link.labelY, previous + FLOW_LABEL_HEIGHT + 2));
    previous = link.labelY;
    bottom = Math.max(bottom, link.labelY + FLOW_LABEL_HEIGHT / 2);
  }

  return {
    width: Math.ceil(right + padding),
    height: Math.ceil(bottom + padding),
    blocks: ids.map((id) => placed.get(id)!),
    arrows: arrowsOut,
  };
}
