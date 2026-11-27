import path from 'node:path';
import { MAP_FORMAT, type MapAnswer, type MapFileRecord, type MapQuery, type MapScanResult, type ProjectMap } from '@jerry/contracts';
import type { MapScanOutput, MapWorkerJob } from '../src/map-service.js';

/** Stand-ins for the map engine of @jerry/discovery, so Core's map service is tested on its own. */

export function fakeRecord(file: string, version = '1'): MapFileRecord {
  return { path: file, stamp: `10:${file.length}`, sha256: 'b'.repeat(64), extractor: 'laravel', extractorVersion: version, facts: { file } };
}

/** Counts the links, so tests can tell a cached map from a linked one. */
export const linkCount = { value: 0 };

/** One module node per stored file, and a summary of the scans it was given. */
export function fakeLink(scans: ReadonlyArray<{ scan: MapScanResult; scannedAt: string }>, scope: { kind: 'repository' | 'workspace'; name: string }): ProjectMap {
  linkCount.value += 1;
  const nodes = scans.flatMap(({ scan }) =>
    scan.records.map((entry) => ({ id: `module:${path.basename(scan.repoRoot)}:${entry.path}`, kind: 'module' as const, name: entry.path, repo: scan.repoRoot, file: entry.path, line: 0, contexts: [], certainty: 'exact' as const, attrs: {} })),
  );
  return {
    summary: {
      format: MAP_FORMAT,
      scope,
      repositories: scans.map(({ scan, scannedAt }) => ({ repoRoot: scan.repoRoot, key: path.basename(scan.repoRoot), scannedAt, extractors: scan.extractors, files: scan.files, complete: scan.complete, truncated: scan.truncated, unreadable: scan.unreadable, stale: false, durationMs: scan.durationMs })),
      counts: { nodes: { module: nodes.length }, edges: {} },
      contexts: [],
      unresolved: 0,
      unlinked: { requests: 0, routes: 0 },
      complete: scans.every(({ scan }) => scan.complete),
      stale: false,
      scanning: false,
    },
    nodes,
    edges: [],
    unresolved: [],
    unlinked: { requests: [], routes: [] },
  };
}

/** The nodes whose name contains the search words. */
export function fakeQuery(map: ProjectMap, query: MapQuery): MapAnswer {
  const nodes = map.nodes.filter((node) => query.search === undefined || node.name.includes(query.search));
  return { summary: map.summary, nodes, edges: [], paths: [], unresolved: [], truncated: false, note: nodes.length === 0 ? 'nothing matched' : null };
}

/** A scanner the test controls: with `hold` each scan waits until released, then answers with the files given. */
export class FakeScanner {
  jobs: MapWorkerJob[] = [];
  files: Record<string, string[]> = {};
  failWith: string | null = null;
  version = '1';
  /** The budgets that "stopped" the scan. */
  limits: string[] = [];
  hold = false;
  private gates: Array<() => void> = [];

  readonly scan = async (job: MapWorkerJob): Promise<MapScanOutput> => {
    this.jobs.push(job);
    if (this.hold) await new Promise<void>((resolve) => this.gates.push(resolve));
    if (this.failWith !== null) throw new Error(this.failWith);
    const records = (this.files[job.repoRoot] ?? ['app/Models/Order.php']).map((file) => fakeRecord(file, this.version));
    return { repoRoot: job.repoRoot, records, read: records.length, extractors: ['laravel'], files: records.length, complete: this.limits.length === 0, truncated: false, unreadable: [], durationMs: 12, directoryStamps: { app: '1' }, limits: [...this.limits] };
  };

  release(): void {
    for (const gate of this.gates.splice(0)) gate();
  }
}
