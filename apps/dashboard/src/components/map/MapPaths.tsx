import { ArrowRight } from '@lucide/vue';
import { computed, defineComponent, type PropType } from 'vue';
import { fill } from '../../lib/human-text';
import type { MapText } from '../../lib/map-text';
import { navigate, type MapScope, type MapView } from '../../router';
import { DIAGRAM_MAX_NODES, pathGraph, pathsThrough, where, type MapModel } from './data';
import { MapDiagram } from './MapDiagram';
import { NodeTable, type ContextNames } from './MapNodes';
import { LevelHeading, NodeLink, nodeHref, ResultCount } from './parts';

/**
 * Every path through one item: the chains as readable rows, from the page a person uses through
 * the request, the API route, the action and the classes to the model and its table, each step a
 * link with its file and line in text; then the same paths as a diagram, or as a table one click
 * away.
 */
export const MapPaths = defineComponent({
  name: 'MapPaths',
  props: {
    model: { type: Object as PropType<MapModel>, required: true },
    scope: { type: Object as PropType<MapScope>, required: true },
    view: { type: Object as PropType<MapView>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    contextNames: { type: Object as PropType<ContextNames>, required: true },
  },
  setup(props) {
    const found = computed(() => pathsThrough(props.model, props.view.node ?? ''));
    const graph = computed(() => pathGraph(found.value.paths));
    const degree = (id: string) => ({ incoming: props.model.incoming.get(id)?.length ?? 0, outgoing: props.model.outgoing.get(id)?.length ?? 0 });

    return () => {
      const { text, view } = props;
      const node = view.node === undefined ? undefined : props.model.byId.get(view.node);
      if (node === undefined) {
        return (
          <section class="grid gap-3" data-map-level="paths">
            <LevelHeading>{text.levels.paths}</LevelHeading>
            <p class="text-muted-foreground text-sm">{text.node.missing}</p>
          </section>
        );
      }
      const { paths, capped } = found.value;
      return (
        <section class="grid gap-4" data-map-level="paths" data-map-paths-of={node.id}>
          <div class="grid gap-1">
            <LevelHeading>{fill(text.paths.heading, { name: node.name })}</LevelHeading>
            <p class="text-muted-foreground text-sm">{text.paths.hint}</p>
            {node.kind === 'controller' && <p class="text-muted-foreground text-sm">{text.node.controllerPaths}</p>}
          </div>
          <ResultCount>
            {fill(text.paths.count, { count: paths.length })}
            {capped && ` ${text.paths.capped}`}
          </ResultCount>
          {paths.length === 0 ? (
            <p class="text-muted-foreground text-sm">{text.paths.none}</p>
          ) : view.table === true ? (
            <NodeTable nodes={graph.value.nodes} scope={props.scope} view={view} text={text} contextNames={props.contextNames} />
          ) : (
            <>
              <ol class="grid gap-2" data-map-chains>
                {paths.map((path, index) => (
                  <li key={index} class="bg-card rounded-lg border p-3" data-map-chain={index}>
                    <span class="sr-only">{fill(text.paths.path, { number: index + 1 })}: </span>
                    <ol class="flex flex-wrap items-start gap-x-1 gap-y-2">
                      {path.nodes.map((step, position) => {
                        const edge = position > 0 ? path.edges[position - 1] : undefined;
                        return (
                          <li key={`${position}:${step.id}`} class="flex min-w-0 items-start gap-1" data-map-step={step.kind}>
                            {edge !== undefined && (
                              <span class="text-muted-foreground flex items-center gap-1 pt-0.5 text-xs" data-map-step-link={edge.certainty}>
                                <ArrowRight class="size-3 shrink-0" aria-hidden="true" />
                                <span>{text.edge[edge.kind].out}</span>
                                {edge.certainty !== 'exact' && <span class={edge.certainty === 'uncertain' ? 'font-medium text-amber-800 dark:text-amber-300' : ''}>({text.certainty[edge.certainty].label})</span>}
                              </span>
                            )}
                            <span class={step.id === node.id ? 'bg-accent grid min-w-0 rounded px-1.5 py-0.5' : 'grid min-w-0 px-1.5 py-0.5'}>
                              <NodeLink node={step} scope={props.scope} view={view} class="text-sm" />
                              <span class="text-muted-foreground text-xs">{text.kind[step.kind].one}</span>
                              {step.file !== '' && <span class="text-muted-foreground font-mono text-[11px] [overflow-wrap:anywhere]">{where(step.file, step.line)}</span>}
                            </span>
                          </li>
                        );
                      })}
                    </ol>
                  </li>
                ))}
              </ol>
              <section class="grid gap-2" data-map-diagram-section>
                <h3 class="font-semibold">{text.paths.diagram}</h3>
                {graph.value.nodes.length > DIAGRAM_MAX_NODES ? (
                  <p class="text-muted-foreground text-sm" data-map-too-big>
                    {fill(text.paths.tooBig, { count: graph.value.nodes.length, max: DIAGRAM_MAX_NODES })}
                  </p>
                ) : (
                  <MapDiagram nodes={graph.value.nodes} edges={graph.value.edges} text={text} current={node.id} degree={degree} onOpen={(id: string) => navigate(nodeHref(props.scope, view, id))} />
                )}
              </section>
            </>
          )}
        </section>
      );
    };
  },
});
