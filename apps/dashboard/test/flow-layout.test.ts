import { describe, expect, it } from 'vitest';
import { FLOW_LABEL_HEIGHT, flowArrowsBack, layoutFlow, type FlowLayout, type FlowLayoutArrowInput, type FlowLayoutBlock, type FlowLayoutBlockInput } from '../src/lib/flow-layout';

const block = (id: string, kind = 'action', text = `Blok ${id}`): FlowLayoutBlockInput => ({ id, kind, text });
const arrow = (from: string, to: string, label?: string): FlowLayoutArrowInput => (label === undefined ? { from, to } : { from, to, label });

const overlaps = (a: FlowLayoutBlock, b: FlowLayoutBlock): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const byId = (layout: FlowLayout) => new Map(layout.blocks.map((item) => [item.id, item]));
const centre = (item: FlowLayoutBlock): number => item.x + item.width / 2;

/** Every number of a path's commands, as x and y pairs (H and V carry one coordinate). */
function pathPoints(d: string): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  let x = 0;
  let y = 0;
  for (const [, command, rest] of d.matchAll(/([MLHV])\s*([-\d.\s]+)/g)) {
    const values = rest!.trim().split(/\s+/).map(Number);
    if (command === 'H') x = values[0]!;
    else if (command === 'V') y = values[0]!;
    else [x, y] = [values[0]!, values[1]!];
    points.push([x, y]);
  }
  return points;
}

function expectInside(layout: FlowLayout): void {
  for (const [index, item] of layout.blocks.entries()) {
    expect(item.x).toBeGreaterThanOrEqual(0);
    expect(item.y).toBeGreaterThanOrEqual(0);
    expect(item.x + item.width).toBeLessThanOrEqual(layout.width);
    expect(item.y + item.height).toBeLessThanOrEqual(layout.height);
    for (const other of layout.blocks.slice(index + 1)) expect(overlaps(item, other), `${item.id} / ${other.id}`).toBe(false);
  }
  for (const link of layout.arrows) {
    for (const [x, y] of pathPoints(link.d)) {
      expect(x, link.d).toBeGreaterThanOrEqual(0);
      expect(y, link.d).toBeGreaterThanOrEqual(0);
      expect(x, link.d).toBeLessThanOrEqual(layout.width);
      expect(y, link.d).toBeLessThanOrEqual(layout.height);
    }
    if (link.labelWidth > 0) {
      expect(link.labelX - link.labelWidth / 2).toBeGreaterThanOrEqual(0);
      expect(link.labelX + link.labelWidth / 2).toBeLessThanOrEqual(layout.width);
      expect(link.labelY - FLOW_LABEL_HEIGHT / 2).toBeGreaterThanOrEqual(0);
      expect(link.labelY + FLOW_LABEL_HEIGHT / 2).toBeLessThanOrEqual(layout.height);
    }
  }
}

/** Start, an input, a decision with Tak and Nie, both answers merging, and the end; "Nie" of the second decision loops back. */
const branched = (): { blocks: FlowLayoutBlockInput[]; arrows: FlowLayoutArrowInput[] } => ({
  blocks: [block('B1', 'start'), block('B2', 'input'), block('B3', 'decision', 'Czy e-mail jest poprawny?'), block('B4'), block('B5'), block('B6', 'decision', 'Czy zapisano?'), block('B7', 'end')],
  arrows: [arrow('B1', 'B2'), arrow('B2', 'B3'), arrow('B3', 'B4', 'Tak'), arrow('B3', 'B5', 'Nie'), arrow('B4', 'B6'), arrow('B5', 'B6'), arrow('B6', 'B7', 'Tak'), arrow('B6', 'B2', 'Nie')],
});

describe('layoutFlow', () => {
  it('draws a chain top-down, one rank per block, centred on one line', () => {
    const blocks = ['B1', 'B2', 'B3', 'B4'].map((id, index) => block(id, index === 0 ? 'start' : index === 3 ? 'end' : 'action'));
    const layout = layoutFlow(blocks, [arrow('B1', 'B2'), arrow('B2', 'B3'), arrow('B3', 'B4')]);
    expect(layout.blocks.map((item) => item.rank)).toEqual([0, 1, 2, 3]);
    const ys = layout.blocks.map((item) => item.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(new Set(layout.blocks.map(centre)).size).toBe(1);
    // Straight down from the bottom of one block to the top of the next.
    const first = layout.arrows[0]!;
    const [from, to] = [layout.blocks[0]!, layout.blocks[1]!];
    expect(first.d).toBe(`M ${centre(from)} ${from.y + from.height} V ${to.y}`);
    expect(layout.arrows.every((link) => !link.back)).toBe(true);
    expectInside(layout);
  });

  it('puts a decision’s answers side by side in arrow order, and the block they merge into below both', () => {
    const { blocks, arrows } = branched();
    const layout = layoutFlow(blocks, arrows);
    const at = byId(layout);
    expect(at.get('B4')!.rank).toBe(at.get('B5')!.rank);
    expect(at.get('B4')!.rank).toBe(at.get('B3')!.rank + 1);
    // "Tak" (written first) on the left, "Nie" on the right.
    expect(at.get('B4')!.x).toBeLessThan(at.get('B5')!.x);
    expect(at.get('B6')!.rank).toBeGreaterThan(at.get('B4')!.rank);
    expect(at.get('B6')!.y).toBeGreaterThan(at.get('B5')!.y + at.get('B5')!.height);
    // The answers' labels sit on their arrows near the decision, on either side.
    const tak = layout.arrows.find((link) => link.label === 'Tak' && link.from === 'B3')!;
    const nie = layout.arrows.find((link) => link.label === 'Nie' && link.from === 'B3')!;
    expect(tak.labelX).toBeLessThan(centre(at.get('B3')!));
    expect(nie.labelX).toBeGreaterThan(centre(at.get('B3')!));
    expect(tak.labelY).toBeGreaterThan(at.get('B3')!.y + at.get('B3')!.height);
    expect(tak.labelY).toBeLessThan(at.get('B4')!.y);
    // A decision is a wider shape.
    expect(at.get('B3')!.width).toBeGreaterThan(at.get('B4')!.width);
    expectInside(layout);
  });

  it('draws a loop-back on its own lane at the right without changing the ranks', () => {
    const { blocks, arrows } = branched();
    const withLoop = layoutFlow(blocks, arrows);
    const withoutLoop = layoutFlow(
      blocks,
      arrows.filter((link) => !(link.from === 'B6' && link.to === 'B2')),
    );
    expect(withLoop.blocks.map((item) => item.rank)).toEqual(withoutLoop.blocks.map((item) => item.rank));
    const loop = withLoop.arrows.find((link) => link.from === 'B6' && link.to === 'B2')!;
    expect(loop.back).toBe(true);
    expect(withLoop.arrows.filter((link) => link.back)).toHaveLength(1);
    expect(flowArrowsBack(blocks, arrows)).toEqual(arrows.map((link) => link.from === 'B6' && link.to === 'B2'));
    // The lane runs right of every block.
    const lane = Math.max(...pathPoints(loop.d).map(([x]) => x));
    expect(lane).toBeGreaterThan(Math.max(...withLoop.blocks.map((item) => item.x + item.width)));
    expectInside(withLoop);

    // Two loops get two lanes, the shorter loop nearer the blocks.
    const twice = layoutFlow(blocks, [...arrows, arrow('B4', 'B2', 'popraw')]);
    const lanes = twice.arrows.filter((link) => link.back).map((link) => [link.from, Math.max(...pathPoints(link.d).map(([x]) => x))] as const);
    expect(new Set(lanes.map(([, x]) => x)).size).toBe(2);
    expect(lanes.find(([from]) => from === 'B4')![1]).toBeLessThan(lanes.find(([from]) => from === 'B6')![1]);
    expectInside(twice);
  });

  it('is deterministic whatever order the blocks come in and however the arrows of different blocks interleave', () => {
    const { blocks, arrows } = branched();
    const first = layoutFlow(blocks, arrows);
    // Arrows keep their order among the arrows of one block only.
    const sources = [...new Set(arrows.map((link) => link.from))].reverse();
    const interleaved = sources.flatMap((source) => arrows.filter((link) => link.from === source));
    const second = layoutFlow([...blocks].reverse(), interleaved);
    expect(second).toEqual(first);
    expect(JSON.stringify(layoutFlow(blocks, arrows))).toBe(JSON.stringify(first));
    // Block ids sort by number: B10 after B9.
    const ten = Array.from({ length: 10 }, (_, index) => block(`B${index + 1}`));
    const chain = ten.slice(1).map((item, index) => arrow(`B${index + 1}`, item.id));
    expect(layoutFlow([...ten].reverse(), chain).blocks.map((item) => item.id)).toEqual(ten.map((item) => item.id));
  });

  it('ends on cycles, self-arrows, arrows to missing blocks and empty input', () => {
    expect(layoutFlow([], [])).toEqual({ width: 0, height: 0, blocks: [], arrows: [] });
    expect(layoutFlow([], [arrow('B1', 'B2')]).arrows).toEqual([]);

    // A cycle with no start: the first block leads, the arrow back to it is a loop.
    const cycle = layoutFlow([block('B1'), block('B2'), block('B3')], [arrow('B1', 'B2'), arrow('B2', 'B3'), arrow('B3', 'B1')]);
    expect(cycle.blocks.map((item) => item.rank)).toEqual([0, 1, 2]);
    expect(cycle.arrows.map((link) => link.back)).toEqual([false, false, true]);
    expectInside(cycle);

    // A self-arrow is a loop; an arrow to a missing block is left out.
    const self = layoutFlow([block('B1', 'start'), block('B2')], [arrow('B1', 'B2'), arrow('B2', 'B2', 'ponów'), arrow('B2', 'B7')]);
    expect(self.arrows.map((link) => [link.from, link.to, link.back])).toEqual([
      ['B1', 'B2', false],
      ['B2', 'B2', true],
    ]);
    expectInside(self);

    // A block the start does not reach goes below the rest; its arrow up is drawn as one that leads back.
    const orphan = layoutFlow([block('B1', 'start'), block('B2'), block('B3', 'end'), block('B4')], [arrow('B1', 'B2'), arrow('B2', 'B3'), arrow('B4', 'B2')]);
    const at = byId(orphan);
    expect(at.get('B4')!.rank).toBe(3);
    expect(orphan.arrows.find((link) => link.from === 'B4')!.back).toBe(true);
    expectInside(orphan);

    // Duplicate block ids: the first wins.
    expect(layoutFlow([block('B1'), block('B1', 'end')], []).blocks).toHaveLength(1);
  });

  it('routes an arrow that skips ranks around the blocks in between', () => {
    // B2 -> B4 skips B3, which sits in the middle; the arrow must not run through B3.
    const layout = layoutFlow([block('B1', 'start'), block('B2', 'decision', 'Czy?'), block('B3'), block('B4', 'end')], [arrow('B1', 'B2'), arrow('B2', 'B3', 'Tak'), arrow('B3', 'B4'), arrow('B2', 'B4', 'Nie')]);
    const middle = byId(layout).get('B3')!;
    const skip = layout.arrows.find((link) => link.from === 'B2' && link.to === 'B4')!;
    const points = pathPoints(skip.d);
    for (let index = 1; index < points.length; index += 1) {
      const [[x1, y1], [x2, y2]] = [points[index - 1]!, points[index]!];
      if (x1 !== x2) continue;
      // A vertical run at x crosses B3 when x is within it and the run spans B3's rows.
      const crosses = x1 > middle.x && x1 < middle.x + middle.width && Math.min(y1, y2) < middle.y + middle.height && Math.max(y1, y2) > middle.y;
      expect(crosses, skip.d).toBe(false);
    }
    expectInside(layout);
  });

  it('wraps long texts on two lines and keeps every label inside the drawing', () => {
    const long = 'Klient wypełnia bardzo długi formularz zamówienia z adresem dostawy, numerem telefonu i uwagami dla kuchni.';
    const layout = layoutFlow([block('B1', 'start'), block('B2', 'input', long), block('B3', 'decision', long), block('B4', 'end')], [arrow('B1', 'B2'), arrow('B2', 'B3'), arrow('B3', 'B4', 'Tak, wszystko się zgadza i można iść dalej'), arrow('B3', 'B1', 'Nie, klient rezygnuje')], {
      labelOf: (link, back) => (back ? `${link.label ?? ''}: wraca do kroku 1` : link.label),
    });
    const input = byId(layout).get('B2')!;
    expect(input.lines).toHaveLength(2);
    expect(input.truncated).toBe(true);
    expect(input.lines[1]!.endsWith('…')).toBe(true);
    // The label is sized from the text drawn (the back words included), never measured.
    const back = layout.arrows.find((link) => link.back)!;
    expect(back.labelWidth).toBe(Math.ceil('Nie, klient rezygnuje: wraca do kroku 1'.length * 6.4) + 12);
    expect(layout.arrows.filter((link) => link.label === undefined).every((link) => link.labelWidth === 0)).toBe(true);
    expectInside(layout);
  });

  it('lays out the largest flow (20 blocks, 30 arrows) quickly', () => {
    const blocks = Array.from({ length: 20 }, (_, index) => block(`B${index + 1}`, index === 0 ? 'start' : index === 19 ? 'end' : index % 4 === 2 ? 'decision' : 'action'));
    const arrows: FlowLayoutArrowInput[] = [];
    for (let index = 1; index < 20; index += 1) arrows.push(arrow(`B${index}`, `B${index + 1}`, blocks[index - 1]!.kind === 'decision' ? 'Tak' : undefined));
    for (let index = 3; arrows.length < 30; index += 1) arrows.push(arrow(`B${(index % 18) + 2}`, `B${((index * 7) % 19) + 1}`, 'Nie'));
    const started = performance.now();
    const layout = layoutFlow(blocks, arrows);
    expect(performance.now() - started).toBeLessThan(200);
    expect(layout.blocks).toHaveLength(20);
    expect(layout.arrows).toHaveLength(30);
    expectInside(layout);
  });
});
