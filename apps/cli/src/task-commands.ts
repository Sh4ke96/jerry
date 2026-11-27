import path from 'node:path';
import readline from 'node:readline/promises';
import { approvalRecordSchema, type CompletionCheck, finalChecksRerunSchema, finalReportSchema, planSchema, REVIEWER_ROLES, reviewStateSchema, type ReviewState, taskDetailSchema, taskSchema, taskWithDecisionSchema, WAIVABLE_FINAL_CHECK_CONDITIONS, workflowTransitionSchema, type ApprovalRecord, type ImplementationReportRecord, type QaLanguage, type StoryAudience, type StoryCoverage, type StoryPoint, type Task, type TaskDetail } from '@jerry/contracts';
import { readCoreRuntimeInfoForUser, requestCore, resolveJerryHome } from '@jerry/platform';
import { diffPlans, isEmptyDiff, isTerminal, STATE_LABELS } from '@jerry/workflow';
import { z } from 'zod';
import { flag, mark, resultMark, severityMark, stateMark } from './emoji.js';
import { printable } from './printable.js';
import { confirmDecision, currentDecisionConfirmation } from './settings-commands.js';

async function callCore(method: 'GET' | 'POST', apiPath: string, body?: unknown): Promise<unknown> {
  const info = readCoreRuntimeInfoForUser(resolveJerryHome());
  return requestCore(info, { method, path: apiPath, timeoutMs: 5000, ...(body === undefined ? {} : { body }) });
}

export async function createTask(options: { repo: string; title: string; scope: string[] }): Promise<void> {
  const task = taskSchema.parse(
    await callCore('POST', '/api/v1/tasks', { repoPath: path.resolve(options.repo), title: options.title, scope: options.scope }),
  );
  console.log(mark('pass', `Created ${task.taskId} for ${task.repoRoot}`));
  printPlan(task);
  console.log(`\n${mark('next', `Approve in an interactive terminal: jerry approve ${task.taskId} --stage plan --version ${task.plan.version}`)}`);
}

export async function revisePlan(taskId: string, scope: string[]): Promise<void> {
  const task = taskSchema.parse(await callCore('POST', `/api/v1/tasks/${encodeURIComponent(taskId)}/plan`, { scope }));
  console.log(mark('plan', `${task.taskId} plan revised. Earlier approvals no longer apply.`));
  printPlan(task);
}

/** What changed between two plan versions; by default the latest against the one before. */
export async function showPlanDiff(taskId: string, options: { from?: string; to?: string }): Promise<void> {
  const id = taskId.toUpperCase();
  const versions = z.array(planSchema).parse(await callCore('GET', `/api/v1/tasks/${encodeURIComponent(id)}/plans`));
  const latest = versions.at(-1);
  if (latest === undefined || versions.length < 2) {
    console.log(mark('info', `${id} has only plan v${latest?.version ?? 1}; there is nothing to compare.`));
    return;
  }
  const to = options.to === undefined ? latest.version : Number(options.to);
  const from = options.from === undefined ? to - 1 : Number(options.from);
  const older = versions.find((plan) => plan.version === from);
  const newer = versions.find((plan) => plan.version === to);
  if (older === undefined || newer === undefined || from >= to) {
    process.exitCode = 1;
    console.error(mark('fail', `Pick two versions of ${id} with --from older --to newer (it has v1..v${latest.version}).`));
    return;
  }
  const diff = diffPlans(older, newer);
  console.log(mark('plan', `${id} plan v${from} → v${to}`));
  if (isEmptyDiff(diff)) {
    console.log('  no differences in what you review (the hash still differs by version number)');
    return;
  }
  if (diff.document === 'added') console.log('  the full plan document was added (it was scope only)');
  if (diff.document === 'removed') console.log(`  ${flag('the full plan document was removed (now scope only)')}`);
  if (diff.scope.added.length + diff.scope.removed.length > 0) {
    console.log('  Scope (what JERRY checks edits against):');
    for (const glob of diff.scope.added) console.log(`    + ${glob}`);
    for (const glob of diff.scope.removed) console.log(`    - ${glob}`);
  }
  for (const section of diff.sections) {
    console.log(`  ${section.section}:`);
    if (section.before !== undefined || section.after !== undefined) {
      if (section.before !== '') console.log(`    - ${section.before}`);
      if (section.after !== '') console.log(`    + ${section.after}`);
    }
    for (const item of section.added) console.log(`    + ${item}`);
    for (const item of section.removed) console.log(`    - ${item}`);
  }
}

export async function listTasks(options: { all: boolean }): Promise<void> {
  const tasks = z.array(taskWithDecisionSchema).parse(await callCore('GET', '/api/v1/tasks'));
  const shown = options.all ? tasks : tasks.filter((task) => !isTerminal(task.state));
  if (shown.length === 0) {
    console.log(mark('info', tasks.length === 0 ? 'No tasks.' : 'No open tasks (jerry task list --all shows finished and cancelled ones).'));
    return;
  }
  for (const task of shown) {
    console.log(stateMark(task.state, `${task.taskId}  plan v${task.plan.version}  ${STATE_LABELS[task.state].padEnd(26)}  ${task.repoRoot}  ${task.title}`));
  }
  const hidden = tasks.length - shown.length;
  if (hidden > 0) console.log(`(${hidden} finished or cancelled; --all shows them)`);
}

/** The final report of a task: assembled by Core from what it recorded. */
export async function showFinalReport(taskId: string, options: { json: boolean }): Promise<void> {
  const report = finalReportSchema.parse(await callCore('GET', `/api/v1/tasks/${encodeURIComponent(taskId.toUpperCase())}/final-report`));
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  // The report carries text a model wrote (story, descriptions, titles): no line goes out raw.
  const out = (text = ''): void => console.log(printable(text));
  out(mark('report', `${report.taskId}  ${report.title}  — final report${report.status === 'draft' ? ' (DRAFT: the task is not DONE yet)' : ` (DONE ${report.completedAt})`}`));
  out(`Goal: ${report.goal}`);
  if (report.story.length > 0) {
    out(`\n${mark('report', `What changed (the change story of report v${report.storyReportVersion ?? '?'}, as Claude wrote it${report.language === null ? '' : ` in ${LANGUAGE_NAMES[report.language]}`})`)}`);
    for (const line of storyLines(report.story, report.storyCoverage, '  ')) out(line);
    if (report.reviewFixes.length > 0) {
      out('  Review fixes made after this story (from the fix plans you approved):');
      for (const fix of report.reviewFixes) out(`    round ${fix.round}: ${fix.change}  (${fix.files.join(', ')}; answers ${fix.findings.join(', ')})`);
    }
  }
  out(`\n${mark('implementation', 'Changes')}`);
  for (const repository of report.repositories) {
    out(`  ${repository.repository}`);
    for (const change of repository.changes) out(`    ${change.kind.padEnd(9)} ${change.path}  ${change.description}`);
  }
  const diff = report.diffSummary;
  out(`  ${diff.files} file(s): ${diff.added} added, ${diff.modified} modified, ${diff.deleted} deleted, ${diff.renamed} renamed${diff.unreported.length === 0 ? '' : `; not in the report: ${diff.unreported.join(', ')}`}`);
  out(`\n${mark('tests', 'Tests')}`);
  for (const check of report.tests.checks) out(`  ${resultMark(check.result, check.result.padEnd(7))} ${check.kind.padEnd(9)} ${check.command}${check.details === '' ? '' : `  (${check.details})`}`);
  for (const run of report.tests.observedRuns.slice(0, 3)) out(`  seen by JERRY: ${run.result} ${run.command}${run.summary === null ? '' : `  (${run.summary})`}`);
  for (const line of report.tests.claimedVsObserved) out(`  ${flag(line)}`);
  out(`\n${mark('security', 'Security and risks')}`);
  for (const risk of report.security.risks) out(`  ${risk.severity.padEnd(8)} ${risk.risk}${risk.mitigation === '' ? '' : ` → ${risk.mitigation}`}`);
  for (const finding of report.security.openFindings) out(`  ${flag(`open ${finding}`)}`);
  if (report.review !== null) {
    out(`\n${mark('review', `Review: ${report.review.outcome} after ${report.review.rounds} round(s); ${report.review.findings.total} finding(s), ${report.review.findings.fixed} fixed`)}`);
    for (const reviewer of report.review.reviewers) out(`  ${reviewer.role}${reviewer.independent ? '' : `  (not independent: ${reviewer.note})`}`);
    for (const open of report.review.findings.open) out(`  ${flag(`open ${open}`)}`);
  }
  out(`\n${mark('jerry', `Rules: ${report.rules.deviations} deviation(s), ${report.rules.blocked} blocked`)}`);
  for (const deviation of report.rules.planDeviations) out(`  plan deviation: ${deviation}`);
  out(`\n${mark('next', 'Proposed commits (the user commits)')}`);
  for (const subject of report.commitSubjects) out(`  ${subject}`);
  out(`\n${mark('tests', `QA handover: ${report.qa.length} scenario(s)`)}`);
  out(mark('artifact', `Artifact: ${report.artifact.decision === 'created' ? `${report.artifact.title} (${report.artifact.kind}) ${report.artifact.url}` : report.artifact.decision === 'declined' ? 'declined by the user' : `not asked yet${report.artifact.planned === '' ? '' : ` (plan: ${report.artifact.planned})`}; offer it with /jerry:artifact`}`));
  out(`\n${mark('review', 'Coverage')}`);
  out(`  reviewed: ${report.coverage.reviewedFiles.length} file(s)${report.coverage.notReviewed.length === 0 ? '' : `; not reviewed: ${report.coverage.notReviewed.join(', ')}`}`);
  for (const check of report.coverage.checksNotRun) out(`  ${resultMark('NOT_RUN', `not run: ${check}`)}`);
  if (report.limitations.length > 0) {
    out(`\n${mark('warning', 'Limitations')}`);
    for (const limitation of report.limitations) out(`  - ${limitation}`);
  }
  if (report.laterWork.length > 0) {
    out(`\n${mark('info', 'Changed later by other tasks (under their approved plans; not a block)')}`);
    for (const work of report.laterWork) out(`  ${work.taskId}: ${work.files.join(', ')}`);
  }
  out(`\n${mark(report.definitionOfDone.passed ? 'done' : 'fail', `Definition of Done: ${report.definitionOfDone.passed ? 'met' : 'not met'}`)}`);
  for (const item of report.definitionOfDone.items) out(`  - ${item}`);
  for (const condition of report.definitionOfDone.evidence.filter((entry) => entry.blocking)) out(`  ${resultMark(condition.passed ? 'PASS' : 'FAIL', condition.passed ? 'ok  ' : 'FAIL')} ${condition.detail}`);
}

export async function showTask(taskId: string): Promise<void> {
  const id = taskId.toUpperCase();
  const [task, history] = await Promise.all([
    callCore('GET', `/api/v1/tasks/${encodeURIComponent(id)}`).then((body) => taskDetailSchema.parse(body)),
    callCore('GET', `/api/v1/tasks/${encodeURIComponent(id)}/transitions`).then((body) => z.array(workflowTransitionSchema).parse(body)),
  ]);
  console.log(stateMark(task.state, `${task.taskId}  ${STATE_LABELS[task.state]} (${task.state})`));
  printPlan(task);
  const decision = task.planDecision;
  console.log(`  decision: ${decision === null ? mark('waiting', 'none for this plan version') : mark(decision.decision === 'APPROVED' ? 'pass' : 'fail', `${decision.decision} ${decision.approvedAt}${decision.comment === '' ? '' : ` "${decision.comment}"`}`)}`);
  const grade = task.planGrade;
  if (grade !== null) {
    // Informational: the decision stays the user's.
    console.log(`  ${mark('plan', `completeness: ${grade.level} (${grade.score}/100, informational)`)}`);
    for (const check of grade.checks.filter((candidate) => !candidate.passed)) console.log(`    - ${check.weight}: ${check.detail}`);
  }

  console.log(`\n${mark('task', 'History:')}`);
  if (history.length === 0) console.log('  (none recorded; the task predates workflow states)');
  for (const step of history) {
    console.log(`  ${stateMark(step.to, `${step.at}  ${(step.from ?? 'new').padEnd(30)} -> ${step.to.padEnd(30)} ${step.event} by ${step.actor}${step.reason === '' ? '' : `: ${step.reason}`}`)}`);
  }

  console.log(`\n${mark('session', 'Claude Code sessions:')}`);
  if (task.sessions.length === 0) console.log('  (none yet)');
  for (const session of task.sessions) {
    const ended = session.endedAt === null ? 'may still be open' : `ended ${session.endedAt}${session.endReason === null ? '' : ` (${session.endReason})`}`;
    console.log(`  ${session.sessionId}  ${session.firstAt} .. ${session.lastAt}  last: ${session.lastActivity}, ${ended}`);
  }

  if (task.lastReport !== null) {
    const decision = task.reportDecision;
    console.log(`\n${mark('report', `Implementation report (${task.reports.length} version(s); decision on the latest: ${decision === null ? 'none yet' : `${decision.decision}${decision.comment === '' ? '' : ` "${decision.comment}"`}`}):`)}`);
    printReport(task.lastReport);
  }

  printFinalCheck(task);

  if (task.findings !== null) {
    const counts = task.findings;
    const levels = (['P1', 'P2', 'P3', 'P4'] as const).map((level) => `${level} ${counts.bySeverity[level]}`).join(', ');
    console.log(`\n${mark('finding', `Quality findings: ${counts.open} open (${levels}), ${counts.fixed} fixed, ${counts.dismissed} dismissed. Details: jerry findings --task ${task.taskId}`)}`);
  }
  if (task.lastTestRun !== null) {
    const run = task.lastTestRun;
    console.log(mark('tests', `Last tests (run by Claude): ${run.result}  ${run.command}${run.summary === null ? '' : `  (${run.summary})`}  ${run.at}`));
  }

  if (task.analyses.length > 0 || task.agentRuns.length > 0) {
    console.log(`\n${mark('analysis', 'Analysis:')}`);
    for (const analysis of task.analyses) {
      const { report, citations } = analysis;
      const problems = citations.missingFiles.length + citations.outOfRange.length;
      console.log(`  #${analysis.id} ${report.role}  confidence ${report.confidence.level}  ${report.observations.length} observation(s), ${report.risks.length} risk(s), ${report.gaps.length} gap(s)  citations ${citations.checked - problems}/${citations.checked} verified`);
      for (const gap of report.gaps) console.log(`    gap: ${gap}`);
    }
    for (const run of task.agentRuns.filter((candidate) => candidate.status === 'no-report' || candidate.status === 'timed-out')) {
      console.log(`  ${flag(`${run.agentType ?? run.agentId}: ${run.status === 'no-report' ? 'stopped without a report (gap)' : 'no result after 30 minutes (gap)'}`)}`);
    }
  }

  const baseline = task.baseline;
  if (baseline !== null) {
    console.log(`\n${mark('repository', `Git baseline at plan approval (${baseline.at}):`)}`);
    if (baseline.error !== null) console.log(`  not available: ${baseline.error}`);
    else {
      console.log(`  ${baseline.branch ?? 'detached HEAD'} @ ${baseline.head?.slice(0, 12) ?? 'no commits'}${baseline.upstream === null ? '' : ` (upstream ${baseline.upstream})`}`);
      console.log(`  your uncommitted files then: ${baseline.userFiles.length === 0 ? 'none' : baseline.userFiles.join(', ')}${baseline.truncated ? ' (list truncated)' : ''}`);
    }
  }
  // The other repositories of a multi-repository plan.
  for (const other of task.baselines ?? []) {
    console.log(`\n${mark('repository', `Git baseline of ${other.repoRoot} (${other.at}):`)}`);
    if (other.error !== null) console.log(`  not available: ${other.error}`);
    else {
      console.log(`  ${other.branch ?? 'detached HEAD'} @ ${other.head?.slice(0, 12) ?? 'no commits'}`);
      console.log(`  your uncommitted files then: ${other.userFiles.length === 0 ? 'none' : other.userFiles.join(', ')}${other.truncated ? ' (list truncated)' : ''}`);
    }
  }

  const [checkpoint] = task.checkpoints;
  if (checkpoint !== undefined) {
    console.log(`\n${mark('next', `Last checkpoint (${checkpoint.at}, written by Claude${task.checkpoints.length > 1 ? `; ${task.checkpoints.length - 1} earlier` : ''}):`)}`);
    console.log(`  ${checkpoint.summary}`);
    checkpoint.nextSteps.forEach((step, index) => console.log(`  ${index + 1}. ${step}`));
  }
}

const CONTROL_VERBS = { 'task.paused': 'pause', 'task.resumed': 'resume', 'task.cancelled': 'cancel' } as const;

/**
 * Pause, resume and cancel are user decisions: they need an interactive terminal (agents' shell
 * tools have none). Cancelling, which cannot be undone, is confirmed as the decision confirmation
 * setting says: the typed task ID, or a y/N question.
 */
export async function controlTask(taskId: string, event: keyof typeof CONTROL_VERBS, reason: string): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(`"jerry task ${CONTROL_VERBS[event]}" requires an interactive terminal (PowerShell or the VS Code terminal). In Git Bash/mintty run it via "winpty".`);
  }
  const task = await fetchTask(taskId);
  if (event === 'task.cancelled') {
    console.log(stateMark(task.state, `${task.taskId}  ${STATE_LABELS[task.state]}  ${task.title}`));
    console.log('\nCancelling cannot be undone.');
    if (!(await confirmDecision({ question: `Cancel ${task.taskId}?`, typedPrompt: `Type ${task.taskId} to cancel it`, matches: (typed) => typed.trim() === task.taskId }))) return;
  }
  const updated = taskSchema.parse(await callCore('POST', `/api/v1/tasks/${encodeURIComponent(task.taskId)}/transitions`, { event, reason }));
  console.log(stateMark(updated.state, `${updated.taskId}: ${STATE_LABELS[task.state]} -> ${STATE_LABELS[updated.state]}`));
}

async function fetchTask(taskId: string): Promise<z.infer<typeof taskWithDecisionSchema>> {
  const tasks = z.array(taskWithDecisionSchema).parse(await callCore('GET', '/api/v1/tasks'));
  const task = tasks.find((candidate) => candidate.taskId === taskId.toUpperCase());
  if (task === undefined) throw new Error(`Unknown task ${taskId}`);
  return task;
}

/**
 * Approving a plan and accepting an implementation are deliberate user gestures: they require an
 * interactive terminal and the confirmation Settings ask for (the typed task ID, or y/N). Claude
 * Code's shell tools have no TTY, so an agent cannot complete this command (and the hard rules block
 * it before it starts).
 */
export async function decide(options: { taskId: string; stage: 'PLAN' | 'IMPLEMENTATION' | 'REVIEW_FIX'; version: number; decision: ApprovalRecord['decision']; comment: string; review?: boolean }): Promise<void> {
  const accepting = options.stage === 'IMPLEMENTATION' && options.decision === 'APPROVED';
  if (options.review !== undefined && !accepting) throw new Error('--review and --no-review apply only to accepting an implementation (--stage implementation).');
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Approvals require an interactive terminal (PowerShell or the VS Code terminal). In Git Bash/mintty run it via "winpty".');
  }

  const task = taskDetailSchema.parse(await callCore('GET', `/api/v1/tasks/${encodeURIComponent(options.taskId.toUpperCase())}`));
  let label: string;
  if (options.stage === 'REVIEW_FIX') {
    // The fix plan of a review round; its round number is the version.
    const review = reviewStateSchema.parse(await callCore('GET', `/api/v1/tasks/${encodeURIComponent(task.taskId)}/review`));
    const round = review.rounds.find((candidate) => candidate.round === options.version);
    if (round?.fixPlan == null) throw new Error(`${task.taskId} has no fix plan in review round ${options.version}. See "jerry review show ${task.taskId}".`);
    printReview(review);
    label = `the fix plan of review round ${round.round}`;
  } else if (options.stage === 'PLAN') {
    if (task.plan.version !== options.version) {
      throw new Error(`${task.taskId} plan is at version ${task.plan.version}, not ${options.version}. Review the current version before deciding.`);
    }
    printPlan(task);
    label = `plan v${task.plan.version}`;
  } else {
    const report = task.lastReport;
    if (report === null) throw new Error(`${task.taskId} has no implementation report yet.`);
    if (report.version !== options.version) {
      throw new Error(`${task.taskId} implementation report is at version ${report.version}, not ${options.version}. Review the current version before deciding.`);
    }
    printReport(report);
    label = `implementation report v${report.version}`;
    const definitionOfDone = task.plan.document?.definitionOfDone ?? [];
    if (options.decision === 'APPROVED' && definitionOfDone.length > 0) {
      console.log(`\n${mark('done', "By accepting you confirm the plan's Definition of Done:")}`);
      definitionOfDone.forEach((item) => console.log(`  - ${item}`));
    }
  }

  const verb = options.decision === 'APPROVED' ? (options.stage === 'IMPLEMENTATION' ? 'accept' : 'approve') : options.stage === 'IMPLEMENTATION' ? 'request changes to' : 'reject';
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  let review = options.review;
  try {
    // Accepting offers independent review: required mode decides for you, optional mode asks.
    if (accepting) {
      if (task.effectiveReviewMode === 'required') {
        if (review === false) throw new Error(`Independent review is required for ${task.repoRoot} (review mode "required"), so ${task.taskId} cannot be accepted without it. Change it with "jerry settings set review.mode" first, or accept with review.`);
        console.log(`\n${mark('review', 'Review mode is "required" here: the accepted implementation goes to independent code review.')}`);
        review = true;
      } else if (review === undefined) {
        const answer = (await prompt.question('\nSend it to independent code review by three JERRY reviewers first? [y/N] ')).trim().toLowerCase();
        review = answer === 'y' || answer === 'yes';
      }
    }
    const what = `${verb} ${label}${accepting ? (review === true ? ' with independent review' : ' without review') : ''}`;
    const io = { decisionConfirmation: currentDecisionConfirmation, ask: (question: string) => prompt.question(`\n${question}`) };
    if (!(await confirmDecision({ question: `${what[0]!.toUpperCase()}${what.slice(1)} of ${task.taskId}?`, typedPrompt: `Type ${task.taskId} to ${what}`, matches: (typed) => typed.trim() === task.taskId }, io))) return;
  } finally {
    prompt.close();
  }

  const record = approvalRecordSchema.parse(
    await callCore('POST', `/api/v1/tasks/${encodeURIComponent(task.taskId)}/approvals`, {
      stage: options.stage,
      version: options.version,
      decision: options.decision,
      comment: options.comment,
      ...(accepting && review !== undefined ? { review } : {}),
    }),
  );
  console.log(mark(record.decision === 'APPROVED' ? 'pass' : 'fail', `${record.decision}: ${record.taskId} ${label} (${record.contentHash}) as ${record.approvalId}`));
  if (accepting && record.review !== false) {
    console.log(mark('review', `${task.taskId} goes to independent code review: three JERRY reviewers check every changed file. "jerry review show ${task.taskId}" follows it; "jerry review skip ${task.taskId}" waives it.`));
  } else if (accepting) {
    // Without review the final checks ran with the acceptance.
    printFinalCheck(taskDetailSchema.parse(await callCore('GET', `/api/v1/tasks/${encodeURIComponent(task.taskId)}`)));
  }
}

/** The independent review of a task. */
function printReview(review: ReviewState): void {
  console.log(mark('review', `${review.taskId}  review ${review.outcome ?? 'in progress'}  (${review.state}, ${review.rounds.length}/${review.maxRounds} round(s))`));
  for (const round of review.rounds) {
    const roundEmoji = round.skippedAt !== null ? 'skipped' : round.completedAt === null ? 'waiting' : 'review';
    console.log(`\n${mark(roundEmoji, `Round ${round.round} (${round.startedAt}${round.completedAt === null ? ', open' : `, closed ${round.completedAt}`})${round.skippedAt === null ? '' : ` waived by the user: ${round.skipReason}`}`)}`);
    for (const submission of round.submissions) {
      console.log(`  ${mark('agent', `${submission.role.padEnd(28)} ${submission.findings} finding(s), ${submission.filesReviewed.length} file(s) read`)}${submission.independent ? '' : `  ${flag(`not independent: ${submission.independenceNote}`)}`}`);
    }
    // The reviewers this round expects (sized to the change).
    const missing = (round.reviewers ?? REVIEWER_ROLES).filter((role) => !round.submissions.some((submission) => submission.role === role));
    if (round.completedAt !== null && missing.length > 0) console.log(`  ${flag(`no report from ${missing.join(', ')}`)}`);
    if (round.uncovered.length > 0) console.log(`  ${flag(`changed files no reviewer covered: ${round.uncovered.join(', ')}`)}`);
    if (round.fixPlan !== null) {
      console.log(`  ${mark('plan', `fix plan (${round.fixPlanHash}): ${round.fixPlan.summary}`)}`);
      for (const item of round.fixPlan.items) console.log(`    - ${item.findings.join(', ')}: ${item.change} [${item.files.join(', ')}]`);
      for (const entry of round.fixPlan.notFixed) console.log(`    not fixed ${entry.finding}: ${entry.reason}`);
    }
    if (round.fixesSummary !== null) console.log(`  ${mark('implementation', `fixes: ${round.fixesSummary}`)}`);
  }
  if (review.openFindings.length > 0) {
    console.log(`\n${mark('finding', 'Open review findings:')}`);
    for (const finding of review.openFindings) console.log(`  ${severityMark(finding.severity, `${finding.findingId} ${finding.severity} ${finding.file}:${finding.lineStart} ${finding.title}`)}`);
  }
}

export async function showReview(taskId: string): Promise<void> {
  printReview(reviewStateSchema.parse(await callCore('GET', `/api/v1/tasks/${encodeURIComponent(taskId.toUpperCase())}/review`)));
}

/** Waiving the review is the user's decision: an interactive terminal, a reason, and the confirmation Settings ask for. */
export async function skipReview(taskId: string, options: { reason?: string }): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Waiving a review requires an interactive terminal (PowerShell or the VS Code terminal). In Git Bash/mintty run it via "winpty".');
  }
  const id = taskId.toUpperCase();
  await showReview(id);
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const reason = options.reason?.trim() || (await prompt.question('\nWhy waive the review? ')).trim();
    if (reason === '') throw new Error('A reason is required; nothing changed.');
    const io = { decisionConfirmation: currentDecisionConfirmation, ask: (question: string) => prompt.question(question) };
    if (!(await confirmDecision({ question: `Waive the review of ${id}?`, typedPrompt: `Type ${id} to waive its review`, matches: (typed) => typed.trim() === id }, io))) return;
    await callCore('POST', `/api/v1/tasks/${encodeURIComponent(id)}/review/skip`, { reason });
    printFinalCheck(taskDetailSchema.parse(await callCore('GET', `/api/v1/tasks/${encodeURIComponent(id)}`)));
  } finally {
    prompt.close();
  }
}

/** Core's final checks: DONE, or what keeps the task from it. */
function printFinalCheck(task: TaskDetail): void {
  if (task.finalCheck !== null) printCheck(task.taskId, task.finalCheck);
}

function printCheck(taskId: string, check: CompletionCheck): void {
  console.log(
    `\n${
      check.waiver !== null
        ? mark('done', `${taskId} is DONE by your waiver; JERRY's final checks did NOT pass. Your reason: ${check.waiver.reason}`)
        : check.passed
          ? mark('done', `JERRY final checks passed: ${taskId} is DONE.`)
          : mark(
              'fail',
              `JERRY final checks did not pass: ${taskId} stays in final checks. Request changes, cancel the task, re-run the checks later with "jerry task recheck ${taskId}", or complete it anyway with a reason: "jerry task complete ${taskId}".`,
            )
    }`,
  );
  for (const condition of check.conditions) {
    const label = condition.passed ? 'ok  ' : condition.blocking ? 'FAIL' : 'note';
    console.log(`  ${resultMark(condition.passed ? 'PASS' : condition.blocking ? 'FAIL' : 'WARN', label)} ${condition.detail}`);
  }
  for (const work of check.laterWork) console.log(`  ${mark('info', `changed later by ${work.taskId}: ${work.files.join(', ')}`)}`);
}

/**
 * Re-running the final checks is the user's decision: an interactive terminal and a y/N answer.
 * Core runs the same checks as at acceptance and sets DONE itself when they pass.
 */
export async function recheckTask(taskId: string): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('"jerry task recheck" requires an interactive terminal (PowerShell or the VS Code terminal). In Git Bash/mintty run it via "winpty".');
  }
  const id = taskId.toUpperCase();
  const task = taskDetailSchema.parse(await callCore('GET', `/api/v1/tasks/${encodeURIComponent(id)}`));
  console.log(stateMark(task.state, `${task.taskId}  ${STATE_LABELS[task.state]}  ${task.title}`));
  if (task.state !== 'FINAL_REPORT') {
    process.exitCode = 1;
    console.error(mark('fail', `${task.taskId} is ${STATE_LABELS[task.state]} (${task.state}); final checks can be re-run only while a task waits in final checks.`));
    return;
  }
  if (task.finalCheck !== null) {
    const blocking = task.finalCheck.conditions.filter((condition) => condition.blocking && !condition.passed);
    for (const condition of blocking) console.log(`  ${resultMark('FAIL', 'FAIL')} ${condition.detail}`);
  }
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  let answer: string;
  try {
    answer = (await prompt.question(`\nRe-run the final checks of ${task.taskId} now? DONE follows if they pass. [y/N] `)).trim().toLowerCase();
  } finally {
    prompt.close();
  }
  if (answer !== 'y' && answer !== 'yes') {
    console.log(mark('info', 'Nothing was changed.'));
    return;
  }
  const result = finalChecksRerunSchema.parse(await callCore('POST', `/api/v1/tasks/${encodeURIComponent(task.taskId)}/final-checks`, {}));
  printCheck(task.taskId, result.check);
  if (!result.check.passed) process.exitCode = 1;
}

/**
 * Completing a task despite failed final checks is the user's decision: an interactive terminal, the
 * blockers shown, a reason, and the typed task ID (DONE cannot be undone). Core runs the checks once
 * more and refuses when they changed or a blocker cannot be waived.
 */
export async function completeTask(taskId: string, options: { reason?: string }): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('"jerry task complete" requires an interactive terminal (PowerShell or the VS Code terminal). In Git Bash/mintty run it via "winpty".');
  }
  const id = taskId.toUpperCase();
  const task = taskDetailSchema.parse(await callCore('GET', `/api/v1/tasks/${encodeURIComponent(id)}`));
  console.log(stateMark(task.state, `${task.taskId}  ${STATE_LABELS[task.state]}  ${task.title}`));
  if (task.state !== 'FINAL_REPORT' || task.finalCheck === null) {
    process.exitCode = 1;
    console.error(mark('fail', `${task.taskId} is ${STATE_LABELS[task.state]} (${task.state}); only a task waiting in final checks can be completed despite them.`));
    return;
  }
  const waivable: ReadonlySet<string> = new Set(WAIVABLE_FINAL_CHECK_CONDITIONS);
  const blocking = task.finalCheck.conditions.filter((condition) => condition.blocking && !condition.passed);
  console.log('\nJERRY\'s final checks did not pass:');
  for (const condition of blocking) console.log(`  ${resultMark('FAIL', 'FAIL')} ${condition.detail}${waivable.has(condition.id) ? '' : '  (cannot be waived)'}`);
  const fixed = blocking.filter((condition) => !waivable.has(condition.id));
  if (fixed.length > 0) {
    process.exitCode = 1;
    console.error(mark('fail', 'These blockers are about your own decisions on this plan or report and cannot be waived. Request changes, re-run the checks, or cancel the task.'));
    return;
  }
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const reason = options.reason?.trim() || (await prompt.question('\nWhy is it fine to complete the task anyway? ')).trim();
    if (reason === '') throw new Error('A reason is required; nothing changed.');
    const typed = (await prompt.question(`DONE cannot be undone. Type ${id} to complete it despite the failed final checks: `)).trim().toUpperCase();
    if (typed !== id) {
      console.log(mark('info', 'Nothing was changed.'));
      return;
    }
    const result = finalChecksRerunSchema.parse(
      await callCore('POST', `/api/v1/tasks/${encodeURIComponent(id)}/final-checks/waive`, { reason, seen: blocking.map((condition) => condition.id) }),
    );
    printCheck(id, result.check);
  } finally {
    prompt.close();
  }
}

const LANGUAGE_NAMES: Readonly<Record<QaLanguage, string>> = { pl: 'Polish', en: 'English' };

/** Who notices a change, in the CLI's own words (the story itself stays in the user's language). */
const AUDIENCE_WORDS: Readonly<Record<StoryAudience, string>> = {
  'end-user': 'end users',
  admin: 'administrators',
  'api-client': 'API clients',
  developer: 'developers',
  nobody: 'nobody (no visible effect)',
};

/**
 * The change story as a terminal shows it: per point the title, before → after, who notices it and
 * the files it rests on; then what JERRY found when it held the story against the recorded changes
 * (files no point explains, and "nobody notices" points whose files carry open findings).
 */
function storyLines(story: readonly StoryPoint[], coverage: StoryCoverage | null | undefined, indent: string): string[] {
  const lines: string[] = [];
  story.forEach((point, index) => {
    const who = point.audienceNote === undefined || point.audienceNote === '' ? '' : ` (${point.audienceNote})`;
    lines.push(`${indent}${index + 1}. ${point.title}`);
    lines.push(`${indent}   before:  ${point.before}`);
    lines.push(`${indent}   → after: ${point.after}`);
    lines.push(`${indent}   who notices: ${AUDIENCE_WORDS[point.audience]}${who}`);
    lines.push(`${indent}   files: ${point.paths.join(', ')}`);
  });
  if (coverage == null) return lines;
  if (coverage.unexplained.length > 0) lines.push(`${indent}${flag(`changed files no point of the story explains: ${coverage.unexplained.join(', ')}`)}`);
  for (const point of coverage.cleanUpWithFindings) {
    lines.push(`${indent}${flag(`"${point.title}" says nobody notices it, but its files have open findings: ${point.findings.join('; ')}`)}`);
  }
  return lines;
}

/** The report as the user reviews it in a terminal: the change story first, then claims next to what JERRY recorded. */
function printReport(report: ImplementationReportRecord): void {
  const { document, evidence } = report;
  // The report is text a model wrote (story, summary, descriptions, titles): no line goes out raw.
  const out = (text: string): void => console.log(printable(text));
  out(`  report:  v${report.version} for plan v${report.planVersion}  ${report.contentHash}  (${report.createdAt})`);
  if (document.story !== undefined) {
    out(`  what changed (the change story, as Claude wrote it${document.qaLanguage === undefined ? '' : ` in ${LANGUAGE_NAMES[document.qaLanguage]}`}):`);
    for (const line of storyLines(document.story, evidence.storyCoverage, '    ')) out(line);
  }
  out(`  summary: ${document.summary}`);
  out(`  changes: ${document.changes.length} file(s)`);
  for (const change of document.changes) out(`    ${change.kind.padEnd(8)} ${change.repository === '' ? '' : `${change.repository}: `}${change.path}  ${change.description}`);
  out('  checks:');
  for (const check of document.checks) out(`    ${resultMark(check.result, check.result.padEnd(7))} ${check.kind.padEnd(9)} ${check.command}${check.details === '' ? '' : `  (${check.details})`}`);
  if (document.planDeviations.length > 0) {
    out('  differences from the plan:');
    for (const deviation of document.planDeviations) out(`    - ${deviation.description} (${deviation.reason})`);
  }
  if (document.risks.length > 0) {
    out('  risks:');
    for (const risk of document.risks) out(`    - [${risk.severity}] ${risk.risk}${risk.mitigation === '' ? '' : ` → ${risk.mitigation}`}`);
  }
  out(`  QA scenarios: ${document.qaScenarios.map((scenario) => `${scenario.id} ${scenario.title}`).join('; ')}`);
  out(`  commit subjects: ${document.commitSubjects.join(' | ')}`);
  out(`  ${mark('jerry', `JERRY recorded since the plan approval (${evidence.since}): ${evidence.deviationCount} deviation(s), ${evidence.blockedCount} blocked, ${evidence.observedEdits.length} file(s) edited`)}`);
  if (evidence.unreportedEdits.length > 0) out(`  ${flag(`edited but not in the report: ${evidence.unreportedEdits.join(', ')}`)}`);
  if (evidence.failedOrNotRunChecks > 0) out(`  ${flag(`${evidence.failedOrNotRunChecks} check(s) failed or did not run`)}`);
  const quality = evidence.quality;
  if (quality !== undefined) {
    out(`  ${mark('finding', `quality at the report: ${quality.openFindings} open finding(s)${quality.lastTestRun === null ? ', no test run seen' : `, last tests seen: ${quality.lastTestRun.result} ${quality.lastTestRun.command}`}`)}`);
    for (const line of quality.serious) out(`  ${flag(`open finding ${line}`)}`);
    for (const line of quality.claimedVsObserved) out(`  ${flag(line)}`);
    if (quality.unplannedFiles.length > 0) out(`  ${flag(`changed but named by no plan step: ${quality.unplannedFiles.join(', ')}`)}`);
  }
}

function printPlan(task: Task): void {
  console.log(`  state:   ${stateMark(task.state, STATE_LABELS[task.state])}`);
  console.log(`  title:   ${task.title}`);
  console.log(`  repo:    ${task.repoRoot}`);
  if (task.goal !== undefined) console.log(`  goal:    ${task.goal}`);
  // An intake has no real plan yet; its scope is only the area to analyse.
  const intake = task.goal !== undefined && task.plan.version === 1 && task.plan.document === undefined;
  console.log(intake ? '  plan:    none yet (analysis first)' : `  plan:    v${task.plan.version}  ${task.plan.contentHash}`);
  console.log(`  ${intake ? 'focus:  ' : 'scope:  '} ${task.plan.scope.join(', ')}`);
  // A plan across several repositories of a workspace: each other one with its own scope.
  for (const repository of task.plan.repositories ?? []) {
    console.log(`  also:    ${repository.repoRoot}`);
    console.log(`           scope: ${repository.scope.join(', ')}${repository.exclude.length === 0 ? '' : `; not: ${repository.exclude.join(', ')}`}`);
  }
  if (task.plan.document?.analysis !== undefined) {
    const { reports, gaps } = task.plan.document.analysis;
    console.log(`  based on analysis report(s): ${reports.length === 0 ? 'none' : reports.map((id) => `#${id}`).join(', ')}${gaps.length === 0 ? '' : `; gaps: ${gaps.join('; ')}`}`);
  }
}
