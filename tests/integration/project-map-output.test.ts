import { MAP_FORMAT, mapAnswerSchema, type MapAnswer, type MapNode, type MapResponse, type ProjectMap } from '@jerry/contracts';
import { describe, expect, it } from 'vitest';
import { mapLines } from '../../apps/cli/src/map-commands.js';
import { capMapAnswer, MAP_ANSWER_MAX_CHARS } from '../../apps/mcp-server/src/tools.js';

/** How the map reaches Claude (get_project_map, capped) and the terminal (jerry repo map), without a Core. */

const REPO = 'D:/Work/api';

function node(index: number, extra: Partial<MapNode> = {}): MapNode {
  return {
    id: `class:api:App\\Services\\Service${index}`,
    kind: 'class',
    name: `Service${index}`,
    repo: REPO,
    file: `app/Services/Service${index}.php`,
    line: 10 + index,
    contexts: ['admin'],
    certainty: 'exact',
    attrs: { role: 'service', middleware: ['auth', 'admin', 'throttle'], note: 'x'.repeat(200) },
    ...extra,
  };
}

const summary: ProjectMap['summary'] = {
  format: MAP_FORMAT,
  scope: { kind: 'repository', name: 'api' },
  repositories: [{ repoRoot: REPO, key: 'api', scannedAt: '2026-11-27T10:00:00.000Z', extractors: ['laravel'], files: 412, complete: true, truncated: false, unreadable: [], stale: false, durationMs: 840 }],
  counts: { nodes: { route: 40, class: 12, model: 8 }, edges: { 'handled-by': 40, uses: 30 } },
  contexts: [{ id: 'admin', name: 'AdminApi', prefix: '/admin', routes: 25 }, { id: 'public', name: 'PublicApi', prefix: null, routes: 15 }],
  unresolved: 3,
  unlinked: { requests: 1, routes: 4 },
  complete: true,
  stale: false,
  scanning: false,
};

function answerWith(nodes: number, edges: number): MapAnswer {
  return {
    summary,
    nodes: Array.from({ length: nodes }, (_, index) => node(index)),
    edges: Array.from({ length: edges }, (_, index) => ({ from: node(index).id, to: node(index + 1).id, kind: 'uses' as const, repo: REPO, file: `app/Services/Service${index}.php`, line: 3, certainty: 'inferred' as const, label: 'injection' })),
    paths: [],
    unresolved: [],
    truncated: false,
    note: null,
  };
}

describe('get_project_map answer cap', () => {
  it('leaves a small answer as it is', () => {
    const small = answerWith(3, 2);
    expect(capMapAnswer(small, MAP_ANSWER_MAX_CHARS)).toBe(small);
  });

  it('drops attrs first and keeps every node and edge when that is enough', () => {
    const answer = answerWith(40, 10);
    const withoutAttrs = JSON.stringify({ ...answer, truncated: true, nodes: answer.nodes.map((entry) => ({ ...entry, attrs: {} })) }).length;
    const capped = capMapAnswer(answer, withoutAttrs + 10);
    expect(capped.truncated).toBe(true);
    expect(capped.nodes).toHaveLength(40);
    expect(capped.edges).toHaveLength(10);
    expect(capped.nodes.every((entry) => Object.keys(entry.attrs).length === 0)).toBe(true);
  });

  it('then drops edges, then nodes, and stays under the limit and inside the contract', () => {
    const answer = answerWith(150, 300);
    expect(JSON.stringify(answer).length).toBeGreaterThan(MAP_ANSWER_MAX_CHARS);
    const capped = capMapAnswer(answer, MAP_ANSWER_MAX_CHARS);
    expect(JSON.stringify(capped).length).toBeLessThanOrEqual(MAP_ANSWER_MAX_CHARS);
    expect(capped.truncated).toBe(true);
    expect(capped.edges).toHaveLength(0);
    expect(capped.nodes.length).toBeGreaterThan(0);
    expect(capped.nodes.length).toBeLessThan(150);
    // Cut from the end: the first nodes, the best matches, stay.
    expect(capped.nodes[0]!.id).toBe(answer.nodes[0]!.id);
    expect(mapAnswerSchema.safeParse(capped).success).toBe(true);
  });
});

describe('jerry repo map output', () => {
  const map: ProjectMap = { summary, nodes: [], edges: [], unresolved: [], unlinked: { requests: [], routes: [] } };

  it('prints the summary: scan, counts by kind, contexts with routes, unresolved and unlinked', () => {
    const text = mapLines({ map, scanning: false, error: null }, null).join('\n');
    expect(text).toContain('Map of api · complete');
    expect(text).toContain(`api  ${REPO}  (scanned 2026-11-27T10:00:00.000Z, 412 files, 840 ms, laravel)`);
    expect(text).toContain('nodes:       route 40, class 12, model 8');
    expect(text).toContain('edges:       handled-by 40, uses 30');
    expect(text).toContain('contexts:    admin (/admin) 25 routes, public 15 routes');
    expect(text).toContain('unresolved:  3');
    expect(text).toContain('1 front-end request reach no API route, 4 API routes no request reaches');
  });

  it('says when there is no map yet, and why the last scan failed', () => {
    const scanning: MapResponse = { map: null, scanning: true, error: null };
    expect(mapLines(scanning, null).join('\n')).toContain('the first scan is still running');
    const failed = mapLines({ map: null, scanning: false, error: 'scan timed out after 120 s' }, null).join('\n');
    expect(failed).toContain('Last scan failed: scan timed out after 120 s');
    const stale = mapLines({ map: { ...map, summary: { ...summary, stale: true, scanning: true } }, scanning: true, error: 'scan timed out after 120 s' }, null).join('\n');
    expect(stale).toContain('stale: files changed since the scan · a scan is running');
    expect(stale).toContain('the map shown is the one before');
  });

  it('prints paths through a node as chains of names', () => {
    const page = node(1, { id: 'page:shop:/zamowienie/{}', kind: 'page', name: '/zamowienie/{id}', file: 'app/zamowienie/[id]/page.tsx', line: 0 });
    const route = node(2, { id: 'route:api:POST /orders', kind: 'route', name: 'POST /orders', file: 'routes/api.php', line: 12, certainty: 'inferred', reason: 'prefix from the group' });
    const answer: MapAnswer = { ...answerWith(0, 0), nodes: [page, route], paths: [[page.id, route.id, 'table:api:orders']], truncated: true };
    const text = mapLines({ map, scanning: false, error: null }, answer, { through: 'POST /orders' }).join('\n');
    expect(text).toContain('Paths through POST /orders: 1');
    expect(text).toContain('page /zamowienie/{id}  →  route POST /orders  →  table:api:orders');
    expect(text).toContain('narrow the question');
  });

  it('lists search matches with file:line and certainty, and strips control characters from repository text', () => {
    const hostile = node(3, { name: 'Order\u001b[2J\u0007Service', certainty: 'uncertain', reason: 'guessed\u001b]0;title\u0007' });
    const answer: MapAnswer = { ...answerWith(0, 0), nodes: [hostile], note: null };
    const text = mapLines({ map, scanning: false, error: null }, answer, { search: 'Order' }).join('\n');
    expect(text).toContain('Matches for "Order": 1 node');
    expect(text).toContain('class Order[2JService');
    expect(text).toContain('app/Services/Service3.php:13  [uncertain: guessed]0;title]');
    expect(text).not.toMatch(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/);
  });
});
