import type { MapResponse } from '@jerry/contracts';
import { EMOJI } from '@jerry/contracts/emoji';
import { ChevronRight, List, Map as MapIcon, TableProperties } from '@lucide/vue';
import { computed, defineComponent, nextTick, onMounted, onUnmounted, ref, watch, type PropType } from 'vue';
import { api, HttpError, SignedOutError } from '../api';
import { Emoji } from '../components/Emoji';
import { buildModel, MAP_POLL_MS, readMapResponse, scopeRequest } from '../components/map/data';
import { readFlowList, type FlowsState } from '../components/map/flows';
import { FlowsCard, MapFlowList, MapFlowPage } from '../components/map/MapFlows';
import { MapHeader } from '../components/map/MapHeader';
import { MapLegend, MapUnlinkedList, MapUnresolvedList } from '../components/map/MapIssues';
import { groupTitle, MapContexts, MapGroup, MapNodePage } from '../components/map/MapLevels';
import { MapPaths } from '../components/map/MapPaths';
import { mapLanguage } from '../components/map/parts';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Loading } from '../components/ui/spinner';
import { fill } from '../lib/human-text';
import { contextLabel, mapText } from '../lib/map-text';
import { projectName } from '../lib/tasks';
import { linkTo, mapHref, navigate, replaceRoute, type MapScope, type MapView } from '../router';
import { state } from '../state';

/** The context filter's value for "every part". */
const ALL = '*';

/** The name a map is shown under: the repository's folder or the workspace's name. */
export function mapScopeName(scope: MapScope): string {
  return scope.kind === 'repo' ? projectName(scope.root) : scope.name;
}

/** The place one level up: an item goes back to its part, a flow to the flows, a part and the lists to the parts. */
export function upFrom(view: MapView): MapView | null {
  const keep = { ...(view.search === undefined ? {} : { search: view.search }), ...(view.context === undefined ? {} : { context: view.context }) };
  switch (view.level) {
    case 'paths':
      return { ...keep, level: 'node', node: view.node, ...(view.group === undefined ? {} : { group: view.group }) };
    case 'node':
      return view.group === undefined ? { ...keep, level: 'contexts' } : { ...keep, level: 'group', group: view.group };
    case 'flow':
      return { ...keep, level: 'flows' };
    case 'group':
    case 'unresolved':
    case 'unlinked':
    case 'flows':
      return { ...keep, level: 'contexts' };
    case 'contexts':
      return view.search !== undefined || view.context !== undefined ? { level: 'contexts' } : null;
  }
}

/**
 * The project map of a repository or a workspace, in levels: the parts of the system, one part's
 * modules, one item, and every path through it as chains and as a diagram. Where the user is lives
 * in the address, so Back and shared links work. The map is read here only, never by the
 * dashboard's regular refresh; while a scan runs the view asks again every few seconds.
 */
export const ProjectMap = defineComponent({
  name: 'ProjectMap',
  props: {
    scope: { type: Object as PropType<MapScope>, required: true },
    view: { type: Object as PropType<MapView>, required: true },
  },
  setup(props) {
    const text = computed(() => mapText(mapLanguage()));
    const answer = ref<MapResponse | null>(null);
    const notServed = ref(false);
    const loadError = ref<string | null>(null);
    const actionError = ref<string | null>(null);
    const busy = ref(false);
    const root = ref<HTMLElement | null>(null);
    /** The scope's business flows: read here only, from their own route, never from the map's answer. */
    const flows = ref<FlowsState>({ status: 'loading', flows: [], mapStale: false, error: null });
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    const schedule = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (!stopped && answer.value?.scanning === true) timer = setTimeout(() => void load(), MAP_POLL_MS);
    };

    const failure = (error: unknown): string | null => {
      if (error instanceof SignedOutError) {
        state.phase = 'signed-out';
        return null;
      }
      if (error instanceof HttpError && error.status === 404) {
        notServed.value = true;
        return null;
      }
      return error instanceof Error ? error.message : String(error);
    };

    async function load(): Promise<void> {
      try {
        answer.value = readMapResponse(await api.projectMap(scopeRequest(props.scope)));
        loadError.value = null;
      } catch (error) {
        loadError.value = failure(error);
      }
      schedule();
    }

    /** The user's Rescan (or first Scan): a read-only scan in Core; the answer says whether it runs. */
    const rescan = async (): Promise<void> => {
      busy.value = true;
      actionError.value = null;
      try {
        answer.value = readMapResponse(await api.scanProjectMap(scopeRequest(props.scope)));
      } catch (error) {
        actionError.value = failure(error);
      } finally {
        busy.value = false;
      }
      schedule();
    };

    /** The flows of the scope; an older Core without them answers 404 and the map works on without them. */
    async function loadFlows(): Promise<void> {
      try {
        const list = readFlowList(await api.flows(scopeRequest(props.scope)));
        flows.value = { status: 'ready', flows: list.flows, mapStale: list.mapStale, error: null };
      } catch (error) {
        if (error instanceof SignedOutError) {
          state.phase = 'signed-out';
          return;
        }
        if (error instanceof HttpError && error.status === 404) flows.value = { status: 'unavailable', flows: [], mapStale: false, error: null };
        else flows.value = { ...flows.value, status: 'error', error: error instanceof Error ? error.message : String(error) };
      }
    }

    // A flow's freshness is "checking" while the map is rescanned: read the flows again once the scan ends.
    const scanning = computed(() => answer.value !== null && (answer.value.scanning || answer.value.map?.summary.scanning === true));
    watch(scanning, (now, before) => {
      if (before && !now && flows.value.status !== 'unavailable') void loadFlows();
    });

    onMounted(() => {
      void load();
      void loadFlows();
    });
    onUnmounted(() => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
    });

    const model = computed(() => (answer.value?.map == null ? null : buildModel(answer.value.map)));
    const contextNames = computed(() => new Map((model.value?.map.summary.contexts ?? []).map((context) => [context.id, context.name])));
    const contextIds = computed(() => {
      const ids = new Set((model.value?.map.summary.contexts ?? []).map((context) => context.id));
      for (const node of model.value?.map.nodes ?? []) for (const id of node.contexts) ids.add(id);
      return [...ids];
    });

    const go = (view: MapView): void => navigate(mapHref(props.scope, view));
    const change = (patch: Partial<MapView>): void => {
      const view: MapView = { ...props.view, ...patch };
      for (const key of Object.keys(patch) as Array<keyof MapView>) if (patch[key] === undefined) delete view[key];
      replaceRoute(mapHref(props.scope, view));
    };

    // After every move in the map, the new level's heading takes the focus; not while the user types a search.
    watch(
      () => `${props.view.level}|${props.view.group ?? ''}|${props.view.node ?? ''}|${props.view.flow ?? ''}`,
      async () => {
        await nextTick();
        if (document.activeElement?.id === 'map-search') return;
        root.value?.querySelector<HTMLElement>('[data-map-heading]')?.focus();
      },
    );

    const onKeydown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target !== null && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      const up = upFrom(props.view);
      if (up === null) return;
      event.preventDefault();
      go(up);
    };

    const breadcrumb = () => {
      const view = props.view;
      const current = model.value;
      if (current === null || (view.level === 'contexts' && view.search === undefined && view.context === undefined)) return null;
      const node = view.node === undefined ? undefined : current.byId.get(view.node);
      const crumbs: Array<{ label: string; href: string | null }> = [{ label: text.value.levels.contexts, href: mapHref(props.scope) }];
      if (view.group !== undefined) crumbs.push({ label: groupTitle(current, view.group, text.value, contextNames.value), href: mapHref(props.scope, { level: 'group', group: view.group }) });
      if (view.level === 'paths' && node !== undefined) crumbs.push({ label: node.name, href: mapHref(props.scope, { ...view, level: 'node', table: undefined }) });
      // The list of flows is a link from a flow's page only, never to itself.
      if (view.level === 'flows' || view.level === 'flow') crumbs.push({ label: text.value.flows.heading, href: view.level === 'flow' ? mapHref(props.scope, { level: 'flows' }) : null });
      // The part the user is in is not a link to itself.
      if (view.level === 'group') crumbs[crumbs.length - 1]!.href = null;
      return (
        <nav aria-label={text.value.levels.up} class="text-muted-foreground flex flex-wrap items-center gap-1 text-sm" data-map-breadcrumb>
          {crumbs.map((crumb, index) => (
            <span key={index} class="flex min-w-0 items-center gap-1">
              {index > 0 && <ChevronRight class="size-3.5 shrink-0" aria-hidden="true" />}
              {crumb.href === null ? (
                <span class="text-foreground [overflow-wrap:anywhere]">{crumb.label}</span>
              ) : (
                <a class="hover:text-foreground [overflow-wrap:anywhere] underline-offset-4 hover:underline" {...linkTo(crumb.href)}>
                  {crumb.label}
                </a>
              )}
            </span>
          ))}
        </nav>
      );
    };

    const toolbar = () => {
      const view = props.view;
      const labels = text.value;
      const tables = view.level === 'group' || view.level === 'paths' || (view.level === 'contexts' && (view.search !== undefined || view.context !== undefined));
      return (
        <div class="grid gap-2" data-map-toolbar>
          <div class="flex flex-wrap items-end gap-3">
            <div class="grid min-w-48 flex-1 gap-1.5">
              <Label for="map-search">{labels.search.label}</Label>
              <Input
                id="map-search"
                type="search"
                autocomplete="off"
                spellcheck={false}
                placeholder={labels.search.placeholder}
                modelValue={view.search ?? ''}
                onUpdate:modelValue={(value: string) => {
                  const search = value.trim() === '' ? undefined : value;
                  // An item's or a flow's page has nothing to filter: searching there shows the results of its part, or of the whole map.
                  if (search !== undefined && (view.level === 'node' || view.level === 'paths' || view.level === 'flows' || view.level === 'flow')) {
                    go(view.group === undefined ? { level: 'contexts', search, ...(view.context === undefined ? {} : { context: view.context }) } : { level: 'group', group: view.group, search, ...(view.context === undefined ? {} : { context: view.context }) });
                    return;
                  }
                  change({ search });
                }}
                onKeydown={(event: KeyboardEvent) => {
                  if (event.key === 'Escape' && (view.search ?? '') !== '') {
                    event.preventDefault();
                    change({ search: undefined });
                  }
                }}
              />
            </div>
            {contextIds.value.length > 0 && (
              <div class="grid gap-1.5">
                <Label for="map-context">{labels.search.context}</Label>
                <Select modelValue={view.context ?? ALL} onUpdate:modelValue={(value: string) => change({ context: value === ALL ? undefined : value })}>
                  <SelectTrigger id="map-context" class="w-56 max-w-full" data-map-context-filter>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>{labels.search.allContexts}</SelectItem>
                    {contextIds.value.map((id) => (
                      <SelectItem key={id} value={id}>
                        {contextLabel(id, labels, contextNames.value.get(id))}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {tables && (
              <Button variant="outline" size="sm" as="a" class="mb-0.5" data-map-table-toggle {...linkTo(mapHref(props.scope, { ...view, table: view.table === true ? undefined : true }))}>
                {view.table === true ? <List /> : <TableProperties />}
                {view.table === true ? labels.actions.listView : labels.actions.tableView}
              </Button>
            )}
          </div>
          <MapLegend text={labels} />
        </div>
      );
    };

    const level = () => {
      const current = model.value!;
      const shared = { model: current, scope: props.scope, view: props.view, text: text.value, contextNames: contextNames.value };
      const flowsShared = { scope: props.scope, text: text.value, flows: flows.value };
      switch (props.view.level) {
        case 'contexts':
          return (
            <>
              <MapContexts {...shared} />
              {props.view.search === undefined && props.view.context === undefined && <FlowsCard {...flowsShared} />}
            </>
          );
        case 'group':
          return <MapGroup {...shared} />;
        case 'node':
          return <MapNodePage {...shared} flows={flows.value} />;
        case 'flows':
          return <MapFlowList {...flowsShared} />;
        case 'flow':
          return <MapFlowPage {...flowsShared} model={current} view={props.view} onChanged={() => void loadFlows()} />;
        case 'paths':
          return <MapPaths {...shared} />;
        case 'unresolved':
          return <MapUnresolvedList model={current} scope={props.scope} view={props.view} text={text.value} />;
        case 'unlinked':
          return <MapUnlinkedList model={current} scope={props.scope} view={props.view} text={text.value} />;
      }
    };

    /** A card for the states without a map: not served, not scanned, scanning for the first time, nothing to map. */
    const message = (title: string, description: string, marker: string, action: boolean) => (
      <Card data-map-empty={marker}>
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <MapIcon class="size-4 shrink-0" aria-hidden="true" />
            {title}
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        {(action || answer.value?.error != null || actionError.value !== null) && (
          <CardContent class="grid gap-3">
            {errorAlert(actionError.value ?? answer.value?.error ?? null)}
            {action && (
              <div>
                <Button size="sm" disabled={busy.value} data-map-scan onClick={() => void rescan()}>
                  {text.value.actions.scan}
                </Button>
              </div>
            )}
          </CardContent>
        )}
      </Card>
    );

    const errorAlert = (error: string | null) =>
      error === null ? null : (
        <Alert variant="destructive" data-map-error>
          <AlertTitle>
            <Emoji symbol={EMOJI.fail} />
            {text.value.state.lastError}
          </AlertTitle>
          <AlertDescription>
            <p class="[overflow-wrap:anywhere]">{error}</p>
          </AlertDescription>
        </Alert>
      );

    const content = () => {
      const labels = text.value;
      if (notServed.value) return message(labels.title, labels.state.notServed, 'not-served', false);
      const current = answer.value;
      if (current === null) {
        if (loadError.value === null) return <Loading text={labels.state.loading} />;
        return (
          <Alert variant="destructive" data-map-load-error>
            <AlertTitle>{labels.state.loadFailed}</AlertTitle>
            <AlertDescription>
              <p class="[overflow-wrap:anywhere]">{loadError.value}</p>
            </AlertDescription>
          </Alert>
        );
      }
      if (current.map === null) {
        if (current.scanning) return <Loading class="py-6" text={labels.state.firstScan} data-map-empty="scanning" />;
        return message(labels.state.neverScanned, labels.state.neverScannedHint, 'never', true);
      }
      const summary = current.map.summary;
      const header = (
        <MapHeader
          summary={summary}
          scope={props.scope}
          view={props.view}
          text={labels}
          title={fill(labels.titleOf, { scope: mapScopeName(props.scope) })}
          scanning={current.scanning || summary.scanning}
          busy={busy.value}
          error={actionError.value ?? current.error}
          flows={flows.value.status === 'ready' ? flows.value.flows.length : null}
          onRescan={() => void rescan()}
        />
      );
      const nothing = summary.repositories.length > 0 && summary.repositories.every((repository) => repository.extractors.length === 0) && current.map.nodes.length === 0;
      if (nothing) {
        return (
          <>
            {header}
            {message(labels.state.nothingToMap, labels.state.nothingToMapHint, 'nothing', false)}
          </>
        );
      }
      return (
        <>
          {header}
          {loadError.value !== null && errorAlert(loadError.value)}
          {toolbar()}
          {breadcrumb()}
          {level()}
        </>
      );
    };

    return () => (
      <div ref={root} class="project-map flex min-w-0 flex-col gap-4" data-project-map={props.scope.kind === 'repo' ? props.scope.root : props.scope.name} data-map-language={mapLanguage()} onKeydown={onKeydown}>
        {content()}
      </div>
    );
  },
});
