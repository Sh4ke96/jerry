import { ref } from 'vue';

/**
 * A small hash router: the dashboard is one page served by Core, so every view has an address
 * after `#` that survives a reload and works with the browser's back and forward buttons.
 */

export type Section = 'overview' | 'tasks' | 'artifacts' | 'projects' | 'workspaces' | 'map' | 'skills' | 'timeline' | 'data' | 'evals' | 'settings';

/** Whose map: one repository (its absolute root) or a workspace (its name). */
export type MapScope = { kind: 'repo'; root: string } | { kind: 'workspace'; name: string };

/**
 * The levels of the map: parts of the system, one part's modules, one item, the paths through it,
 * the two lists of loose ends, and the business flows with one flow's page.
 */
export type MapLevel = 'contexts' | 'group' | 'node' | 'paths' | 'unresolved' | 'unlinked' | 'flows' | 'flow';

/** Where the map is: kept in the address, so Back works and a link shows the same thing. */
export interface MapView {
  level: MapLevel;
  /** The part of the system (a context, a front-end repository, shared) the user opened. */
  group?: string;
  node?: string;
  /** The flow whose page is open ("FLW-3"). */
  flow?: string;
  search?: string;
  context?: string;
  /** The table instead of the lists and the diagram. */
  table?: boolean;
}

export type Route =
  | { section: 'overview' | 'artifacts' | 'timeline' | 'data' | 'settings' }
  | { section: 'tasks'; taskId?: string }
  | { section: 'projects'; repoRoot?: string }
  | { section: 'workspaces'; id: number }
  | { section: 'map'; scope: MapScope; view: MapView }
  | { section: 'skills'; name?: string }
  | { section: 'evals'; runId?: string };

/** Eval run IDs as Core issues them. */
const EVAL_RUN_ID = /^EVR-\d+$/;

const SECTIONS: ReadonlySet<string> = new Set<Section>(['overview', 'tasks', 'artifacts', 'projects', 'workspaces', 'map', 'skills', 'timeline', 'data', 'evals', 'settings']);

const MAP_LEVELS: ReadonlySet<string> = new Set<MapLevel>(['contexts', 'group', 'node', 'paths', 'unresolved', 'unlinked', 'flows', 'flow']);

/** Flow IDs as Core issues them; anything else in the address opens the list of flows. */
const FLOW_ID = /^FLW-\d+$/;

/** The map's place from the address's query ("?level=node&node=…"); anything it cannot use falls back to the first level. */
function parseMapView(query: string): MapView {
  const params = new URLSearchParams(query);
  const text = (key: string): string | undefined => {
    const value = params.get(key);
    return value === null || value.trim() === '' ? undefined : value;
  };
  const requested = params.get('level') ?? 'contexts';
  const group = text('group');
  const node = text('node');
  const requestedFlow = text('flow');
  const flow = requestedFlow !== undefined && FLOW_ID.test(requestedFlow) ? requestedFlow : undefined;
  let level: MapLevel = MAP_LEVELS.has(requested) ? (requested as MapLevel) : 'contexts';
  if ((level === 'node' || level === 'paths') && node === undefined) level = group === undefined ? 'contexts' : 'group';
  if (level === 'group' && group === undefined) level = 'contexts';
  if (level === 'flow' && flow === undefined) level = 'flows';
  const view: MapView = { level };
  if (group !== undefined) view.group = group;
  if (node !== undefined && (level === 'node' || level === 'paths')) view.node = node;
  if (flow !== undefined && level === 'flow') view.flow = flow;
  const search = text('q');
  if (search !== undefined) view.search = search;
  const context = text('context');
  if (context !== undefined) view.context = context;
  if (params.get('table') === '1') view.table = true;
  return view;
}

function parseMap(rest: string): Route | null {
  const question = rest.indexOf('?');
  const path = question === -1 ? rest : rest.slice(0, question);
  const query = question === -1 ? '' : rest.slice(question + 1);
  const slash = path.indexOf('/');
  if (slash === -1) return null;
  const kind = path.slice(0, slash);
  const value = decode(path.slice(slash + 1).replace(/\/+$/, ''));
  if (value === null || value.trim() === '') return null;
  if (kind === 'repo') return { section: 'map', scope: { kind: 'repo', root: value }, view: parseMapView(query) };
  if (kind === 'workspace') return { section: 'map', scope: { kind: 'workspace', name: value }, view: parseMapView(query) };
  return null;
}

function mapQuery(view: MapView): string {
  const params = new URLSearchParams();
  if (view.level !== 'contexts') params.set('level', view.level);
  if (view.group !== undefined) params.set('group', view.group);
  if (view.node !== undefined && (view.level === 'node' || view.level === 'paths')) params.set('node', view.node);
  if (view.flow !== undefined && view.level === 'flow') params.set('flow', view.flow);
  if (view.search !== undefined && view.search.trim() !== '') params.set('q', view.search);
  if (view.context !== undefined) params.set('context', view.context);
  if (view.table === true) params.set('table', '1');
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

/** Skill names: folder names, or JERRY's own ("jerry:plan"). */
const SKILL_NAME = /^(jerry:)?[a-z0-9][a-z0-9-]{0,63}$/;

/** Task IDs as Core issues them; anything else in the address is not a task. */
const TASK_ID = /^[A-Z][A-Z0-9]*-\d+$/;

function decode(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/** The route of an address hash ("#/tasks/JRY-0001"); null when it names nothing the dashboard has. */
export function parseRoute(hash: string): Route | null {
  const path = hash.replace(/^#/, '').replace(/^\/+/, '');
  if (path === '') return { section: 'overview' };
  const slash = path.indexOf('/');
  const head = slash === -1 ? path : path.slice(0, slash);
  const rest = slash === -1 ? '' : path.slice(slash + 1).replace(/\/+$/, '');
  if (!SECTIONS.has(head)) return null;
  // A map always belongs to a repository or a workspace: "#/map/repo/<root>", "#/map/workspace/<name>".
  if (head === 'map') return rest === '' ? { section: 'projects' } : parseMap(slash === -1 ? '' : path.slice(slash + 1));
  // A workspace is always one of them; the list lives on Projects.
  if (head === 'workspaces') return /^[1-9]\d{0,8}$/.test(rest) ? { section: 'workspaces', id: Number(rest) } : rest === '' ? { section: 'projects' } : null;
  if (rest === '') return { section: head as Section } as Route;
  if (head === 'tasks') {
    const taskId = decode(rest);
    return taskId !== null && TASK_ID.test(taskId) ? { section: 'tasks', taskId } : null;
  }
  if (head === 'skills') {
    const name = decode(rest);
    return name !== null && SKILL_NAME.test(name) ? { section: 'skills', name } : null;
  }
  if (head === 'projects') {
    const repoRoot = decode(rest);
    return repoRoot !== null && repoRoot.trim() !== '' ? { section: 'projects', repoRoot } : null;
  }
  if (head === 'evals') {
    const runId = decode(rest);
    return runId !== null && EVAL_RUN_ID.test(runId) ? { section: 'evals', runId } : null;
  }
  return null;
}

/** The address of a route, for links: "#/projects/D%3A%5CWork%5Cshop". */
export function hrefOf(route: Route): string {
  if (route.section === 'tasks' && route.taskId !== undefined) return `#/tasks/${encodeURIComponent(route.taskId)}`;
  if (route.section === 'projects' && route.repoRoot !== undefined) return `#/projects/${encodeURIComponent(route.repoRoot)}`;
  if (route.section === 'skills' && route.name !== undefined) return `#/skills/${encodeURIComponent(route.name)}`;
  if (route.section === 'evals' && route.runId !== undefined) return `#/evals/${encodeURIComponent(route.runId)}`;
  if (route.section === 'workspaces') return `#/workspaces/${route.id}`;
  if (route.section === 'map') {
    const scope = route.scope.kind === 'repo' ? `repo/${encodeURIComponent(route.scope.root)}` : `workspace/${encodeURIComponent(route.scope.name)}`;
    return `#/map/${scope}${mapQuery(route.view)}`;
  }
  return `#/${route.section}`;
}

/** The address of a map: its first level, or the given place in it. */
export const mapHref = (scope: MapScope, view: MapView = { level: 'contexts' }): string => hrefOf({ section: 'map', scope, view });

export const taskHref = (taskId: string): string => hrefOf({ section: 'tasks', taskId });
export const projectHref = (repoRoot: string): string => hrefOf({ section: 'projects', repoRoot });
export const skillHref = (name: string): string => hrefOf({ section: 'skills', name });
export const evalRunHref = (runId: string): string => hrefOf({ section: 'evals', runId });
export const workspaceHref = (id: number): string => hrefOf({ section: 'workspaces', id });

/** The current route; unknown addresses show the overview. */
export const route = ref<Route>({ section: 'overview' });

function currentHash(): string {
  try {
    return window.location.hash;
  } catch {
    return '';
  }
}

/** Reads the address bar; an unknown address is replaced by the overview's (without a new history entry). */
export function syncRoute(): void {
  const parsed = parseRoute(currentHash());
  if (parsed !== null) {
    route.value = parsed;
    return;
  }
  route.value = { section: 'overview' };
  try {
    window.history.replaceState(window.history.state, '', hrefOf(route.value));
  } catch {
    // no history API: the overview shows anyway
  }
}

/** Goes to a route: a new history entry, so the back button returns. */
export function navigate(target: Route | string): void {
  const href = typeof target === 'string' ? target : hrefOf(target);
  const parsed = parseRoute(href) ?? { section: 'overview' };
  route.value = parsed;
  if (currentHash() !== href) {
    try {
      window.location.hash = href;
    } catch {
      // the route is shown even where the address cannot change
    }
  }
  try {
    window.scrollTo({ top: 0 });
  } catch {
    // not every environment scrolls
  }
}

/**
 * Changes the address without a new history entry: for typing in a search box or choosing a
 * filter, so Back goes to the previous view instead of every keystroke.
 */
export function replaceRoute(target: Route | string): void {
  const href = typeof target === 'string' ? target : hrefOf(target);
  route.value = parseRoute(href) ?? { section: 'overview' };
  try {
    window.history.replaceState(window.history.state, '', href);
  } catch {
    // the view changes even where the address cannot
  }
}

/** Follows the address bar (back, forward, typed addresses) until the returned function is called. */
export function startRouter(): () => void {
  syncRoute();
  const listener = (): void => syncRoute();
  window.addEventListener('hashchange', listener);
  window.addEventListener('popstate', listener);
  return () => {
    window.removeEventListener('hashchange', listener);
    window.removeEventListener('popstate', listener);
  };
}

/**
 * Props for an element that leads to a route: a real link (it opens in a new tab with Ctrl or the
 * middle button) whose plain click is handled here, so the view changes at once.
 */
export function linkTo(target: Route | string): { href: string; onClick: (event: MouseEvent) => void } {
  const href = typeof target === 'string' ? target : hrefOf(target);
  return {
    href,
    onClick: (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigate(href);
    },
  };
}
