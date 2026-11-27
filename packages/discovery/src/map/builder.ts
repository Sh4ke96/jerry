import type { MapCertainty, MapEdge, MapEdgeKind, MapNode, MapNodeKind, MapUnresolved } from '@jerry/contracts';
import { reasonText } from './guard.js';
import { LIMITS, type UnresolvedKind } from './types.js';

/**
 * Collects nodes, edges and unresolved items while the linkers run, then hands them out sorted.
 * An edge is only kept when both ends exist; the caller turns a missing end into an unresolved
 * item first, so the map never carries a dangling edge.
 */

/** An API route the cross-repository linker can match a front-end request against. */
export interface ApiRoute {
  id: string;
  method: string;
  path: string;
}

/** A front-end request (or an endpoint no request uses) to link to an API route. */
export interface ClientCall {
  from: string;
  /** null: the method is unknown (an endpoint no request function uses). */
  method: string | null;
  path: string;
  repo: string;
  file: string;
  line: number;
}

const CERTAINTY_RANK: Record<MapCertainty, number> = { exact: 0, inferred: 1, uncertain: 2 };

/** The weaker of two certainties. */
export const weaker = (a: MapCertainty, b: MapCertainty): MapCertainty => (CERTAINTY_RANK[a] >= CERTAINTY_RANK[b] ? a : b);

const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Attributes within the contract's bounds: short texts, short lists. */
export function boundedAttrs(attrs: MapNode['attrs']): MapNode['attrs'] {
  const bounded: MapNode['attrs'] = {};
  for (const key of Object.keys(attrs).sort()) {
    const value = attrs[key]!;
    if (typeof value === 'string') bounded[key] = cut(value, LIMITS.attrText);
    else if (Array.isArray(value)) bounded[key] = value.slice(0, LIMITS.attrList).map((entry) => cut(entry, LIMITS.attrText));
    else bounded[key] = value;
  }
  return bounded;
}

export class MapBuilder {
  readonly nodes = new Map<string, MapNode>();
  private readonly edges = new Map<string, MapEdge>();
  readonly unresolved: MapUnresolved[] = [];
  readonly unresolvedCount = new Map<string, number>();
  readonly apiRoutes: ApiRoute[] = [];
  readonly clientCalls: ClientCall[] = [];
  /** Endpoint ids by the requests that use them (request id -> endpoint id). */
  readonly requestEndpoints = new Map<string, string>();
  readonly contexts = new Map<string, { id: string; name: string; prefix: string | null }>();

  node(input: { id: string; kind: MapNodeKind; name: string; repo: string; file: string; line: number; certainty: MapCertainty; reason?: string | undefined; attrs?: MapNode['attrs']; contexts?: string[] }): MapNode {
    const known = this.nodes.get(input.id);
    if (known !== undefined) return known;
    const node: MapNode = {
      id: cut(input.id, LIMITS.idLength),
      kind: input.kind,
      name: cut(input.name, LIMITS.nameLength),
      repo: input.repo,
      file: input.file,
      line: Math.max(0, input.line),
      contexts: [...(input.contexts ?? [])],
      certainty: input.certainty,
      attrs: boundedAttrs(input.attrs ?? {}),
    };
    if (input.reason !== undefined && input.certainty !== 'exact') node.reason = reasonText(input.reason);
    this.nodes.set(node.id, node);
    return node;
  }

  has(id: string): boolean {
    return this.nodes.has(id);
  }

  /** Adds an edge between existing nodes; the same from/to/kind/label keeps its first (lowest) evidence. */
  edge(input: { from: string; to: string; kind: MapEdgeKind; repo: string; file: string; line: number; certainty: MapCertainty; reason?: string | undefined; label?: string | undefined }): boolean {
    if ((input.from === input.to && input.kind !== 'relation') || !this.nodes.has(input.from) || !this.nodes.has(input.to)) return false;
    const key = `${input.from}\u0000${input.to}\u0000${input.kind}\u0000${input.label ?? ''}`;
    const known = this.edges.get(key);
    if (known !== undefined) {
      if (CERTAINTY_RANK[input.certainty] < CERTAINTY_RANK[known.certainty]) {
        known.certainty = input.certainty;
        if (input.certainty === 'exact') delete known.reason;
      }
      return true;
    }
    const edge: MapEdge = { from: input.from, to: input.to, kind: input.kind, repo: input.repo, file: input.file, line: Math.max(0, input.line), certainty: input.certainty };
    if (input.reason !== undefined && input.certainty !== 'exact') edge.reason = reasonText(input.reason);
    if (input.label !== undefined) edge.label = cut(input.label, LIMITS.nameLength);
    this.edges.set(key, edge);
    return true;
  }

  addUnresolved(repo: string, file: string, line: number, kind: UnresolvedKind, text: string, reason: string): void {
    const count = (this.unresolvedCount.get(repo) ?? 0) + 1;
    this.unresolvedCount.set(repo, count);
    if (count > LIMITS.unresolvedKept) return;
    this.unresolved.push({ repo, file, line: Math.max(0, line), kind, text: cut(text === '' ? '(empty)' : text, LIMITS.nameLength), reason: reasonText(reason) });
  }

  allEdges(): MapEdge[] {
    return [...this.edges.values()];
  }

  sortedNodes(): MapNode[] {
    return [...this.nodes.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  sortedEdges(): MapEdge[] {
    return this.allEdges().sort(compareEdges);
  }

  sortedUnresolved(): MapUnresolved[] {
    return [...this.unresolved].sort((a, b) => compareText(a.repo, b.repo) || compareText(a.file, b.file) || a.line - b.line || compareText(a.kind, b.kind) || compareText(a.text, b.text) || compareText(a.reason, b.reason));
  }
}

export const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function compareEdges(a: MapEdge, b: MapEdge): number {
  return compareText(a.from, b.from) || compareText(a.to, b.to) || compareText(a.kind, b.kind) || compareText(a.label ?? '', b.label ?? '') || compareText(a.file, b.file) || a.line - b.line;
}
