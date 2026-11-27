import type { ColumnType, Generated } from 'kysely';

/**
 * Tables of the JERRY database. Timestamps are ISO-8601 strings; JSON values are text.
 * Only tables that features use exist; further tables arrive with the features that need them.
 */

export interface RepositoriesTable {
  repo_id: string;
  /** Canonical working tree root as found on disk (original case). */
  root_path: string;
  /** Set by the former exclusion command; kept for history, monitoring follows the projects table. */
  excluded_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TasksTable {
  task_id: string;
  title: string;
  repo_id: string;
  current_plan_version: number;
  /** Workflow state; changed only through validated transitions. */
  state: string;
  /** What a task taken in before its plan should achieve; null otherwise. */
  goal: string | null;
  /** The analysts suggested at intake ({ roles, reasons } as JSON); null when not sized. */
  analysts_json: ColumnType<string | null, string | null | undefined, string | null>;
  /** The user's Artifact switch ({ wanted, kind, at } as JSON); null when never set. */
  artifact_request_json: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: string;
  updated_at: string;
}

/** Every change of a task's state, in order; the history the dashboard and resume rely on. */
export interface WorkflowTransitionsTable {
  id: Generated<number>;
  task_id: string;
  /** Null for the transition that created the task. */
  from_state: string | null;
  to_state: string;
  event: string;
  actor: string;
  reason: string;
  at: string;
  created_at: string;
}

/** Every plan version is kept; approvals bind to (task_id, version, content_hash). */
export interface PlansTable {
  task_id: string;
  version: number;
  content_hash: string;
  scope_json: string;
  /** Full plan document (JSON) when Claude submitted one; null for scope-only plans. */
  document_json: string | null;
  created_at: string;
}

export interface ApprovalsTable {
  approval_id: string;
  task_id: string;
  stage: string;
  version: number;
  content_hash: string;
  decision: string;
  approved_by: string;
  approved_at: string;
  comment: string;
  created_at: string;
  /** Accepting an implementation: 1 when the user sent it to review, 0 when not; null otherwise and for older acceptances. */
  review: ColumnType<number | null, number | null | undefined, number | null>;
}

export interface SessionsTable {
  session_id: string;
  cwd: string;
  source: string | null;
  first_seen_at: string;
  last_seen_at: string;
  /** Set by SessionEnd; cleared when the same session starts again. */
  ended_at: string | null;
  end_reason: string | null;
  /** CLAUDE_CODE_ENTRYPOINT at registration (cli, claude-vscode, …); null when unknown (0021). */
  entrypoint: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: string;
  updated_at: string;
}

/** Which Claude Code session worked on which task. */
export interface SessionTasksTable {
  session_id: string;
  task_id: string;
  first_at: string;
  last_at: string;
  /** plan.submitted, plan.revised, edit or checkpoint. */
  last_activity: string;
  created_at: string;
  updated_at: string;
}

/** Implementation reports; every version is kept, acceptance binds to version and hash. */
export interface ImplementationReportsTable {
  task_id: string;
  version: number;
  plan_version: number;
  content_hash: string;
  document_json: string;
  /** What JERRY recorded itself between plan approval and report (deviations, observed edits). */
  evidence_json: string;
  submitted_by: string;
  session_id: string | null;
  created_at: string;
}

/** Read-only Git baselines of a task's repository (plan.approved, report, checkpoint). */
export interface GitSnapshotsTable {
  id: Generated<number>;
  task_id: string;
  repo_root: string;
  kind: string;
  head: string | null;
  branch: string | null;
  upstream: string | null;
  remote_url: string | null;
  staged_json: string;
  unstaged_json: string;
  untracked_json: string;
  truncated: number;
  /** Repo-relative path → content hash: the user's dirty files (plan.approved) or files changed since it. */
  fingerprints_json: string;
  /** Why Git could not be read, when it could not. */
  error: string | null;
  created_at: string;
}

/** A subagent run, from SubagentStart (and SubagentStop when it ended). */
export interface AgentRunsTable {
  agent_id: string;
  agent_type: string | null;
  session_id: string | null;
  started_at: string;
  stopped_at: string | null;
  created_at: string;
  updated_at: string;
}

/** An analyst's evidence-backed report and Core's citation check. */
export interface AnalysisReportsTable {
  id: Generated<number>;
  task_id: string;
  role: string;
  agent_id: string | null;
  session_id: string | null;
  report_json: string;
  citations_json: string;
  created_at: string;
}

/** The latest project profile of a repository and its freshness fingerprints. */
export interface ProjectProfilesTable {
  repo_id: string;
  profile_json: string;
  fingerprints_json: string;
  scanned_at: string;
  created_at: string;
  updated_at: string;
}

/** One file of a project's map (0032): the extractor's facts with the stamp and hash that decide a re-read. */
export interface ProjectMapFilesTable {
  id: Generated<number>;
  /** Git working tree root as found on disk. */
  repo_root: string;
  /** Repo-relative, forward slashes. */
  path: string;
  /** size:mtimeMs. */
  stamp: string;
  sha256: string;
  extractor: string;
  extractor_version: string;
  /** The extractor's facts (JSON): structure only, never code or values. */
  facts_json: string;
}

/** How the latest map scan of a project went (0032); its files are in project_map_files. */
export interface ProjectMapsTable {
  repo_root: string;
  /** MAP_FORMAT of the scan; an older one is rescanned. */
  format: number;
  /** Null until a scan finished (a first scan that failed records only its error). */
  scanned_at: string | null;
  duration_ms: number | null;
  complete: Generated<number>;
  truncated: Generated<number>;
  extractors_json: Generated<string>;
  files: Generated<number>;
  /** Files the scan read again; the others came from the previous scan's records. */
  files_read: Generated<number>;
  unreadable_json: Generated<string>;
  /** Folder stamps of the walk (JSON object), for the cheap staleness check; '{}' without. */
  directory_stamps_json: Generated<string>;
  /** The budgets that stopped the scan, in words (JSON array); '[]' when it was complete. */
  limits_json: Generated<string>;
  /** Why the last scan failed; the previous map stays. */
  error: string | null;
}

/**
 * A business flow on the project map (0033): Claude's account of how something works, verified
 * against the map at submit. One repository (repo_root) or one workspace (workspace_id) per row.
 */
export interface ProjectFlowsTable {
  /** Shown as FLW-<id>. */
  id: Generated<number>;
  repo_root: string | null;
  workspace_id: number | null;
  title: string;
  summary: string;
  /** pl or en. */
  language: string;
  actors_json: string;
  /** Format 1: the ordered steps; format 2: the flowchart's blocks (JSON array). */
  steps_json: string;
  /** 1 = a list of steps (stored before flowcharts, read as a chain); 2 = a flowchart. */
  format: Generated<number>;
  /** The flowchart's arrows (JSON array); '[]' for format 1. */
  arrows_json: Generated<string>;
  not_covered_json: Generated<string>;
  /** Every node id of every step or block (JSON array). */
  node_ids_json: Generated<string>;
  /** repoRoot -> { repo-relative path -> sha256 } of the cited files at submit (JSON). */
  cited_hashes_json: Generated<string>;
  /** Repository key -> repository root at submit (JSON). */
  repo_keys_json: Generated<string>;
  /** sha256:<hex> of the canonical submission; accepting binds to it. */
  content_hash: string;
  /** The registry role that wrote it (jerry-flow-analyst), or main-session. */
  author_role: string;
  author_agent_id: string | null;
  author_session_id: string | null;
  author_agent_type: string | null;
  author_independent: Generated<number>;
  author_note: Generated<string>;
  created_at: string;
  /** Set only by the user. */
  accepted_at: string | null;
  accepted_hash: string | null;
  /** cli or dashboard. */
  accepted_channel: string | null;
}

/** Runs of Core's final checks; DONE follows only a passing one. */
export interface TaskCompletionChecksTable {
  id: Generated<number>;
  task_id: string;
  report_version: number | null;
  /** 1 when every blocking condition passed. */
  passed: number;
  conditions_json: string;
  definition_of_done_json: string;
  created_at: string;
  /** The user's waiver of this failed check (0030); null without one. */
  waived_at: string | null;
  waiver_reason: string | null;
  waiver_channel: string | null;
  /** JSON array of { id, detail }: the blocking conditions waived. */
  waived_conditions_json: string | null;
}

/** Claude's progress notes on a task, for the next session. */
export interface TaskCheckpointsTable {
  id: Generated<number>;
  task_id: string;
  session_id: string | null;
  summary: string;
  next_steps_json: string;
  created_at: string;
}

export interface SettingsTable {
  key: string;
  value_json: string;
  created_at: string;
  updated_at: string;
}

/** Sensitive JERRY operations: approvals, plan revisions, exclusions, imports, restores. */
export interface AuditLogTable {
  id: Generated<number>;
  at: string;
  actor: string;
  action: string;
  subject: string | null;
  details_json: string;
  created_at: string;
}

/** Events from Claude Code hooks and JERRY Core. Retention removes old rows. */
export interface HookEventsTable {
  event_id: string;
  schema_version: number;
  source: string;
  event_type: string;
  occurred_at: string;
  received_at: string;
  session_id: string | null;
  agent_id: string | null;
  agent_type: string | null;
  cwd: string | null;
  tool_name: string | null;
  tool_use_id: string | null;
  task_id: string | null;
  repo_root: string | null;
  verdict: string | null;
  rule_id: string | null;
  payload_json: string;
  redaction_json: string;
  /** 1 when the event reached Core through the spool (Core was down when it happened). */
  spooled: number;
  created_at: string;
}

/** Quality findings; identity is repo, task, file, rule and fingerprint. */
export interface FindingsTable {
  id: Generated<number>;
  task_id: string | null;
  repo_root: string;
  file: string;
  rule_id: string;
  rule_version: string;
  fingerprint: string;
  source: string;
  category: string;
  severity: string;
  confidence: number;
  line_start: number;
  line_end: number;
  title: string;
  evidence: string;
  why: string;
  fix: string;
  /** The reviewer's plain-language card as JSON (0031); null without one. Rule cards are never stored. */
  card_json: ColumnType<string | null, string | null | undefined, string | null>;
  plan_related: Generated<number>;
  status: string;
  status_reason: Generated<string>;
  session_id: string | null;
  agent_id: string | null;
  /** When Claude was last told about it; feedback goes out once per finding. */
  fed_back_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
}

/** Every status change of a finding, by the user or Core. */
export interface FindingEventsTable {
  id: Generated<number>;
  finding_id: number;
  from_status: string | null;
  to_status: string;
  actor: string;
  reason: string;
  at: string;
}

/** One run of the quality checks over a batch of changed files. */
export interface QualityBatchesTable {
  id: Generated<number>;
  task_id: string | null;
  repo_root: string;
  session_id: string | null;
  files_json: string;
  started_at: string;
  duration_ms: number;
  new_count: number;
  fixed_count: number;
  error: string | null;
}

/** A test command Claude ran and its result. */
export interface TestRunsTable {
  id: Generated<number>;
  task_id: string | null;
  repo_root: string;
  session_id: string | null;
  agent_id: string | null;
  event_id: string;
  command: string;
  /** PASS, FAIL or INTERRUPTED. */
  result: string;
  exit_code: number | null;
  summary: string | null;
  at: string;
}

/** An implementer's part of a plan. */
export interface ImplementerAssignmentsTable {
  id: Generated<number>;
  task_id: string;
  label: string;
  steps_json: string;
  files_json: string;
  agent_id: string | null;
  session_id: string | null;
  created_at: string;
  released_at: string | null;
}

/** One independent review round of a task. */
export interface ReviewRoundsTable {
  id: Generated<number>;
  task_id: string;
  round: number;
  started_at: string;
  changed_files_json: string;
  completed_at: string | null;
  completed_by: string | null;
  passed_at: string | null;
  skipped_at: string | null;
  skip_reason: string | null;
  fix_plan_json: string | null;
  fix_plan_hash: string | null;
  fixes_approved_at: string | null;
  fixes_reported_at: string | null;
  fixes_summary: string | null;
  /** The reviewers this round expects (JSON array); null for older rounds (all three). */
  reviewers_json: ColumnType<string | null, string | null | undefined, string | null>;
}

/** A reviewer's submission for a round; one per role and round (a resubmission replaces it). */
export interface ReviewSubmissionsTable {
  id: Generated<number>;
  task_id: string;
  round: number;
  role: string;
  agent_id: string | null;
  session_id: string | null;
  files_reviewed_json: string;
  summary: string;
  gaps_json: string;
  finding_count: number;
  independent: number;
  independence_note: string;
  created_at: string;
}

/** Which reviewer reported a finding in which round (findings are shared across reviewers). */
export interface ReviewFindingSourcesTable {
  finding_id: number;
  task_id: string;
  round: number;
  role: string;
}

/** An eval run with its full per-case results. */
export interface EvalRunsTable {
  id: Generated<number>;
  started_at: string;
  finished_at: string;
  jerry_version: string;
  fingerprint_json: string;
  label: string;
  results_json: string;
  created_at: string;
}

/** Baseline history; the latest row is the current baseline. Only the user sets one. */
export interface EvalBaselinesTable {
  id: Generated<number>;
  run_id: number;
  note: string;
  set_at: string;
}

/** A human's verdict on a rubric grader's result, for calibration. */
export interface EvalLabelsTable {
  id: Generated<number>;
  run_id: number;
  case_id: string;
  attempt: number;
  rubric_id: string;
  human_passed: number;
  grader_passed: number;
  score: number | null;
  labeled_at: string;
}

/** The user's choice about an Artifact for a task. */
export interface ArtifactDecisionsTable {
  id: Generated<number>;
  task_id: string;
  decision: string;
  kind: string | null;
  title: string | null;
  url: string | null;
  reason: Generated<string>;
  session_id: string | null;
  created_at: string;
}

/** A repository the user added to JERRY; only these are monitored. */
export interface ProjectsTable {
  /** Git working tree root as found on disk (original case). */
  repo_root: string;
  added_at: string;
  /** Who added it: the CLI user, the dashboard, or the migration that introduced projects. */
  added_by: string;
  note: string | null;
  /** The project's own review mode ('optional' or 'required'); null follows the global setting. */
  review_mode: ColumnType<string | null, string | null | undefined, string | null>;
}

/**
 * Claude Code's OpenTelemetry metrics of project sessions, summed per minute. token_type is input,
 * output, cacheRead, cacheCreation, or 'cost' (tokens 0); '' stands for an unknown text value.
 */
export interface UsageTokensTable {
  /** Start of the minute, ISO 8601 (UTC). */
  bucket_minute: string;
  session_id: string;
  repo_root: string;
  model: string;
  token_type: string;
  query_source: string;
  tokens: number;
  cost_usd: number;
  entrypoint: string;
  updated_at: string;
}

/** Plan limits as the status line read them: account-wide, no session or path. */
export interface UsageLimitsTable {
  id: Generated<number>;
  at: string;
  five_hour_pct: number | null;
  five_hour_resets_at: string | null;
  seven_day_pct: number | null;
  seven_day_resets_at: string | null;
  entrypoint: string | null;
}

/** The status line's snapshot of a project session; the latest per session and minute. Amounts are the session's totals so far. */
export interface UsageSnapshotsTable {
  bucket_minute: string;
  at: string;
  session_id: string;
  repo_root: string;
  model: string | null;
  cost_usd: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  context_used_pct: number | null;
  entrypoint: string | null;
  version: string | null;
}

/** A Claude Code skill JERRY installed into CLAUDE_CONFIG_DIR/skills/<name>; no row means JERRY did not install it. */
export interface SkillsTable {
  name: string;
  /** From SKILL.md, as installed. */
  description: string;
  /** github, zip or folder. */
  source_kind: string;
  /** The GitHub URL, or the path of the zip file or folder, as the user gave it. */
  source: string;
  /** GitHub: the branch, tag or commit the URL named (null: the default branch). */
  ref: string | null;
  /** GitHub: the commit SHA the files came from. */
  commit_sha: string | null;
  /** sha256 over the sorted file paths and their hashes. */
  content_hash: string;
  /** [{ path, size, sha256 }]. */
  files_json: string;
  /** The scan of the installed version (findings with level, rule, file, line, excerpt). */
  scan_json: string;
  enabled: number;
  /** The workflow states the user assigned the skill to, as a JSON array; JERRY starts it only there. */
  states_json: Generated<string>;
  /** The kinds of change JERRY starts the skill for (JSON array); '[]': every change. */
  classifications_json: Generated<string>;
  /** 1 when SKILL.md carries JERRY's "user-invocable: false" (Claude uses it only when JERRY says so). */
  jerry_triggered: Generated<number>;
  installed_at: string;
  updated_at: string;
}

/** A named group of repositories (the user's workspace); a grouping only. */
export interface WorkspacesTable {
  id: Generated<number>;
  name: string;
  /** The name compared case-insensitively (unique). */
  name_key: string;
  created_at: string;
  /** cli or dashboard. */
  created_by: string;
}

/** Another repository of a multi-repository plan version, with its own scope. */
export interface PlanRepositoriesTable {
  task_id: string;
  version: number;
  repo_id: string;
  /** Git working tree root as found on disk. */
  root_path: string;
  scope_json: string;
  exclude_json: string;
  created_at: string;
}

/** A repository in a workspace; a repository belongs to at most one. */
export interface WorkspaceReposTable {
  workspace_id: number;
  /** Git working tree root as found on disk. */
  repo_root: string;
  /** The root compared like JERRY compares paths (unique). */
  repo_key: string;
  added_at: string;
}

/** History of a skill: installed, updated, enabled, disabled, removed, states-set. */
export interface SkillEventsTable {
  id: Generated<number>;
  name: string;
  action: string;
  /** cli or dashboard. */
  channel: string;
  details_json: string;
  at: string;
}

/** Characters JERRY put into Claude's context per minute, session and kind (sessionStart, warnings, mcp). */
export interface UsageJerryShareTable {
  bucket_minute: string;
  session_id: string;
  repo_root: string;
  kind: string;
  chars: number;
  count: number;
}

export interface JerrySchema {
  workspaces: WorkspacesTable;
  workspace_repos: WorkspaceReposTable;
  plan_repositories: PlanRepositoriesTable;
  skills: SkillsTable;
  skill_events: SkillEventsTable;
  usage_tokens: UsageTokensTable;
  usage_limits: UsageLimitsTable;
  usage_snapshots: UsageSnapshotsTable;
  usage_jerry_share: UsageJerryShareTable;
  projects: ProjectsTable;
  hook_events: HookEventsTable;
  repositories: RepositoriesTable;
  tasks: TasksTable;
  workflow_transitions: WorkflowTransitionsTable;
  plans: PlansTable;
  approvals: ApprovalsTable;
  sessions: SessionsTable;
  session_tasks: SessionTasksTable;
  task_checkpoints: TaskCheckpointsTable;
  implementation_reports: ImplementationReportsTable;
  task_completion_checks: TaskCompletionChecksTable;
  git_snapshots: GitSnapshotsTable;
  project_profiles: ProjectProfilesTable;
  project_map_files: ProjectMapFilesTable;
  project_maps: ProjectMapsTable;
  project_flows: ProjectFlowsTable;
  agent_runs: AgentRunsTable;
  analysis_reports: AnalysisReportsTable;
  findings: FindingsTable;
  finding_events: FindingEventsTable;
  quality_batches: QualityBatchesTable;
  test_runs: TestRunsTable;
  implementer_assignments: ImplementerAssignmentsTable;
  review_rounds: ReviewRoundsTable;
  review_submissions: ReviewSubmissionsTable;
  review_finding_sources: ReviewFindingSourcesTable;
  eval_runs: EvalRunsTable;
  eval_baselines: EvalBaselinesTable;
  eval_labels: EvalLabelsTable;
  artifact_decisions: ArtifactDecisionsTable;
  settings: SettingsTable;
  audit_log: AuditLogTable;
}
