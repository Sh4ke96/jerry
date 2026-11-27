import { describe, expect, it } from 'vitest';
import { MAP_FORMAT, MAP_LIMITS, mapAnswerSchema, mapEdgeSchema, mapNodeSchema, mapQuerySchema, projectMapSchema } from '../src/index.js';

const REPO = 'D:/Work/api';
const ROUTE = { id: 'route:api:GET /admin/recipes/{}', kind: 'route', name: 'GET /admin/recipes/{id}', repo: REPO, file: 'app/Http/Modules/AdminApi/routes.php', line: 41, contexts: ['admin'], certainty: 'exact', attrs: { method: 'GET', path: '/admin/recipes/{id}', middleware: ['AuthScope'] } };
const ACTION = { id: 'action:api:App\\Http\\Modules\\AdminApi\\Recipes\\Controller@single', kind: 'action', name: 'Recipes\\Controller@single', repo: REPO, file: 'app/Http/Modules/AdminApi/Recipes/Controller.php', line: 30, contexts: ['admin'], certainty: 'exact', attrs: {} };
const MODEL = { id: 'model:api:App\\Models\\Recipe', kind: 'model', name: 'Recipe', repo: REPO, file: 'app/Models/Recipe.php', line: 12, contexts: ['admin'], certainty: 'exact', attrs: { table: 'recipes' } };

/** A small map, written out once: its shape is a contract between Core, the MCP server and the dashboard. */
const SMALL_MAP = {
  summary: {
    format: MAP_FORMAT,
    scope: { kind: 'repository', name: 'api' },
    repositories: [{ repoRoot: REPO, key: 'api', scannedAt: '2026-11-27T12:00:00.000Z', extractors: ['laravel'], files: 3, complete: true, truncated: false, unreadable: [], stale: false, durationMs: 120 }],
    counts: { nodes: { route: 1, action: 1, model: 1 }, edges: { 'handled-by': 1, uses: 1 } },
    contexts: [{ id: 'admin', name: 'AdminApi', prefix: '/admin', routes: 1 }],
    unresolved: 1,
    unlinked: { requests: 0, routes: 1 },
    complete: true,
    stale: false,
    scanning: false,
  },
  nodes: [ROUTE, ACTION, MODEL],
  edges: [
    { from: ROUTE.id, to: ACTION.id, kind: 'handled-by', repo: REPO, file: ROUTE.file, line: 41, certainty: 'exact' },
    { from: ACTION.id, to: MODEL.id, kind: 'uses', repo: REPO, file: ACTION.file, line: 33, certainty: 'exact', label: 'static' },
  ],
  unresolved: [{ repo: REPO, file: ACTION.file, line: 35, kind: 'use', text: '$this->resolver->make', reason: 'the class is chosen at runtime' }],
  unlinked: { requests: [], routes: [ROUTE.id] },
};

describe('the project map contract', () => {
  it('parses a small map to itself', () => {
    expect(projectMapSchema.parse(SMALL_MAP)).toEqual(SMALL_MAP);
  });

  it('fills the defaults of later fields', () => {
    const { contexts: _contexts, attrs: _attrs, ...bare } = MODEL;
    expect(mapNodeSchema.parse(bare)).toMatchObject({ contexts: [], attrs: {} });
    const repository = SMALL_MAP.summary.repositories[0]!;
    const { unreadable: _u, stale: _s, durationMs: _d, ...older } = repository;
    const parsed = projectMapSchema.parse({ ...SMALL_MAP, summary: { ...SMALL_MAP.summary, scanning: undefined, repositories: [older] } });
    expect(parsed.summary.repositories[0]).toMatchObject({ unreadable: [], stale: false, durationMs: null });
    expect(parsed.summary.scanning).toBe(false);
  });

  it('refuses unknown kinds and certainties, overlong ids and value-shaped attributes', () => {
    expect(mapNodeSchema.safeParse({ ...MODEL, kind: 'database' }).success).toBe(false);
    expect(mapNodeSchema.safeParse({ ...MODEL, certainty: 'maybe' }).success).toBe(false);
    expect(mapNodeSchema.safeParse({ ...MODEL, id: 'x'.repeat(MAP_LIMITS.idLength + 1) }).success).toBe(false);
    expect(mapNodeSchema.safeParse({ ...MODEL, attrs: { fillable: Array.from({ length: MAP_LIMITS.attrList + 1 }, (_, index) => `f${index}`) } }).success).toBe(false);
    expect(mapNodeSchema.safeParse({ ...MODEL, attrs: { nested: { a: 1 } } }).success).toBe(false);
    expect(mapEdgeSchema.safeParse({ ...SMALL_MAP.edges[0], kind: 'depends-on' }).success).toBe(false);
  });

  it('takes a repository or a workspace in a query, not both, with bounded depth and limit', () => {
    expect(mapQuerySchema.parse({ through: 'Order' })).toMatchObject({ depth: 2, limit: 50 });
    expect(mapQuerySchema.safeParse({ repo: REPO, workspace: 'Pobudka' }).success).toBe(false);
    expect(mapQuerySchema.safeParse({ depth: MAP_LIMITS.pathDepth + 1 }).success).toBe(false);
    expect(mapQuerySchema.safeParse({ limit: MAP_LIMITS.answerNodes + 1 }).success).toBe(false);
  });

  it('answers with paths as chains of node ids', () => {
    const answer = { summary: SMALL_MAP.summary, nodes: SMALL_MAP.nodes, edges: SMALL_MAP.edges, paths: [[ROUTE.id, ACTION.id, MODEL.id]], unresolved: [], truncated: false, note: null };
    expect(mapAnswerSchema.parse(answer)).toEqual(answer);
  });
});
