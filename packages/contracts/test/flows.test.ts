import { describe, expect, it } from 'vitest';
import { AGENT_ROLES, FLOW_BLOCK_KINDS, FLOW_LIMITS, MAX_SUBAGENTS, flowLegacyStepSchema, flowListSchema, flowRecordSchema, flowSubmissionSchema, flowSummarySchema, mapAnswerSchema, mapQuerySchema } from '../src/index.js';

const API = 'D:/Work/api';
const SHOP = 'D:/Work/shop';

/** A small workspace flowchart: the customer adds an item to the cart, or sees why it is sold out. */
const SUBMISSION = {
  scope: { kind: 'workspace', workspace: 'Shop' },
  title: 'Dodanie produktu do koszyka',
  summary: 'Klient wybiera produkt w sklepie, a system zapisuje go w koszyku albo m\u00f3wi, \u017ce produktu zabrak\u0142o.',
  language: 'pl',
  actors: [{ kind: 'customer' }, { kind: 'system', name: 'API sklepu' }],
  blocks: [
    { id: 'B1', kind: 'start', text: 'Start', actor: 0, nodeIds: [], evidence: [] },
    { id: 'B2', kind: 'input', text: 'Klient klika \u201eDo koszyka\u201d na stronie koszyka.', actor: 0, nodeIds: ['page:shop:/koszyk'], evidence: [{ repoRoot: SHOP, path: 'src/app/(public)/koszyk/page.tsx', line: 12 }] },
    { id: 'B3', kind: 'decision', text: 'Czy produkt jest dost\u0119pny?', actor: 1, nodeIds: ['route:api:POST /carts/items'], evidence: [{ repoRoot: API, path: 'app/Http/Controllers/CartController.php', line: 31 }] },
    { id: 'B4', kind: 'action', text: 'API zapisuje pozycj\u0119 w koszyku.', actor: 1, nodeIds: ['model:api:App\\Models\\Cart'], evidence: [{ repoRoot: API, path: 'app/Models/Cart.php', line: 20 }] },
    { id: 'B5', kind: 'end', text: 'Koniec', actor: 0, nodeIds: [], evidence: [] },
  ],
  arrows: [
    { from: 'B1', to: 'B2' },
    { from: 'B2', to: 'B3' },
    { from: 'B3', to: 'B4', label: 'Tak', reason: 'Kontroler wo\u0142a serwis przez kontener, kt\u00f3rego mapa nie rozpoznaje.' },
    { from: 'B3', to: 'B2', label: 'Nie' },
    { from: 'B4', to: 'B5' },
  ],
  notCovered: ['Co si\u0119 dzieje, gdy klient nie jest zalogowany.'],
};

const RECORD_EXTRA = {
  format: 2,
  id: 'FLW-1',
  contentHash: `sha256:${'a'.repeat(64)}`,
  author: { role: 'jerry-flow-analyst', agentId: 'agent-1', sessionId: 'session-1', agentType: 'jerry:jerry-flow-analyst', independent: true, note: 'subagent agent-1 edited nothing' },
  createdAt: '2026-11-27T12:00:00.000Z',
  accepted: null,
  freshness: 'stale',
  staleReasons: ['app/Models/Cart.php changed'],
};

describe('business flow contracts', () => {
  it('accepts a flowchart submission and keeps it as written', () => {
    expect(flowSubmissionSchema.parse(SUBMISSION)).toEqual(SUBMISSION);
    expect(FLOW_BLOCK_KINDS).toEqual(['start', 'input', 'action', 'decision', 'end']);
  });

  it('takes only the flowchart form: a list of steps is no submission any more', () => {
    const { blocks: _blocks, arrows: _arrows, ...rest } = SUBMISSION;
    const steps = [{ text: 'Klient klika.', actor: 0, nodeIds: ['page:shop:/koszyk'], evidence: [{ repoRoot: SHOP, path: 'src/page.tsx', line: 1 }] }];
    expect(flowSubmissionSchema.safeParse({ ...rest, steps }).success).toBe(false);
  });

  it('holds the limits of flows', () => {
    const block = SUBMISSION.blocks[3]!;
    const arrow = SUBMISSION.arrows[0]!;
    for (const broken of [
      { ...SUBMISSION, title: 'x'.repeat(FLOW_LIMITS.title + 1) },
      { ...SUBMISSION, summary: 'x'.repeat(FLOW_LIMITS.summary + 1) },
      { ...SUBMISSION, blocks: [block] },
      { ...SUBMISSION, blocks: Array.from({ length: FLOW_LIMITS.blocks + 1 }, (_, index) => ({ ...block, id: `B${index + 1}` })) },
      { ...SUBMISSION, arrows: [] },
      { ...SUBMISSION, arrows: Array.from({ length: FLOW_LIMITS.arrows + 1 }, () => arrow) },
      { ...SUBMISSION, blocks: [...SUBMISSION.blocks.slice(0, 3), { ...block, text: 'x'.repeat(FLOW_LIMITS.blockText + 1) }] },
      { ...SUBMISSION, blocks: [...SUBMISSION.blocks.slice(0, 3), { ...block, nodeIds: Array.from({ length: FLOW_LIMITS.nodesPerBlock + 1 }, (_, index) => `class:api:C${index}`) }] },
      { ...SUBMISSION, blocks: [...SUBMISSION.blocks.slice(0, 3), { ...block, actor: FLOW_LIMITS.actors }] },
      { ...SUBMISSION, blocks: [...SUBMISSION.blocks.slice(0, 3), { ...block, kind: 'loop' }] },
      { ...SUBMISSION, blocks: [...SUBMISSION.blocks.slice(0, 3), { ...block, id: 'B0' }] },
      { ...SUBMISSION, blocks: [...SUBMISSION.blocks.slice(0, 3), { ...block, id: 'step-4' }] },
      { ...SUBMISSION, arrows: [{ ...arrow, label: 'x'.repeat(FLOW_LIMITS.arrowLabel + 1) }] },
      { ...SUBMISSION, arrows: [{ ...arrow, reason: 'x'.repeat(FLOW_LIMITS.arrowReason + 1) }] },
      { ...SUBMISSION, arrows: [{ ...arrow, to: '4' }] },
      { ...SUBMISSION, actors: [] },
      { ...SUBMISSION, actors: [{ kind: 'robot' }] },
      { ...SUBMISSION, notCovered: Array.from({ length: FLOW_LIMITS.notCovered + 1 }, () => 'x') },
      { ...SUBMISSION, language: 'de' },
      { ...SUBMISSION, scope: { kind: 'repository' } },
    ]) {
      expect(flowSubmissionSchema.safeParse(broken).success, JSON.stringify(broken).slice(0, 120)).toBe(false);
    }
  });

  it('records a flow with its format, author, acceptance and freshness', () => {
    const record = { ...SUBMISSION, ...RECORD_EXTRA };
    expect(flowRecordSchema.parse(record)).toEqual(record);
    expect(flowRecordSchema.safeParse({ ...record, id: 'FLOW-1' }).success).toBe(false);
    expect(flowRecordSchema.safeParse({ ...record, freshness: 'current' }).success).toBe(false);
    expect(flowRecordSchema.safeParse({ ...record, format: 3 }).success).toBe(false);
    expect(flowListSchema.parse({ flows: [], mapStale: false })).toEqual({ flows: [], mapStale: false });
  });

  it('keeps every stored flow parsing: a converted list of steps needs no start or end, and may have no blocks', () => {
    const chain = {
      ...SUBMISSION,
      ...RECORD_EXTRA,
      format: 1,
      blocks: [{ id: 'B1', kind: 'action', text: 'Klient klika \u201eDo koszyka\u201d.', actor: 0, nodeIds: ['page:shop:/koszyk'], evidence: [{ repoRoot: SHOP, path: 'src/page.tsx', line: 3 }] }],
      arrows: [],
    };
    expect(flowRecordSchema.parse(chain)).toEqual(chain);
    expect(flowRecordSchema.parse({ ...chain, blocks: [] }).blocks).toEqual([]);
    const answer = mapAnswerSchema.shape.flows.parse([chain]);
    expect(answer).toHaveLength(1);
    expect(flowLegacyStepSchema.parse({ text: 'Krok', actor: 0, nodeIds: ['page:shop:/'], evidence: [], jump: { reason: 'Bo tak.' } })).toMatchObject({ jump: { reason: 'Bo tak.' } });
  });

  it('keeps the summary a summary: steps is the block count, arrows and format are optional', () => {
    const summary = { id: 'FLW-2', title: 'T', language: 'pl', actors: [{ kind: 'customer' }], accepted: null, freshness: 'fresh', staleReasons: [], createdAt: '2026-11-27T12:00:00.000Z', steps: 5, nodeIds: ['page:shop:/koszyk'] };
    expect(flowSummarySchema.parse(summary)).toEqual(summary);
    expect(flowSummarySchema.parse({ ...summary, arrows: 5, format: 2 })).toMatchObject({ steps: 5, arrows: 5, format: 2 });
    const parsed = mapAnswerSchema.shape.flows.parse([summary])![0]!;
    expect('steps' in parsed && typeof parsed.steps).toBe('number');
  });

  it('keeps map answers and queries working without flows', () => {
    const answer = { summary: undefined, nodes: [], edges: [], paths: [], unresolved: [], truncated: false, note: null };
    const shape = mapAnswerSchema.shape;
    expect(shape.flows.parse(undefined)).toBeUndefined();
    expect(Object.keys(answer)).not.toContain('flows');
    expect(mapQuerySchema.parse({ flows: true })).toMatchObject({ flows: true });
    expect(mapQuerySchema.parse({ flow: 'FLW-3' })).toMatchObject({ flow: 'FLW-3' });
  });

  it('adds the flow analyst in its own phase, read-only, within the subagent cap', () => {
    const flowRoles = AGENT_ROLES.filter((role) => role.phase === 'flows');
    expect(flowRoles.map((role) => role.id)).toEqual(['jerry-flow-analyst']);
    expect(flowRoles[0]).toMatchObject({ readOnly: true, defaults: { model: 'claude-sonnet-5-5', effort: 'medium' } });
    expect(flowRoles.length).toBeLessThanOrEqual(MAX_SUBAGENTS);
    expect(AGENT_ROLES.filter((role) => role.phase === 'analysis')).toHaveLength(MAX_SUBAGENTS);
  });
});
