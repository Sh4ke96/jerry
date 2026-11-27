import type { MapCertainty, MapContext, MapEdge, MapEdgeKind, MapNode, MapNodeKind, MapRepositoryScan, MapResponse, MapSummary, MapUnresolved, ProjectMap } from '@jerry/contracts';
import type { MapScopeRequest } from '../../api';
import { projectName } from '../../lib/tasks';
import type { MapScope } from '../../router';

/**
 * The project map as the dashboard uses it: Core's answer read defensively (an older or newer Core
 * may send less or more), indexed once, and the questions the views ask of it (what belongs to a
 * part of the system, what matches a search, which paths run through an item). Everything here is
 * pure; text from the scanned code is kept as text and never turned into markup or links.
 */

export const NODE_KINDS: readonly MapNodeKind[] = ['route', 'action', 'controller', 'class', 'model', 'table', 'page', 'module', 'request', 'endpoint'];
export const EDGE_KINDS: readonly MapEdgeKind[] = ['handled-by', 'member-of', 'uses', 'relation', 'stored-in', 'imports', 'calls', 'requests', 'calls-api'];
export const CERTAINTIES: readonly MapCertainty[] = ['exact', 'inferred', 'uncertain'];

/** How often the map view asks again while a scan runs. */
export const MAP_POLL_MS = 3000;
/** More items than this do not make a readable diagram; the list shows them. */
export const DIAGRAM_MAX_NODES = 60;
/** Paths through one item shown at most. */
export const MAX_PATHS = 50;
/** Steps a path may have on either side of the item. */
const PATH_DEPTH = 10;
/** Search results listed at most. */
export const MAX_RESULTS = 200;

/** The links a path follows, from pages to tables. member-of and relation are side links, shown on the item's page. */
const PATH_EDGES: ReadonlySet<MapEdgeKind> = new Set(['handled-by', 'uses', 'stored-in', 'imports', 'calls', 'requests', 'calls-api']);

export function scopeRequest(scope: MapScope): MapScopeRequest {
  return scope.kind === 'repo' ? { repo: scope.root } : { workspace: scope.name };
}

export function scopeKey(scope: MapScope): string {
  return scope.kind === 'repo' ? `repo:${scope.root}` : `workspace:${scope.name}`;
}

// ---------------------------------------------------------------------------------------------
// Reading Core's answer

type Raw = Record<string, unknown>;

const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
const bool = (value: unknown): boolean => value === true;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const strings = (value: unknown): string[] => list(value).filter((item): item is string => typeof item === 'string');
const certainty = (value: unknown): MapCertainty => (CERTAINTIES.includes(value as MapCertainty) ? (value as MapCertainty) : 'uncertain');
const optionalText = (value: unknown): { reason?: string } => (typeof value === 'string' && value !== '' ? { reason: value } : {});

function readAttrs(value: unknown): MapNode['attrs'] {
  const attrs: MapNode['attrs'] = {};
  if (!isObject(value)) return attrs;
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string' || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))) attrs[key] = item;
    else if (Array.isArray(item)) attrs[key] = strings(item);
  }
  return attrs;
}

function readNode(value: unknown): MapNode | null {
  if (!isObject(value)) return null;
  const id = str(value['id']);
  const kind = value['kind'] as MapNodeKind;
  if (id === '' || !NODE_KINDS.includes(kind)) return null;
  return {
    id,
    kind,
    name: str(value['name'], id) || id,
    repo: str(value['repo']),
    file: str(value['file']),
    line: num(value['line']),
    contexts: strings(value['contexts']),
    certainty: certainty(value['certainty']),
    ...optionalText(value['reason']),
    attrs: readAttrs(value['attrs']),
  };
}

function readEdge(value: unknown): MapEdge | null {
  if (!isObject(value)) return null;
  const from = str(value['from']);
  const to = str(value['to']);
  const kind = value['kind'] as MapEdgeKind;
  if (from === '' || to === '' || !EDGE_KINDS.includes(kind)) return null;
  const label = str(value['label']);
  return { from, to, kind, repo: str(value['repo']), file: str(value['file']), line: num(value['line']), certainty: certainty(value['certainty']), ...optionalText(value['reason']), ...(label === '' ? {} : { label }) };
}

function readUnresolved(value: unknown): MapUnresolved | null {
  if (!isObject(value)) return null;
  return { repo: str(value['repo']), file: str(value['file']), line: num(value['line']), kind: str(value['kind'], 'other') as MapUnresolved['kind'], text: str(value['text']), reason: str(value['reason']) };
}

function readRepository(value: unknown): MapRepositoryScan | null {
  if (!isObject(value)) return null;
  const repoRoot = str(value['repoRoot']);
  if (repoRoot === '') return null;
  return {
    repoRoot,
    key: str(value['key'], repoRoot),
    scannedAt: str(value['scannedAt']),
    extractors: strings(value['extractors']),
    files: num(value['files']),
    complete: value['complete'] !== false,
    truncated: bool(value['truncated']),
    unreadable: strings(value['unreadable']),
    stale: bool(value['stale']),
    durationMs: typeof value['durationMs'] === 'number' ? num(value['durationMs']) : null,
  };
}

function readContext(value: unknown): MapContext | null {
  if (!isObject(value)) return null;
  const id = str(value['id']);
  if (id === '') return null;
  return { id, name: str(value['name']), prefix: typeof value['prefix'] === 'string' ? value['prefix'] : null, routes: num(value['routes']) };
}

function readCounts(value: unknown): Record<string, number> {
  const counts: Record<string, number> = {};
  if (isObject(value)) for (const [key, item] of Object.entries(value)) counts[key] = num(item);
  return counts;
}

const present = <T>(value: T | null): value is T => value !== null;

function readSummary(value: unknown, nodes: readonly MapNode[]): MapSummary {
  const raw = isObject(value) ? value : {};
  const scope = isObject(raw['scope']) ? raw['scope'] : {};
  const counts = isObject(raw['counts']) ? raw['counts'] : {};
  const unlinked = isObject(raw['unlinked']) ? raw['unlinked'] : {};
  const nodeCounts = readCounts(counts['nodes']);
  // Counted here when Core sent none, so the header never says 0 next to a full list.
  if (Object.keys(nodeCounts).length === 0) for (const node of nodes) nodeCounts[node.kind] = (nodeCounts[node.kind] ?? 0) + 1;
  return {
    format: num(raw['format']) || 1,
    scope: { kind: scope['kind'] === 'workspace' ? 'workspace' : 'repository', name: str(scope['name']) },
    repositories: list(raw['repositories']).map(readRepository).filter(present),
    counts: { nodes: nodeCounts, edges: readCounts(counts['edges']) },
    contexts: list(raw['contexts']).map(readContext).filter(present),
    unresolved: num(raw['unresolved']),
    unlinked: { requests: num(unlinked['requests']), routes: num(unlinked['routes']) },
    complete: raw['complete'] !== false,
    stale: bool(raw['stale']),
    scanning: bool(raw['scanning']),
  };
}

function readMap(value: unknown): ProjectMap | null {
  if (!isObject(value)) return null;
  const nodes = list(value['nodes']).map(readNode).filter(present);
  const unlinked = isObject(value['unlinked']) ? value['unlinked'] : {};
  return {
    summary: readSummary(value['summary'], nodes),
    nodes,
    edges: list(value['edges']).map(readEdge).filter(present),
    unresolved: list(value['unresolved']).map(readUnresolved).filter(present),
    unlinked: { requests: strings(unlinked['requests']), routes: strings(unlinked['routes']) },
  };
}

/** Core's answer of GET /api/v1/map and POST /api/v1/map/scan, with defaults for whatever it left out. */
export function readMapResponse(value: unknown): MapResponse {
  const raw = isObject(value) ? value : {};
  const error = raw['error'];
  return { map: readMap(raw['map']), scanning: bool(raw['scanning']), error: typeof error === 'string' && error !== '' ? error : null };
}

// ---------------------------------------------------------------------------------------------
// The indexed map

export interface MapModel {
  map: ProjectMap;
  byId: Map<string, MapNode>;
  outgoing: Map<string, MapEdge[]>;
  incoming: Map<string, MapEdge[]>;
  /** Repositories with pages or request functions: each is an entry of the first level. */
  frontEnds: string[];
}

const KIND_RANK = new Map<string, number>(['page', 'module', 'request', 'endpoint', 'route', 'action', 'controller', 'class', 'model', 'table'].map((kind, index) => [kind, index]));

/** Items in a stable order: by kind (pages first, tables last), then name, then id. */
export function byKindAndName(a: MapNode, b: MapNode): number {
  return (KIND_RANK.get(a.kind) ?? 99) - (KIND_RANK.get(b.kind) ?? 99) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function buildModel(map: ProjectMap): MapModel {
  const byId = new Map<string, MapNode>();
  for (const node of map.nodes) if (!byId.has(node.id)) byId.set(node.id, node);
  const outgoing = new Map<string, MapEdge[]>();
  const incoming = new Map<string, MapEdge[]>();
  for (const edge of map.edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) continue;
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge]);
    incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), edge]);
  }
  const frontEnds = [...new Set(map.nodes.filter((node) => node.kind === 'page' || node.kind === 'request').map((node) => node.repo))].filter((repo) => repo !== '').sort();
  return { map, byId, outgoing, incoming, frontEnds };
}

/** A repository's folder name, for labels ("pobudka-shop"). */
export const repoName = projectName;

// ---------------------------------------------------------------------------------------------
// Parts of the system (the first level)

export interface MapGroupEntry {
  /** The group's address in the hash: "ctx:admin", "repo:<root>", "shared", "none". */
  group: string;
  kind: 'context' | 'repository' | 'shared' | 'none';
  /** A context id or a repository root. */
  id: string;
  name: string;
  prefix: string | null;
  routes: number;
  models: number;
  nodes: number;
}

/** Kinds that count as shared when several parts reach them. */
const SHARED_KINDS: ReadonlySet<MapNodeKind> = new Set(['model', 'class', 'table']);

export function groupNodes(model: MapModel, group: string): MapNode[] {
  const nodes = model.map.nodes;
  if (group === 'shared') return nodes.filter((node) => SHARED_KINDS.has(node.kind) && node.contexts.length > 1);
  if (group === 'none') return nodes.filter((node) => node.contexts.length === 0 && !model.frontEnds.includes(node.repo));
  if (group.startsWith('ctx:')) {
    const id = group.slice(4);
    return nodes.filter((node) => node.contexts.includes(id));
  }
  if (group.startsWith('repo:')) {
    const root = group.slice(5);
    return nodes.filter((node) => node.repo === root);
  }
  return [];
}

export function groupEntries(model: MapModel): MapGroupEntry[] {
  const count = (nodes: MapNode[], kind: MapNodeKind): number => nodes.filter((node) => node.kind === kind).length;
  const entries: MapGroupEntry[] = [];
  const contexts = new Map(model.map.summary.contexts.map((context) => [context.id, context]));
  // Contexts the summary does not list but nodes name still get an entry: nothing is hidden.
  for (const node of model.map.nodes) for (const id of node.contexts) if (!contexts.has(id)) contexts.set(id, { id, name: id, prefix: null, routes: 0 });
  for (const context of contexts.values()) {
    const nodes = groupNodes(model, `ctx:${context.id}`);
    entries.push({ group: `ctx:${context.id}`, kind: 'context', id: context.id, name: context.name, prefix: context.prefix, routes: context.routes || count(nodes, 'route'), models: count(nodes, 'model'), nodes: nodes.length });
  }
  for (const root of model.frontEnds) {
    const nodes = groupNodes(model, `repo:${root}`);
    entries.push({ group: `repo:${root}`, kind: 'repository', id: root, name: repoName(root), prefix: null, routes: 0, models: 0, nodes: nodes.length });
  }
  const shared = groupNodes(model, 'shared');
  if (shared.length > 0) entries.push({ group: 'shared', kind: 'shared', id: 'shared', name: '', prefix: null, routes: 0, models: count(shared, 'model'), nodes: shared.length });
  const none = groupNodes(model, 'none');
  if (none.length > 0) entries.push({ group: 'none', kind: 'none', id: 'none', name: '', prefix: null, routes: count(none, 'route'), models: count(none, 'model'), nodes: none.length });
  return entries;
}

// ---------------------------------------------------------------------------------------------
// Search and filter

/** The address part of a route ("/admin/recipes/{}"), from its path attribute or its name. */
export function routePath(node: MapNode): string {
  const path = node.attrs['path'];
  if (typeof path === 'string' && path !== '') return path;
  return node.name.replace(/^[A-Z|]+\s+/, '');
}

/** Items matching every word of the search in their name, id, file or address; all of them for an empty search. */
export function searchNodes(nodes: readonly MapNode[], search: string | undefined): MapNode[] {
  const words = (search ?? '').toLowerCase().split(/\s+/).filter((word) => word !== '');
  if (words.length === 0) return [...nodes];
  return nodes.filter((node) => {
    const path = node.attrs['path'];
    const haystack = `${node.name}\n${node.id}\n${node.file}\n${typeof path === 'string' ? path : ''}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export function filterContext(nodes: readonly MapNode[], context: string | undefined): MapNode[] {
  return context === undefined ? [...nodes] : nodes.filter((node) => node.contexts.includes(context));
}

// ---------------------------------------------------------------------------------------------
// The second level: a part's modules

export interface MapSection {
  key: string;
  kind: MapNodeKind;
  /** For routes: the address prefix; for classes: the role. */
  label: string | null;
  nodes: MapNode[];
}

/** The first two fixed segments of a route's address ("/admin/recipes"). */
export function routePrefix(node: MapNode): string {
  const segments = routePath(node)
    .split('/')
    .filter((segment) => segment !== '' && !segment.startsWith('{'));
  return segments.length === 0 ? '/' : `/${segments.slice(0, 2).join('/')}`;
}

export function roleOf(node: MapNode): string {
  const role = node.attrs['role'];
  return typeof role === 'string' && role !== '' ? role : 'other';
}

/** Sections in reading order: pages, request functions, routes by address, controllers, classes by role, models, tables, the rest. */
export function sectionsOf(nodes: readonly MapNode[]): MapSection[] {
  const sorted = [...nodes].sort(byKindAndName);
  const sections = new Map<string, MapSection>();
  const add = (key: string, kind: MapNodeKind, label: string | null, node: MapNode): void => {
    const section = sections.get(key) ?? { key, kind, label, nodes: [] };
    section.nodes.push(node);
    sections.set(key, section);
  };
  for (const node of sorted) {
    if (node.kind === 'route') add(`route:${routePrefix(node)}`, 'route', routePrefix(node), node);
    else if (node.kind === 'class') add(`class:${roleOf(node)}`, 'class', roleOf(node), node);
    else if (node.kind !== 'action') add(node.kind, node.kind, null, node);
  }
  const order = ['page', 'request', 'endpoint', 'module', 'route', 'controller', 'class', 'model', 'table'];
  return [...sections.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.label === 'other' ? 1 : 0) - (b.label === 'other' ? 1 : 0) || (a.label ?? '').localeCompare(b.label ?? ''));
}

// ---------------------------------------------------------------------------------------------
// Paths through an item

export interface MapPath {
  nodes: MapNode[];
  /** edges[i] links nodes[i] to nodes[i + 1]. */
  edges: MapEdge[];
}

export interface MapPaths {
  paths: MapPath[];
  /** More paths exist than are shown. */
  capped: boolean;
  /** The items the paths go through (for the controller: its actions). */
  through: string[];
}

const sortedEdges = (edges: readonly MapEdge[], end: (edge: MapEdge) => string, model: MapModel): MapEdge[] => {
  const seen = new Set<string>();
  return edges
    .filter((edge) => PATH_EDGES.has(edge.kind))
    .sort((a, b) => byKindAndName(model.byId.get(end(a))!, model.byId.get(end(b))!) || a.kind.localeCompare(b.kind))
    .filter((edge) => {
      const key = end(edge);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

/** Chains of links from the item outwards, in one direction; each chain ends where no link goes on, at a loop or at the depth limit. */
function walk(model: MapModel, start: string, direction: 'up' | 'down', cap: number): { chains: MapEdge[][]; capped: boolean } {
  const chains: MapEdge[][] = [];
  let capped = false;
  const visit = (id: string, chain: MapEdge[], seen: Set<string>): void => {
    if (chains.length >= cap) {
      capped = true;
      return;
    }
    const edges =
      direction === 'down'
        ? sortedEdges(model.outgoing.get(id) ?? [], (edge) => edge.to, model).filter((edge) => !seen.has(edge.to))
        : sortedEdges(model.incoming.get(id) ?? [], (edge) => edge.from, model).filter((edge) => !seen.has(edge.from));
    if (edges.length === 0 || chain.length >= PATH_DEPTH) {
      chains.push(chain);
      return;
    }
    for (const edge of edges) {
      const next = direction === 'down' ? edge.to : edge.from;
      seen.add(next);
      visit(next, [...chain, edge], seen);
      seen.delete(next);
      if (chains.length >= cap) {
        capped = true;
        return;
      }
    }
  };
  visit(start, [], new Set([start]));
  return { chains, capped };
}

function pathsThroughOne(model: MapModel, id: string, cap: number): { paths: MapPath[]; capped: boolean } {
  const up = walk(model, id, 'up', cap);
  const down = walk(model, id, 'down', cap);
  const paths: MapPath[] = [];
  let capped = up.capped || down.capped;
  for (const before of up.chains) {
    for (const after of down.chains) {
      if (paths.length >= cap) {
        capped = true;
        break;
      }
      const edges = [...[...before].reverse(), ...after];
      // A path only through the item itself says nothing.
      if (edges.length === 0) continue;
      const ids = [edges[0]!.from, ...edges.map((edge) => edge.to)];
      // The two halves may meet the same item: such a chain is a loop, not a path.
      if (new Set(ids).size !== ids.length) continue;
      paths.push({ nodes: ids.map((nodeId) => model.byId.get(nodeId)!), edges });
    }
  }
  return { paths, capped };
}

/** Every path that runs through the item, from the outermost (a page) to the innermost (a table), capped. */
export function pathsThrough(model: MapModel, id: string, cap = MAX_PATHS): MapPaths {
  const node = model.byId.get(id);
  if (node === undefined) return { paths: [], capped: false, through: [] };
  // A controller is on no path itself; its actions are.
  const through = node.kind === 'controller' ? (model.incoming.get(id) ?? []).filter((edge) => edge.kind === 'member-of').map((edge) => edge.from) : [id];
  const paths: MapPath[] = [];
  let capped = false;
  for (const start of through) {
    const found = pathsThroughOne(model, start, cap - paths.length);
    paths.push(...found.paths);
    capped ||= found.capped;
    if (paths.length >= cap) {
      capped ||= start !== through.at(-1);
      break;
    }
  }
  return { paths, capped, through };
}

/** The items and links of a set of paths, each once (for the diagram and the table). */
export function pathGraph(paths: readonly MapPath[]): { nodes: MapNode[]; edges: MapEdge[] } {
  const nodes = new Map<string, MapNode>();
  const edges = new Map<string, MapEdge>();
  for (const path of paths) {
    for (const node of path.nodes) nodes.set(node.id, node);
    for (const edge of path.edges) edges.set(`${edge.from}\u0000${edge.to}\u0000${edge.kind}`, edge);
  }
  return { nodes: [...nodes.values()].sort(byKindAndName), edges: [...edges.values()] };
}

/**
 * The items a flow points at that the map still has, and the map's links between them, each once
 * (for the flow's diagram). Ids the map no longer has are left out; the steps name them in words.
 */
export function flowGraph(model: MapModel, nodeIds: readonly string[]): { nodes: MapNode[]; edges: MapEdge[] } {
  const nodes = new Map<string, MapNode>();
  for (const id of nodeIds) {
    const node = model.byId.get(id);
    if (node !== undefined) nodes.set(id, node);
  }
  const edges = new Map<string, MapEdge>();
  for (const id of nodes.keys()) {
    for (const edge of model.outgoing.get(id) ?? []) {
      // A link to itself draws nothing readable.
      if (edge.to !== edge.from && nodes.has(edge.to)) edges.set(`${edge.from}\u0000${edge.to}\u0000${edge.kind}`, edge);
    }
  }
  return { nodes: [...nodes.values()].sort(byKindAndName), edges: [...edges.values()] };
}

/** "app/Models/Order.php:12", or the file alone when the item has no single line. */
export function where(file: string, line: number): string {
  if (file === '') return '';
  return line > 0 ? `${file}:${line}` : file;
}
