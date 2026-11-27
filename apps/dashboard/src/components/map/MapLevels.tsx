import type { MapEdge, MapEdgeKind, MapNode } from '@jerry/contracts';
import { Workflow } from '@lucide/vue';
import { computed, defineComponent, type PropType } from 'vue';
import { CHIP } from '../../lib/classes';
import { fill } from '../../lib/human-text';
import { contextLabel, type MapText } from '../../lib/map-text';
import { cn } from '../../lib/utils';
import { linkTo, mapHref, type MapScope, type MapView } from '../../router';
import { Fact, Facts } from '../Facts';
import { Section } from '../Section';
import { Button } from '../ui/button';
import { Card, CardContent, CardHeader } from '../ui/card';
import { byKindAndName, EDGE_KINDS, filterContext, groupEntries, groupNodes, MAX_RESULTS, searchNodes, sectionsOf, where, type MapGroupEntry, type MapModel, type MapSection } from './data';
import type { FlowsState } from './flows';
import { NodeFlows } from './MapFlows';
import { ContextBadges, NodeList, NodeTable, type ContextNames } from './MapNodes';
import { CertaintyBadge, ContextBadge, KindBadge, LevelHeading, NodeLink, ResultCount } from './parts';

const levelProps = {
  model: { type: Object as PropType<MapModel>, required: true },
  scope: { type: Object as PropType<MapScope>, required: true },
  view: { type: Object as PropType<MapView>, required: true },
  text: { type: Object as PropType<MapText>, required: true },
  contextNames: { type: Object as PropType<ContextNames>, required: true },
} as const;

/** The title of a first-level entry, in words. */
export function entryTitle(entry: MapGroupEntry, text: MapText, contextNames: ContextNames): string {
  if (entry.kind === 'shared') return text.groups.shared;
  if (entry.kind === 'none') return text.groups.none;
  if (entry.kind === 'repository') return `${text.groups.repository}: ${entry.name}`;
  return contextLabel(entry.id, text, contextNames.get(entry.id));
}

/** The title of a group from its address ("ctx:admin"), also for one the map no longer has. */
export function groupTitle(model: MapModel, group: string, text: MapText, contextNames: ContextNames): string {
  const entry = groupEntries(model).find((candidate) => candidate.group === group);
  return entry === undefined ? group.replace(/^(ctx|repo):/, '') : entryTitle(entry, text, contextNames);
}

/** The first level: one card per part of the system; with a search or a filter, the matching items of the whole map. */
export const MapContexts = defineComponent({
  name: 'MapContexts',
  props: levelProps,
  setup(props) {
    const entries = computed(() => groupEntries(props.model));
    const results = computed(() => filterContext(searchNodes(props.model.map.nodes, props.view.search), props.view.context).sort(byKindAndName));
    return () => {
      const { text, view } = props;
      if (view.search !== undefined || view.context !== undefined) {
        const shown = results.value.slice(0, MAX_RESULTS);
        return (
          <section class="grid gap-3" data-map-level="search">
            <LevelHeading>{text.search.resultsHeading}</LevelHeading>
            <ResultCount>
              {fill(text.search.results, { count: results.value.length })}
              {results.value.length > MAX_RESULTS && ` ${fill(text.search.resultsCapped, { count: MAX_RESULTS })}`}
            </ResultCount>
            {shown.length === 0 ? (
              <p class="text-muted-foreground text-sm">{text.search.noResults}</p>
            ) : view.table === true ? (
              <NodeTable nodes={shown} scope={props.scope} view={view} text={text} contextNames={props.contextNames} />
            ) : (
              <NodeList nodes={shown} scope={props.scope} view={view} text={text} kinds />
            )}
          </section>
        );
      }
      return (
        <section class="grid gap-3" data-map-level="contexts">
          <div class="grid gap-1">
            <LevelHeading>{text.levels.contexts}</LevelHeading>
            <p class="text-muted-foreground text-sm">{text.levels.contextsHint}</p>
          </div>
          {entries.value.length === 0 ? (
            <p class="text-muted-foreground text-sm">{text.groups.empty}</p>
          ) : (
            <ul class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {entries.value.map((entry) => (
                <li key={entry.group}>
                  <a
                    class="bg-card hover:bg-accent/50 focus-visible:ring-ring/50 flex h-full flex-col gap-2 rounded-xl border p-4 text-sm shadow-sm transition-colors outline-none focus-visible:ring-3 motion-reduce:transition-none"
                    data-map-group={entry.group}
                    {...linkTo(mapHref(props.scope, { level: 'group', group: entry.group }))}
                  >
                    <span class="flex flex-wrap items-center gap-2">
                      {entry.kind === 'context' ? (
                        <ContextBadge id={entry.id} text={text} name={props.contextNames.get(entry.id)} />
                      ) : (
                        <span class="font-semibold [overflow-wrap:anywhere]">{entryTitle(entry, text, props.contextNames)}</span>
                      )}
                      {entry.prefix !== null && <code class={CHIP}>{entry.prefix}</code>}
                    </span>
                    <span class="text-muted-foreground">
                      {entry.kind === 'context' ? text.groups.contextHint : entry.kind === 'repository' ? text.groups.repositoryHint : entry.kind === 'shared' ? text.groups.sharedHint : text.groups.noneHint}
                    </span>
                    <span class="flex flex-wrap gap-x-3 gap-y-1">
                      {entry.routes > 0 && <span data-map-routes>{fill(text.groups.routes, { count: entry.routes })}</span>}
                      {entry.models > 0 && <span data-map-models>{fill(text.groups.models, { count: entry.models })}</span>}
                      {entry.kind !== 'context' && <span>{fill(text.groups.nodes, { count: entry.nodes })}</span>}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      );
    };
  },
});

/** A section's heading: "API routes under /admin/recipes", "services", "data models". */
function sectionTitle(section: MapSection, text: MapText): string {
  if (section.kind === 'route') return fill(text.groups.routeGroup, { prefix: section.label ?? '/' });
  if (section.kind === 'class') return section.label === null ? text.kind.class.many : (text.role[section.label] ?? section.label);
  return text.kind[section.kind].many;
}

/** The second level: one part's modules, grouped by kind, routes by their address and classes by role. */
export const MapGroup = defineComponent({
  name: 'MapGroup',
  props: levelProps,
  setup(props) {
    const nodes = computed(() => filterContext(searchNodes(groupNodes(props.model, props.view.group ?? ''), props.view.search), props.view.context));
    const sections = computed(() => sectionsOf(nodes.value));
    return () => {
      const { text, view } = props;
      const listed = sections.value.flatMap((section) => section.nodes);
      const filtered = view.search !== undefined || view.context !== undefined;
      return (
        <section class="grid gap-3" data-map-level="group">
          <LevelHeading>{groupTitle(props.model, view.group ?? '', text, props.contextNames)}</LevelHeading>
          <ResultCount>{fill(text.search.results, { count: listed.length })}</ResultCount>
          {listed.length === 0 ? (
            <p class="text-muted-foreground text-sm">{filtered ? text.search.noResults : text.groups.empty}</p>
          ) : view.table === true ? (
            <NodeTable nodes={listed} scope={props.scope} view={view} text={text} contextNames={props.contextNames} />
          ) : (
            <div class="bg-card rounded-xl border px-4" key={`${view.search ?? ''}|${view.context ?? ''}`}>
              {sections.value.map((section) => (
                <Section key={section.key} defaultOpen={filtered || section.nodes.length <= 25 || sections.value.length === 1} class="map-section" data-map-section={section.key}>
                  {{
                    title: () => (
                      <>
                        <KindBadge kind={section.kind} text={text} many />
                        <span class="[overflow-wrap:anywhere]">{sectionTitle(section, text)}</span>
                        <span class="text-muted-foreground font-normal">({section.nodes.length})</span>
                      </>
                    ),
                    default: () => <NodeList nodes={section.nodes} scope={props.scope} view={view} text={text} />,
                  }}
                </Section>
              ))}
            </div>
          )}
        </section>
      );
    };
  },
});

/** An attribute's value in words: lists joined, booleans as yes or no. */
function attrValue(value: MapNode['attrs'][string]): string {
  if (Array.isArray(value)) return value.join(', ');
  return String(value);
}

interface RelationGroup {
  key: string;
  title: string;
  edges: Array<{ edge: MapEdge; other: MapNode }>;
}

/** The third level: one item with what it is, where it is written, how sure the scanner is, and its links in words. */
export const MapNodePage = defineComponent({
  name: 'MapNodePage',
  props: {
    ...levelProps,
    /** The scope's business flows, for "Flows through this item"; left out, the section is not shown. */
    flows: { type: Object as PropType<FlowsState>, default: undefined },
  },
  setup(props) {
    const node = computed(() => (props.view.node === undefined ? undefined : props.model.byId.get(props.view.node)));
    const relations = computed<RelationGroup[]>(() => {
      const current = node.value;
      if (current === undefined) return [];
      const groups: RelationGroup[] = [];
      const collect = (direction: 'out' | 'in', edges: readonly MapEdge[]): void => {
        for (const kind of EDGE_KINDS) {
          const items = edges
            .filter((edge) => edge.kind === kind)
            .flatMap((edge) => {
              // buildModel indexes only links whose both ends exist; a missing end is skipped, never thrown on.
              const other = props.model.byId.get(direction === 'out' ? edge.to : edge.from);
              return other === undefined ? [] : [{ edge, other }];
            })
            .sort((a, b) => byKindAndName(a.other, b.other) || (a.edge.label ?? '').localeCompare(b.edge.label ?? ''));
          if (items.length > 0) groups.push({ key: `${direction}:${kind}`, title: props.text.edge[kind as MapEdgeKind][direction], edges: items });
        }
      };
      collect('out', props.model.outgoing.get(current.id) ?? []);
      // A link to itself (a model's belongsTo(self::class)) is listed once, with the outgoing links.
      collect(
        'in',
        (props.model.incoming.get(current.id) ?? []).filter((edge) => edge.from !== edge.to),
      );
      return groups;
    });

    return () => {
      const { text, view } = props;
      const current = node.value;
      if (current === undefined) {
        return (
          <section class="grid gap-3" data-map-level="node">
            <LevelHeading>{text.levels.node}</LevelHeading>
            <p class="text-muted-foreground text-sm">{text.node.missing}</p>
          </section>
        );
      }
      const attrs = Object.entries(current.attrs).filter(([, value]) => !(Array.isArray(value) && value.length === 0) && value !== '');
      return (
        <section class="grid gap-4" data-map-level="node" data-map-node-page={current.id}>
          <Card class="gap-4">
            <CardHeader>
              <div class="flex flex-wrap items-center gap-2">
                <LevelHeading>{current.name}</LevelHeading>
                <KindBadge kind={current.kind} text={text} />
                <CertaintyBadge certainty={current.certainty} text={text} />
              </div>
            </CardHeader>
            <CardContent class="grid gap-4">
              <Facts>
                <Fact label={text.node.kind}>{text.kind[current.kind].one}</Fact>
                <Fact label={text.node.contexts}>
                  <ContextBadges ids={current.contexts} text={text} contextNames={props.contextNames} />
                </Fact>
                <Fact label={text.node.file}>
                  <code class={CHIP} data-map-where>
                    {where(current.file, current.line) || '–'}
                  </code>
                </Fact>
                <Fact label={text.node.certainty}>
                  {text.certainty[current.certainty].label}: {text.certainty[current.certainty].hint}
                </Fact>
                {current.reason !== undefined && <Fact label={text.node.reason}>{current.reason}</Fact>}
                {attrs.map(([key, value]) => (
                  <Fact key={key} label={text.node.attr[key] ?? key}>
                    <span class="[overflow-wrap:anywhere]" data-map-attr={key}>
                      {attrValue(value)}
                    </span>
                  </Fact>
                ))}
              </Facts>
              <div>
                <Button size="sm" as="a" data-map-show-paths {...linkTo(mapHref(props.scope, { ...view, level: 'paths', node: current.id, table: undefined }))}>
                  <Workflow />
                  {text.actions.showPaths}
                </Button>
              </div>
            </CardContent>
          </Card>
          <section class="grid gap-2" data-map-relations>
            <h3 class="font-semibold">{text.node.relations}</h3>
            {relations.value.length === 0 ? (
              <p class="text-muted-foreground text-sm">{text.node.noRelations}</p>
            ) : (
              <div class="bg-card rounded-xl border px-4">
                {relations.value.map((group) => (
                  <Section key={group.key} defaultOpen={group.edges.length <= 30} data-map-relation={group.key}>
                    {{
                      title: () => (
                        <>
                          <span>{group.title}</span>
                          <span class="text-muted-foreground font-normal">({group.edges.length})</span>
                        </>
                      ),
                      default: () => (
                        <ul class="grid gap-1.5">
                          {group.edges.map(({ edge, other }) => (
                            <li key={`${edge.from}|${edge.to}|${edge.label ?? ''}|${edge.line}`} class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm" data-map-edge={edge.certainty}>
                              {edge.label !== undefined && <span class="font-mono text-xs [overflow-wrap:anywhere]">{edge.label}</span>}
                              {other.id === current.id ? (
                                <span class="font-medium" data-map-self>
                                  {text.node.self}
                                </span>
                              ) : (
                                <>
                                  <NodeLink node={other} scope={props.scope} view={view} />
                                  <KindBadge kind={other.kind} text={text} />
                                </>
                              )}
                              {edge.certainty !== 'exact' && <CertaintyBadge certainty={edge.certainty} text={text} />}
                              {edge.reason !== undefined && <span class="text-muted-foreground text-xs">{edge.reason}</span>}
                              {edge.file !== '' && <span class={cn('text-muted-foreground font-mono text-xs [overflow-wrap:anywhere]')}>{where(edge.file, edge.line)}</span>}
                            </li>
                          ))}
                        </ul>
                      ),
                    }}
                  </Section>
                ))}
              </div>
            )}
          </section>
          {props.flows !== undefined && <NodeFlows scope={props.scope} text={text} flows={props.flows} nodeId={current.id} />}
        </section>
      );
    };
  },
});
