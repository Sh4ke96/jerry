import type { MapAnswer, MapEdge, MapNode, MapNodeKind, MapQuery, MapUnresolved, ProjectMap } from '@jerry/contracts';
import { compareEdges, compareText } from './builder.js';
import { LIMITS } from './types.js';

/**
 * Answers one scoped question about a map, within the answer limits: a search, one node with its
 * neighbours, every path through a node (from pages to tables), or a filtered list. Pure.
 */

const KIND_ORDER: Record<MapNodeKind, number> = { page: 0, module: 1, request: 2, endpoint: 3, route: 4, action: 5, controller: 6, class: 7, model: 8, table: 9 };
/** Edges a path follows from the outside in; relations and member-of are side links, not steps of a flow. */
const PATH_EDGES = new Set<MapEdge['kind']>(['imports', 'calls', 'requests', 'calls-api', 'handled-by', 'uses', 'stored-in']);
const UNRESOLVED_KEPT = 50;
const COMBINED_SIDE = 60;

const byKindThenId = (a: MapNode, b: MapNode): number => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || compareText(a.id, b.id);

/** Defaults the contract's schema would fill, for callers that pass a bare object. */
type Question = Omit<MapQuery, 'depth' | 'limit'> & { depth?: number; limit?: number };

export function queryProjectMap(map: ProjectMap, query: Question): MapAnswer {
  const limit = Math.max(1, Math.min(query.limit ?? 50, LIMITS.answerNodes));
  const depth = Math.max(1, Math.min(query.depth ?? 2, LIMITS.pathDepth));
  const byId = new Map(map.nodes.map((node) => [node.id, node]));
  const filtered = (node: MapNode): boolean => (query.context === undefined || node.contexts.includes(query.context)) && (query.kind === undefined || node.kind === query.kind);
  const answer: MapAnswer = { summary: map.summary, nodes: [], edges: [], paths: [], unresolved: [], truncated: false, note: null };

  if (query.node !== undefined) {
    const node = byId.get(query.node);
    if (node === undefined) return { ...answer, note: `No node with the id "${query.node}". Search by name first.` };
    const edges = map.edges.filter((edge) => edge.from === node.id || edge.to === node.id);
    const neighbours = [...new Set(edges.map((edge) => (edge.from === node.id ? edge.to : edge.from)))]
      .map((id) => byId.get(id))
      .filter((entry): entry is MapNode => entry !== undefined && filtered(entry))
      .sort(byKindThenId);
    const kept = [node, ...neighbours.slice(0, limit - 1)];
    const keptIds = new Set(kept.map((entry) => entry.id));
    const keptEdges = edges.filter((edge) => keptIds.has(edge.from) && keptIds.has(edge.to)).sort(compareEdges);
    return finish(map, { ...answer, nodes: kept, edges: keptEdges.slice(0, LIMITS.answerEdges), truncated: neighbours.length > limit - 1 || keptEdges.length > LIMITS.answerEdges });
  }

  if (query.through !== undefined) return finish(map, through(map, byId, query.through, depth, limit, filtered, answer));

  let candidates = map.nodes.filter(filtered);
  if (query.search !== undefined) {
    const terms = query.search.toLowerCase().split(/\s+/).filter((term) => term !== '');
    const text = (node: MapNode): string => `${node.name}\n${node.id}\n${node.file}\n${typeof node.attrs['path'] === 'string' ? node.attrs['path'] : ''}`.toLowerCase();
    candidates = candidates.filter((node) => {
      const haystack = text(node);
      return terms.every((term) => haystack.includes(term));
    });
    const whole = query.search.toLowerCase().trim();
    const rank = (node: MapNode): number => (node.name.toLowerCase() === whole ? 0 : node.name.toLowerCase().startsWith(whole) ? 1 : node.name.toLowerCase().includes(whole) ? 2 : 3);
    candidates.sort((a, b) => rank(a) - rank(b) || byKindThenId(a, b));
  } else {
    candidates.sort(byKindThenId);
  }
  if (candidates.length === 0) return finish(map, { ...answer, note: query.search !== undefined ? `Nothing matched "${query.search}".` : 'No node matched the filters.' });
  const kept = candidates.slice(0, limit);
  const keptIds = new Set(kept.map((node) => node.id));
  const edges = map.edges.filter((edge) => keptIds.has(edge.from) && keptIds.has(edge.to)).sort(compareEdges);
  return finish(map, { ...answer, nodes: kept, edges: edges.slice(0, LIMITS.answerEdges), truncated: candidates.length > limit || edges.length > LIMITS.answerEdges });
}

function through(map: ProjectMap, byId: Map<string, MapNode>, wanted: string, depth: number, limit: number, filtered: (node: MapNode) => boolean, answer: MapAnswer): MapAnswer {
  let start = byId.get(wanted);
  if (start === undefined) {
    const lower = wanted.toLowerCase();
    // By name, then by the id without its kind and repository ("App\Models\Cart", "GET /admin/carts/{}"), then by path.
    const local = (id: string): string => id.split(':').slice(2).join(':').toLowerCase();
    const passes: Array<(node: MapNode) => boolean> = [
      (node) => node.name.toLowerCase() === lower,
      (node) => local(node.id) === lower,
      (node) => typeof node.attrs['path'] === 'string' && node.attrs['path'].toLowerCase() === lower,
    ];
    let pool: MapNode[] = [];
    for (const pass of passes) {
      pool = map.nodes.filter((node) => filtered(node) && pass(node));
      if (pool.length > 0) break;
    }
    if (pool.length === 0) return { ...answer, note: `No node is called "${wanted}". Search for it first.` };
    if (pool.length > 1) {
      const sorted = [...pool].sort(byKindThenId);
      return {
        ...answer,
        nodes: sorted.slice(0, limit),
        truncated: sorted.length > limit,
        note: `"${wanted}" names ${pool.length} nodes; ask again with one of their ids: ${sorted
          .slice(0, 5)
          .map((node) => node.id)
          .join(', ')}${pool.length > 5 ? ', …' : ''}`,
      };
    }
    start = pool[0]!;
  }
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  for (const edge of map.edges) {
    if (!PATH_EDGES.has(edge.kind)) continue;
    // A flow ends at a model's table: what else the model uses is not a step of this flow.
    if (byId.get(edge.from)?.kind === 'model' && edge.kind !== 'stored-in') continue;
    (outgoing.get(edge.from) ?? outgoing.set(edge.from, []).get(edge.from)!).push(edge.to);
    (incoming.get(edge.to) ?? incoming.set(edge.to, []).get(edge.to)!).push(edge.from);
  }
  // A controller is a set of actions: paths run through its actions.
  const actions = start.kind === 'controller' ? map.edges.filter((edge) => edge.kind === 'member-of' && edge.to === start!.id).map((edge) => edge.from) : [];
  const centres = actions.length > 0 ? actions.sort(compareText) : [start.id];
  let truncated = false;
  const ranked: Array<{ chain: string[]; rank: number }> = [];
  for (const centre of centres) {
    const up = branches(centre, incoming, depth, byId, UP_RANK);
    const down = branches(centre, outgoing, depth, byId, DOWN_RANK);
    truncated = truncated || up.truncated || down.truncated;
    for (const upward of up.chains) {
      for (const downward of down.chains) ranked.push({ chain: [...[...upward.chain].reverse(), centre, ...downward.chain], rank: downward.rank * 100 + upward.rank });
    }
  }
  const unique = new Map<string, { chain: string[]; rank: number }>();
  for (const entry of ranked) {
    const key = entry.chain.join('\u0000');
    const known = unique.get(key);
    if (known === undefined || entry.rank < known.rank) unique.set(key, entry);
  }
  const ordered = [...unique.values()].sort((a, b) => a.rank - b.rank || a.chain.length - b.chain.length || compareText(a.chain.join('\u0000'), b.chain.join('\u0000'))).map((entry) => entry.chain);
  const paths = ordered.slice(0, LIMITS.answerPaths);
  truncated = truncated || ordered.length > paths.length;
  const ids = new Set<string>([start.id]);
  for (const chain of paths) for (const id of chain) ids.add(id);
  const nodes = [...ids]
    .map((id) => byId.get(id))
    .filter((node): node is MapNode => node !== undefined)
    .sort((a, b) => (a.id === start!.id ? -1 : b.id === start!.id ? 1 : byKindThenId(a, b)));
  const keptNodes = nodes.slice(0, Math.min(limit, LIMITS.answerNodes));
  const keptIds = new Set(keptNodes.map((node) => node.id));
  const steps = new Set<string>();
  for (const chain of paths) for (let index = 0; index + 1 < chain.length; index += 1) steps.add(`${chain[index]}\u0000${chain[index + 1]}`);
  const edges = map.edges.filter((edge) => PATH_EDGES.has(edge.kind) && steps.has(`${edge.from}\u0000${edge.to}`) && keptIds.has(edge.from) && keptIds.has(edge.to)).sort(compareEdges);
  const keptPaths = paths.filter((chain) => chain.every((id) => keptIds.has(id)));
  const lonely = keptPaths.every((chain) => chain.length === 1);
  return {
    ...answer,
    nodes: keptNodes,
    edges: edges.slice(0, LIMITS.answerEdges),
    paths: lonely ? [] : keptPaths,
    truncated: truncated || keptNodes.length < nodes.length || keptPaths.length < paths.length || edges.length > LIMITS.answerEdges,
    note: lonely ? `No path runs through "${start.name}": nothing reaches it and it reaches nothing.` : null,
  };
}

/** Where a chain upstream should start: a page first, then the other outer kinds. */
const UP_RANK: Partial<Record<MapNodeKind, number>> = { page: 0, module: 1, request: 2, endpoint: 3, route: 4 };
/** Where a chain downstream should end: a table first, then a model, then the rest. */
const DOWN_RANK: Partial<Record<MapNodeKind, number>> = { table: 0, model: 1, class: 2, controller: 3, action: 4, route: 5 };

/**
 * The shortest chain from `centre` to each end reached within `depth` steps (a node nothing
 * continues from, or one at the depth), ranked by the end's kind: one breadth-first walk, so the
 * cost stays linear in the map.
 */
function branches(centre: string, adjacency: Map<string, string[]>, depth: number, byId: Map<string, MapNode>, ranks: Partial<Record<MapNodeKind, number>>): { chains: Array<{ chain: string[]; rank: number }>; truncated: boolean } {
  const parent = new Map<string, string>();
  const level = new Map<string, number>([[centre, 0]]);
  const queue = [centre];
  const ends: string[] = [];
  let truncated = false;
  for (let at = 0; at < queue.length; at += 1) {
    const id = queue[at]!;
    const distance = level.get(id)!;
    const next = (adjacency.get(id) ?? []).filter((target) => !level.has(target));
    const continues = (adjacency.get(id) ?? []).length > 0;
    if (distance >= depth) {
      if (continues) truncated = true;
      ends.push(id);
      continue;
    }
    if (!continues && id !== centre) ends.push(id);
    for (const target of [...new Set(next)].sort(compareText)) {
      level.set(target, distance + 1);
      parent.set(target, id);
      queue.push(target);
    }
  }
  const chainTo = (end: string): string[] => {
    const chain: string[] = [];
    for (let id: string | undefined = end; id !== undefined && id !== centre; id = parent.get(id)) chain.unshift(id);
    return chain;
  };
  const rankOf = (id: string): number => ranks[byId.get(id)?.kind ?? 'module'] ?? 9;
  const chains = ends
    .map((end) => ({ chain: chainTo(end), rank: rankOf(end) }))
    .sort((a, b) => a.rank - b.rank || a.chain.length - b.chain.length || compareText(a.chain.join('\u0000'), b.chain.join('\u0000')));
  if (chains.length > COMBINED_SIDE) truncated = true;
  const kept = chains.slice(0, COMBINED_SIDE);
  return { chains: kept.length === 0 ? [{ chain: [], rank: 0 }] : kept, truncated };
}

function finish(map: ProjectMap, answer: MapAnswer): MapAnswer {
  if (answer.nodes.length === 0) return answer;
  const files = new Set(answer.nodes.map((node) => `${node.repo}\u0000${node.file}`));
  const unresolved: MapUnresolved[] = map.unresolved.filter((item) => files.has(`${item.repo}\u0000${item.file}`));
  return { ...answer, unresolved: unresolved.slice(0, UNRESOLVED_KEPT), truncated: answer.truncated || unresolved.length > UNRESOLVED_KEPT };
}
