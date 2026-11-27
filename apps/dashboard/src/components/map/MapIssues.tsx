import type { MapNode, MapUnresolved } from '@jerry/contracts';
import { computed, defineComponent, type PropType } from 'vue';
import { CHIP } from '../../lib/classes';
import { fill } from '../../lib/human-text';
import type { MapText } from '../../lib/map-text';
import type { MapScope, MapView } from '../../router';
import { Section } from '../Section';
import { CERTAINTIES, NODE_KINDS, repoName, searchNodes, type MapModel } from './data';
import { CERTAINTY_ICON, KIND_ICON, LevelHeading, NodeLink, ResultCount } from './parts';

/** Groups by repository and file, in a stable order. */
function byFile<T>(items: readonly T[], key: (item: T) => { repo: string; file: string }): Array<{ key: string; repo: string; file: string; items: T[] }> {
  const groups = new Map<string, { key: string; repo: string; file: string; items: T[] }>();
  for (const item of items) {
    const { repo, file } = key(item);
    const id = `${repo}\u0000${file}`;
    const group = groups.get(id) ?? { key: id, repo, file, items: [] };
    group.items.push(item);
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => a.repo.localeCompare(b.repo) || a.file.localeCompare(b.file));
}

const props = {
  model: { type: Object as PropType<MapModel>, required: true },
  scope: { type: Object as PropType<MapScope>, required: true },
  view: { type: Object as PropType<MapView>, required: true },
  text: { type: Object as PropType<MapText>, required: true },
} as const;

/** A file's heading: the repository too when the map has several. */
function fileTitle(model: MapModel, repo: string, file: string): string {
  return model.map.summary.repositories.length > 1 && repo !== '' ? `${repoName(repo)}/${file}` : file;
}

/** What the scanner saw but could not resolve, grouped by file, with line and reason. */
export const MapUnresolvedList = defineComponent({
  name: 'MapUnresolvedList',
  props,
  setup(props) {
    const items = computed(() => {
      const words = (props.view.search ?? '').toLowerCase().split(/\s+/).filter((word) => word !== '');
      const all = props.model.map.unresolved;
      return words.length === 0 ? all : all.filter((item) => words.every((word) => `${item.file}\n${item.text}\n${item.reason}`.toLowerCase().includes(word)));
    });
    return () => {
      const { text } = props;
      const total = props.model.map.summary.unresolved;
      return (
        <section class="grid gap-3" data-map-level="unresolved">
          <div class="grid gap-1">
            <LevelHeading>{text.levels.unresolved}</LevelHeading>
            <p class="text-muted-foreground text-sm">{text.issues.unresolvedHint}</p>
          </div>
          <ResultCount>
            {fill(text.search.results, { count: items.value.length })}
            {total > props.model.map.unresolved.length && ` (${fill(text.actions.unresolved, { count: total })})`}
          </ResultCount>
          {items.value.length === 0 ? (
            <p class="text-muted-foreground text-sm">{text.issues.none}</p>
          ) : (
            <div class="grid gap-3">
              {byFile<MapUnresolved>(items.value, (item) => item).map((group) => (
                <section key={group.key} class="bg-card grid gap-1.5 rounded-lg border p-3" data-map-file={group.file}>
                  <h3 class="font-mono text-xs font-medium [overflow-wrap:anywhere]">{fileTitle(props.model, group.repo, group.file)}</h3>
                  <ul class="grid gap-1">
                    {group.items.map((item, index) => (
                      <li key={index} class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm" data-map-unresolved={item.kind}>
                        <span class="text-muted-foreground text-xs">{fill(text.issues.line, { line: item.line })}</span>
                        <span class="text-xs font-medium">{text.issues.unresolvedKind[item.kind] ?? item.kind}</span>
                        {item.text !== '' && <code class={CHIP}>{item.text}</code>}
                        <span class="text-muted-foreground">{item.reason}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </section>
      );
    };
  },
});

/** Front-end requests that match no API route, and API routes no request reaches, grouped by file. */
export const MapUnlinkedList = defineComponent({
  name: 'MapUnlinkedList',
  props,
  setup(props) {
    const resolve = (ids: readonly string[]): MapNode[] => searchNodes(ids.map((id) => props.model.byId.get(id)).filter((node): node is MapNode => node !== undefined), props.view.search);
    const requests = computed(() => resolve(props.model.map.unlinked.requests));
    const routes = computed(() => resolve(props.model.map.unlinked.routes));
    const part = (title: string, nodes: MapNode[], marker: string) => (
      <section class="grid gap-2" data-map-unlinked={marker}>
        <h3 class="font-semibold">
          {title} <span class="text-muted-foreground font-normal">({nodes.length})</span>
        </h3>
        {nodes.length === 0 ? (
          <p class="text-muted-foreground text-sm">{props.text.issues.none}</p>
        ) : (
          byFile(nodes, (node) => node).map((group) => (
            <section key={group.key} class="bg-card grid gap-1.5 rounded-lg border p-3" data-map-file={group.file}>
              <h4 class="font-mono text-xs font-medium [overflow-wrap:anywhere]">{fileTitle(props.model, group.repo, group.file)}</h4>
              <ul class="grid gap-1">
                {group.items.map((node) => (
                  <li key={node.id} class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
                    <NodeLink node={node} scope={props.scope} view={props.view} />
                    <span class="text-muted-foreground text-xs">{fill(props.text.issues.line, { line: node.line })}</span>
                    {node.reason !== undefined && <span class="text-muted-foreground">{node.reason}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </section>
    );
    return () => (
      <section class="grid gap-4" data-map-level="unlinked">
        <div class="grid gap-1">
          <LevelHeading>{props.text.levels.unlinked}</LevelHeading>
          <p class="text-muted-foreground text-sm">{props.text.issues.unlinkedHint}</p>
        </div>
        <ResultCount>{fill(props.text.search.results, { count: requests.value.length + routes.value.length })}</ResultCount>
        {part(props.text.issues.requests, requests.value, 'requests')}
        {part(props.text.issues.routes, routes.value, 'routes')}
      </section>
    );
  },
});

/** What the icons, words and lines of the map mean: every kind and certainty with its icon and name. */
export const MapLegend = defineComponent({
  name: 'MapLegend',
  props: { text: { type: Object as PropType<MapText>, required: true } },
  setup(props) {
    return () => {
      const { text } = props;
      return (
        <Section dense class="map-legend" data-map-legend>
          {{
            title: () => <span>{text.legend.heading}</span>,
            default: () => (
              <div class="grid gap-3 sm:grid-cols-2">
                <div class="grid gap-1">
                  <p class="text-xs font-medium">{text.legend.kinds}</p>
                  <ul class="grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
                    {NODE_KINDS.map((kind) => {
                      const Icon = KIND_ICON[kind];
                      return (
                        <li key={kind} class="flex items-center gap-1.5" data-legend-kind={kind}>
                          <Icon class="size-3.5 shrink-0" aria-hidden="true" />
                          {text.kind[kind].one}
                        </li>
                      );
                    })}
                  </ul>
                </div>
                <div class="grid content-start gap-1">
                  <p class="text-xs font-medium">{text.legend.certainties}</p>
                  <ul class="grid gap-1 text-xs">
                    {CERTAINTIES.map((certainty) => {
                      const Icon = CERTAINTY_ICON[certainty];
                      return (
                        <li key={certainty} class="flex items-center gap-1.5" data-legend-certainty={certainty}>
                          <Icon class="size-3.5 shrink-0" aria-hidden="true" />
                          <span class="font-medium">{text.certainty[certainty].label}</span>: {text.certainty[certainty].hint}
                        </li>
                      );
                    })}
                    <li class="flex items-center gap-1.5">
                      <svg width="28" height="8" viewBox="0 0 28 8" aria-hidden="true" class="shrink-0">
                        <path d="M 0 4 L 28 4" class="fill-none stroke-amber-600 dark:stroke-amber-400" stroke-width="1.5" stroke-dasharray="6 4" />
                      </svg>
                      {text.legend.dashed}
                    </li>
                  </ul>
                </div>
              </div>
            ),
          }}
        </Section>
      );
    };
  },
});
