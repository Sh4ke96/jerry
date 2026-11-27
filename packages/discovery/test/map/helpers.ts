import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MapEdge, MapNode, ProjectMap } from '@jerry/contracts';
import { linkProjectMap, MAP_EXTRACTORS, type MapScan } from '../../src/index.js';

/**
 * Test helpers of the map engine: an in-memory repository run through the real extractors (no
 * disk), and real temporary directories for whole scans. Fixtures are synthetic; no project code.
 */

/** A scan of in-memory files, the way scanMapRepository would record them. */
export function files(root: string, contents: Record<string, string>): MapScan {
  const paths = Object.keys(contents).sort();
  const extractors = MAP_EXTRACTORS.filter((extractor) => extractor.detect(paths));
  const records = [];
  for (const file of paths) {
    const extractor = extractors.find((candidate) => candidate.wants(file));
    if (extractor === undefined) continue;
    records.push({ path: file, stamp: '0:0', sha256: '0', extractor: extractor.id, extractorVersion: extractor.version, facts: extractor.extract(file, contents[file]!, { maxDepth: 200 }) });
  }
  return { repoRoot: root, records, read: records.length, extractors: extractors.map((extractor) => extractor.id), files: paths.length, complete: true, truncated: false, unreadable: [], durationMs: 1 };
}

export const AT = '2026-11-27T12:00:00.000Z';

/** Links in-memory repositories as one map. */
export function mapOf(repos: Record<string, Record<string, string>>, scope: { kind: 'repository' | 'workspace'; name: string } = { kind: 'workspace', name: 'test' }): ProjectMap {
  return linkProjectMap(
    Object.entries(repos).map(([root, contents]) => ({ scan: files(root, contents), scannedAt: AT })),
    scope,
  );
}

/** Flat, readable lists for assertions. */
export const ids = (map: ProjectMap, kind?: MapNode['kind']): string[] => map.nodes.filter((node) => kind === undefined || node.kind === kind).map((node) => node.id);
export const edgeList = (map: ProjectMap, kind?: MapEdge['kind']): string[] =>
  map.edges.filter((edge) => kind === undefined || edge.kind === kind).map((edge) => `${edge.from} -${edge.kind}${edge.label === undefined ? '' : `(${edge.label})`}-> ${edge.to}`);
export const node = (map: ProjectMap, id: string): MapNode => {
  const found = map.nodes.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`no node ${id}; have: ${ids(map).join(', ')}`);
  return found;
};
export const unresolvedList = (map: ProjectMap): string[] => map.unresolved.map((item) => `${item.kind} ${item.file}:${item.line} ${item.text}`);

/** A temporary directory tree; removed by the caller's cleanup. */
export function tempRepo(base: string, name: string, contents: Record<string, string | Buffer>): string {
  const root = path.join(base, name);
  for (const [file, content] of Object.entries(contents)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  return root;
}

export const tempBase = (prefix: string): string => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

/** The PHP route-service provider of a modular Laravel API (synthetic). */
export function provider(modules: Array<{ module: string; prefix: string; middleware?: string }>): string {
  const mounts = modules
    .map(
      ({ module, prefix, middleware }) => `            Route::prefix('${prefix}')
${middleware === undefined ? '' : `                ->middleware(\\App\\Http\\Modules\\${module}\\Middleware\\${middleware}::class)\n`}                ->namespace('App\\\\Http\\\\Modules\\\\${module}')
                ->group(base_path('app/Http/Modules/${module}/routes.php'));`,
    )
    .join('\n\n');
  return `<?php

namespace App\\Providers;

use Illuminate\\Foundation\\Support\\Providers\\RouteServiceProvider as ServiceProvider;
use Illuminate\\Support\\Facades\\Route;

class RouteServiceProvider extends ServiceProvider
{
    public function boot(): void
    {
        $this->routes(function () {
${mounts}
        });
    }
}
`;
}

/** A controller class with the given public methods and bodies. */
export function controller(namespace: string, methods: Record<string, string>, header = ''): string {
  const body = Object.entries(methods)
    .map(([name, code]) => `    public function ${name}(Request $request)\n    {\n${code}\n    }`)
    .join('\n\n');
  return `<?php\n\nnamespace ${namespace};\n\nuse Illuminate\\Http\\Request;\n${header}\nclass Controller extends BaseController\n{\n${body}\n}\n`;
}

/** A model class. */
export function model(name: string, body = '', options: { namespace?: string; extends?: string; header?: string } = {}): string {
  return `<?php\n\nnamespace ${options.namespace ?? 'App\\Models'};\n\nuse Illuminate\\Database\\Eloquent\\Model;\n${options.header ?? ''}\nclass ${name} extends ${options.extends ?? 'Model'}\n{\n${body}\n}\n`;
}
