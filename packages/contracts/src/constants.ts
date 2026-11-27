/**
 * Plain constants, free of any runtime dependency. The hook bridge runs on every guarded tool call
 * and imports only this module from the contracts, so it starts without loading Zod.
 * The Zod schemas in index.ts are built from these same lists, so there is one source of truth.
 */

export const JERRY_VERSION = '0.1.0';

export const EVENT_SCHEMA_VERSION = 1;

export const HOOK_EVENT_TYPES = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'SessionEnd',
] as const;

export const GATE_VERDICTS = ['PASS', 'WARN', 'DENY'] as const;

/**
 * Task workflow states, plus PAUSED and CANCELLED.
 */
export const WORKFLOW_STATES = [
  'DISCOVERY',
  'PARALLEL_ANALYSIS',
  'PLAN_DRAFT',
  'WAIT_PLAN_APPROVAL',
  'IMPLEMENTATION',
  'IMPLEMENTATION_REPORT',
  'WAIT_IMPLEMENTATION_ACCEPTANCE',
  'CODE_REVIEW',
  'REVIEW_REPORT',
  'WAIT_REVIEW_FIX_APPROVAL',
  'FIX_IMPLEMENTATION',
  'REVERIFICATION',
  'FINAL_REPORT',
  'DONE',
  'BLOCKED',
  'PAUSED',
  'CANCELLED',
] as const;

/**
 * The workflow states an added skill can be assigned to: the open states in which Claude works on a
 * task. Terminal, paused and blocked tasks have no next step, so nothing would start a skill there.
 */
export const SKILL_TRIGGER_STATES: ReadonlyArray<(typeof WORKFLOW_STATES)[number]> = WORKFLOW_STATES.filter((state) => state !== 'DONE' && state !== 'CANCELLED' && state !== 'PAUSED' && state !== 'BLOCKED');

/** The kinds of change a plan is classified as; added skills can be assigned to them too. */
export const PLAN_CLASSIFICATIONS = ['ui-ux', 'frontend', 'api-backend', 'database', 'infrastructure', 'security', 'docs', 'tests', 'refactoring', 'tooling'] as const;

/**
 * Whether JERRY starts an added skill for a task: the task is in one of the skill's states, and the
 * skill is for every change (no kinds), or the task has no classification yet (its plan is not
 * written), or the plan shares one of the skill's kinds. One rule for the next action and the gate;
 * kept here, free of dependencies, because the hook bridge bundles the gate.
 */
export function skillApplies(
  skill: { states: readonly (typeof WORKFLOW_STATES)[number][]; classifications?: readonly (typeof PLAN_CLASSIFICATIONS)[number][] | undefined },
  task: { state: (typeof WORKFLOW_STATES)[number]; classification?: readonly (typeof PLAN_CLASSIFICATIONS)[number][] | undefined },
): boolean {
  if (!skill.states.includes(task.state)) return false;
  const kinds = skill.classifications ?? [];
  if (kinds.length === 0) return true;
  const own = task.classification ?? [];
  return own.length === 0 || own.some((kind) => kinds.includes(kind));
}

/** What moves a task between states. */
export const WORKFLOW_EVENTS = [
  'task.started',
  'analysis.started',
  'analysis.completed',
  'plan.submitted',
  'plan.revised',
  'plan.approved',
  'plan.rejected',
  'report.submitted',
  'changes.requested',
  'implementation.accepted',
  'review.reported',
  'review.passed',
  'review.skipped',
  'fixes.proposed',
  'fixes.approved',
  'fixes.rejected',
  'fixes.reported',
  'task.completed',
  // The user completes a task the final checks refused, with a reason (a recorded waiver).
  'final-checks.waived',
  'task.paused',
  'task.resumed',
  'task.cancelled',
] as const;

/**
 * Blocking final-check conditions the user may waive to complete a task anyway: facts about the
 * work (a failed check, a critical risk, edits after the report). Conditions about the user's own
 * decisions (the approved plan and report versions, the review) and any condition not listed here
 * are never waivable.
 */
export const WAIVABLE_FINAL_CHECK_CONDITIONS = ['report.no-failed-checks', 'report.no-critical-risks', 'code.unchanged-since-report'] as const;

/** Who notices a change that a report's change story describes. */
export const STORY_AUDIENCES = ['end-user', 'admin', 'api-client', 'developer', 'nobody'] as const;
export type StoryAudience = (typeof STORY_AUDIENCES)[number];

/** How much work a fix is, as the reviewer or the rule estimates it; never the implementing session. */
export const FIX_EFFORTS = ['small', 'medium', 'large'] as const;
export type FixEffort = (typeof FIX_EFFORTS)[number];

/** Limits of the model-written human text: short enough to read at a glance and to keep reports cheap. */
export const HUMAN_TEXT_LIMITS = {
  storyPoints: 8,
  storyTitle: 120,
  storyBeforeAfter: 200,
  storyAudienceNote: 60,
  storyPaths: 10,
  cardPlain: 160,
  cardIfLeft: 300,
  cardPlainFix: 300,
} as const;

/** Who takes part in a business flow on the project map. */
export const FLOW_ACTOR_KINDS = ['customer', 'admin', 'seller', 'system', 'external'] as const;
export type FlowActorKind = (typeof FLOW_ACTOR_KINDS)[number];

/**
 * The kinds of blocks of a business flow's flowchart: where it starts, what a person enters or sees
 * (input or screen), what happens (action), where it branches (decision), and where it ends.
 */
export const FLOW_BLOCK_KINDS = ['start', 'input', 'action', 'decision', 'end'] as const;
export type FlowBlockKind = (typeof FLOW_BLOCK_KINDS)[number];

/** Limits of a business flow: short enough to read, cheap to write, and small in Claude's context. */
export const FLOW_LIMITS = {
  title: 100,
  summary: 600,
  /** Blocks of a flowchart, start and end included. */
  blocks: 20,
  /** Arrows between blocks, loop-backs included. */
  arrows: 30,
  blockText: 300,
  nodesPerBlock: 6,
  evidencePerBlock: 6,
  /** An arrow's label ("Tak", "Nie", "karta odrzucona"). */
  arrowLabel: 40,
  /** Why an arrow continues where no map edge leads. */
  arrowReason: 200,
  /** Steps of a flow stored before flowcharts (format 1); read only, converted to blocks. */
  legacySteps: 12,
  actors: 6,
  actorName: 60,
  notCovered: 6,
  notCoveredText: 200,
  /** Unaccepted drafts kept per repository or workspace; a new draft beyond it is refused. */
  draftsPerScope: 30,
} as const;

type SeverityCode = 'P1' | 'P2' | 'P3' | 'P4';

/**
 * A finding's severity as a word for people, per language of the human text. Display only: P1–P4
 * stay the stored values and what JERRY's logic and Claude see, and the code is shown next to the
 * word. The words avoid "critical" and "high": that is the scale of report risks, and only those
 * block DONE.
 */
export const SEVERITY_WORDS: Readonly<Record<'pl' | 'en', Readonly<Record<SeverityCode, string>>>> = {
  en: { P1: 'Severe', P2: 'Serious', P3: 'Moderate', P4: 'Minor' },
  pl: { P1: 'Bardzo poważne', P2: 'Poważne', P3: 'Umiarkowane', P4: 'Drobne' },
};

/** What JERRY recommends for a finding. Computed from facts; never written by a reviewer or by Claude. */
export const FINDING_RECOMMENDATIONS = ['fix-now', 'fix-before-review-passes', 'can-wait'] as const;
export type FindingRecommendation = (typeof FINDING_RECOMMENDATIONS)[number];

/**
 * JERRY's recommendation for a finding: P1, P2 and every security finding are fixed now; a P3
 * review finding keeps the review from passing, so it is fixed before that; the rest can wait.
 * There is no "reject": dismissing a finding is the user's decision alone.
 */
export function findingRecommendation(finding: { severity: SeverityCode; source: string; category: string }): FindingRecommendation {
  if (finding.severity === 'P1' || finding.severity === 'P2') return 'fix-now';
  if (finding.source === 'security' || finding.category === 'security') return 'fix-now';
  if (finding.source === 'review' && finding.severity === 'P3') return 'fix-before-review-passes';
  return 'can-wait';
}

/** An open (or accepted) review finding of P1–P3 keeps the review from passing. */
export function findingBlocksReview(finding: { severity: SeverityCode; source: string; status: string }): boolean {
  return finding.source === 'review' && finding.severity !== 'P4' && (finding.status === 'OPEN' || finding.status === 'ACCEPTED');
}

/** Who caused a transition: the user, Claude (through MCP) or JERRY Core itself. */
export const WORKFLOW_ACTORS = ['user', 'claude', 'core'] as const;

export const TASK_ID_PATTERN = /^JRY-\d{4,}$/;
export const CORE_TOKEN_PATTERN = /^[0-9a-f]{64}$/;
