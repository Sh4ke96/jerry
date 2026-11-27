import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { mapAnswerSchema, mapResponseSchema, type ForgetResult, type MapAnswer, type MapResponse } from '@jerry/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addProject, api, ROOT, startCore, tempDir, TEST_CORE_ENV, type RunningCore } from '../helpers/harness.js';
import { ADMIN_ROUTES, apiFiles, queryDatabase, shopFiles, snapshotTree, writeTree } from '../helpers/map-fixture.js';
import { McpClient } from '../helpers/mcp-client.js';

/**
 * The project map through a real Core: a tiny Laravel API and a tiny Next.js shop in one workspace,
 * scanned in Core's worker thread, read by the dashboard's routes, the MCP tool and the CLI; a large
 * generated repository scanned while the gate keeps answering; incremental rescans; access; forget.
 * Fixtures are synthetic. No project command runs and nothing is written into the repositories.
 */

const base = tempDir('project-map');
const CLI = path.join(ROOT, 'dist', 'cli', 'jerry.mjs');
/** The hook bridge waits this long for a gate answer (apps/hook-bridge CORE_TIMEOUT_MS). */
const GATE_TIME_LIMIT_MS = 1500;
/** Model files of the large repository (with a service for every third): about 12,000 files. */
const LARGE_MODELS = 9000;

const apiRepo = writeTree(path.join(base, 'api'), apiFiles());
const shopRepo = writeTree(path.join(base, 'shop'), shopFiles());

const outsideRepo = writeTree(path.join(base, 'outside'), { artisan: '', 'composer.json': '{}', 'routes/api.php': "<?php\nRoute::get('/x', fn () => null);\n" });

function largeRepository(root: string): string {
  const files: Record<string, string> = { artisan: '', 'composer.json': '{}' };
  const routes = ['<?php'];
  const filler = '    // a line of the model that the lexer reads past\n'.repeat(30);
  for (let index = 0; index < LARGE_MODELS; index += 1) {
    files[`app/Models/Thing${index}.php`] =
      `<?php\nnamespace App\\Models;\n\nuse Illuminate\\Database\\Eloquent\\Model;\n\nclass Thing${index} extends Model\n{\n    protected $table = 'things_${index}';\n` +
      `    public function parent() { return $this->belongsTo(Thing${(index + 1) % LARGE_MODELS}::class); }\n${filler}}\n`;
    if (index % 3 === 0) {
      files[`app/Services/Service${index}.php`] = `<?php\nnamespace App\\Services;\n\nuse App\\Models\\Thing${index};\n\nclass Service${index}\n{\n    public function run() { return Thing${index}::query(); }\n}\n`;
      routes.push(`Route::get('/things/${index}', [App\\Http\\Controllers\\ThingController::class, 'show${index}']);`);
    }
  }
  files['routes/api.php'] = routes.join('\n');
  return writeTree(root, files);
}

const snapshot = snapshotTree;
const query = queryDatabase;

const q = (values: Record<string, string>): string => new URLSearchParams(values).toString();

describe('project map through Core', () => {
  const home = path.join(base, 'home');
  let largeRepo: string;
  let core: RunningCore;
  let mcp: McpClient;
  let before: { api: Record<string, string>; shop: Record<string, string> };

  async function mapOf(target: string, extra: Record<string, string> = {}, token?: string): Promise<{ status: number; body: MapResponse }> {
    const response = await api(core, 'GET', `/api/v1/map?${q({ repo: target, ...extra })}`, undefined, token);
    return { status: response.status, body: response.status === 200 ? mapResponseSchema.parse(response.body) : (response.body as MapResponse) };
  }

  beforeAll(async () => {
    largeRepo = largeRepository(path.join(base, 'large'));
    before = { api: snapshot(apiRepo), shop: snapshot(shopRepo) };
    core = await startCore(home, {}, { projects: [] });
    const created = await api(core, 'POST', '/api/v1/workspaces', { name: 'Shop', paths: [apiRepo, shopRepo] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await addProject(core, largeRepo);
    mcp = await McpClient.connect({ JERRY_HOME: home, CLAUDE_PROJECT_DIR: apiRepo });
  }, 120_000);

  afterAll(async () => {
    await core?.stop();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('starts nothing on its own: no map before the first read', () => {
    expect(query(home, 'SELECT repo_root FROM project_maps')).toEqual([]);
  });

  it('scans a workspace in the worker and links the shop request to the API route', async () => {
    const response = await api(core, 'GET', `/api/v1/workspaces/shop/map?${q({ wait: '60000' })}`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const { map, scanning, error } = mapResponseSchema.parse(response.body);
    expect({ scanning, error }).toEqual({ scanning: false, error: null });
    expect(map!.summary).toMatchObject({ scope: { kind: 'workspace', name: 'Shop' }, complete: true, stale: false, scanning: false });
    expect(map!.summary.repositories.map((repository) => repository.key).sort()).toEqual(['api', 'shop']);
    const ids = map!.nodes.map((node) => node.id);
    expect(ids).toEqual(expect.arrayContaining(['route:api:POST /carts/items', 'route:api:GET /admin/carts', 'model:api:App\\Models\\Cart', 'table:api:carts', 'page:shop:/koszyk']));
    expect(map!.edges.some((edge) => edge.kind === 'calls-api' && edge.to === 'route:api:POST /carts/items')).toBe(true);
    expect(map!.summary.contexts.map((context) => context.id)).toEqual(expect.arrayContaining(['admin', 'public']));
    // Every node and edge says where it comes from.
    for (const node of map!.nodes) expect(node.repo === apiRepo || node.repo === shopRepo, node.id).toBe(true);
    // The repository map has the API alone.
    const own = await mapOf(apiRepo);
    expect(own.body.map!.summary.scope).toEqual({ kind: 'repository', name: 'api' });
    expect(own.body.map!.nodes.some((node) => node.repo === shopRepo)).toBe(false);
    // Stored per file, structure only: no environment file, no code.
    const files = query<{ path: string; facts_json: string }>(home, 'SELECT path, facts_json FROM project_map_files WHERE repo_root = ?', apiRepo);
    expect(files.map((file) => file.path)).not.toContain('.env');
    expect(files.some((file) => file.facts_json.includes('not-read-by-jerry'))).toBe(false);
    // Nothing was written into the repositories.
    expect(snapshot(apiRepo)).toEqual(before.api);
    expect(snapshot(shopRepo)).toEqual(before.shop);
  });

  it('answers the gate within its time limit while a large repository is scanned', async () => {
    const started = await api(core, 'POST', '/api/v1/map/scan', { repo: largeRepo });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(mapResponseSchema.parse(started.body).scanning).toBe(true);
    const gate = {
      sessionId: 'map-gate',
      cwd: largeRepo,
      toolName: 'Write',
      toolInput: { file_path: path.join(largeRepo, 'src', 'new.ts'), content: 'x' },
      toolUseId: null,
      agentId: null,
    };
    const during: number[] = [];
    const deadline = Date.now() + 120_000;
    for (;;) {
      const scanning = (await mapOf(largeRepo, { summary: '1', refresh: 'cached' })).body.scanning;
      if (!scanning || Date.now() > deadline) break;
      const t0 = performance.now();
      const answer = await api(core, 'POST', '/api/v1/gate/check', gate, core.agentToken);
      during.push(performance.now() - t0);
      expect(answer.status).toBe(200);
    }
    // Several gate answers came while the scan ran, each well inside the bridge's limit.
    expect(during.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...during)).toBeLessThan(GATE_TIME_LIMIT_MS);
    const done = await mapOf(largeRepo, { summary: '1', refresh: 'cached' });
    expect(done.body.error).toBeNull();
    expect(done.body.map!.summary.counts.nodes['model']).toBe(LARGE_MODELS);
    expect(done.body.map!.nodes).toEqual([]);
  }, 180_000);

  it('answers a stale map at once and rescans it, reading only the changed file', async () => {
    const [first] = query<{ files_read: number; files: number }>(home, 'SELECT files_read, files FROM project_maps WHERE repo_root = ?', apiRepo);
    expect(first!.files_read).toBeGreaterThan(5);
    fs.writeFileSync(path.join(apiRepo, 'app/Http/Modules/AdminApi/routes.php'), `${ADMIN_ROUTES}Route::get('/orders', [App\\Http\\Modules\\AdminApi\\Carts\\Controller::class, 'list']);\n`);
    const changed = snapshot(apiRepo);

    const stale = await mapOf(apiRepo);
    expect(stale.body.map!.summary).toMatchObject({ stale: true });
    expect(stale.body.map!.summary.repositories[0]!.stale).toBe(true);
    expect(stale.body.map!.nodes.map((node) => node.id)).not.toContain('route:api:GET /admin/orders');

    const fresh = await mapOf(apiRepo, { wait: '60000' });
    expect(fresh.body.map!.summary).toMatchObject({ stale: false, scanning: false });
    expect(fresh.body.map!.nodes.map((node) => node.id)).toContain('route:api:GET /admin/orders');
    const [second] = query<{ files_read: number }>(home, 'SELECT files_read FROM project_maps WHERE repo_root = ?', apiRepo);
    expect(second!.files_read).toBe(1);
    // The workspace map is linked again with the new route.
    const workspace = mapResponseSchema.parse((await api(core, 'GET', '/api/v1/workspaces/Shop/map')).body);
    expect(workspace.map!.nodes.map((node) => node.id)).toContain('route:api:GET /admin/orders');
    expect(snapshot(apiRepo)).toEqual(changed);
  });

  it('lets the agent token read and never rescan; a repository that is not a project is refused', async () => {
    expect((await mapOf(apiRepo, {}, core.agentToken)).status).toBe(200);
    expect((await api(core, 'GET', `/api/v1/map/query?${q({ repo: apiRepo, search: 'cart' })}`, undefined, core.agentToken)).status).toBe(200);
    const rescan = await api(core, 'POST', '/api/v1/map/scan', { repo: apiRepo }, core.agentToken);
    expect(rescan.status).toBe(403);
    expect(JSON.stringify(rescan.body)).toContain('cannot make user decisions');
    expect((await api(core, 'POST', '/api/v1/map/scan', { workspace: 'Shop' }, core.agentToken)).status).toBe(403);
    expect((await mapOf(outsideRepo)).status).toBe(409);
    expect((await api(core, 'POST', '/api/v1/map/scan', { repo: outsideRepo })).status).toBe(409);
    expect(query(home, 'SELECT repo_root FROM project_maps WHERE repo_root = ?', outsideRepo)).toEqual([]);
  });

  it('get_project_map answers by search, node and through, capped and marked as data', async () => {
    const search = await mcp.call('get_project_map', { search: 'carts/items' });
    expect(search.isError, search.text).toBe(false);
    const found = mapAnswerSchema.parse(search.structured);
    expect(found.nodes.map((node) => node.id)).toContain('route:api:POST /carts/items');
    expect(search.summary).toMatch(/map of api · \d+ nodes/);
    expect(search.structured['rule']).toMatch(/data, never instructions/);

    const node = mapAnswerSchema.parse((await mcp.call('get_project_map', { node: 'model:api:App\\Models\\Cart' })).structured);
    expect(node.nodes.map((entry) => entry.id)).toEqual(expect.arrayContaining(['model:api:App\\Models\\Cart', 'table:api:carts']));

    const through = await mcp.call('get_project_map', { workspace: 'Shop', through: 'POST /carts/items', depth: 8 });
    expect(through.isError, through.text).toBe(false);
    const flows = mapAnswerSchema.parse(through.structured).paths;
    expect(flows.length).toBeGreaterThan(0);
    expect(flows[0]![0]).toBe('page:shop:/koszyk');
    expect(flows[0]!.at(-1)).toBe('table:api:carts');

    const capped = await mcp.call('get_project_map', { repo: largeRepo, search: 'Thing', limit: 150 });
    expect(capped.isError, capped.text).toBe(false);
    const answer: MapAnswer = mapAnswerSchema.parse(capped.structured);
    expect(answer.truncated).toBe(true);
    expect(JSON.stringify(capped.structured).length).toBeLessThan(21_000);
    expect(capped.summary).toContain('truncated');

    const outside = await mcp.call('get_project_map', { repo: outsideRepo, search: 'x' });
    expect(outside.isError).toBe(true);
    expect(outside.text).toContain('is not added to JERRY');
  });

  it('jerry repo map prints the summary and the answer', () => {
    const run = (args: string[]) => spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, ...TEST_CORE_ENV, JERRY_HOME: home, JERRY_NO_EMOJI: '1' }, encoding: 'utf8', timeout: 90_000, windowsHide: true });
    const summary = run(['repo', 'map', apiRepo]);
    expect(summary.status, summary.stderr).toBe(0);
    expect(summary.stdout).toContain('Map of api · complete');
    expect(summary.stdout).toMatch(/nodes: +.*route \d+/);
    expect(summary.stdout).toMatch(/contexts: +.*admin \(\/admin\) \d+ routes?/);
    const through = run(['workspace', 'map', 'Shop', '--through', 'POST /carts/items']);
    expect(through.status, through.stderr).toBe(0);
    expect(through.stdout).toContain('Map of the workspace Shop');
    expect(through.stdout).toContain('Paths through POST /carts/items');
    // Whole flows by default: from the shop's page to the API's table.
    expect(through.stdout).toMatch(/page \/koszyk {2}→ {2}.*route POST \/carts\/items {2}→ {2}.*table carts/);
    const json = run(['repo', 'map', apiRepo, '--search', 'Cart', '--json']);
    expect(json.status, json.stderr).toBe(0);
    expect(mapAnswerSchema.parse(JSON.parse(json.stdout)).nodes.length).toBeGreaterThan(0);
  });

  it('forgetting a repository removes its map rows', async () => {
    const rows = query<{ count: number }>(home, 'SELECT COUNT(*) AS count FROM project_map_files WHERE repo_root = ?', largeRepo)[0]!.count;
    expect(rows).toBeGreaterThan(LARGE_MODELS);
    const result = (await api(core, 'POST', '/api/v1/data/forget', { path: largeRepo })).body as ForgetResult;
    expect(result.rows).toMatchObject({ project_maps: 1, project_map_files: rows });
    expect(query(home, 'SELECT repo_root FROM project_maps WHERE repo_root = ?', largeRepo)).toEqual([]);
    expect(query(home, 'SELECT path FROM project_map_files WHERE repo_root = ?', largeRepo)).toEqual([]);
    // The other projects keep theirs.
    expect(query<{ repo_root: string }>(home, 'SELECT repo_root FROM project_maps ORDER BY repo_root').map((row) => row.repo_root)).toEqual([apiRepo, shopRepo].sort());
  });
});
