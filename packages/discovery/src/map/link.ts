import path from 'node:path';
import type { MapEdge, MapRepositoryScan, ProjectMap } from '@jerry/contracts';
import { compareText, MapBuilder, type ApiRoute, type ClientCall } from './builder.js';
import { linkLaravel } from './laravel-link.js';
import type { LaravelFacts } from './laravel.js';
import { linkNext } from './next-link.js';
import type { NextFacts } from './nextjs.js';
import { FORMAT, type LinkedFile, type MapScan } from './types.js';

/**
 * The link stage: joins the per-file facts of one or more repository scans into one map. Pure:
 * the same scans give the same map, sorted, whatever order they come in.
 */

const UNREADABLE_KEPT = 200;
const MATCHES_PER_CALL = 10;

/** Short keys for node ids: the repository folder's name, made unique. */
export function repositoryKeys(roots: readonly string[]): Map<string, string> {
  const keys = new Map<string, string>();
  const used = new Set<string>();
  for (const root of roots) {
    const base = path.basename(root.replace(/[\\/]+$/, '')).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 80) || 'repo';
    let key = base;
    for (let suffix = 2; used.has(key); suffix += 1) key = `${base}-${suffix}`;
    used.add(key);
    keys.set(root, key);
  }
  return keys;
}

/** A path as segments where every parameter ({x}, {x?}, :x, [x], ${}) is one wildcard. */
export function pathSegments(raw: string): string[] {
  return raw
    .split(/[?#]/)[0]!
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => (/^\{.*\}$/.test(segment) || segment.startsWith(':') || /^\[.*\]$/.test(segment) || segment.includes('${}') ? '*' : segment));
}

/** How many leading segments a base prefix may take: /api, and /api/v1 (both are tried). */
const API_PREFIXES = (segments: readonly string[]): number[] => (segments[0] === 'api' ? (/^v\d+$/.test(segments[1] ?? '') ? [1, 2] : [1]) : []);

interface IndexedRoute {
  route: ApiRoute;
  segments: string[];
}

type Match = { route: ApiRoute; strict: boolean; stripped: boolean };

function matchCall(call: ClientCall, byLength: Map<number, IndexedRoute[]>, strippedByLength: Map<number, IndexedRoute[]>): Match[] {
  const methodOk = (route: ApiRoute): boolean => call.method === null || route.method === 'ANY' || route.method === call.method;
  const compare = (segments: readonly string[], candidates: readonly IndexedRoute[] | undefined, stripped: boolean): Match[] => {
    const found: Match[] = [];
    for (const candidate of candidates ?? []) {
      if (!methodOk(candidate.route)) continue;
      let strict = true;
      let segmentsMatch = true;
      for (let index = 0; index < segments.length; index += 1) {
        const a = segments[index]!;
        const b = candidate.segments[index]!;
        if (a === b) continue;
        if (a === '*' || b === '*') {
          strict = false;
          continue;
        }
        segmentsMatch = false;
        break;
      }
      if (segmentsMatch) found.push({ route: candidate.route, strict, stripped });
    }
    const strictOnes = found.filter((match) => match.strict);
    return strictOnes.length > 0 ? strictOnes : found;
  };
  const segments = pathSegments(call.path);
  const direct = compare(segments, byLength.get(segments.length), false);
  if (direct.length > 0) return direct;
  for (const prefix of API_PREFIXES(segments)) {
    const rest = segments.slice(prefix);
    const found = compare(rest, byLength.get(rest.length), true);
    if (found.length > 0) return found;
  }
  return compare(segments, strippedByLength.get(segments.length), true);
}

function linkApi(builder: MapBuilder, linkUnlinked: boolean): { requests: string[]; routes: string[] } {
  const byLength = new Map<number, IndexedRoute[]>();
  const strippedByLength = new Map<number, IndexedRoute[]>();
  const add = (index: Map<number, IndexedRoute[]>, route: ApiRoute, segments: string[]): void => {
    const list = index.get(segments.length) ?? [];
    list.push({ route, segments });
    index.set(segments.length, list);
  };
  for (const route of builder.apiRoutes) {
    // Optional trailing parameters ({x?}) also match without them.
    const raw = route.path.split('/').filter((segment) => segment !== '');
    let segments = pathSegments(route.path);
    add(byLength, route, segments);
    let end = raw.length;
    while (end > 0 && /^\{[^}]*\?\}$/.test(raw[end - 1]!)) {
      end -= 1;
      segments = segments.slice(0, end);
      add(byLength, route, segments);
    }
    const full = pathSegments(route.path);
    for (const prefix of API_PREFIXES(full)) add(strippedByLength, route, full.slice(prefix));
  }
  const linked = new Set<string>();
  const calledRoutes = new Set<string>();
  for (const call of builder.clientCalls) {
    const matches = matchCall(call, byLength, strippedByLength).slice(0, MATCHES_PER_CALL);
    for (const match of matches) {
      const reasons: string[] = [];
      if (match.stripped) reasons.push('matched after removing the /api base prefix');
      if (!match.strict) reasons.push('a parameter matched a fixed path segment');
      if (call.method === null) reasons.push('the method is unknown: no request function uses this endpoint');
      const added = builder.edge({ from: call.from, to: match.route.id, kind: 'calls-api', repo: call.repo, file: call.file, line: call.line, certainty: reasons.length === 0 ? 'exact' : 'inferred', reason: reasons.length === 0 ? undefined : reasons.join('; ') });
      if (added) {
        linked.add(call.from);
        calledRoutes.add(match.route.id);
      }
    }
  }
  if (!linkUnlinked) return { requests: [], routes: [] };
  // An endpoint is linked when it or a request using it reaches a route; endpoint-based requests are reported through their endpoint.
  const endpointLinked = new Set<string>();
  for (const [request, endpoint] of builder.requestEndpoints) if (linked.has(request)) endpointLinked.add(endpoint);
  const requests = new Set<string>();
  for (const call of builder.clientCalls) {
    const endpoint = builder.requestEndpoints.get(call.from);
    if (endpoint !== undefined) {
      if (!endpointLinked.has(endpoint) && !linked.has(endpoint)) requests.add(endpoint);
    } else if (!linked.has(call.from) && !endpointLinked.has(call.from)) {
      requests.add(call.from);
    }
  }
  for (const node of builder.nodes.values()) {
    if (node.kind === 'endpoint' && node.attrs['path'] === undefined) requests.add(node.id);
  }
  const routes = builder.apiRoutes.map((route) => route.id).filter((id) => !calledRoutes.has(id));
  return { requests: [...requests].sort(compareText), routes: [...new Set(routes)].sort(compareText) };
}

const FORWARD_CONTEXT_EDGES = new Set<MapEdge['kind']>(['handled-by', 'member-of', 'uses', 'stored-in']);
const BACKWARD_CONTEXT_EDGES = new Set<MapEdge['kind']>(['calls-api', 'calls', 'imports', 'requests']);

/** Contexts of everything a route reaches (API side) and everything that reaches a route (front-end side). */
function spreadContexts(builder: MapBuilder): void {
  const forward = new Map<string, string[]>();
  const backward = new Map<string, string[]>();
  const requestEndpoint = new Map<string, string[]>();
  const push = (map: Map<string, string[]>, from: string, to: string): void => {
    const list = map.get(from);
    if (list === undefined) map.set(from, [to]);
    else list.push(to);
  };
  for (const edge of builder.allEdges()) {
    if (FORWARD_CONTEXT_EDGES.has(edge.kind)) push(forward, edge.from, edge.to);
    if (BACKWARD_CONTEXT_EDGES.has(edge.kind)) push(backward, edge.to, edge.from);
    if (edge.kind === 'requests') push(requestEndpoint, edge.from, edge.to);
  }
  const byContext = new Map<string, string[]>();
  for (const node of builder.nodes.values()) {
    if (node.kind !== 'route') continue;
    for (const context of node.contexts) push(byContext, context, node.id);
  }
  for (const [context, routes] of byContext) {
    const seen = new Set<string>(routes);
    const queue = [...routes];
    const visit = (id: string): void => {
      if (seen.has(id)) return;
      seen.add(id);
      queue.push(id);
      const node = builder.nodes.get(id);
      if (node !== undefined && !node.contexts.includes(context)) node.contexts.push(context);
    };
    for (let at = 0; at < queue.length; at += 1) {
      const id = queue[at]!;
      for (const next of forward.get(id) ?? []) visit(next);
      for (const previous of backward.get(id) ?? []) visit(previous);
      // A request that reaches the context also gives it to the endpoint it uses.
      if (builder.nodes.get(id)?.kind === 'request') for (const endpoint of requestEndpoint.get(id) ?? []) visit(endpoint);
    }
  }
  for (const node of builder.nodes.values()) node.contexts.sort(compareText);
}

/**
 * Joins one or more repository scans (a workspace) into a map: nodes and edges, ids resolved,
 * route prefixes applied, front-end requests linked to API routes, contexts, unresolved and
 * unlinked items, counts. Pure and deterministic.
 */
export function linkProjectMap(scans: ReadonlyArray<{ scan: MapScan; scannedAt: string }>, scope: { kind: 'repository' | 'workspace'; name: string }): ProjectMap {
  const ordered = [...scans].sort((a, b) => compareText(a.scan.repoRoot, b.scan.repoRoot));
  const keys = repositoryKeys(ordered.map((entry) => entry.scan.repoRoot));
  const builder = new MapBuilder();
  const repositories: MapRepositoryScan[] = [];
  let hasFront = false;
  let hasApi = false;
  for (const { scan, scannedAt } of ordered) {
    const key = keys.get(scan.repoRoot)!;
    const repo = scan.repoRoot;
    const records = [...scan.records].sort((a, b) => compareText(a.path, b.path));
    const laravel: Array<LinkedFile<LaravelFacts>> = [];
    const next: Array<LinkedFile<NextFacts>> = [];
    for (const record of records) {
      const facts = record.facts as { kind?: string; unresolved?: unknown } | null;
      if (facts === null || typeof facts !== 'object') continue;
      if (record.extractor === 'laravel' && facts.kind === 'php') laravel.push({ path: record.path, facts: facts as LaravelFacts });
      else if (record.extractor === 'nextjs' && (facts.kind === 'script' || facts.kind === 'tsconfig')) next.push({ path: record.path, facts: facts as NextFacts });
      else if (facts.kind === 'error' && Array.isArray(facts.unresolved)) {
        for (const item of facts.unresolved as Array<{ line: number; text: string; reason: string }>) builder.addUnresolved(repo, record.path, item.line, 'other', item.text, item.reason);
      }
    }
    if (laravel.length > 0) {
      hasApi = hasApi || laravel.some((file) => file.facts.routes.length > 0);
      linkLaravel(builder, repo, key, laravel);
    }
    if (next.length > 0) {
      hasFront = true;
      linkNext(builder, repo, key, next);
    }
    for (const limit of scan.limits ?? []) builder.addUnresolved(repo, '', 0, 'other', 'scan stopped', `the scan stopped at the ${limit}: the map of this repository is incomplete`);
    repositories.push({
      repoRoot: repo,
      key,
      scannedAt,
      extractors: [...scan.extractors].sort(),
      files: scan.files,
      complete: scan.complete,
      truncated: scan.truncated,
      unreadable: [...scan.unreadable].sort(compareText).slice(0, UNREADABLE_KEPT),
      stale: false,
      durationMs: Math.max(0, Math.round(scan.durationMs)),
    });
  }
  const unlinked = linkApi(builder, hasFront && hasApi);
  spreadContexts(builder);

  const nodes = builder.sortedNodes();
  const edges = builder.sortedEdges();
  const nodeCounts: Record<string, number> = {};
  for (const node of nodes) nodeCounts[node.kind] = (nodeCounts[node.kind] ?? 0) + 1;
  const edgeCounts: Record<string, number> = {};
  for (const edge of edges) edgeCounts[edge.kind] = (edgeCounts[edge.kind] ?? 0) + 1;
  const routesByContext = new Map<string, number>();
  for (const node of nodes) if (node.kind === 'route') for (const context of node.contexts) routesByContext.set(context, (routesByContext.get(context) ?? 0) + 1);
  const contexts = [...builder.contexts.values()]
    .sort((a, b) => compareText(a.id, b.id))
    .map((context) => ({ id: context.id, name: context.name, prefix: context.prefix, routes: routesByContext.get(context.id) ?? 0 }));
  const unresolvedTotal = [...builder.unresolvedCount.values()].reduce((sum, count) => sum + count, 0);
  const complete = repositories.every((repository) => repository.complete);
  return {
    summary: {
      format: FORMAT,
      scope: { kind: scope.kind, name: scope.name },
      repositories,
      counts: { nodes: sortRecord(nodeCounts), edges: sortRecord(edgeCounts) },
      contexts,
      unresolved: unresolvedTotal,
      unlinked: { requests: unlinked.requests.length, routes: unlinked.routes.length },
      complete,
      stale: false,
      scanning: false,
    },
    nodes,
    edges,
    unresolved: builder.sortedUnresolved(),
    unlinked,
  };
}

function sortRecord(record: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => compareText(a, b)));
}
