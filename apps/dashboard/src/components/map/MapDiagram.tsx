import type { MapEdge, MapNode, MapNodeKind } from '@jerry/contracts';
import { computed, defineComponent, ref, watch, type PropType } from 'vue';
import { fill } from '../../lib/human-text';
import { layoutMap, type LayoutBox } from '../../lib/map-layout';
import type { MapText } from '../../lib/map-text';
import { where } from './data';
import { DiagramViewport } from './DiagramViewport';

/** Room above the boxes for the column headings. */
const HEADER = 28;

/**
 * The paths as a layered diagram: columns by kind from pages to tables, drawn with SVG attributes
 * only. Every item is focusable with a name in words; Enter opens it, the arrow keys move to the
 * item above or below and to the linked item in the next or previous column (one tab stop for the
 * whole diagram). Uncertain links are dashed and also say so in words.
 */
export const MapDiagram = defineComponent({
  name: 'MapDiagram',
  props: {
    nodes: { type: Array as PropType<MapNode[]>, required: true },
    edges: { type: Array as PropType<MapEdge[]>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    /** The item the paths run through, marked in the diagram and focused first. */
    current: { type: String, default: undefined },
    /** Links of an item in the whole map, for its accessible name. */
    degree: { type: Function as PropType<(id: string) => { incoming: number; outgoing: number }>, required: true },
    /** The diagram's accessible name; the paths' by default. */
    label: { type: String, default: undefined },
  },
  emits: { open: (id: string) => typeof id === 'string' },
  setup(props, { emit }) {
    const root = ref<SVGSVGElement | null>(null);
    const layout = computed(() => layoutMap(props.nodes, props.edges));
    const byId = computed(() => new Map(props.nodes.map((node) => [node.id, node])));
    const boxes = computed(() => new Map(layout.value.boxes.map((box) => [box.id, box])));
    const active = ref<string | undefined>(undefined);
    watch(
      () => [props.current, layout.value] as const,
      () => {
        active.value = props.current !== undefined && boxes.value.has(props.current) ? props.current : layout.value.boxes[0]?.id;
      },
      { immediate: true },
    );

    const label = (box: LayoutBox): string => {
      const node = byId.value.get(box.id)!;
      const links = props.degree(box.id);
      const words = fill(props.text.node.aria, { name: node.name, kind: props.text.kind[node.kind].one, incoming: links.incoming, outgoing: links.outgoing });
      return node.certainty === 'uncertain' ? `${words}, ${props.text.node.ariaUncertain}` : words;
    };

    const focus = (id: string): void => {
      active.value = id;
      for (const element of Array.from(root.value?.querySelectorAll<SVGGElement>('[data-map-node]') ?? [])) {
        if (element.dataset['mapNode'] === id) element.focus();
      }
    };

    /** The item an arrow key leads to from `box`, if any. */
    const neighbour = (box: LayoutBox, key: string): string | undefined => {
      const all = layout.value.boxes;
      if (key === 'ArrowUp' || key === 'ArrowDown') {
        const row = box.row + (key === 'ArrowDown' ? 1 : -1);
        return all.find((other) => other.column === box.column && other.row === row)?.id;
      }
      const column = box.column + (key === 'ArrowRight' ? 1 : -1);
      const inColumn = all.filter((other) => other.column === column);
      if (inColumn.length === 0) return undefined;
      const linked = new Set(layout.value.links.flatMap((link) => (link.from === box.id ? [link.to] : link.to === box.id ? [link.from] : [])));
      const candidates = inColumn.some((other) => linked.has(other.id)) ? inColumn.filter((other) => linked.has(other.id)) : inColumn;
      return [...candidates].sort((a, b) => Math.abs(a.y - box.y) - Math.abs(b.y - box.y) || a.row - b.row)[0]?.id;
    };

    const onKeydown = (event: KeyboardEvent, box: LayoutBox): void => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        emit('open', box.id);
        return;
      }
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const next = neighbour(box, event.key);
      if (next !== undefined) focus(next);
    };

    return () => {
      const { width, height, columns, boxes: shown, links } = layout.value;
      const name = props.label ?? props.text.paths.diagramLabel;
      const draw = (size: { width: number; height: number }) => (
          <svg ref={root} class="text-foreground block max-w-none" width={size.width} height={size.height} viewBox={`0 0 ${width} ${height + HEADER}`} role="group" aria-label={name}>
            {columns.map((column) => (
              <text key={column.kind} x={column.x} y={16} class="fill-muted-foreground text-[11px] font-medium" data-map-column={column.kind}>
                {props.text.kind[column.kind as MapNodeKind]?.many ?? column.kind}
              </text>
            ))}
            <g transform={`translate(0 ${HEADER})`}>
              {links.map((link) => (
                <g key={`${link.from}|${link.to}|${link.kind}`} data-map-link={link.certainty}>
                  <path d={link.d} class={link.certainty === 'uncertain' ? 'fill-none stroke-amber-600 dark:stroke-amber-400' : 'stroke-muted-foreground/60 fill-none'} stroke-width="1.5" stroke-dasharray={link.certainty === 'uncertain' ? '6 4' : undefined}>
                    <title>{`${props.text.edge[link.kind as MapEdge['kind']]?.out ?? link.kind}${link.certainty === 'exact' ? '' : ` (${props.text.certainty[link.certainty as 'inferred' | 'uncertain']?.label ?? link.certainty})`}`}</title>
                  </path>
                  {link.certainty === 'uncertain' && (
                    <text x={link.labelX} y={link.labelY - 4} text-anchor="middle" class="fill-amber-800 text-[10px] dark:fill-amber-300">
                      {props.text.certainty.uncertain.label}
                    </text>
                  )}
                </g>
              ))}
              {shown.map((box) => {
                const node = byId.value.get(box.id)!;
                const current = box.id === props.current;
                return (
                  <g
                    key={box.id}
                    transform={`translate(${box.x} ${box.y})`}
                    role="link"
                    tabindex={box.id === active.value ? 0 : -1}
                    aria-label={label(box)}
                    aria-current={current ? 'true' : undefined}
                    data-map-node={box.id}
                    data-kind={box.kind}
                    class="group cursor-pointer outline-none"
                    onClick={() => emit('open', box.id)}
                    onKeydown={(event: KeyboardEvent) => onKeydown(event, box)}
                    onFocus={() => (active.value = box.id)}
                  >
                    <title>{`${node.name} · ${where(node.file, node.line)}`}</title>
                    <rect
                      width={box.width}
                      height={box.height}
                      rx="8"
                      class={current ? 'fill-accent stroke-primary group-hover:stroke-ring group-focus-visible:stroke-ring' : 'fill-card stroke-border group-hover:stroke-ring group-focus-visible:stroke-ring'}
                      stroke-width={current ? 2 : 1}
                      stroke-dasharray={node.certainty === 'uncertain' ? '4 3' : undefined}
                    />
                    <text x="10" y="15" class="fill-muted-foreground text-[10px]">
                      {props.text.kind[node.kind].one}
                      {node.certainty === 'uncertain' ? ` · ${props.text.certainty.uncertain.label}` : ''}
                    </text>
                    {box.lines.map((line, index) => (
                      <text key={index} x="10" y={31 + index * 14} class="fill-foreground text-[12px] font-medium">
                        {line}
                      </text>
                    ))}
                  </g>
                );
              })}
            </g>
          </svg>
      );
      return (
        <div data-map-diagram>
          <DiagramViewport width={width} height={height + HEADER} label={name} text={props.text} draw={draw} />
        </div>
      );
    };
  },
});
