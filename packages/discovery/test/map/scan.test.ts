import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { MAP_FORMAT, MAP_LIMITS, projectMapSchema } from '@jerry/contracts';
import { DEFAULT_MAP_BUDGETS, linkProjectMap, mapScanIsStale, scanMapRepository } from '../../src/index.js';
import { FORMAT, LIMITS } from '../../src/map/types.js';
import { AT, ids, provider, tempBase, tempRepo } from './helpers.js';

const base = tempBase('jerry-map-scan-');
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

const now = new Date(AT);
const API_FILES = {
  artisan: '',
  'composer.json': '{}',
  'app/Providers/RouteServiceProvider.php': provider([{ module: 'AdminApi', prefix: '/admin' }]),
  'app/Http/Modules/AdminApi/routes.php': "<?php\nRoute::get('/carts', [App\\Http\\Modules\\AdminApi\\Carts\\Controller::class, 'list']);\n",
  'app/Http/Modules/AdminApi/Carts/Controller.php': "<?php\nnamespace App\\Http\\Modules\\AdminApi\\Carts;\n\nuse App\\Models\\Cart;\n\nclass Controller\n{\n    public function list() { return Cart::query(); }\n}\n",
  'app/Models/Cart.php': "<?php\nnamespace App\\Models;\n\nclass Cart extends Model\n{\n}\n",
  'database/migrations/2024_01_01_000000_create_carts.php': "<?php\nuse Illuminate\\Support\\Facades\\Schema;\nreturn new class extends Migration {\n    public function up() { Schema::create('carts', fn ($t) => null); }\n};\n",
  'vendor/laravel/framework/src/Route.php': "<?php\nRoute::get('/vendor', fn () => 1);\n",
  'README.md': '# API',
};

describe('the engine copies the contract', () => {
  it('uses the same limits and format as @jerry/contracts', () => {
    expect(LIMITS).toEqual(MAP_LIMITS);
    expect(FORMAT).toBe(MAP_FORMAT);
    expect(DEFAULT_MAP_BUDGETS).toEqual({ maxFileBytes: 1024 * 1024, maxFiles: 20_000, maxNodes: 50_000, maxEdges: 200_000, maxMs: 120_000, maxDepth: 200 });
  });
});

describe('a whole repository scan', () => {
  it('walks, reads the files an extractor wants (never vendor), and links a valid map', () => {
    const root = tempRepo(base, 'api', API_FILES);
    const scan = scanMapRepository(root, { now });
    expect(scan).toMatchObject({ repoRoot: root, extractors: ['laravel'], files: 8, complete: true, truncated: false, unreadable: [], read: 5, limits: [] });
    expect(scan.records.map((record) => `${record.path} ${record.extractor}@${record.extractorVersion}`)).toEqual([
      'app/Http/Modules/AdminApi/Carts/Controller.php laravel@1',
      'app/Http/Modules/AdminApi/routes.php laravel@1',
      'app/Models/Cart.php laravel@1',
      'app/Providers/RouteServiceProvider.php laravel@1',
      'database/migrations/2024_01_01_000000_create_carts.php laravel@1',
    ]);
    expect(scan.records[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(scan.records[0]!.stamp).toMatch(/^\d+:[\d.]+$/);
    expect(JSON.parse(JSON.stringify(scan.records))).toEqual(scan.records);
    const map = linkProjectMap([{ scan, scannedAt: AT }], { kind: 'repository', name: 'api' });
    expect(() => projectMapSchema.parse(map)).not.toThrow();
    expect(map.summary).toMatchObject({ format: 1, complete: true, counts: { nodes: { action: 1, controller: 1, model: 1, route: 1, table: 1 }, edges: { 'handled-by': 1, 'member-of': 1, 'stored-in': 1, uses: 1 } } });
    expect(ids(map)).toContain('route:api:GET /admin/carts');
    expect(map.nodes.find((node) => node.id === 'table:api:carts')?.contexts).toEqual(['admin']);
  });

  it('reuses the facts of unchanged files, rereads changed ones, and says when a stored scan is stale', () => {
    const root = tempRepo(base, 'incremental', API_FILES);
    const first = scanMapRepository(root, { now });
    expect(mapScanIsStale(root, first.records, first.directoryStamps)).toBe(false);
    const again = scanMapRepository(root, { now, previous: first.records });
    expect(again.read).toBe(0);
    expect(again.records).toEqual(first.records);

    // Same content, new mtime: the hash says nothing changed, so the facts are kept without parsing.
    const model = path.join(root, 'app', 'Models', 'Cart.php');
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(model, later, later);
    expect(mapScanIsStale(root, first.records, first.directoryStamps)).toBe(true);
    const touched = scanMapRepository(root, { now, previous: first.records });
    expect(touched.read).toBe(0);
    expect(touched.records.find((record) => record.path === 'app/Models/Cart.php')?.stamp).not.toBe(first.records.find((record) => record.path === 'app/Models/Cart.php')?.stamp);

    // A changed file is read again.
    fs.writeFileSync(model, "<?php\nnamespace App\\Models;\n\nclass Cart extends Model\n{\n    protected $table = 'shop_carts';\n}\n");
    const changed = scanMapRepository(root, { now, previous: touched.records });
    expect(changed.read).toBe(1);
    expect(mapScanIsStale(root, changed.records, changed.directoryStamps)).toBe(false);

    // A new file changes its directory's stamp; a removed file is gone from disk.
    fs.writeFileSync(path.join(root, 'app', 'Models', 'Order.php'), "<?php\nnamespace App\\Models;\n\nclass Order extends Model\n{\n}\n");
    expect(mapScanIsStale(root, changed.records, changed.directoryStamps)).toBe(true);
    const withOrder = scanMapRepository(root, { now, previous: changed.records });
    expect(withOrder.read).toBe(1);
    fs.rmSync(path.join(root, 'app', 'Models', 'Order.php'));
    expect(mapScanIsStale(root, withOrder.records)).toBe(true);
  });

  it('lists files over the size budget as unreadable and marks the scan incomplete when a budget stops it', () => {
    const root = tempRepo(base, 'budgets', { ...API_FILES, 'app/Models/Huge.php': `<?php\n${'// filler\n'.repeat(5000)}` });
    const small = scanMapRepository(root, { now, budgets: { maxFileBytes: 10_000 } });
    expect(small.unreadable).toEqual(['app/Models/Huge.php']);
    expect(small.complete).toBe(true);

    const nodes = scanMapRepository(root, { now, budgets: { maxNodes: 1 } });
    expect(nodes.complete).toBe(false);
    expect(nodes.limits).toEqual(['node budget (1)']);
    const map = linkProjectMap([{ scan: nodes, scannedAt: AT }], { kind: 'repository', name: 'budgets' });
    expect(map.summary.complete).toBe(false);
    expect(map.unresolved.find((item) => item.kind === 'other' && item.text === 'scan stopped')?.reason).toBe('the scan stopped at the node budget (1): the map of this repository is incomplete');

    expect(scanMapRepository(root, { now, budgets: { maxEdges: 0 } }).limits).toEqual(['edge budget (0)']);
    expect(scanMapRepository(root, { now, budgets: { maxMs: 0 } }).limits).toEqual(['time budget (0 ms)']);
    const files = scanMapRepository(root, { now, budgets: { maxFiles: 3 } });
    expect(files).toMatchObject({ complete: false, truncated: true });
    expect(files.limits).toEqual(["file budget (3 files, or the walk's depth limit)"]);
  });

  it('maps nothing, quietly, in a repository no extractor recognises', () => {
    const root = tempRepo(base, 'docs', { 'README.md': '# Notes', 'notes/a.txt': 'x' });
    const scan = scanMapRepository(root, { now });
    expect(scan).toMatchObject({ extractors: [], records: [], complete: true });
    const map = linkProjectMap([{ scan, scannedAt: AT }], { kind: 'repository', name: 'docs' });
    expect(map.nodes).toEqual([]);
    expect(map.summary.repositories[0]).toMatchObject({ key: 'docs', extractors: [], complete: true });
  });
});

describe('scale', () => {
  it('maps a generated API of 300 models, 1000 routes and 400 migrations completely', () => {
    const files: Record<string, string> = { artisan: '', 'composer.json': '{}', 'app/Providers/RouteServiceProvider.php': provider([{ module: 'AdminApi', prefix: '/admin' }]) };
    for (let index = 0; index < 300; index += 1) {
      files[`app/Models/Thing${index}.php`] = `<?php\nnamespace App\\Models;\n\nclass Thing${index} extends Model\n{\n    public function next() { return $this->belongsTo(Thing${(index + 1) % 300}::class); }\n}\n`;
    }
    const routes: string[] = ['<?php'];
    for (let index = 0; index < 100; index += 1) {
      files[`app/Http/Modules/AdminApi/Things${index}/Controller.php`] = `<?php\nnamespace App\\Http\\Modules\\AdminApi\\Things${index};\n\nuse App\\Models\\Thing${index};\n\nclass Controller\n{\n${Array.from({ length: 10 }, (_, method) => `    public function m${method}() { return Thing${index}::query(); }`).join('\n')}\n}\n`;
      routes.push(`Route::prefix('/things-${index}')->group(function () {`);
      for (let method = 0; method < 10; method += 1) routes.push(`    Route::get('/m${method}/{model}', [App\\Http\\Modules\\AdminApi\\Things${index}\\Controller::class, 'm${method}']);`);
      routes.push('});');
    }
    files['app/Http/Modules/AdminApi/routes.php'] = routes.join('\n');
    for (let index = 0; index < 400; index += 1) {
      const table = index < 300 ? `thing${index}s` : `extra_${index}`;
      files[`database/migrations/2024_01_01_${String(index).padStart(6, '0')}_m.php`] = `<?php\nuse Illuminate\\Support\\Facades\\Schema;\nreturn new class extends Migration {\n    public function up() { Schema::create('${table}', fn ($t) => null); }\n    public function down() { Schema::dropIfExists('${table}'); }\n};\n`;
    }
    const root = tempRepo(base, 'scale', files);
    const scan = scanMapRepository(root, { now });
    const map = linkProjectMap([{ scan, scannedAt: AT }], { kind: 'repository', name: 'scale' });
    expect(scan.complete).toBe(true);
    expect(map.summary.counts.nodes).toEqual({ action: 1000, class: 1, controller: 100, model: 300, route: 1000, table: 400 });
    expect(map.summary.counts.edges).toEqual({ 'handled-by': 1000, 'member-of': 1000, relation: 300, 'stored-in': 300, uses: 1000 });
    expect(map.summary.contexts).toEqual([{ id: 'admin', name: 'AdminApi', prefix: '/admin', routes: 1000 }]);
    expect(map.unresolved).toEqual([]);
  });
});
