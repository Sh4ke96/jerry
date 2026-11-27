import type { MapNode } from '@jerry/contracts';
import { defineComponent, type PropType } from 'vue';
import { contextLabel, type MapText } from '../../lib/map-text';
import { cn } from '../../lib/utils';
import type { MapScope, MapView } from '../../router';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { where } from './data';
import { CertaintyBadge, ContextBadge, KindBadge, NodeLink } from './parts';

/** The names Core gives the contexts ("AdminApi"), for ids the dashboard has no label for. */
export type ContextNames = ReadonlyMap<string, string>;

/** Items as a list: name (a link to its page), kind, how sure when not exact, and where in the code. */
export const NodeList = defineComponent({
  name: 'NodeList',
  props: {
    nodes: { type: Array as PropType<MapNode[]>, required: true },
    scope: { type: Object as PropType<MapScope>, required: true },
    view: { type: Object as PropType<MapView>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    /** Show each item's kind (lists of mixed kinds). */
    kinds: { type: Boolean, default: false },
  },
  setup(props) {
    return () => (
      <ul class="grid gap-1.5" data-map-list>
        {props.nodes.map((node) => (
          <li key={node.id} class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm" data-map-item={node.id}>
            <NodeLink node={node} scope={props.scope} view={props.view} />
            {props.kinds && <KindBadge kind={node.kind} text={props.text} />}
            {node.certainty !== 'exact' && <CertaintyBadge certainty={node.certainty} text={props.text} />}
            {node.file !== '' && <span class="text-muted-foreground font-mono text-xs [overflow-wrap:anywhere]">{where(node.file, node.line)}</span>}
          </li>
        ))}
      </ul>
    );
  },
});

/** The same items as a table: the accessible equivalent of the lists and the diagram. */
export const NodeTable = defineComponent({
  name: 'NodeTable',
  props: {
    nodes: { type: Array as PropType<MapNode[]>, required: true },
    scope: { type: Object as PropType<MapScope>, required: true },
    view: { type: Object as PropType<MapView>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    contextNames: { type: Object as PropType<ContextNames>, required: true },
  },
  setup(props) {
    return () => {
      const { text } = props;
      return (
        <Table class="map-table" data-map-table>
          <TableCaption>{text.table.caption}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>{text.table.name}</TableHead>
              <TableHead>{text.table.kind}</TableHead>
              <TableHead>{text.table.contexts}</TableHead>
              <TableHead>{text.table.file}</TableHead>
              <TableHead>{text.table.certainty}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.nodes.map((node) => (
              <TableRow key={node.id} data-map-row={node.id}>
                <TableCell class="whitespace-normal">
                  <NodeLink node={node} scope={props.scope} view={props.view} />
                </TableCell>
                <TableCell class="whitespace-normal">{text.kind[node.kind].one}</TableCell>
                <TableCell class="whitespace-normal">{node.contexts.length === 0 ? text.node.noContext : node.contexts.map((id) => contextLabel(id, text, props.contextNames.get(id))).join(', ')}</TableCell>
                <TableCell class="font-mono text-xs whitespace-normal [overflow-wrap:anywhere]">{where(node.file, node.line)}</TableCell>
                <TableCell class="whitespace-normal">
                  {text.certainty[node.certainty].label}
                  {node.reason !== undefined && <span class="text-muted-foreground"> · {node.reason}</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      );
    };
  },
});

/** A node's parts of the system as badges, or "none". */
export const ContextBadges = defineComponent({
  name: 'ContextBadges',
  props: {
    ids: { type: Array as PropType<string[]>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    contextNames: { type: Object as PropType<ContextNames>, required: true },
    class: { type: String, default: undefined },
  },
  setup(props) {
    return () =>
      props.ids.length === 0 ? (
        <span class="text-muted-foreground text-sm">{props.text.node.noContext}</span>
      ) : (
        <span class={cn('flex flex-wrap gap-1', props.class)}>
          {props.ids.map((id) => (
            <ContextBadge key={id} id={id} text={props.text} name={props.contextNames.get(id)} />
          ))}
        </span>
      );
  },
});
