import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ChangeStory, FinalReport, Finding, FindingCardInput, ImplementationReport, ImplementationReportRecord, ReviewState, ReviewSubmission, TaskDetail } from '@jerry/contracts';
import { computeReportHash } from '@jerry/policy-engine';
import { BUILT_IN_RULES, checkFile, ruleCard } from '@jerry/quality';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { printable } from '../../apps/cli/src/printable.js';
import { buildCoreApp } from '../../apps/core/src/app.js';
import { BrowserSessions } from '../../apps/core/src/auth.js';
import { StateStore } from '../../apps/core/src/state-store.js';
import { createFixtureRepo, tempDir } from '../helpers/harness.js';
import { samplePlan } from '../helpers/plan-fixture.js';
import { sampleReport } from '../helpers/report-fixture.js';

const PORT = 47971;
const HOST = `127.0.0.1:${PORT}`;
// Built at runtime: a fixed-looking credential literal is not needed for an in-process test.
const TOKEN = ['readable', 'report', 'test'].join('-').padEnd(64, 'x');
type Payload = NonNullable<InjectOptions['payload']>;

/** The report hash as JERRY computed it before change stories: sha256 over the document with sorted keys. */
function hashAsBefore(taskId: string, version: number, planVersion: number, document: unknown): string {
  const sorted = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sorted);
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sorted((value as Record<string, unknown>)[key])]),
    );
  };
  return `sha256:${createHash('sha256').update(JSON.stringify({ kind: 'implementation-report', taskId, version, planVersion, document: sorted(document) }), 'utf8').digest('hex')}`;
}

const STORY: ChangeStory = [
  {
    title: 'Powitanie po imieniu',
    before: 'Aplikacja nie witała użytkownika.',
    after: 'Po podaniu imienia aplikacja odpowiada „Hello, <imię>!”.',
    audience: 'end-user',
    audienceNote: 'klient sklepu',
    // Written the Windows way: Core compares paths the way it compares the report's changes.
    paths: ['src\\greeting\\greet.ts'],
  },
  {
    title: 'Porządki w module powitań',
    before: 'Pomocnicze stałe leżały w jednym pliku z logiką.',
    after: 'Stałe są w osobnym pliku; działanie się nie zmienia.',
    audience: 'nobody',
    paths: ['./src/greeting/cleanup.ts'],
  },
];

const card = (plain: string): FindingCardInput => ({ plain, ifLeft: `Skutek: ${plain}`, plainFix: `Poprawka: ${plain}`, effort: 'small', language: 'pl' });

/** The change story bound to the report's changes, finding cards outside the fingerprint, and older rows. */
describe('readable report and review (Core API)', () => {
  const base = tempDir('readable');
  const repo = createFixtureRepo(path.join(base, 'repo'));
  const plainRepo = createFixtureRepo(path.join(base, 'plain-repo'));
  let store: StateStore;
  let app: FastifyInstance;
  let taskId = '';
  let todoFinding = '';

  beforeAll(async () => {
    store = await StateStore.open({ databaseFile: path.join(base, 'jerry.sqlite'), backupsDir: path.join(base, 'backups'), legacyStateFile: path.join(base, 'none.json') });
    app = buildCoreApp({ token: TOKEN, store, jerryHome: path.join(base, 'home'), protectedRoots: [], startedAt: new Date(), port: () => PORT, sessions: new BrowserSessions(), onShutdownRequested: () => undefined });
    await store.addProject(repo, new Date(), 'cli');
    await store.addProject(plainRepo, new Date(), 'cli');
  });
  afterAll(async () => {
    await app.close();
    await store.close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  const asCli = (method: 'GET' | 'POST', url: string, payload?: Payload): Promise<LightMyRequestResponse> =>
    app.inject({ method, url, headers: { host: HOST, authorization: `Bearer ${TOKEN}` }, ...(payload === undefined ? {} : { payload }) });
  /** A task in implementation under an approved plan for src/** and tests/**. */
  const implement = async (where: string, title: string): Promise<string> => {
    const plan = samplePlan(where, ['src/**', 'tests/**']);
    const id = ((await asCli('POST', '/api/v1/tasks', { repoPath: where, title, scope: plan.scope.include, document: plan })).json() as { taskId: string }).taskId;
    expect((await asCli('POST', `/api/v1/tasks/${id}/approvals`, { stage: 'PLAN', version: 1, decision: 'APPROVED' })).statusCode).toBe(201);
    return id;
  };
  const write = (where: string, file: string, content: string): void => {
    fs.mkdirSync(path.dirname(path.join(where, file)), { recursive: true });
    fs.writeFileSync(path.join(where, file), content);
  };
  const detail = async (id: string): Promise<TaskDetail> => (await asCli('GET', `/api/v1/tasks/${id}`)).json() as TaskDetail;
  const finalReport = async (id: string): Promise<FinalReport> => (await asCli('GET', `/api/v1/tasks/${id}/final-report`)).json() as FinalReport;
  const finding = async (id: string): Promise<Finding> => (await asCli('GET', `/api/v1/findings/${id}`)).json() as Finding;
  const reviewFindings = async (): Promise<Finding[]> => ((await asCli('GET', `/api/v1/findings?taskId=${taskId}`)).json() as Finding[]).filter((entry) => entry.source === 'review');
  const storyReport = (story: ChangeStory): ImplementationReport => ({ ...sampleReport(['src/greeting/greet.ts', 'tests/greeting/greet.test.ts', 'src/greeting/cleanup.ts']), story, qaLanguage: 'pl' });

  it('refuses a story path that is not among the changes, and names it', async () => {
    taskId = await implement(repo, 'Readable');
    write(repo, 'src/greeting/greet.ts', 'export const greet = (name: string) => `Hello, ${name}!`;\n');
    write(repo, 'tests/greeting/greet.test.ts', "import { expect, it } from 'vitest';\nit('greets by name', () => expect(1).toBe(1));\n");
    write(repo, 'src/greeting/cleanup.ts', 'export const SEPARATOR = 1;\n// TODO\n');
    // Changed, but the report will not list it.
    write(repo, 'src/extra/note.ts', 'export {};\n');
    // A static finding on the file the story will call a clean-up nobody notices.
    const findings = checkFile({ path: 'src/greeting/cleanup.ts', content: 'export const SEPARATOR = 1;\n// TODO\n', changedLines: 'all' }, BUILT_IN_RULES);
    expect(findings.map((entry) => entry.ruleId)).toEqual(['prose.vague-todo']);
    await store.applyQualityBatch({ taskId, repoRoot: repo, sessionId: null, agentId: null, files: [{ file: 'src/greeting/cleanup.ts', findings, planRelated: false }], startedAt: new Date(), durationMs: 1 });

    const stray = [{ ...STORY[0]!, paths: ['src/greeting/greet.ts', 'src/nowhere.ts', 'docs/guide.md'] }, STORY[1]!];
    const refused = await asCli('POST', `/api/v1/tasks/${taskId}/reports`, { report: storyReport(stray), submittedBy: 'user' });
    expect(refused.statusCode).toBe(400);
    const message = (refused.json() as { error: string }).error;
    expect(message).toContain("not among the report's changes: src/nowhere.ts, docs/guide.md");
    expect(message).not.toContain('src/greeting/greet.ts,');
    // Nothing was stored and the task did not move.
    const task = await detail(taskId);
    expect(task.state).toBe('IMPLEMENTATION');
    expect(task.reports).toEqual([]);
  });

  it('stores a report with a story under its hash, and says which changes the story leaves out', async () => {
    const submitted = await asCli('POST', `/api/v1/tasks/${taskId}/reports`, { report: storyReport(STORY), submittedBy: 'user' });
    expect(submitted.statusCode, submitted.body).toBe(201);
    const record = submitted.json() as ImplementationReportRecord;
    expect(record.document.story).toEqual(STORY);
    // The story is part of the hashed document, so the user's acceptance covers it.
    expect(record.contentHash).toBe(computeReportHash({ taskId, version: 1, planVersion: 1, document: record.document }));
    const { story: _story, ...withoutStory } = record.document;
    expect(record.contentHash).not.toBe(computeReportHash({ taskId, version: 1, planVersion: 1, document: withoutStory }));

    // Unexplained: a listed change no point names, and an edit the report does not list at all.
    expect(record.evidence.unreportedEdits).toEqual(['src/extra/note.ts']);
    const [todo] = ((await asCli('GET', `/api/v1/findings?taskId=${taskId}`)).json() as Finding[]).filter((entry) => entry.ruleId === 'prose.vague-todo');
    todoFinding = todo!.findingId;
    expect(record.evidence.storyCoverage).toEqual({
      unexplained: ['src/extra/note.ts', 'tests/greeting/greet.test.ts'],
      cleanUpWithFindings: [{ title: 'Porządki w module powitań', paths: ['./src/greeting/cleanup.ts'], findings: [`${todoFinding} P3 Empty or vague TODO`] }],
    });

    // Returned as stored, on every read.
    const task = await detail(taskId);
    expect(task.lastReport).toMatchObject({ version: 1, contentHash: record.contentHash, document: { story: STORY }, evidence: { storyCoverage: record.evidence.storyCoverage } });
    const row = await store.kysely.selectFrom('implementation_reports').select(['document_json', 'content_hash']).where('task_id', '=', taskId).executeTakeFirstOrThrow();
    expect(JSON.parse(row.document_json)).toEqual(record.document);
    expect(row.content_hash).toBe(record.contentHash);

    // The final report (a draft here) takes the story from the report its changes come from.
    expect(await finalReport(taskId)).toMatchObject({ status: 'draft', story: STORY, storyReportVersion: 1, storyCoverage: record.evidence.storyCoverage, language: 'pl', reviewFixes: [] });
  });

  it('gives a rule finding its rule card in the current language, at read time only', async () => {
    const polish = await finding(todoFinding);
    expect(polish.card).toEqual({ ...ruleCard('prose.vague-todo', 'pl'), author: 'rule' });
    expect(polish.card).toMatchObject({ language: 'pl', effort: 'small', plain: 'Notatka mówi, że coś tu zostało do zrobienia, ale nie wiadomo co ani dlaczego.' });

    // A language switch applies at once, to findings recorded long before it.
    expect((await asCli('POST', '/api/v1/settings', { qaLanguage: 'en' })).statusCode).toBe(200);
    const english = await finding(todoFinding);
    expect(english.card).toEqual({ ...ruleCard('prose.vague-todo', 'en'), author: 'rule' });
    expect(english.card?.plain).toBe('A note says something is still to be done here, but not what or why.');
    expect(((await asCli('GET', `/api/v1/findings?taskId=${taskId}`)).json() as Finding[]).find((entry) => entry.findingId === todoFinding)?.card?.language).toBe('en');
    // Rule cards are never written into rows.
    expect((await store.kysely.selectFrom('findings').select('card_json').where('rule_id', '=', 'prose.vague-todo').executeTakeFirstOrThrow()).card_json).toBeNull();
    expect((await asCli('POST', '/api/v1/settings', { qaLanguage: 'pl' })).statusCode).toBe(200);
  });

  it('keeps one finding when the same problem is reported with other cards, and lets the card follow the more severe report', async () => {
    expect((await asCli('POST', `/api/v1/tasks/${taskId}/approvals`, { stage: 'IMPLEMENTATION', version: 1, decision: 'APPROVED', review: true })).statusCode).toBe(201);
    const round = ((await asCli('GET', `/api/v1/tasks/${taskId}/review`)).json() as ReviewState).rounds[0]!;
    expect(round.reviewers).toEqual(['jerry-correctness-reviewer', 'jerry-security-reviewer']);

    const blank = { title: 'Blank names produce an odd greeting', confidence: 0.8, file: 'src/greeting/greet.ts', line: 1, evidence: 'return `Hello, ${name}!`', whyItMatters: 'Users see "Hello, !"', suggestedFix: 'Fall back to "Hello!" for blank input' };
    const report = async (role: ReviewSubmission['role'], severity: Finding['severity'], withCard: FindingCardInput | null, title = blank.title): Promise<Finding> => {
      const review: ReviewSubmission = { role, filesReviewed: ['src/greeting/greet.ts'], summary: `${role} read the greeting`, findings: [{ ...blank, title, severity, ...(withCard === null ? {} : { card: withCard }) }], gaps: [] };
      const response = await asCli('POST', `/api/v1/tasks/${taskId}/reviews`, { review });
      expect(response.statusCode, response.body).toBe(201);
      const found = await reviewFindings();
      // However often and however differently it is told, it stays one finding.
      expect(found).toHaveLength(1);
      return found[0]!;
    };

    // Reported without a card: the finding has none (it is no rule finding either).
    const first = await report('jerry-correctness-reviewer', 'P3', null);
    expect(first.card).toBeUndefined();
    const fingerprint = (await store.kysely.selectFrom('findings').select('fingerprint').where('rule_id', '=', 'review').executeTakeFirstOrThrow()).fingerprint;

    // Another reviewer tells the same problem (same file and title, other spelling) with a card: it is set.
    const second = await report('jerry-design-reviewer', 'P3', card('Puste imię daje dziwne powitanie.'), 'blank names  produce an ODD greeting');
    expect(second.findingId).toBe(first.findingId);
    expect(second.card).toEqual({ ...card('Puste imię daje dziwne powitanie.'), author: 'reviewer', reviewer: { role: 'jerry-design-reviewer', independent: false } });
    // The technical title is the first one reported; the card is no part of what tells findings apart.
    expect(second.title).toBe(blank.title);

    // The same severity with another card: the stored card stays.
    expect((await report('jerry-correctness-reviewer', 'P3', card('Inny opis tego samego.'))).card?.plain).toBe('Puste imię daje dziwne powitanie.');
    // A more severe report with a card: severity and card follow it.
    const severe = await report('jerry-design-reviewer', 'P2', card('Klient widzi powitanie bez imienia.'));
    expect(severe).toMatchObject({ severity: 'P2', card: { plain: 'Klient widzi powitanie bez imienia.', reviewer: { role: 'jerry-design-reviewer' } } });
    // More severe still, but without a card: the severity rises and the card is kept, never cleared.
    const withoutCard = await report('jerry-correctness-reviewer', 'P1', null);
    expect(withoutCard).toMatchObject({ severity: 'P1', card: { plain: 'Klient widzi powitanie bez imienia.' } });
    // A milder report with a card does not replace it. This report completes the round.
    const mild = await report('jerry-security-reviewer', 'P4', card('Drobiazg kosmetyczny.'));
    expect(mild).toMatchObject({ severity: 'P1', status: 'OPEN', card: { plain: 'Klient widzi powitanie bez imienia.', author: 'reviewer', reviewer: { role: 'jerry-design-reviewer', independent: false } } });

    const rows = await store.kysely.selectFrom('findings').select(['fingerprint', 'card_json']).where('rule_id', '=', 'review').execute();
    expect(rows.map((row) => row.fingerprint)).toEqual([fingerprint]);
    expect(JSON.parse(rows[0]!.card_json!)).toEqual({ ...card('Klient widzi powitanie bez imienia.'), reviewer: { role: 'jerry-design-reviewer', independent: false } });
    // The review state hands out the same card.
    const state = (await asCli('GET', `/api/v1/tasks/${taskId}/review`)).json() as ReviewState;
    expect(state.state).toBe('REVIEW_REPORT');
    expect(state.openFindings.map((entry) => entry.card?.plain)).toEqual(['Klient widzi powitanie bez imienia.']);
  });

  it('reads a finding whose card column is empty or does not hold a card', async () => {
    const [stored] = await reviewFindings();
    const id = Number(stored!.findingId.slice('FND-'.length));
    const original = (await store.kysely.selectFrom('findings').select('card_json').where('id', '=', id).executeTakeFirstOrThrow()).card_json;
    const withColumn = async (value: string | null): Promise<Finding> => {
      await store.kysely.updateTable('findings').set({ card_json: value }).where('id', '=', id).execute();
      const response = await asCli('GET', `/api/v1/findings/${stored!.findingId}`);
      expect(response.statusCode, `card_json ${String(value)}`).toBe(200);
      return response.json() as Finding;
    };
    // A finding stored before cards existed, text that is not JSON, and JSON that is not a card.
    for (const value of [null, '{"plain": "cut off', '{"plain":"","ifLeft":"x","plainFix":"y","language":"pl"}', '{"plain":"a","ifLeft":"b","plainFix":"c","language":"de"}', '[]', '"just text"', 'null']) {
      const read = await withColumn(value);
      expect(read.card, `card_json ${String(value)}`).toBeUndefined();
      expect(read).toMatchObject({ findingId: stored!.findingId, severity: 'P1', title: 'Blank names produce an odd greeting' });
    }
    // The list and the review state read it too.
    expect((await asCli('GET', `/api/v1/findings?taskId=${taskId}`)).statusCode).toBe(200);
    expect((await asCli('GET', `/api/v1/tasks/${taskId}/review`)).statusCode).toBe(200);
    expect((await withColumn(original)).card?.plain).toBe('Klient widzi powitanie bez imienia.');
  });

  it('lists the review fixes in the final report once the user approved the fix plan, after the story', async () => {
    const [open] = await reviewFindings();
    const plan = { summary: 'Handle blank names', items: [{ findings: [open!.findingId], change: 'Blank names fall back to "Hello!"', files: ['src/greeting/greet.ts'] }], tests: ['unit: blank name'] };
    expect((await asCli('POST', `/api/v1/tasks/${taskId}/fix-plan`, { plan })).statusCode).toBe(201);
    // A fix plan that only waits for the user is no fix yet.
    expect((await finalReport(taskId)).reviewFixes).toEqual([]);
    expect((await asCli('POST', `/api/v1/tasks/${taskId}/approvals`, { stage: 'REVIEW_FIX', version: 1, decision: 'APPROVED' })).statusCode).toBe(201);

    const report = await finalReport(taskId);
    expect(report.reviewFixes).toEqual([{ round: 1, change: 'Blank names fall back to "Hello!"', files: ['src/greeting/greet.ts'], findings: [open!.findingId] }]);
    // The story stays the one of the accepted report; nothing was written to build this.
    expect(report).toMatchObject({ story: STORY, storyReportVersion: 1, language: 'pl', storyCoverage: { unexplained: ['src/extra/note.ts', 'tests/greeting/greet.test.ts'] } });
    expect(await store.kysely.selectFrom('implementation_reports').select('version').where('task_id', '=', taskId).execute()).toEqual([{ version: 1 }]);
    // The fixes were reported: they stay listed.
    expect((await asCli('POST', `/api/v1/tasks/${taskId}/fixes`, { summary: 'Blank names fall back to "Hello!".' })).statusCode).toBe(201);
    expect((await finalReport(taskId)).reviewFixes).toHaveLength(1);
  });

  it('stores a report without a story exactly as before: same document, same hash, no coverage', async () => {
    const plain = await implement(plainRepo, 'No story');
    write(plainRepo, 'src/greeting/greet.ts', 'export const greet = (name: string) => `Hello, ${name}!`;\n');
    const submitted = await asCli('POST', `/api/v1/tasks/${plain}/reports`, { report: sampleReport(['src/greeting/greet.ts']), submittedBy: 'user' });
    expect(submitted.statusCode, submitted.body).toBe(201);
    const record = submitted.json() as ImplementationReportRecord;

    // No new key appeared in the stored document or its evidence.
    expect(Object.keys(record.document).sort()).toEqual(['agents', 'artifact', 'changes', 'checks', 'commitSubjects', 'planDeviations', 'qaScenarios', 'risks', 'skills', 'summary']);
    expect(record.evidence).not.toHaveProperty('storyCoverage');
    const row = await store.kysely.selectFrom('implementation_reports').selectAll().where('task_id', '=', plain).executeTakeFirstOrThrow();
    expect(row.document_json).not.toContain('story');
    expect(row.evidence_json).not.toContain('storyCoverage');
    // The hash is the one JERRY computed before change stories, and the hash helper agrees.
    expect(record.contentHash).toBe(hashAsBefore(plain, 1, 1, record.document));
    expect(record.contentHash).toBe(computeReportHash({ taskId: plain, version: 1, planVersion: 1, document: record.document }));

    expect(await finalReport(plain)).toMatchObject({ story: [], storyReportVersion: null, storyCoverage: null, language: null, reviewFixes: [] });

    // A row as an older JERRY wrote it (no quality evidence, no Git evidence, no language) still reads.
    const { quality: _quality, git: _git, repositories: _repositories, ...olderEvidence } = JSON.parse(row.evidence_json) as Record<string, unknown>;
    await store.kysely.updateTable('implementation_reports').set({ evidence_json: JSON.stringify(olderEvidence) }).where('task_id', '=', plain).execute();
    const task = await detail(plain);
    expect(task.lastReport).toMatchObject({ version: 1, contentHash: record.contentHash, document: { summary: 'Added greet(name) and its unit test.' } });
    expect(task.lastReport?.document.story).toBeUndefined();
    expect(task.lastReport?.evidence.storyCoverage).toBeUndefined();
    expect(await finalReport(plain)).toMatchObject({ story: [], storyReportVersion: null, storyCoverage: null, language: null });
  });
});

describe('printable (CLI output of model-written text)', () => {
  it('removes C0 and C1 control characters except newline and tab', () => {
    const escape = String.fromCharCode(0x1b);
    expect(printable(`red ${escape}[31malert${escape}[0m`)).toBe('red [31malert[0m');
    // Bell, backspace, carriage return, DEL, and the one-byte CSI and OSC of the C1 set.
    expect(printable(['a', String.fromCharCode(0x07), 'b', String.fromCharCode(0x08), 'c', '\r', 'd', String.fromCharCode(0x7f), 'e', String.fromCharCode(0x9b), '2J', String.fromCharCode(0x9d), 'f'].join(''))).toBe('abcde2Jf');
    expect(printable(`${String.fromCharCode(0)}x${String.fromCharCode(0x1f)}y${String.fromCharCode(0x80)}z${String.fromCharCode(0x9f)}`)).toBe('xyz');
    expect(printable('line one\n\tline two')).toBe('line one\n\tline two');
    // Letters outside ASCII and emoji are text, not control characters.
    expect(printable('Zażółć gęślą jaźń „cudzysłów” 🛡️ →')).toBe('Zażółć gęślą jaźń „cudzysłów” 🛡️ →');
  });
});
