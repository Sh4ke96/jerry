import path from 'node:path';
import readline from 'node:readline/promises';
import { findingBlocksReview, findingEventSchema, findingRecommendation, findingSchema, SEVERITY_WORDS, type Finding, type FindingRecommendation } from '@jerry/contracts';
import { readCoreRuntimeInfoForUser, requestCore, resolveJerryHome } from '@jerry/platform';
import { z } from 'zod';
import { mark, severityMark } from './emoji.js';
import { printable } from './printable.js';

/**
 * `jerry findings`: quality findings in a terminal. Listing and showing are read-only;
 * changing a status is the user's decision, so it needs an interactive terminal (an agent's shell
 * is not one) and a reason.
 */

async function callCore(method: 'GET' | 'POST', apiPath: string, body?: unknown): Promise<unknown> {
  const info = readCoreRuntimeInfoForUser(resolveJerryHome());
  return requestCore(info, { method, path: apiPath, timeoutMs: 5000, ...(body === undefined ? {} : { body }) });
}

const SEVERITY_ORDER = { P1: 0, P2: 1, P3: 2, P4: 3 } as const;

function line(finding: Finding): string {
  return severityMark(finding.severity, `${finding.findingId.padEnd(8)} ${finding.severity} ${finding.status.padEnd(14)} ${`${finding.file}:${finding.lineStart}`.padEnd(40)} ${finding.title} [${finding.ruleId}]`);
}

export async function listFindings(options: { task?: string; repo?: string; all: boolean }): Promise<void> {
  const params = new URLSearchParams();
  if (options.task !== undefined) params.set('taskId', options.task.toUpperCase());
  if (options.repo !== undefined) params.set('repoPath', path.resolve(options.repo));
  if (!options.all) params.set('status', 'OPEN,ACCEPTED');
  const findings = z.array(findingSchema).parse(await callCore('GET', `/api/v1/findings?${params.toString()}`));
  if (findings.length === 0) {
    console.log(mark('pass', options.all ? 'No findings.' : 'No open findings (--all shows fixed and dismissed ones too).'));
    return;
  }
  for (const finding of [...findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.file.localeCompare(b.file) || a.lineStart - b.lineStart)) {
    // Titles, paths and rule names come from reviewers and repositories: never raw to the terminal.
    console.log(printable(line(finding)));
  }
}

/** JERRY's recommendation in words; computed from the severity and the source, never written by a model. */
const RECOMMENDATION_WORDS: Readonly<Record<FindingRecommendation, string>> = {
  'fix-now': 'fix now',
  'fix-before-review-passes': 'fix before the review can pass',
  'can-wait': 'can wait',
};

/** Who estimated the effort: the reviewer that wrote the card, or the rule. Never the implementing session. */
function cardAuthor(card: NonNullable<Finding['card']>): string {
  if (card.author === 'rule') return "JERRY's rule";
  if (card.reviewer === undefined) return 'the reviewer';
  return `the reviewer ${card.reviewer.role}${card.reviewer.independent ? '' : ', which was not independent'}`;
}

/** The finding for a person who does not read code: the card, the severity as a word, and what JERRY recommends. */
function decisionLines(finding: Finding): string[] {
  const lines = [`  severity:   ${SEVERITY_WORDS.en[finding.severity]} (${finding.severity})`];
  const card = finding.card;
  if (card !== undefined) {
    lines.push(`  what is wrong:    ${card.plain}`);
    lines.push(`  if left:          ${card.ifLeft}`);
    lines.push(`  what will change: ${card.plainFix}`);
    if (card.effort !== undefined) lines.push(`  effort:           ${card.effort} (an estimate by ${cardAuthor(card)})`);
  }
  // A recommendation is about what to do next, so only a finding that is still open gets one.
  if (finding.status === 'OPEN' || finding.status === 'ACCEPTED') {
    lines.push(`  JERRY recommends: ${RECOMMENDATION_WORDS[findingRecommendation(finding)]} (only you dismiss a finding)`);
    if (findingBlocksReview(finding)) lines.push('  review:           this finding keeps the review from passing while it is open');
  }
  return lines;
}

export async function showFinding(findingId: string): Promise<void> {
  const detail = findingSchema.extend({ history: z.array(findingEventSchema) }).parse(await callCore('GET', `/api/v1/findings/${encodeURIComponent(findingId.toUpperCase())}`));
  // Every line passes through printable: the card, title, evidence and reasons are text a model wrote.
  const out = (text: string): void => console.log(printable(text));
  out(line(detail));
  for (const text of decisionLines(detail)) out(text);
  out(`  task:       ${detail.taskId ?? 'none'} · ${detail.repoRoot}`);
  out(`  rule:       ${detail.ruleId} ${detail.ruleVersion} (${detail.source}, ${detail.category}, confidence ${detail.confidence})`);
  out(`  evidence:   ${detail.evidence}`);
  out(`  why:        ${detail.whyItMatters}`);
  out(`  fix:        ${detail.suggestedFix}`);
  if (detail.statusReason !== '') out(`  reason:     ${detail.statusReason}`);
  out(`  ${mark('task', 'history:')}`);
  for (const step of detail.history) out(`    ${step.at}  ${(step.from ?? 'new').padEnd(14)} -> ${step.to.padEnd(14)} by ${step.actor}: ${step.reason}`);
}

const DECISIONS = ['OPEN', 'ACCEPTED', 'WONT_FIX', 'FALSE_POSITIVE'] as const;

export async function setFindingStatus(findingId: string, status: string, options: { reason?: string }): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Changing a finding requires an interactive terminal (PowerShell or the VS Code terminal). In Git Bash/mintty run it via "winpty".');
  }
  const decision = status.toUpperCase().replace('-', '_');
  if (!(DECISIONS as readonly string[]).includes(decision)) throw new Error(`Status must be one of ${DECISIONS.join(', ')} (FIXED is set by JERRY when the problem is gone).`);
  await showFinding(findingId);
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const reason = options.reason?.trim() || (await prompt.question(`\nWhy ${decision}? `)).trim();
    if (reason === '') throw new Error('A reason is required; nothing changed.');
    const saved = findingSchema.parse(await callCore('POST', `/api/v1/findings/${encodeURIComponent(findingId.toUpperCase())}/status`, { status: decision, reason }));
    console.log(`\n${mark('pass', `${saved.findingId} is now ${saved.status}.`)}`);
  } finally {
    prompt.close();
  }
}
