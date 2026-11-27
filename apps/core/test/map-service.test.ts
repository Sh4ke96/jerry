import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAP_FORMAT, type ProjectMap } from '@jerry/contracts';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MapService, MapServiceError, runMapWorker, type MapWorkerJob } from '../src/map-service.js';
import { StateStore } from '../src/state-store.js';
import { FakeScanner, fakeLink, fakeQuery, fakeRecord as record, linkCount } from './map-fakes.js';

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'jerry-map-service-')));
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

let counter = 0;
async function openStore(): Promise<StateStore> {
  counter += 1;
  const dir = path.join(base, `case-${counter}`);
  return StateStore.open({ databaseFile: path.join(dir, 'jerry.sqlite'), backupsDir: path.join(dir, 'backups'), legacyStateFile: path.join(dir, 'none.json') });
}

/** Waits (up to a second) until the condition holds, and fails the test if it never does. */
async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !condition(); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(condition()).toBe(true);
}

/** Waits until the service has no scan of these repositories running. */
async function idle(service: MapService, ...roots: string[]): Promise<void> {
  await until(() => roots.every((root) => !service.isScanning(root)));
}

describe('MapService', () => {
  let store: StateStore;
  let scanner: FakeScanner;
  let stale: boolean;
  let versions: Record<string, string> | null;
  let api: string;
  let shop: string;

  const service = (overrides: Partial<ConstructorParameters<typeof MapService>[0]> = {}): MapService =>
    new MapService({ store, scan: scanner.scan, link: fakeLink, query: fakeQuery, isStale: () => stale, extractorVersions: () => versions, ...overrides });

  beforeEach(async () => {
    store = await openStore();
    scanner = new FakeScanner();
    stale = false;
    versions = null;
    linkCount.value = 0;
    api = path.join(base, `api-${counter}`);
    shop = path.join(base, `shop-${counter}`);
    await store.addProject(api, new Date(), 'cli');
    await store.addProject(shop, new Date(), 'cli');
    return async () => store.close();
  });

  it('starts a scan on the first read, answers at once, then serves the stored map', async () => {
    const maps = service();
    const first = await maps.read({ kind: 'repository', repoRoot: api }, 'auto');
    expect(first).toEqual({ map: null, scanning: true, error: null });
    await idle(maps, api);
    const second = await maps.read({ kind: 'repository', repoRoot: api }, 'auto');
    expect(second.scanning).toBe(false);
    expect(second.map?.nodes.map((node) => node.name)).toEqual(['app/Models/Order.php']);
    expect(second.map?.summary).toMatchObject({ stale: false, scanning: false, complete: true, scope: { kind: 'repository', name: path.basename(api) } });
    expect(scanner.jobs).toHaveLength(1);
    // The engine's own time budget ends before the worker's time limit (120 s by default).
    expect(scanner.jobs[0]!.budgets).toEqual({ maxMs: 110_000 });
    await service({ timeoutMs: 1_000, budgets: { maxFiles: 10 } }).read({ kind: 'repository', repoRoot: shop }, 'auto', 5_000);
    expect(scanner.jobs[1]!.budgets).toEqual({ maxMs: 800, maxFiles: 10 });
    // Stored: the files' facts and how the scan went, including the folder stamps.
    const stored = await store.storedMap(api, true);
    expect(stored).toMatchObject({ format: MAP_FORMAT, complete: true, files: 1, extractors: ['laravel'], directoryStamps: { app: '1' }, error: null, durationMs: 12, filesRead: 1, limits: [] });
    expect(stored?.records).toEqual([record('app/Models/Order.php')]);
  });

  it('stores the folder stamps and the budgets that stopped a scan, and hands both back to the staleness check and the linker', async () => {
    const seen: Array<{ limits: string[] | undefined; directoryStamps: Record<string, string> | undefined }> = [];
    const stamps: Array<Record<string, string> | undefined> = [];
    const maps = service({
      link: (scans, scope) => {
        for (const { scan } of scans) seen.push({ limits: scan.limits, directoryStamps: scan.directoryStamps });
        return fakeLink(scans, scope);
      },
      isStale: (_root, _records, directoryStamps) => {
        stamps.push(directoryStamps);
        return false;
      },
    });
    scanner.limits = ['node budget (5)'];
    await maps.read({ kind: 'repository', repoRoot: api }, 'auto', 5_000);
    expect((await store.storedMap(api, false))?.limits).toEqual(['node budget (5)']);
    const answer = await maps.read({ kind: 'repository', repoRoot: api }, 'auto');
    expect(answer.map?.summary.complete).toBe(false);
    // The scan is checked by linking it, then the stored scan is linked for the answer: both carry the
    // limits (the linker names them as unresolved) and the stamps.
    expect(seen).toEqual([
      { limits: ['node budget (5)'], directoryStamps: { app: '1' } },
      { limits: ['node budget (5)'], directoryStamps: { app: '1' } },
    ]);
    expect(stamps.at(-1)).toEqual({ app: '1' });
  });

  it('knows the engine extractors by default: a stored file of another extractor version is stale', async () => {
    const maps = new MapService({ store, scan: scanner.scan, link: fakeLink, query: fakeQuery, isStale: () => false });
    scanner.version = '0-old';
    await maps.read({ kind: 'repository', repoRoot: api }, 'auto', 5_000);
    expect((await maps.read({ kind: 'repository', repoRoot: api }, 'cached')).map?.summary.stale).toBe(true);
  });

  it('waits for a running scan when asked to', async () => {
    const maps = service();
    const answer = await maps.read({ kind: 'repository', repoRoot: api }, 'auto', 5_000);
    expect(answer.map?.nodes).toHaveLength(1);
    expect(answer.scanning).toBe(false);
  });

  it('runs one scan per repository at a time and hands the previous records to the next one', async () => {
    const maps = service();
    scanner.hold = true;
    await Promise.all([maps.read({ kind: 'repository', repoRoot: api }, 'force'), maps.read({ kind: 'repository', repoRoot: api }, 'force'), maps.read({ kind: 'repository', repoRoot: api }, 'auto')]);
    expect(maps.isScanning(api)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(scanner.jobs).toHaveLength(1);
    expect(scanner.jobs[0]!.previous).toEqual([]);
    scanner.release();
    await idle(maps, api);
    scanner.hold = false;
    await maps.read({ kind: 'repository', repoRoot: api }, 'force', 5_000);
    expect(scanner.jobs).toHaveLength(2);
    expect(scanner.jobs[1]!.previous).toEqual([record('app/Models/Order.php')]);
  });

  it('cached mode never starts a scan', async () => {
    const maps = service();
    expect(await maps.read({ kind: 'repository', repoRoot: api }, 'cached')).toEqual({ map: null, scanning: false, error: null });
    expect(scanner.jobs).toHaveLength(0);
  });

  it('answers a stale map at once, marked stale, and rescans it in the background', async () => {
    const maps = service();
    await maps.read({ kind: 'repository', repoRoot: api }, 'auto', 5_000);
    stale = true;
    scanner.hold = true;
    const answer = await maps.read({ kind: 'repository', repoRoot: api }, 'auto');
    expect(answer.map?.summary.stale).toBe(true);
    expect(answer.map?.summary.repositories[0]?.stale).toBe(true);
    expect(answer.map?.summary.scanning).toBe(true);
    expect(answer.scanning).toBe(true);
    await until(() => scanner.jobs.length === 2);
    stale = false;
    scanner.release();
    await idle(maps, api);
    expect((await maps.read({ kind: 'repository', repoRoot: api }, 'auto')).map?.summary).toMatchObject({ stale: false, scanning: false });
  });

  it('treats a map of another format or extractor version as stale', async () => {
    const maps = service();
    await maps.read({ kind: 'repository', repoRoot: api }, 'auto', 5_000);
    versions = { laravel: '2' };
    expect((await maps.read({ kind: 'repository', repoRoot: api }, 'cached')).map?.summary.stale).toBe(true);
    expect(scanner.jobs).toHaveLength(1);
    versions = { laravel: '1', nextjs: '7' };
    expect((await maps.read({ kind: 'repository', repoRoot: api }, 'cached')).map?.summary.stale).toBe(false);
    // A map stored in an older format.
    const stored = (await store.storedMap(api, true))!;
    await store.saveMapScan({ repoRoot: api, records: stored.records, read: 0, extractors: stored.extractors, files: stored.files, complete: true, truncated: false, unreadable: [], durationMs: 1 }, 0, new Date().toISOString());
    expect((await maps.read({ kind: 'repository', repoRoot: api }, 'cached')).map?.summary.stale).toBe(true);
  });

  it('keeps the previous map when a scan fails and records the error; a good scan clears it', async () => {
    const maps = service();
    await maps.read({ kind: 'repository', repoRoot: api }, 'auto', 5_000);
    scanner.failWith = 'scan timed out after 120 s';
    const failed = await maps.read({ kind: 'repository', repoRoot: api }, 'force', 5_000);
    expect(failed.error).toBe('scan timed out after 120 s');
    expect(failed.map?.nodes).toHaveLength(1);
    scanner.failWith = null;
    scanner.files[api] = ['app/Models/Order.php', 'app/Models/User.php'];
    const fixed = await maps.read({ kind: 'repository', repoRoot: api }, 'force', 5_000);
    expect(fixed.error).toBeNull();
    expect(fixed.map?.nodes).toHaveLength(2);
  });

  it('records the error of a first scan that failed and answers no map', async () => {
    scanner.failWith = 'the map worker stopped (exit code 1) before it answered';
    const answer = await service().read({ kind: 'repository', repoRoot: api }, 'auto', 5_000);
    expect(answer).toEqual({ map: null, scanning: false, error: 'the map worker stopped (exit code 1) before it answered' });
  });

  it('refuses engine output that does not fit the contract and keeps the previous map', async () => {
    let broken = false;
    const maps = service({ link: (scans, scope) => (broken ? ({ ...fakeLink(scans, scope), nodes: [{ id: '' }] } as unknown as ProjectMap) : fakeLink(scans, scope)) });
    await maps.read({ kind: 'repository', repoRoot: api }, 'auto', 5_000);
    broken = true;
    scanner.files[api] = ['a.php', 'b.php'];
    const answer = await maps.read({ kind: 'repository', repoRoot: api }, 'force', 5_000);
    expect(answer.error).toMatch(/^the scan produced a map JERRY cannot use/);
    expect(answer.map?.nodes.map((node) => node.name)).toEqual(['app/Models/Order.php']);
    expect((await store.storedMap(api, false))?.records.map((entry) => entry.path)).toEqual(['app/Models/Order.php']);
  });

  it('stores nothing for a repository that is not a project', async () => {
    const other = path.join(base, `other-${counter}`);
    const answer = await service().read({ kind: 'repository', repoRoot: other }, 'auto', 5_000);
    expect(answer.map).toBeNull();
    expect(scanner.jobs).toHaveLength(0);
    expect(await store.storedMap(other, false)).toBeNull();
  });

  it('joins a workspace, caches the linked map and links again only when one of its repositories was rescanned', async () => {
    const maps = service();
    scanner.files[api] = ['routes/api.php'];
    scanner.files[shop] = ['src/api/orders.ts'];
    const workspace = { kind: 'workspace' as const, name: 'Shop', repoRoots: [api, shop] };
    const answer = await maps.read(workspace, 'auto', 5_000);
    expect(answer.map?.summary.scope).toEqual({ kind: 'workspace', name: 'Shop' });
    expect(answer.map?.nodes.map((node) => node.name).sort()).toEqual(['routes/api.php', 'src/api/orders.ts']);
    expect(answer.map?.summary.complete).toBe(true);
    const linksBefore = linkCount.value;
    await maps.read(workspace, 'auto');
    expect(linkCount.value).toBe(linksBefore);
    scanner.files[shop] = ['src/api/orders.ts', 'src/api/invoices.ts'];
    // The scan time is part of the cache key: make sure the rescan gets a later one.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await maps.read({ kind: 'repository', repoRoot: shop }, 'force', 5_000);
    const after = await maps.read(workspace, 'auto');
    expect(after.map?.nodes).toHaveLength(3);
    expect(linkCount.value).toBeGreaterThan(linksBefore);
  });

  it('marks a workspace map incomplete while one repository has no map yet', async () => {
    const maps = service();
    await maps.read({ kind: 'repository', repoRoot: api }, 'auto', 5_000);
    scanner.hold = true;
    const answer = await maps.read({ kind: 'workspace', name: 'Shop', repoRoots: [api, shop] }, 'auto');
    expect(answer.scanning).toBe(true);
    expect(answer.map?.summary).toMatchObject({ complete: false, scanning: true });
    scanner.release();
    await idle(maps, shop);
  });

  it('answers a question through the engine query and refuses when there is no map', async () => {
    const maps = service();
    const answer = await maps.query({ kind: 'repository', repoRoot: api }, { search: 'Order', depth: 2, limit: 50 }, 5_000);
    expect(answer.nodes.map((node) => node.name)).toEqual(['app/Models/Order.php']);
    scanner.failWith = 'boom';
    const error = await maps.query({ kind: 'repository', repoRoot: shop }, { depth: 2, limit: 50 }, 5_000).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(MapServiceError);
    expect((error as MapServiceError).statusCode).toBe(409);
    expect((error as Error).message).toContain('boom');
  });
});

describe('runMapWorker', () => {
  const dir = path.join(base, 'workers');
  fs.mkdirSync(dir, { recursive: true });
  const worker = (name: string, body: string): string => {
    const file = path.join(dir, `${name}.mjs`);
    fs.writeFileSync(file, `import { parentPort, workerData } from 'node:worker_threads';\n${body}\n`);
    return file;
  };
  const job: MapWorkerJob = { repoRoot: base, previous: [], now: new Date().toISOString() };

  it('passes the job to the worker and its result back', async () => {
    const file = worker('echo', "parentPort.postMessage({ ok: true, result: { repoRoot: workerData.repoRoot, records: [], read: 0, extractors: [], files: 0, complete: true, truncated: false, unreadable: [], durationMs: 1, now: workerData.now } });");
    await expect(runMapWorker(file, job, 5_000)).resolves.toMatchObject({ repoRoot: base, now: job.now });
  });

  it("reports the worker's own error", async () => {
    const file = worker('fails', "parentPort.postMessage({ ok: false, error: 'cannot read' });");
    await expect(runMapWorker(file, job, 5_000)).rejects.toThrow('cannot read');
  });

  it('terminates a worker past the time limit: "scan timed out"', async () => {
    const file = worker('endless', 'setInterval(() => undefined, 1000);');
    const started = Date.now();
    await expect(runMapWorker(file, job, 200)).rejects.toThrow(/^scan timed out/);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('reports a worker that crashes before it answers', async () => {
    const file = worker('crashes', "throw new Error('broken worker');");
    await expect(runMapWorker(file, job, 5_000)).rejects.toThrow(/broken worker|exit code/);
  });
});
