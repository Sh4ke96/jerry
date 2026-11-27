import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectMapSchema } from '@jerry/contracts';
import { linkProjectMap, queryProjectMap, scanMapRepository, walkRepository, type MapScan } from '../../src/index.js';

/**
 * Opt-in accuracy check against real repositories, read-only: set JERRY_MAP_API (a Laravel API),
 * JERRY_MAP_SHOP and JERRY_MAP_ADMIN (Next.js front ends). The three are linked as one workspace
 * and the invariants below must hold; the counts, the unresolved share and the durations go to a
 * JSON file in the OS temp folder, whose path the test prints.
 */

const api = process.env['JERRY_MAP_API'];
const fronts = [process.env['JERRY_MAP_SHOP'], process.env['JERRY_MAP_ADMIN']].filter((root): root is string => root !== undefined && root !== '');
const VERB_CALL = /Route::(get|post|put|patch|delete|options|any|match)\s*\(/g;

const read = (root: string, file: string): string => fs.readFileSync(path.join(root, file), 'utf8');

describe.skipIf(!api)('map accuracy on real repositories (opt-in)', () => {
  it('maps every route call, model, endpoint and page of the workspace', () => {
    const started = Date.now();
    const roots = [api!, ...fronts];
    const scans: Array<{ scan: MapScan; scannedAt: string }> = roots.map((root) => ({ scan: scanMapRepository(root, { now: new Date() }), scannedAt: new Date().toISOString() }));
    const linkStarted = Date.now();
    const map = linkProjectMap(scans, { kind: 'workspace', name: 'accuracy' });
    const linkMs = Date.now() - linkStarted;
    expect(() => projectMapSchema.parse(map)).not.toThrow();

    const problems: string[] = [];
    const nodesByFile = new Map<string, typeof map.nodes>();
    for (const node of map.nodes) {
      const key = `${node.repo}|${node.file}`;
      nodesByFile.set(key, [...(nodesByFile.get(key) ?? []), node]);
    }

    // 1. Every Route:: verb call in the API's routes.php files is a route node or an unresolved 'route' item.
    const apiFiles = walkRepository(api!).files.map((file) => file.path);
    const routeFiles = apiFiles.filter((file) => /^app\/Http\/Modules\/[^/]+\/routes\.php$/.test(file));
    let verbCalls = 0;
    for (const file of routeFiles) {
      const lines = read(api!, file).split(/\r?\n/);
      lines.forEach((text, index) => {
        if (/^\s*(\/\/|\*|#)/.test(text)) return;
        for (const _match of text.matchAll(VERB_CALL)) {
          verbCalls += 1;
          const line = index + 1;
          const asNode = (nodesByFile.get(`${api}|${file}`) ?? []).some((node) => node.kind === 'route' && node.line === line);
          const asUnresolved = map.unresolved.some((item) => item.repo === api && item.file === file && item.line === line && item.kind === 'route');
          if (!asNode && !asUnresolved) problems.push(`route call not mapped: ${file}:${line}`);
        }
      });
    }

    // 2. Every class file directly in app/Models is a model node.
    const modelFiles = apiFiles.filter((file) => /^app\/Models\/[^/]+\.php$/.test(file) && /^\s*(abstract\s+|final\s+)*class\s+\w+/m.test(read(api!, file)));
    for (const file of modelFiles) {
      if (!(nodesByFile.get(`${api}|${file}`) ?? []).some((node) => node.kind === 'model')) problems.push(`model not mapped: ${file}`);
    }

    // 3. Every endpoint is linked to a route, or listed as unlinked.
    const linkedFrom = new Set(map.edges.filter((edge) => edge.kind === 'calls-api').map((edge) => edge.from));
    const unlinked = new Set(map.unlinked.requests);
    const endpoints = map.nodes.filter((node) => node.kind === 'endpoint');
    let endpointsLinked = 0;
    for (const endpoint of endpoints) {
      const viaRequests = map.edges.some((edge) => edge.kind === 'requests' && edge.to === endpoint.id && linkedFrom.has(edge.from) && map.nodes.find((node) => node.id === edge.from)?.kind === 'request');
      if (linkedFrom.has(endpoint.id) || viaRequests) endpointsLinked += 1;
      else if (!unlinked.has(endpoint.id)) problems.push(`endpoint neither linked nor unlinked: ${endpoint.id}`);
    }

    // 4. Every page file is a page node.
    let pageFiles = 0;
    for (const root of fronts) {
      for (const file of walkRepository(root).files.map((entry) => entry.path)) {
        const appPage = /^(src\/)?app\/(.+\/)?page\.(tsx|jsx|ts|js)$/.test(file) && !/\/_[^/]*\//.test(file);
        const routerPage = /^(src\/)?pages\/.+\.(tsx|jsx|ts|js)$/.test(file) && !/^(src\/)?pages\/api\//.test(file) && !/\/_(app|document|error)\.[a-z]+$/.test(file);
        if (!appPage && !routerPage) continue;
        pageFiles += 1;
        const mapped = map.nodes.some((node) => node.kind === 'page' && node.repo === root && (node.file === file || (Array.isArray(node.attrs['alsoIn']) && node.attrs['alsoIn'].includes(file))));
        if (!mapped) problems.push(`page not mapped: ${root} ${file}`);
      }
    }

    // The report.
    const unresolvedGroups = new Map<string, { count: number; examples: string[] }>();
    for (const item of map.unresolved) {
      const key = `${path.basename(item.repo)} ${item.kind}: ${item.reason}`;
      const group = unresolvedGroups.get(key) ?? { count: 0, examples: [] };
      group.count += 1;
      if (group.examples.length < 4) group.examples.push(`${item.file}:${item.line} ${item.text}`);
      unresolvedGroups.set(key, group);
    }
    const perRepository = map.summary.repositories.map((repository) => {
      const nodes = map.nodes.filter((node) => node.repo === repository.repoRoot);
      const count = (kind: string): number => nodes.filter((node) => node.kind === kind).length;
      return {
        key: repository.key,
        durationMs: repository.durationMs,
        files: repository.files,
        recordsRead: scans.find((entry) => entry.scan.repoRoot === repository.repoRoot)?.scan.read,
        complete: repository.complete,
        unreadable: repository.unreadable,
        routes: count('route'),
        actions: count('action'),
        controllers: count('controller'),
        models: count('model'),
        services: nodes.filter((node) => node.kind === 'class' && node.attrs['role'] === 'service').length,
        classes: count('class'),
        tables: count('table'),
        pages: count('page'),
        modules: count('module'),
        requests: count('request'),
        endpoints: count('endpoint'),
        unresolved: map.unresolved.filter((item) => item.repo === repository.repoRoot).length,
      };
    });
    const elements = map.nodes.length + map.edges.length;
    const report = {
      at: new Date().toISOString(),
      totalMs: Date.now() - started,
      linkMs,
      summary: map.summary,
      perRepository,
      verbCallsInRouteFiles: verbCalls,
      modelFiles: modelFiles.length,
      pageFiles,
      endpoints: { total: endpoints.length, linked: endpointsLinked, unlinked: endpoints.length - endpointsLinked },
      unlinkedRoutes: map.unlinked.routes.length,
      unresolvedShare: elements === 0 ? 0 : Number((map.summary.unresolved / (elements + map.summary.unresolved)).toFixed(4)),
      unresolvedGroups: [...unresolvedGroups].sort((a, b) => b[1].count - a[1].count).map(([group, value]) => ({ group, ...value })),
      notExactRoutes: map.nodes.filter((node) => node.kind === 'route' && node.certainty !== 'exact').map((node) => `${node.id} (${node.certainty}: ${node.reason ?? ''})`).slice(0, 40),
      unlinkedEndpointExamples: map.unlinked.requests.slice(0, 40),
      unlinkedRouteExamples: map.unlinked.routes.slice(0, 40),
      problems: problems.slice(0, 200),
      // JERRY_MAP_THROUGH=a,b: sample answers of 'every path through' these names or ids, to read by eye.
      through: (process.env['JERRY_MAP_THROUGH'] ?? '')
        .split(',')
        .filter((name) => name !== '')
        .map((name) => {
          const answer = queryProjectMap(map, { through: name, depth: 8, limit: 150 });
          const names = new Map(answer.nodes.map((node) => [node.id, `${node.kind}:${node.name}`]));
          return { name, note: answer.note, truncated: answer.truncated, paths: answer.paths.map((chain) => chain.map((id) => names.get(id) ?? id).join(' -> ')) };
        }),
    };
    const out = path.join(os.tmpdir(), `jerry-map-accuracy-${Date.now()}.json`);
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    console.log(`map accuracy report: ${out}`);
    expect(problems).toEqual([]);
  }, 600_000);
});
