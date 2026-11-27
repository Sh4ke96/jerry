import type { MapCertainty, MapFileRecord, MapScanResult } from '@jerry/contracts';

/**
 * Shared types of the map engine. @jerry/discovery has no dependencies, so the contract is
 * imported for its types only; the few constants the engine needs are copied here (a test checks
 * the copies against the contract).
 */

/** Copy of MAP_LIMITS from @jerry/contracts (map.ts). */
export const LIMITS = {
  idLength: 400,
  nameLength: 200,
  reasonLength: 300,
  attrText: 300,
  attrList: 50,
  unresolvedKept: 2000,
  answerNodes: 150,
  answerEdges: 300,
  answerPaths: 20,
  pathDepth: 8,
} as const;

/** Copy of MAP_FORMAT from @jerry/contracts (map.ts). */
export const FORMAT = 1;

export type UnresolvedKind = 'route' | 'use' | 'relation' | 'import' | 'request' | 'link' | 'file' | 'other';

export interface MapBudgets {
  /** A file larger than this is not read: it is listed in `unreadable`. */
  maxFileBytes: number;
  /** Files the walk lists at most. */
  maxFiles: number;
  /** Node-like facts (classes, routes, pages, modules...) a scan collects at most. */
  maxNodes: number;
  /** Edge-like facts (uses, relations, imports, calls...) a scan collects at most. */
  maxEdges: number;
  /** Wall-clock time of one repository scan. */
  maxMs: number;
  /** Bracket nesting a lexer follows at most in one file. */
  maxDepth: number;
}

export const DEFAULT_MAP_BUDGETS: MapBudgets = {
  maxFileBytes: 1024 * 1024,
  maxFiles: 20_000,
  maxNodes: 50_000,
  maxEdges: 200_000,
  maxMs: 120_000,
  maxDepth: 200,
};

/** What a scan returns: the contract's result, plus what the engine needs to judge freshness and incompleteness. */
export type MapScan = MapScanResult & {
  /** Modification stamps of the walked directories (repo-relative, '' for the root): a new file changes one. */
  directoryStamps?: Record<string, string>;
  /** The budgets that stopped the scan, in words ("node budget (50000)"); empty when complete. */
  limits?: string[];
};

/** Something the extractor saw but could not resolve; its text is masked already. */
export interface UnresolvedFact {
  kind: UnresolvedKind;
  line: number;
  text: string;
  reason: string;
}

export interface ExtractContext {
  /** Bracket nesting cap for the lexers. */
  maxDepth: number;
}

/**
 * A pluggable extractor: recognises a kind of project (detect), picks the files it reads (wants),
 * turns one file into JSON-serialisable facts (extract), and later turns the facts of a whole
 * repository into nodes and edges (link, in the linker).
 */
export interface MapExtractor<Facts = unknown> {
  id: string;
  version: string;
  detect(paths: readonly string[]): boolean;
  wants(path: string): boolean;
  extract(path: string, text: string, context: ExtractContext): Facts;
  /** How many node-like and edge-like facts a file contributes, for the budgets. */
  measure(facts: Facts): { nodes: number; edges: number };
}

export interface LinkedFile<Facts> {
  path: string;
  facts: Facts;
}

/** A node or edge certainty and why. */
export interface Sureness {
  certainty: MapCertainty;
  reason?: string;
}

export type { MapFileRecord };
