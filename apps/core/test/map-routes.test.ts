import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { mapAnswerSchema, mapResponseSchema } from '@jerry/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildCoreApp, routeAccessTable } from '../src/app.js';
import { BrowserSessions } from '../src/auth.js';
import { MapService } from '../src/map-service.js';
import { StateStore } from '../src/state-store.js';
import { FakeScanner, fakeLink, fakeQuery } from './map-fakes.js';

const PORT = 47995;
const HOST = `127.0.0.1:${PORT}`;
const ORIGIN = `http://${HOST}`;
type Payload = NonNullable<InjectOptions['payload']>;

/** A folder Core takes for a Git working tree root (it looks for .git only). */
function repository(dir: string): string {
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  return dir;
}

/**
 * The map routes through Fastify's inject(), with a fake scanner: who may read and who may rescan,
 * which repositories have maps, and that the map stays out of the repository listing.
 */
describe('map routes', () => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'jerry-map-routes-')));
  const api = repository(path.join(base, 'api'));
  const shop = repository(path.join(base, 'shop'));
  const outside = repository(path.join(base, 'outside'));
  const userToken = randomBytes(32).toString('hex');
  const agentToken = randomBytes(32).toString('hex');
  const sessions = new BrowserSessions();
  const scanner = new FakeScanner();
  let store: StateStore;
  let app: FastifyInstance;
  let auth: { cookie: string; csrf: string };

  const call = (token: string, method: 'GET' | 'POST', url: string, payload?: Payload): Promise<LightMyRequestResponse> =>
    app.inject({ method, url, headers: { host: HOST, authorization: `Bearer ${token}` }, ...(payload === undefined ? {} : { payload }) });
  const asBrowser = (method: 'GET' | 'POST', url: string, payload: Payload | undefined, headers: Record<string, string>): Promise<LightMyRequestResponse> =>
    app.inject({ method, url, headers: { host: HOST, cookie: auth.cookie, ...headers }, ...(payload === undefined ? {} : { payload }) });
  const q = (values: Record<string, string>): string => new URLSearchParams(values).toString();

  beforeAll(async () => {
    store = await StateStore.open({ databaseFile: path.join(base, 'jerry.sqlite'), backupsDir: path.join(base, 'backups'), legacyStateFile: path.join(base, 'none.json') });
    const maps = new MapService({ store, scan: scanner.scan, link: fakeLink, query: fakeQuery, isStale: () => false });
    app = buildCoreApp({ token: userToken, agentToken, store, maps, jerryHome: path.join(base, 'home'), protectedRoots: [], startedAt: new Date(), port: () => PORT, sessions, onShutdownRequested: () => undefined });
    await app.ready();
    const created = await call(userToken, 'POST', '/api/v1/workspaces', { name: 'Shop', paths: [api, shop] });
    expect(created.statusCode, created.body).toBe(201);
    // The shop stays in the workspace but is no project any more.
    const removed = await call(userToken, 'POST', '/api/v1/projects/remove', { path: shop });
    expect(removed.statusCode, removed.body).toBe(200);
    const login = await call(userToken, 'POST', '/api/v1/ui/login-codes', {});
    const url = new URL((login.json() as { url: string }).url);
    const response = await app.inject({ method: 'GET', url: url.pathname + url.search, headers: { host: HOST } });
    const cookie = String(response.headers['set-cookie']).split(';')[0]!;
    const info = await app.inject({ method: 'GET', url: '/api/v1/ui/session', headers: { host: HOST, cookie } });
    auth = { cookie, csrf: (info.json() as { csrfToken: string }).csrfToken };
  });
  afterAll(async () => {
    await app.close();
    await store.close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('declares the reads READ and the rescan a user decision', () => {
    const table = routeAccessTable(app);
    const access = (method: string, url: string): string | undefined => table.find((entry) => entry.method === method && entry.url === url)?.access;
    expect(access('GET', '/api/v1/map')).toBe('READ');
    expect(access('GET', '/api/v1/map/query')).toBe('READ');
    expect(access('GET', '/api/v1/workspaces/:name/map')).toBe('READ');
    expect(access('POST', '/api/v1/map/scan')).toBe('USER_DECISION');
  });

  it('lets the agent token read a project map: no map and a scan at first, the map when waited for', async () => {
    const first = await call(agentToken, 'GET', `/api/v1/map?${q({ repo: path.join(api, 'app') })}`);
    expect(first.statusCode, first.body).toBe(200);
    expect(mapResponseSchema.parse(first.json())).toMatchObject({ scanning: true });
    const waited = await call(agentToken, 'GET', `/api/v1/map?${q({ repo: api, wait: '5000' })}`);
    const body = mapResponseSchema.parse(waited.json());
    expect(body.map?.nodes.map((node) => node.name)).toEqual(['app/Models/Order.php']);
    expect(body.map?.summary.scope).toEqual({ kind: 'repository', name: 'api' });
  });

  it('refuses a repository that is not a project, a path outside Git and a read without repo', async () => {
    const before = scanner.jobs.length;
    const other = await call(userToken, 'GET', `/api/v1/map?${q({ repo: outside })}`);
    expect(other.statusCode).toBe(409);
    expect(other.json()).toMatchObject({ error: expect.stringContaining('is not added to JERRY') });
    expect((await call(userToken, 'GET', `/api/v1/map?${q({ repo: path.parse(base).root })}`)).statusCode).toBe(400);
    expect((await call(userToken, 'GET', '/api/v1/map')).statusCode).toBe(400);
    expect((await call(userToken, 'POST', '/api/v1/map/scan', { repo: outside })).statusCode).toBe(409);
    expect((await call(userToken, 'GET', `/api/v1/map/query?${q({ repo: outside, search: 'x' })}`)).statusCode).toBe(409);
    expect(scanner.jobs.length).toBe(before);
  });

  it('joins only the projects of a workspace, found by name in any case', async () => {
    const response = await call(agentToken, 'GET', `/api/v1/workspaces/shop/map?${q({ wait: '5000' })}`);
    expect(response.statusCode, response.body).toBe(200);
    const body = mapResponseSchema.parse(response.json());
    expect(body.map?.summary.scope).toEqual({ kind: 'workspace', name: 'Shop' });
    expect(body.map?.summary.repositories.map((repository) => repository.repoRoot)).toEqual([api]);
    expect(scanner.jobs.some((job) => job.repoRoot === shop)).toBe(false);
    expect((await call(agentToken, 'GET', '/api/v1/workspaces/Nowhere/map')).statusCode).toBe(404);
  });

  it('answers a question with the engine and validates its parameters', async () => {
    const response = await call(agentToken, 'GET', `/api/v1/map/query?${q({ repo: api, search: 'Order', depth: '3', limit: '10' })}`);
    expect(response.statusCode, response.body).toBe(200);
    expect(mapAnswerSchema.parse(response.json()).nodes.map((node) => node.name)).toEqual(['app/Models/Order.php']);
    const workspace = await call(agentToken, 'GET', `/api/v1/map/query?${q({ workspace: 'Shop', search: 'Order' })}`);
    expect(workspace.statusCode, workspace.body).toBe(200);
    expect((await call(agentToken, 'GET', `/api/v1/map/query?${q({ repo: api, kind: 'spaceship' })}`)).statusCode).toBe(400);
    expect((await call(agentToken, 'GET', `/api/v1/map/query?${q({ repo: api, workspace: 'Shop' })}`)).statusCode).toBe(400);
    expect((await call(agentToken, 'GET', `/api/v1/map/query?${q({ repo: api, depth: '99' })}`)).statusCode).toBe(400);
    expect((await call(agentToken, 'GET', `/api/v1/map/query?${q({ search: 'Order' })}`)).statusCode).toBe(400);
  });

  it('lets only the user rescan: the agent token is refused, the dashboard needs its CSRF token and origin', async () => {
    const agent = await call(agentToken, 'POST', '/api/v1/map/scan', { repo: api });
    expect(agent.statusCode).toBe(403);
    expect((await call(userToken, 'POST', '/api/v1/map/scan', { repo: api, workspace: 'Shop' })).statusCode).toBe(400);
    expect((await asBrowser('POST', '/api/v1/map/scan', { repo: api }, { origin: ORIGIN })).statusCode).toBe(403);
    expect((await asBrowser('POST', '/api/v1/map/scan', { repo: api }, { 'x-jerry-csrf': auth.csrf })).statusCode).toBe(403);
    const before = scanner.jobs.length;
    const browser = await asBrowser('POST', '/api/v1/map/scan', { workspace: 'Shop' }, { origin: ORIGIN, 'x-jerry-csrf': auth.csrf });
    expect(browser.statusCode, browser.body).toBe(200);
    expect(mapResponseSchema.parse(browser.json()).map).not.toBeNull();
    const user = await call(userToken, 'POST', '/api/v1/map/scan', { repo: api });
    expect(user.statusCode, user.body).toBe(200);
    for (let attempt = 0; attempt < 100 && scanner.jobs.length < before + 1; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(scanner.jobs.length).toBeGreaterThan(before);
  });

  it('answers the summary alone for the map card, and with refresh=cached never starts a scan', async () => {
    const full = mapResponseSchema.parse((await call(agentToken, 'GET', `/api/v1/map?${q({ repo: api, wait: '5000' })}`)).json());
    expect(full.map?.nodes.length).toBeGreaterThan(0);
    const light = await call(agentToken, 'GET', `/api/v1/map?${q({ repo: api, summary: '1', refresh: 'cached' })}`);
    expect(light.statusCode, light.body).toBe(200);
    const card = mapResponseSchema.parse(light.json());
    expect(card.map).toMatchObject({ nodes: [], edges: [], unresolved: [], unlinked: { requests: [], routes: [] } });
    expect(card.map?.summary.counts).toEqual(full.map?.summary.counts);
    const workspace = mapResponseSchema.parse((await call(agentToken, 'GET', `/api/v1/workspaces/Shop/map?${q({ summary: '1', refresh: 'cached' })}`)).json());
    expect(workspace.map?.nodes).toEqual([]);
    expect(workspace.map?.summary.scope).toEqual({ kind: 'workspace', name: 'Shop' });

    // A project without a map: nothing is scanned for the card.
    const fresh = repository(path.join(base, 'fresh'));
    await store.addProject(fresh, new Date(), 'cli');
    const before = scanner.jobs.length;
    const none = mapResponseSchema.parse((await call(agentToken, 'GET', `/api/v1/map?${q({ repo: fresh, summary: '1', refresh: 'cached' })}`)).json());
    expect(none).toEqual({ map: null, scanning: false, error: null });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(scanner.jobs.length).toBe(before);
  });

  it('keeps the map out of the repository listing and the profile', async () => {
    const listing = await call(userToken, 'GET', '/api/v1/repositories');
    expect(listing.statusCode).toBe(200);
    expect(listing.body).not.toContain('app/Models/Order.php');
    for (const entry of listing.json() as Array<Record<string, unknown>>) expect(Object.keys(entry)).not.toContain('map');
  });
});
