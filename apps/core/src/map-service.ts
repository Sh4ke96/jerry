import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import {
  MAP_FORMAT,
  mapAnswerSchema,
  projectMapSchema,
  type MapAnswer,
  type MapFileRecord,
  type MapQuery,
  type MapResponse,
  type ProjectMap,
} from '@jerry/contracts';
import { linkProjectMap, MAP_EXTRACTORS, mapScanIsStale, queryProjectMap, type MapBudgets, type MapScan } from '@jerry/discovery';
import { comparablePath } from '@jerry/policy-engine';
import { logError } from './core-log.js';
import type { StateStore, StoredMap } from './state-store.js';

/**
 * Project maps: the structure graph of a project, scanned read-only and kept in JERRY's database
 * (structure only). Extraction runs ONLY in a worker thread (map-worker.ts): a scan of a large
 * repository takes seconds, and on Core's main thread it would hold up the gate, whose answers the
 * hook bridge waits for within a short time limit. Linking and querying are pure and run here.
 *
 * Scans start on demand only: the first read of a map, the user's Rescan, or a read that finds the
 * stored map stale (it is answered at once, marked stale, and a rescan runs in the background).
 */

export type MapMode = 'cached' | 'auto' | 'force';

export type { MapBudgets };

/** What a scan hands back: the engine's result, with the folder stamps of its walk and the budgets that stopped it. */
export type MapScanOutput = MapScan;

/** The extractors' current versions, by id: a stored file read by another version makes the map stale. */
const EXTRACTOR_VERSIONS: Readonly<Record<string, string>> = Object.fromEntries(MAP_EXTRACTORS.map((extractor) => [extractor.id, extractor.version]));

/** What Core posts to the worker (structured-cloned). */
export interface MapWorkerJob {
  repoRoot: string;
  previous: MapFileRecord[];
  /** ISO time of the scan. */
  now: string;
  budgets?: Partial<MapBudgets>;
}

/** What the worker posts back. */
export type MapWorkerReply = { ok: true; result: MapScanOutput } | { ok: false; error: string };

/** A map scan of one repository; Core's default runs it in a worker thread. */
export type MapScanner = (job: MapWorkerJob) => Promise<MapScanOutput>;

export type MapLinker = (scans: ReadonlyArray<{ scan: MapScan; scannedAt: string }>, scope: { kind: 'repository' | 'workspace'; name: string }) => ProjectMap;

export interface MapServiceOptions {
  store: StateStore;
  /** Runs a scan; default: the worker thread (map-worker.mjs next to Core's bundle). */
  scan?: MapScanner;
  link?: MapLinker;
  query?: (map: ProjectMap, query: MapQuery) => MapAnswer;
  /** Stats only: whether files changed since the stored scan. */
  isStale?: (repoRoot: string, records: readonly MapFileRecord[], directoryStamps?: Record<string, string>) => boolean;
  /** The extractors' current versions; a stored file read by another version makes the map stale. Null: not known. */
  extractorVersions?: () => Readonly<Record<string, string>> | null;
  /** The worker's time limit (default 120 s). */
  timeoutMs?: number;
  /** The engine's budgets (default: its own, with a time budget inside the worker's time limit). */
  budgets?: Partial<MapBudgets>;
}

export const DEFAULT_MAP_SCAN_TIMEOUT_MS = 120_000;
/** Scans that run at once; the others wait their turn (each is a thread reading many files). */
const MAX_PARALLEL_SCANS = 2;
/** Linked maps kept in memory (repositories and workspaces). */
const MAX_CACHED_MAPS = 8;

/** A map read that cannot be answered (no map yet, a repository that is not a project…). */
export class MapServiceError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/** One repository or the repositories of a workspace (projects only; the routes check that). */
export type MapTarget = { kind: 'repository'; repoRoot: string } | { kind: 'workspace'; name: string; repoRoots: readonly string[] };

/** The bundled worker, next to core.mjs (dist/core/map-worker.mjs and the installed runtime copy). */
export function defaultWorkerFile(): string {
  return fileURLToPath(new URL('./map-worker.mjs', import.meta.url));
}

/**
 * Runs one scan in a worker thread with a time limit: past it the worker is terminated and the scan
 * fails with "scan timed out". The worker gets its own heap limit, so a hostile repository can exhaust
 * only the worker, never Core.
 */
export function runMapWorker(workerFile: string, job: MapWorkerJob, timeoutMs: number): Promise<MapScanOutput> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const worker = new Worker(workerFile, { workerData: job, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    const finish = (settle: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      settle();
    };
    const timer = setTimeout(() => {
      finish(() => reject(new Error(`scan timed out after ${Math.round(timeoutMs / 1000)} s`)));
      void worker.terminate();
    }, timeoutMs);
    worker.once('message', (reply: MapWorkerReply) => {
      finish(() => (reply.ok ? resolve(reply.result) : reject(new Error(reply.error))));
      void worker.terminate();
    });
    worker.once('error', (error) => finish(() => reject(error)));
    worker.once('exit', (code) => finish(() => reject(new Error(`the map worker stopped (exit code ${code}) before it answered`))));
  });
}

function keyOf(target: string): string {
  return comparablePath(target, target, process.platform);
}

function message(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

interface Linked {
  /** The stored scans the map was linked from (repository key and scan time); a rescan changes it. */
  signature: string;
  map: ProjectMap;
}

/** A repository's stored scan as Core judges it now. */
interface RepositoryState {
  repoRoot: string;
  stored: StoredMap | null;
  stale: boolean;
}

export class MapService {
  private readonly store: StateStore;
  private readonly scanner: MapScanner;
  private readonly link: MapLinker;
  private readonly answer: (map: ProjectMap, query: MapQuery) => MapAnswer;
  private readonly isStale: NonNullable<MapServiceOptions['isStale']>;
  private readonly extractorVersions: () => Readonly<Record<string, string>> | null;
  /** One scan per repository at a time (keyed by the comparable root). */
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly linked = new Map<string, Linked>();
  private running = 0;
  private readonly waiting: Array<() => void> = [];
  private readonly budgets: Partial<MapBudgets>;

  constructor(options: MapServiceOptions) {
    this.store = options.store;
    const timeoutMs = options.timeoutMs ?? DEFAULT_MAP_SCAN_TIMEOUT_MS;
    // The engine stops itself before Core stops the worker: a slow repository still gives an incomplete map.
    this.budgets = { maxMs: Math.max(Math.floor(timeoutMs * 0.8), timeoutMs - 10_000), ...options.budgets };
    this.scanner = options.scan ?? ((job) => runMapWorker(defaultWorkerFile(), job, timeoutMs));
    this.link = options.link ?? linkProjectMap;
    this.answer = options.query ?? queryProjectMap;
    this.isStale = options.isStale ?? mapScanIsStale;
    this.extractorVersions = options.extractorVersions ?? (() => EXTRACTOR_VERSIONS);
  }

  /** True while a scan of the repository runs or waits its turn. */
  isScanning(repoRoot: string): boolean {
    return this.inFlight.has(keyOf(repoRoot));
  }

  /**
   * The map of a repository or a workspace. cached: the stored map, no scan. auto: scans what was
   * never scanned and rescans in the background what is stale. force: rescans now. `waitMs` waits
   * that long for running scans before answering (0: answer at once, the dashboard polls).
   */
  async read(target: MapTarget, mode: MapMode, waitMs = 0): Promise<MapResponse> {
    const roots = this.rootsOf(target);
    let states = await this.states(roots);
    if (mode !== 'cached') {
      for (const state of states) {
        if (mode === 'force' || state.stored?.scannedAt == null || state.stale) this.scan(state.repoRoot);
      }
    }
    if (waitMs > 0 && roots.some((root) => this.isScanning(root))) {
      await this.settled(roots, waitMs);
      states = await this.states(roots);
    }
    return this.response(target, states);
  }

  /** One question to the map (GET /api/v1/map/query, get_project_map); waits for a first scan. */
  async query(target: MapTarget, query: MapQuery, waitMs: number): Promise<MapAnswer> {
    const response = await this.read(target, 'auto', waitMs);
    if (response.map === null) {
      const name = target.kind === 'repository' ? target.repoRoot : `the workspace ${target.name}`;
      if (response.scanning) throw new MapServiceError(409, `The map of ${name} is still being scanned; ask again in a moment.`);
      throw new MapServiceError(409, `There is no map of ${name}${response.error === null ? '' : `: ${response.error}`}`);
    }
    const parsed = mapAnswerSchema.safeParse(this.answer(response.map, query));
    if (!parsed.success) throw new MapServiceError(500, `The map's answer is not valid: ${parsed.error.issues[0]?.message ?? 'unknown problem'}`);
    return parsed.data;
  }

  /** Resolves when every running scan of these repositories ended, or after `waitMs`. */
  private async settled(roots: readonly string[], waitMs: number): Promise<void> {
    const scans = roots.map((root) => this.inFlight.get(keyOf(root))).filter((scan): scan is Promise<void> => scan !== undefined);
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs);
    });
    await Promise.race([Promise.all(scans).then(() => undefined), limit]);
    clearTimeout(timer);
  }

  /** The repositories of a target as stored (the project's own spelling of its root). */
  private rootsOf(target: MapTarget): string[] {
    const roots = target.kind === 'repository' ? [target.repoRoot] : [...target.repoRoots];
    const projects = this.store.projects();
    return roots.map((root) => projects.find((project) => keyOf(project.repoRoot) === keyOf(root))?.repoRoot ?? root);
  }

  private async states(roots: readonly string[]): Promise<RepositoryState[]> {
    const versions = this.extractorVersions();
    const states: RepositoryState[] = [];
    for (const repoRoot of roots) {
      const stored = await this.store.storedMap(repoRoot, false);
      let stale = false;
      if (stored !== null && stored.scannedAt !== null) {
        const outdated = stored.format !== MAP_FORMAT || (versions !== null && stored.records.some((record) => versions[record.extractor] !== undefined && versions[record.extractor] !== record.extractorVersion));
        stale = outdated || this.staleOnDisk(repoRoot, stored);
      }
      states.push({ repoRoot, stored, stale });
    }
    return states;
  }

  private staleOnDisk(repoRoot: string, stored: StoredMap): boolean {
    try {
      return this.isStale(repoRoot, stored.records, stored.directoryStamps);
    } catch {
      // A repository that cannot be checked is treated as changed.
      return true;
    }
  }

  /** Starts a scan of one repository unless one runs; the stored map stays until it succeeds. */
  private scan(repoRoot: string): Promise<void> {
    const key = keyOf(repoRoot);
    const running = this.inFlight.get(key);
    if (running !== undefined) return running;
    const work = this.runScan(repoRoot).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, work);
    return work;
  }

  private async runScan(repoRoot: string): Promise<void> {
    await this.slot();
    try {
      // Only projects are stored: a repository removed meanwhile is not scanned.
      if (!this.store.isMonitored(repoRoot)) return;
      const now = new Date();
      const previous = await this.store.storedMap(repoRoot, true);
      const job: MapWorkerJob = { repoRoot, previous: previous?.records ?? [], now: now.toISOString(), budgets: this.budgets };
      let result: MapScanOutput;
      try {
        result = await this.scanner(job);
      } catch (error) {
        await this.recordError(repoRoot, message(error));
        return;
      }
      const scannedAt = now.toISOString();
      const scan: MapScanOutput = { ...result, repoRoot };
      // The engine's output is checked before it is kept: a map that does not link into the contract's
      // shape is refused and the previous one stays.
      const problem = this.linkProblem([{ scan, scannedAt }], { kind: 'repository', name: path.basename(repoRoot) });
      if (problem !== null) {
        await this.recordError(repoRoot, `the scan produced a map JERRY cannot use (${problem})`);
        return;
      }
      if (!this.store.isMonitored(repoRoot)) return;
      // The new scan time changes the signature of every linked map with this repository: they are linked again on their next read.
      await this.store.saveMapScan(scan, MAP_FORMAT, scannedAt);
    } catch (error) {
      await this.recordError(repoRoot, message(error));
    } finally {
      this.release();
    }
  }

  private async recordError(repoRoot: string, error: string): Promise<void> {
    try {
      if (this.store.isMonitored(repoRoot)) await this.store.recordMapError(repoRoot, MAP_FORMAT, error);
    } catch (failure) {
      logError(`Recording the map scan error of ${repoRoot} failed: ${message(failure)}`);
    }
  }

  private linkProblem(scans: ReadonlyArray<{ scan: MapScan; scannedAt: string }>, scope: { kind: 'repository' | 'workspace'; name: string }): string | null {
    try {
      const parsed = projectMapSchema.safeParse(this.link(scans, scope));
      if (parsed.success) return null;
      const issue = parsed.error.issues[0];
      return issue === undefined ? 'invalid map' : `${issue.path.join('.')}: ${issue.message}`;
    } catch (error) {
      return message(error);
    }
  }

  private async slot(): Promise<void> {
    if (this.running < MAX_PARALLEL_SCANS) {
      this.running += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next !== undefined) next();
    else this.running -= 1;
  }

  private async response(target: MapTarget, states: readonly RepositoryState[]): Promise<MapResponse> {
    const scanning = states.some((state) => this.isScanning(state.repoRoot));
    const errors = states.filter((state) => state.stored?.error != null).map((state) => (target.kind === 'repository' ? state.stored!.error! : `${path.basename(state.repoRoot)}: ${state.stored!.error!}`));
    const error = errors.length === 0 ? null : errors.join('; ').slice(0, 1000);
    const scanned = states.filter((state) => state.stored?.scannedAt != null);
    if (scanned.length === 0) return { map: null, scanning, error };

    const cacheKey = target.kind === 'repository' ? `repository:${keyOf(target.repoRoot)}` : `workspace:${target.name.toLowerCase()}`;
    const signature = scanned.map((state) => `${keyOf(state.repoRoot)}@${state.stored!.scannedAt}`).join('|');
    let entry = this.linked.get(cacheKey);
    let linkError: string | null = null;
    if (entry === undefined || entry.signature !== signature) {
      const scans: Array<{ scan: MapScan; scannedAt: string }> = [];
      for (const state of scanned) {
        const full = await this.store.storedMap(state.repoRoot, true);
        if (full === null || full.scannedAt === null) continue;
        scans.push({ scan: scanOf(full), scannedAt: full.scannedAt });
      }
      const scope = target.kind === 'repository' ? { kind: 'repository' as const, name: path.basename(target.repoRoot) } : { kind: 'workspace' as const, name: target.name };
      try {
        const parsed = projectMapSchema.safeParse(this.link(scans, scope));
        if (parsed.success) {
          entry = { signature, map: parsed.data };
          this.linked.delete(cacheKey);
          this.linked.set(cacheKey, entry);
          while (this.linked.size > MAX_CACHED_MAPS) this.linked.delete(this.linked.keys().next().value!);
        } else {
          linkError = `the linked map is not valid (${parsed.error.issues[0]?.message ?? 'unknown problem'})`;
        }
      } catch (failure) {
        linkError = `linking the map failed (${message(failure)})`;
      }
    }
    const combinedError = linkError === null ? error : [error, linkError].filter((part) => part !== null).join('; ').slice(0, 1000);
    // A map that could not be linked now: the one linked before, if there is one.
    if (entry === undefined) return { map: null, scanning, error: combinedError };
    return { map: withLiveState(entry.map, states, (root) => this.isScanning(root)), scanning, error: combinedError };
  }
}

/** The stored scan in the shape the linker takes. */
function scanOf(stored: StoredMap): MapScan {
  return {
    repoRoot: stored.repoRoot,
    records: stored.records,
    read: stored.filesRead,
    extractors: stored.extractors,
    files: stored.files,
    complete: stored.complete,
    truncated: stored.truncated,
    unreadable: stored.unreadable,
    durationMs: stored.durationMs ?? 0,
    directoryStamps: stored.directoryStamps,
    // The linker marks the map incomplete and names the budget that stopped the scan.
    limits: stored.limits,
  };
}

/** The linked map with what is true now: which repositories are stale and whether a scan runs. */
function withLiveState(map: ProjectMap, states: readonly RepositoryState[], scanning: (repoRoot: string) => boolean): ProjectMap {
  const byKey = new Map(states.map((state) => [keyOf(state.repoRoot), state]));
  const repositories = map.summary.repositories.map((repository) => {
    const state = byKey.get(keyOf(repository.repoRoot));
    return state === undefined ? repository : { ...repository, stale: state.stale, durationMs: state.stored?.durationMs ?? repository.durationMs };
  });
  return {
    ...map,
    summary: {
      ...map.summary,
      repositories,
      // A repository of the scope not scanned yet is missing from the map.
      complete: map.summary.complete && states.every((state) => state.stored?.scannedAt != null),
      stale: states.some((state) => state.stale),
      scanning: states.some((state) => scanning(state.repoRoot)),
    },
  };
}
