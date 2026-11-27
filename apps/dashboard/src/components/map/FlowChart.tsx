import { FLOW_LIMITS, type FlowArrow, type FlowBlock, type FlowBlockKind } from '@jerry/contracts';
import { computed, defineComponent, ref, useId, watch, type PropType } from 'vue';
import { FLOW_INPUT_SLANT, FLOW_LABEL_HEIGHT, layoutFlow, type FlowLayoutArrow, type FlowLayoutBlock } from '../../lib/flow-layout';
import { fill } from '../../lib/human-text';
import type { MapText } from '../../lib/map-text';
import { DiagramViewport } from './DiagramViewport';

/**
 * A business flow as a flowchart, top-down from its start: pill-shaped start and end, a
 * parallelogram for what a person enters or sees, a rectangle for an action and a diamond for a
 * decision, each with its kind in words; arrows with their labels ("Tak", "Nie") on a card-coloured
 * background, and arrows that lead back dashed and said in words. Drawn with the dashboard's tokens
 * as Tailwind classes and SVG attributes only, like the map's diagram, so light and dark both work.
 *
 * Keyboard (one tab stop for the whole chart, the focused block keeps it):
 * - ArrowDown follows the block's first arrow out; ArrowUp goes back along its first arrow in.
 * - ArrowRight and ArrowLeft move between a decision's answers: on a block reached from a decision,
 *   to the block of that decision's next / previous arrow (wrapping around); on a decision itself, to
 *   its first / last answer. Elsewhere ArrowRight is ArrowDown and ArrowLeft is ArrowUp.
 * - Home goes to the start, End to the first end block.
 * - Enter or Space (and a click) ask the page to show the block's step in the story.
 */

const SHAPE_CLASS: Record<FlowBlockKind, string> = {
  start: 'fill-muted stroke-border group-hover:stroke-ring group-focus-visible:stroke-ring group-focus-visible:stroke-[3]',
  end: 'fill-muted stroke-border group-hover:stroke-ring group-focus-visible:stroke-ring group-focus-visible:stroke-[3]',
  input: 'fill-card stroke-border group-hover:stroke-ring group-focus-visible:stroke-ring group-focus-visible:stroke-[3]',
  action: 'fill-card stroke-border group-hover:stroke-ring group-focus-visible:stroke-ring group-focus-visible:stroke-[3]',
  decision: 'fill-accent stroke-primary group-hover:stroke-ring group-focus-visible:stroke-ring group-focus-visible:stroke-[3]',
};

/** A sentence ends once: "Czy e-mail jest poprawny?" gets no extra full stop. */
const sentence = (text: string): string => (/[.?!…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

export const FlowChart = defineComponent({
  name: 'FlowChart',
  props: {
    blocks: { type: Array as PropType<FlowBlock[]>, required: true },
    arrows: { type: Array as PropType<FlowArrow[]>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    /** The flow's own language, for its texts and labels. */
    language: { type: String, default: undefined },
  },
  emits: { open: (id: string) => typeof id === 'string' },
  setup(props, { emit }) {
    const root = ref<SVGSVGElement | null>(null);
    // One arrowhead per chart: two charts on a page never share a marker id.
    const markerId = `flow-arrow-${(useId() ?? 'chart').replace(/[^\w-]/g, '-')}`;
    const tooBig = computed(() => props.blocks.length > FLOW_LIMITS.blocks || props.arrows.length > FLOW_LIMITS.arrows);
    const numberOf = computed(() => new Map(props.blocks.map((block, index) => [block.id, index + 1])));
    const backWords = (to: string): string => fill(props.text.flows.chartBack, { number: numberOf.value.get(to) ?? 0 });
    const layout = computed(() =>
      tooBig.value
        ? null
        : layoutFlow(props.blocks, props.arrows, {
            labelOf: (arrow, back) => (back ? (arrow.label === undefined ? backWords(arrow.to) : `${arrow.label}: ${backWords(arrow.to)}`) : arrow.label),
          }),
    );
    const byId = computed(() => new Map(props.blocks.map((block) => [block.id, block])));
    const outgoing = (id: string): FlowLayoutArrow[] => layout.value?.arrows.filter((arrow) => arrow.from === id) ?? [];
    const incoming = (id: string): FlowLayoutArrow[] => {
      const all = layout.value?.arrows.filter((arrow) => arrow.to === id) ?? [];
      return [...all.filter((arrow) => !arrow.back), ...all.filter((arrow) => arrow.back)];
    };
    const startId = computed(() => props.blocks.find((block) => block.kind === 'start')?.id ?? props.blocks[0]?.id);

    const active = ref<string | undefined>(undefined);
    watch(
      () => layout.value,
      () => {
        if (active.value === undefined || !byId.value.has(active.value)) active.value = startId.value;
      },
      { immediate: true },
    );

    const label = (block: FlowLayoutBlock): string => {
      const { text } = props;
      const source = byId.value.get(block.id)!;
      const kind = text.flows.blockKind[source.kind] ?? source.kind;
      const head = sentence(fill(text.flows.chartBlock, { number: numberOf.value.get(block.id) ?? 0, kind, text: source.text }));
      const ways = outgoing(block.id).map((arrow) => {
        const where = fill(arrow.back ? text.flows.chartBackTo : text.flows.chartTo, { number: numberOf.value.get(arrow.to) ?? 0 });
        return arrow.label === undefined ? where : `${arrow.label} ${where}`;
      });
      return ways.length === 0 ? head : `${head} ${ways.join(', ')}.`;
    };

    const focus = (id: string): void => {
      active.value = id;
      for (const element of Array.from(root.value?.querySelectorAll<SVGGElement>('[data-flow-block]') ?? [])) {
        if (element.dataset['flowBlock'] === id) element.focus();
      }
    };

    /** The answers of the first decision that leads to `id`, in arrow order, and where `id` is among them. */
    const siblings = (id: string): { targets: string[]; at: number } | null => {
      const decision = incoming(id).find((arrow) => byId.value.get(arrow.from)?.kind === 'decision');
      if (decision === undefined) return null;
      const targets = [...new Set(outgoing(decision.from).map((arrow) => arrow.to))];
      return targets.length < 2 ? null : { targets, at: targets.indexOf(id) };
    };

    const neighbour = (id: string, key: string): string | undefined => {
      const down = (): string | undefined => {
        const out = outgoing(id);
        return (out.find((arrow) => !arrow.back) ?? out[0])?.to;
      };
      const up = (): string | undefined => incoming(id)[0]?.from;
      if (key === 'ArrowDown') return down();
      if (key === 'ArrowUp') return up();
      if (key === 'Home') return startId.value;
      if (key === 'End') return props.blocks.find((block) => block.kind === 'end')?.id;
      const step = key === 'ArrowRight' ? 1 : -1;
      const among = siblings(id);
      if (among !== null) return among.targets[(among.at + step + among.targets.length) % among.targets.length];
      if (byId.value.get(id)?.kind === 'decision') {
        const answers = outgoing(id).map((arrow) => arrow.to);
        return step === 1 ? answers[0] : answers[answers.length - 1];
      }
      return step === 1 ? down() : up();
    };

    const onKeydown = (event: KeyboardEvent, id: string): void => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        emit('open', id);
        return;
      }
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = neighbour(id, event.key);
      if (next !== undefined && next !== id) focus(next);
    };

    const shape = (block: FlowLayoutBlock) => {
      const { width: w, height: h } = block;
      const kind = (block.kind in SHAPE_CLASS ? block.kind : 'action') as FlowBlockKind;
      const common = { class: SHAPE_CLASS[kind], 'stroke-width': kind === 'decision' ? 2 : 1.5 };
      if (kind === 'start' || kind === 'end') return <rect width={w} height={h} rx={h / 2} {...common} />;
      if (kind === 'input') return <polygon points={`${FLOW_INPUT_SLANT},0 ${w},0 ${w - FLOW_INPUT_SLANT},${h} 0,${h}`} {...common} />;
      if (kind === 'decision') return <polygon points={`${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`} {...common} />;
      return <rect width={w} height={h} rx="8" {...common} />;
    };

    const arrowLabel = (arrow: FlowLayoutArrow, index: number) => {
      if (arrow.labelWidth === 0) return null;
      return (
        <g key={`label|${index}`} data-flow-arrow-label={arrow.back ? 'back' : 'forward'} data-flow-arrow-from={arrow.from} data-flow-arrow-to={arrow.to}>
          <rect x={arrow.labelX - arrow.labelWidth / 2} y={arrow.labelY - FLOW_LABEL_HEIGHT / 2} width={arrow.labelWidth} height={FLOW_LABEL_HEIGHT} rx="4" class="fill-card" />
          <text x={arrow.labelX} y={arrow.labelY + 4} text-anchor="middle" class={arrow.back ? 'fill-muted-foreground text-[11px]' : 'fill-foreground text-[11px] font-medium'}>
            {arrow.label !== undefined && <tspan lang={props.language}>{arrow.label}</tspan>}
            {arrow.back && `${arrow.label === undefined ? '' : ': '}${backWords(arrow.to)}`}
          </text>
        </g>
      );
    };

    return () => {
      const { text } = props;
      if (tooBig.value) {
        return (
          <p class="text-muted-foreground text-sm" data-flow-chart-too-big>
            {fill(text.flows.chartTooBig, { blocks: props.blocks.length, arrows: props.arrows.length, maxBlocks: FLOW_LIMITS.blocks, maxArrows: FLOW_LIMITS.arrows })}
          </p>
        );
      }
      const current = layout.value!;
      if (current.blocks.length === 0) {
        return (
          <p class="text-muted-foreground text-sm" data-flow-chart-empty>
            {text.flows.chartEmpty}
          </p>
        );
      }
      const draw = (size: { width: number; height: number }) => (
          <svg ref={root} class="text-foreground block max-w-none" width={size.width} height={size.height} viewBox={`0 0 ${current.width} ${current.height}`} role="group" aria-label={text.flows.chartLabel}>
            <defs>
              <marker id={markerId} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 0 0 L 10 5 L 0 10 z" class="fill-muted-foreground" />
              </marker>
            </defs>
            {current.arrows.map((arrow, index) => (
              <g key={`${index}|${arrow.from}|${arrow.to}`} data-flow-arrow={arrow.back ? 'back' : 'forward'} data-flow-arrow-from={arrow.from} data-flow-arrow-to={arrow.to}>
                <path d={arrow.d} class="stroke-muted-foreground/60 fill-none" stroke-width="1.5" stroke-dasharray={arrow.back ? '6 4' : undefined} marker-end={`url(#${markerId})`}>
                  <title>{fill(text.flows.chartArrow, { from: numberOf.value.get(arrow.from) ?? 0, to: numberOf.value.get(arrow.to) ?? 0 })}</title>
                </path>
              </g>
            ))}
            {current.arrows.map(arrowLabel)}
            {current.blocks.map((block) => {
              const source = byId.value.get(block.id)!;
              const lines = block.lines.length;
              const middle = block.height / 2;
              return (
                <g
                  key={block.id}
                  transform={`translate(${block.x} ${block.y})`}
                  role="button"
                  tabindex={block.id === active.value ? 0 : -1}
                  aria-label={label(block)}
                  data-flow-block={block.id}
                  data-kind={source.kind}
                  class="group cursor-pointer outline-none"
                  onClick={() => emit('open', block.id)}
                  onKeydown={(event: KeyboardEvent) => onKeydown(event, block.id)}
                  onFocus={() => (active.value = block.id)}
                >
                  <title lang={props.language}>{source.text}</title>
                  {shape(block)}
                  <text x={block.width / 2} y={middle - 10 - (lines - 1) * 7} text-anchor="middle" class="fill-muted-foreground text-[10px]" data-flow-block-kind>
                    {text.flows.blockKind[source.kind] ?? source.kind}
                  </text>
                  {block.lines.map((line, index) => (
                    <text key={index} x={block.width / 2} y={middle + 6 - (lines - 1) * 7 + index * 14} text-anchor="middle" lang={props.language} class="fill-foreground text-[12px] font-medium">
                      {line}
                    </text>
                  ))}
                </g>
              );
            })}
          </svg>
      );
      return (
        <div data-flow-chart>
          <DiagramViewport width={current.width} height={current.height} label={text.flows.chartLabel} text={text} draw={draw} />
        </div>
      );
    };
  },
});
