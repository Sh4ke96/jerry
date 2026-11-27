import fs from 'node:fs';
import path from 'node:path';
import type { TaskDetail, WorkflowTransition } from '@jerry/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { api, createFixtureRepo, runBridge, startCore, tempDir, type RunningCore } from '../helpers/harness.js';
import { McpClient } from '../helpers/mcp-client.js';
import { samplePlan } from '../helpers/plan-fixture.js';
import { sampleReport } from '../helpers/report-fixture.js';

/**
 * Claude reports the implementation; JERRY adds what it recorded itself; the user accepts
 * exactly that report version or sends it back with a comment.
 */
describe('implementation report and acceptance (bundled bridge + MCP + Core)', () => {
  const base = tempDir('report');
  const repo = createFixtureRepo(path.join(base, 'repo'));
  const home = path.join(base, 'home');
  const env = { JERRY_HOME: home, CLAUDE_CONFIG_DIR: path.join(base, '.claude') };
  let core: RunningCore;
  let mcp: McpClient | null = null;
  let taskId: string;

  beforeAll(async () => {
    core = await startCore(home);
  });
  afterEach(() => {
    mcp?.close();
    mcp = null;
  });
  afterAll(async () => {
    await core.stop();
    fs.rmSync(base, { recursive: true, force: true });
  });

  const connect = async (): Promise<McpClient> => {
    mcp = await McpClient.connect({ ...env, CLAUDE_PROJECT_DIR: repo, CLAUDE_CODE_SESSION_ID: 'session-r' });
    return mcp;
  };
  const tool = (toolName: string, toolInput: Record<string, unknown>, toolUseId: string) =>
    runBridge('pre-tool-use', { session_id: 'session-r', cwd: repo, hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: toolInput, tool_use_id: toolUseId }, env);
  /** These tests are about the final checks: accepting without a review choice (optional by default) runs them at once. */
  const decide = (version: number, decision: 'APPROVED' | 'REJECTED', comment = '') => api(core, 'POST', `/api/v1/tasks/${taskId}/approvals`, { stage: 'IMPLEMENTATION', version, decision, comment });
  const detail = async (): Promise<TaskDetail> => (await api(core, 'GET', `/api/v1/tasks/${taskId}`)).body as TaskDetail;

  it('refuses a report before the plan is approved', async () => {
    const client = await connect();
    const submitted = await client.call('submit_plan', { title: 'Greeting helper', plan: samplePlan(repo) });
    taskId = submitted.structured['taskId'] as string;
    const early = await client.call('submit_report', { taskId, report: sampleReport() });
    expect(early.isError).toBe(true);
    expect(early.text).toContain('report.submitted is not possible while the task is WAIT_PLAN_APPROVAL');
    await api(core, 'POST', `/api/v1/tasks/${taskId}/approvals`, { stage: 'PLAN', version: 1, decision: 'APPROVED' });
  });

  it('rejects an incomplete report with the fields to fix', async () => {
    const client = await connect();
    const report = sampleReport();
    const unexplained = { ...report, checks: [{ kind: 'test', command: 'npm test', result: 'NOT_RUN', details: '' }] };
    const result = await client.call('submit_report', { taskId, report: unexplained });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('a check that did not run needs the reason');
    const { qaScenarios: _qa, ...withoutQa } = report;
    expect((await client.call('submit_report', { taskId, report: withoutQa })).text).toContain('qaScenarios');
  });

  it('records the report with what JERRY saw, and moves the task to the user', async () => {
    expect(tool('Write', { file_path: path.join(repo, 'src', 'greeting', 'greet.ts') }, 'toolu_w1')).toMatchObject({ exitCode: 0, stdout: '' });
    expect(JSON.parse(tool('Write', { file_path: path.join(repo, 'README.md') }, 'toolu_w2').stdout).systemMessage).toContain('monitor.out-of-scope');
    expect(tool('Bash', { command: 'git commit -am wip' }, 'toolu_b1').exitCode).toBe(2);

    const client = await connect();
    expect(tool('mcp__plugin_jerry_guardian__submit_report', {}, 'toolu_report1').exitCode).toBe(0);
    const result = await client.call('submit_report', { taskId, report: sampleReport() }, 'toolu_report1');
    expect(result.isError, result.text).toBe(false);
    expect(result.structured).toMatchObject({ taskId, reportVersion: 1, state: 'WAIT_IMPLEMENTATION_ACCEPTANCE', jerryRecorded: { deviations: 1, blocked: 1, observedEdits: 2, unreportedEdits: ['README.md'] } });
    expect(result.text).toContain(`jerry approve ${taskId} --stage implementation --version 1`);
    expect(result.text).toContain('edited but not in the report: README.md');
    expect(result.text).toContain('1 check(s) failed or not run');
    // A check that did not run is a limitation, not a block: no DONE warning.
    expect(result.text).not.toContain('block DONE');
    // No change story: the report is saved all the same, and Claude is told what the user is missing.
    expect(String(result.structured['changeStory'])).toMatch(/^No change story: the user reads it first/);
    expect(String(result.structured['changeStory'])).toContain('story.md of the /jerry:report skill');

    const task = await detail();
    expect(task.state).toBe('WAIT_IMPLEMENTATION_ACCEPTANCE');
    expect(task.lastReport).toMatchObject({ version: 1, planVersion: 1, sessionId: 'session-r', evidence: { observedEdits: ['README.md', 'src/greeting/greet.ts'] } });
    expect(task.reportDecision).toBeNull();
    expect(task.sessions[0]).toMatchObject({ sessionId: 'session-r', lastActivity: 'report' });
  });

  it('treats edits while the report waits as deviations, and refuses a second report', async () => {
    expect(JSON.parse(tool('Write', { file_path: path.join(repo, 'src', 'greeting', 'greet.ts') }, 'toolu_w3').stdout).systemMessage).toContain('monitor.no-approved-plan');
    const client = await connect();
    expect((await client.call('get_state')).structured).toMatchObject({ next: { action: 'wait-for-acceptance' } });
    expect((await client.call('submit_report', { taskId, report: sampleReport() })).isError).toBe(true);
  });

  it('sends the report back with the user’s comment, which Claude then sees', async () => {
    expect((await decide(2, 'REJECTED')).status).toBe(409);
    expect((await decide(1, 'REJECTED', 'Handle empty names too.')).status).toBe(201);
    const task = await detail();
    expect(task.state).toBe('IMPLEMENTATION');
    expect(task.reportDecision).toMatchObject({ stage: 'IMPLEMENTATION', version: 1, decision: 'REJECTED', comment: 'Handle empty names too.' });

    const client = await connect();
    const state = (await client.call('get_state')).structured;
    expect(state['next']).toMatchObject({ action: 'apply-requested-changes', details: expect.stringContaining('"Handle empty names too."') });
    // The plan approval still holds: edits in scope pass again.
    expect(tool('Write', { file_path: path.join(repo, 'src', 'greeting', 'greet.ts') }, 'toolu_w4')).toMatchObject({ exitCode: 0, stdout: '' });
  });

  it('refuses DONE when the code changed after the report, and lets the user send the work back', async () => {
    const client = await connect();
    const second = await client.call('submit_report', { taskId, report: { ...sampleReport(), summary: 'Added greet(name), its unit test and empty-name handling.' } });
    expect(second.structured).toMatchObject({ reportVersion: 2 });
    // Claude keeps editing after reporting: recorded as a deviation, and the report no longer describes the code.
    expect(JSON.parse(tool('Write', { file_path: path.join(repo, 'src', 'greeting', 'greet.ts') }, 'toolu_w5').stdout).systemMessage).toContain('monitor.no-approved-plan');
    expect((await decide(1, 'APPROVED')).status).toBe(409);
    expect((await decide(2, 'APPROVED')).status).toBe(201);

    const task = await detail();
    expect(task.state).toBe('FINAL_REPORT');
    expect(task.finalCheck).toMatchObject({ reportVersion: 2, passed: false });
    expect(task.finalCheck?.conditions.filter((condition) => condition.blocking && !condition.passed)).toEqual([
      { id: 'code.unchanged-since-report', blocking: true, passed: false, detail: 'edited after report v2 was submitted: src/greeting/greet.ts' },
    ]);
    const state = (await client.call('get_state')).structured;
    expect(state['next']).toMatchObject({ action: 'final-checks-failed', details: expect.stringContaining('edited after report v2') });

    expect((await decide(2, 'REJECTED', 'Report the last edit too.')).status).toBe(201);
    expect((await detail()).state).toBe('IMPLEMENTATION');
  });

  it('completes the task only through Core: accepting a clean report sets DONE', async () => {
    const client = await connect();
    const third = await client.call('submit_report', { taskId, report: { ...sampleReport(), summary: 'Added greet(name), its unit test and empty-name handling; reported the last edit.' } });
    expect(third.structured).toMatchObject({ reportVersion: 3 });
    expect((await decide(3, 'APPROVED')).status).toBe(201);

    const task = await detail();
    expect(task.state).toBe('DONE');
    expect(task.reports.map((report) => report.version)).toEqual([3, 2, 1]);
    expect(task.reportDecision).toMatchObject({ version: 3, decision: 'APPROVED', contentHash: task.lastReport?.contentHash });
    expect(task.finalCheck).toMatchObject({ reportVersion: 3, passed: true, definitionOfDone: samplePlan(repo).definitionOfDone });
    // Limitations are recorded, not hidden: an earlier unreported edit and the recorded deviations.
    expect(task.finalCheck?.conditions.filter((condition) => !condition.passed).map((condition) => condition.id)).toEqual(['report.complete', 'implementation.deviations']);
    expect(task.finalCheck?.conditions.find((condition) => condition.id === 'review.done')).toMatchObject({ blocking: false, passed: true, detail: expect.stringContaining('review was not requested') });
    expect(task.reviewRequested).toBe(false);

    const history = (await api(core, 'GET', `/api/v1/tasks/${taskId}/transitions`)).body as WorkflowTransition[];
    expect(history.map((step) => `${step.event}:${step.actor}`)).toEqual([
      'plan.submitted:claude',
      'plan.approved:user',
      'report.submitted:claude',
      'changes.requested:user',
      'report.submitted:claude',
      'implementation.accepted:user',
      'changes.requested:user',
      'report.submitted:claude',
      'implementation.accepted:user',
      'task.completed:core',
    ]);
    // The final report says that review was not requested.
    const final = await client.call('get_final_report', { taskId });
    expect(final.structured).toMatchObject({ status: 'final', review: { requested: false, outcome: 'not requested' } });
    // Done is done: no more reports, checkpoints or decisions.
    expect((await client.call('submit_report', { taskId, report: sampleReport() })).isError).toBe(true);
    expect((await decide(3, 'REJECTED')).status).toBe(409);
    expect((await client.call('get_state')).structured).toMatchObject({ currentTask: null, next: { action: 'propose-plan' } });
  });

  it('refuses DONE for a failed check or a critical risk in the accepted report', async () => {
    const client = await connect();
    const failing = { ...sampleReport(), checks: [{ kind: 'test', command: 'npm test', result: 'FAIL', details: '1 failed' }], risks: [{ risk: 'Deletes user data on retry', severity: 'critical', mitigation: '' }] };
    const created = await client.call('submit_plan', { title: 'Second task', plan: samplePlan(repo) });
    const second = created.structured['taskId'] as string;
    await api(core, 'POST', `/api/v1/tasks/${second}/approvals`, { stage: 'PLAN', version: 1, decision: 'APPROVED' });
    const submitted = await client.call('submit_report', { taskId: second, report: failing });
    expect(submitted.isError).toBe(false);
    // Claude learns before the user accepts that the failed check will block DONE.
    expect(String(submitted.structured['nextStep'])).toContain('failed check(s) block DONE: npm test');
    await api(core, 'POST', `/api/v1/tasks/${second}/approvals`, { stage: 'IMPLEMENTATION', version: 1, decision: 'APPROVED' });
    const task = (await api(core, 'GET', `/api/v1/tasks/${second}`)).body as TaskDetail;
    expect(task.state).toBe('FINAL_REPORT');
    expect(task.finalCheck?.conditions.filter((condition) => condition.blocking && !condition.passed).map((condition) => condition.id)).toEqual(['report.no-failed-checks', 'report.no-critical-risks']);
  });

  it("gives Claude the user's preferences, and stores the report's QA language", async () => {
    const client = await connect();
    const created = await client.call('submit_plan', { title: 'QA language', plan: samplePlan(repo) });
    const third = created.structured['taskId'] as string;
    await api(core, 'POST', `/api/v1/tasks/${third}/approvals`, { stage: 'PLAN', version: 1, decision: 'APPROVED' });
    // Read-only preferences: the QA language and the review mode in effect in this repository.
    expect((await client.call('get_state')).structured).toMatchObject({ preferences: { qaLanguage: 'pl', reviewMode: 'optional' } });

    // A report in English while the setting is Polish: stored as written, and Claude is told.
    const english = await client.call('submit_report', { taskId: third, report: { ...sampleReport(), qaLanguage: 'en' } });
    expect(english.isError, english.text).toBe(false);
    // The note covers all the human text of the report: the change story and the QA scenarios.
    expect(english.summary).toContain('report language differs from the setting');
    expect(String(english.structured['nextStep'])).toContain("The report's human text (the change story and the QA scenarios) is written in English, but the user's language setting is Polish");
    expect(String(english.structured['nextStep'])).toContain('write the change story and the QA scenarios in Polish in the next report version if they ask');
    const stored = (await api(core, 'GET', `/api/v1/tasks/${third}`)).body as TaskDetail;
    expect(stored.lastReport?.document.qaLanguage).toBe('en');
    expect(stored.reports[0]?.document.qaLanguage).toBe('en');

    // In the setting's language: nothing to point out.
    expect((await api(core, 'POST', `/api/v1/tasks/${third}/approvals`, { stage: 'IMPLEMENTATION', version: 1, decision: 'REJECTED', comment: 'in Polish please' })).status).toBe(201);
    const polish = await client.call('submit_report', { taskId: third, report: { ...sampleReport(), qaLanguage: 'pl' } });
    expect(polish.isError, polish.text).toBe(false);
    expect(polish.text).not.toContain('differs from the setting');
    expect(polish.text).not.toContain("the user's language setting is");
    expect(((await api(core, 'GET', `/api/v1/tasks/${third}`)).body as TaskDetail).lastReport?.document.qaLanguage).toBe('pl');
  });

  it('takes a change story over MCP, and refuses a story path outside the changes with an error Claude can act on', async () => {
    const client = await connect();
    const created = await client.call('submit_plan', { title: 'Change story', plan: samplePlan(repo) });
    const fourth = created.structured['taskId'] as string;
    await api(core, 'POST', `/api/v1/tasks/${fourth}/approvals`, { stage: 'PLAN', version: 1, decision: 'APPROVED' });
    const point = { title: 'Powitanie po imieniu', before: 'Aplikacja nie witała użytkownika.', after: 'Po podaniu imienia aplikacja odpowiada powitaniem.', audience: 'end-user', audienceNote: 'klient sklepu', paths: ['src/greeting/greet.ts'] };
    const withStory = (story: unknown[]) => ({ ...sampleReport(), qaLanguage: 'pl', story });

    // The tool says what a story is, so Claude writes one without being asked twice.
    const listed = (await client.request('tools/list'))['result'] as { tools: Array<{ name: string; description: string }> };
    expect(listed.tools.find((entry) => entry.name === 'submit_report')!.description).toContain('The report opens with the change story, which the user reads first');

    // A story that breaks the limits never reaches Core: the fields to fix come back.
    const tooLong = await client.call('submit_report', { taskId: fourth, report: withStory([{ ...point, title: 'x'.repeat(121) }]) });
    expect(tooLong.isError).toBe(true);
    expect(tooLong.text).toContain('story');
    // Core binds the story to the changes: its refusal names the paths.
    const stray = await client.call('submit_report', { taskId: fourth, report: withStory([{ ...point, paths: ['src/greeting/greet.ts', 'src/elsewhere.ts'] }]) });
    expect(stray.isError).toBe(true);
    expect(stray.text).toContain("The change story names files that are not among the report's changes: src/elsewhere.ts.");
    expect(stray.text).toContain('add the change, or correct the path');
    expect(((await api(core, 'GET', `/api/v1/tasks/${fourth}`)).body as TaskDetail).state).toBe('IMPLEMENTATION');

    const saved = await client.call('submit_report', { taskId: fourth, report: withStory([point]) });
    expect(saved.isError, saved.text).toBe(false);
    // The story was kept: nothing to say about it, except the listed change no point explains.
    expect(saved.structured).not.toHaveProperty('changeStory');
    expect(saved.text).not.toContain('No change story');
    expect(String(saved.structured['nextStep'])).toContain('changed files no point of the change story explains: tests/greeting/greet.test.ts');
    const stored = (await api(core, 'GET', `/api/v1/tasks/${fourth}`)).body as TaskDetail;
    expect(stored.lastReport?.document.story).toEqual([point]);
    expect(stored.lastReport?.evidence.storyCoverage).toEqual({ unexplained: ['tests/greeting/greet.test.ts'], cleanUpWithFindings: [] });
  });
});
