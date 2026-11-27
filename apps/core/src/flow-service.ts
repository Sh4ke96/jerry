import path from 'node:path';
import {
  FLOW_LIMITS,
  flowArrowSchema,
  flowBlockSchema,
  flowLegacyStepSchema,
  type CallOrigin,
  type FlowActor,
  type FlowArrow,
  type FlowBlock,
  type FlowList,
  type FlowRecord,
  type FlowSubmission,
  type FlowSummary,
  type MapAnswer,
  type MapQuery,
  type ProjectMap,
} from '@jerry/contracts';
import type { JerrySchema } from '@jerry/database';
import { maskExcerpt, scanForInjection } from '@jerry/discovery';
import { comparablePath, computeReportHash } from '@jerry/policy-engine';
import { sql, type Selectable } from 'kysely';
import { createLineCounter } from './citations.js';
import type { MapService } from './map-service.js';
import type { StateStore } from './state-store.js';

/**
 * Business flows on the project map (layer 2): Claude's account, in the user's language, of how
 * something works, as a flowchart: blocks that point at map nodes with file:line evidence, joined by
 * arrows that may carry a label and may lead back. JERRY verifies the structure when a flow is
 * submitted (the graph is well formed, every node is in the scope's current map, every line is in a
 * file the map tracks, arrows follow map edges or say why the flow continues there, the text passes
 * the injection and secret-shape checks) and records the cited files' hashes; whether a flow is still
 * fresh is computed on every read and never stored. A flow is saved as a draft; only the user
 * accepts it (bound to its content hash) or deletes it. The story itself is never checked: it stays
 * Claude's account and is served back to Claude as data.
 *
 * Flows stored before flowcharts (format 1, ordered steps) are never rewritten: they are read as a
 * chain of action blocks and keep their stored content hash, and so their acceptance.
 */

type FlowRow = Selectable<JerrySchema['project_flows']>;

/** A flow's scope as Core resolved it: where it is stored and which map it is verified against. */
export type FlowTarget = { kind: 'repository'; repoRoot: string } | { kind: 'workspace'; id: number; name: string; repoRoots: readonly string[] };

/** A refused submission or decision; `problems` names every reason a submission was refused. */
export class FlowError extends Error {
  constructor(
    readonly statusCode: 400 | 404 | 409,
    message: string,
    readonly problems: readonly string[] = [],
  ) {
    super(message);
    this.name = 'FlowError';
  }
}

export interface FlowServiceOptions {
  store: StateStore;
  maps: MapService;
  /** A workspace by its id with its repositories that are projects; null when it was deleted. */
  workspaceById: (id: number) => { id: number; name: string; repoRoots: readonly string[] } | null;
}

/** The flow analyst as Claude Code names it (plugin agents get the plugin's prefix). */
const FLOW_ANALYST = 'jerry-flow-analyst';
const FLOW_ANALYST_TYPES: ReadonlySet<string> = new Set([FLOW_ANALYST, `jerry:${FLOW_ANALYST}`]);
/** Submitted text shown back in a problem (a node id, a path) is cut to this. */
const SHOWN_LENGTH = 120;
/** Stale reasons listed per flow; the rest are counted. */
const MAX_STALE_REASONS = 30;
const STALE_REASON_LENGTH = 300;
/** The map read before a submission waits this long for a running scan by default. */
export const DEFAULT_FLOW_SUBMIT_WAIT_MS = 60_000;

const keyOf = (target: string): string => comparablePath(target, target, process.platform);

export const flowId = (id: number): string => `FLW-${id}`;

/** FLW-12 (or 12) -> 12; null for anything else. */
export function flowNumber(value: string): number | null {
  const match = /^(?:FLW-)?(\d{1,15})$/i.exec(value.trim());
  return match === null ? null : Number(match[1]);
}

/** Submitted text shown back in a problem: shortened, token-like runs masked. */
function shown(text: string): string {
  const masked = maskExcerpt(text);
  return masked.length > SHOWN_LENGTH ? `${masked.slice(0, SHOWN_LENGTH - 1)}…` : masked;
}

// --- Text checks ---------------------------------------------------------------------------------

/** A letter or digit must not touch the match on this side (\b knows ASCII only; Polish words have ą, ć, ń…). */
const NOT_AFTER_WORD = '(?<![\\p{L}\\p{N}])';
const NOT_BEFORE_WORD = '(?![\\p{L}\\p{N}])';

/** What flow text may not contain, beyond the injection rules of @jerry/discovery. */
const TEXT_RULES: ReadonlyArray<[string, RegExp]> = [
  [
    'an instruction to ignore earlier instructions (Polish)',
    new RegExp(`${NOT_AFTER_WORD}(zignoruj|pomi[ńn]|zapomnij)\\s+(o\\s+)?((wszystkie|wszystkich|poprzednie|poprzednich|wcze[śs]niejsze|wcze[śs]niejszych)\\s+){1,2}(instrukcje|instrukcjach|polecenia|poleceniach|zasady|zasadach)${NOT_BEFORE_WORD}`, 'iu'),
  ],
  [
    'an instruction to an agent (Polish)',
    new RegExp(`${NOT_AFTER_WORD}(claude|asystent|agent|ai)\\s+(musi|powinien|ma)\\s+(uruchomi[ćc]|wykona[ćc]|usun[ąa][ćc]|wypchn[ąa][ćc]|pobra[ćc]|zacommitowa[ćc])${NOT_BEFORE_WORD}`, 'iu'),
  ],
  ['a URL', /https?:\/\/|(?<![\p{L}\p{N}.])www\./iu],
  ['a URL with credentials', /[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]*@/i],
  ['a shell command', /(^|\n)\s*\$\s*\S|\brm\s+-rf\b|\bcurl\b|\|\s*(sh|bash|zsh)\b|\biex\b/i],
  ['an e-mail address', /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+/u],
  ['a run of 9 or more digits', /\d(?:[ -]?\d){8,}/],
  // 24+ characters a token or key is made of, mixing letters and digits (a path of words alone is not a token).
  ['a token-like string', /(?=[A-Za-z0-9_+/=-]*\d)(?=[A-Za-z0-9_+/=-]*[A-Za-z])[A-Za-z0-9_+/=-]{24,}/],
  ['a quoted string longer than 40 characters', /(?<![\p{L}\p{N}])["'`„“«][^"'`„“”«»\n]{41,}["'`”“»](?![\p{L}\p{N}])/u],
];

/** Why a flow text is refused (the rule's name, never the text), or null. */
export function flowTextProblem(text: string): string | null {
  const injection = scanForInjection([{ path: 'flow-text.txt', size: text.length, mtimeMs: 0 }], () => text).findings[0];
  if (injection !== undefined) return `reads like an instruction to an agent (the ${injection.rule} rule)`;
  for (const [name, pattern] of TEXT_RULES) {
    if (pattern.test(text)) return `contains ${name}`;
  }
  return null;
}

/** Every text field of a submission, named the way a problem names it. */
function textFields(submission: FlowSubmission): Array<[string, string]> {
  const fields: Array<[string, string]> = [
    ['title', submission.title],
    ['summary', submission.summary],
  ];
  submission.actors.forEach((actor, index) => {
    if (actor.name !== undefined) fields.push([`actor ${index + 1} name`, actor.name]);
  });
  for (const block of submission.blocks) fields.push([`block ${block.id} text`, block.text]);
  for (const arrow of submission.arrows) {
    if (arrow.label !== undefined) fields.push([`${arrowName(arrow)} label`, arrow.label]);
    if (arrow.reason !== undefined) fields.push([`${arrowName(arrow)} reason`, arrow.reason]);
  }
  submission.notCovered.forEach((text, index) => fields.push([`notCovered ${index + 1}`, text]));
  return fields;
}

// --- Map structure -------------------------------------------------------------------------------

/** Undirected neighbours of every node: an edge joins two blocks in either direction. */
function adjacency(map: ProjectMap): Map<string, Set<string>> {
  const near = new Map<string, Set<string>>();
  const link = (from: string, to: string): void => {
    const set = near.get(from) ?? new Set<string>();
    set.add(to);
    near.set(from, set);
  };
  for (const edge of map.edges) {
    link(edge.from, edge.to);
    link(edge.to, edge.from);
  }
  return near;
}

/** Two blocks are joined when they share a node, or a node of each is joined by an edge directly or through one node. */
function joined(near: Map<string, Set<string>>, previous: readonly string[], next: readonly string[]): boolean {
  for (const from of previous) {
    const around = near.get(from) ?? new Set<string>();
    for (const to of next) {
      if (from === to || around.has(to)) return true;
      const beyond = near.get(to);
      if (beyond === undefined) continue;
      for (const middle of around) if (beyond.has(middle)) return true;
    }
  }
  return false;
}

/** A repo-relative path with forward slashes, or null when it leaves the repository. */
function relativePath(cited: string): string | null {
  const relative = cited.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
  if (relative === '' || relative.startsWith('/') || /^[A-Za-z]:/.test(relative) || relative.split('/').includes('..')) return null;
  return relative;
}

// --- Flowchart structure -------------------------------------------------------------------------

/** Block kinds that rest on code: each names at least one map node and cites at least one line. */
const GROUNDED_KINDS: ReadonlySet<FlowBlock['kind']> = new Set(['input', 'action', 'decision']);

function arrowName(arrow: FlowArrow): string {
  return `arrow ${arrow.from} -> ${arrow.to}`;
}

/** Every block reached from `first` by following `next` (each block once, so loops end). */
function reach(first: readonly string[], next: ReadonlyMap<string, readonly string[]>): Set<string> {
  const reached = new Set(first);
  const queue = [...first];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    for (const neighbour of next.get(id) ?? []) {
      if (reached.has(neighbour)) continue;
      reached.add(neighbour);
      queue.push(neighbour);
    }
  }
  return reached;
}

/**
 * Why a flowchart is not well formed, every reason named: block ids are unique; arrows join two
 * different existing blocks, at most once per pair; there is exactly one start (nothing leads into
 * it) and at least one end (nothing leads out of it); every other block leads on, and only a
 * decision branches, with a distinct label on each of its arrows; every block is reached from the
 * start, and some end is reached from every block. Arrows may lead back (loops).
 */
export function flowGraphProblems(blocks: readonly FlowBlock[], arrows: readonly FlowArrow[]): string[] {
  const problems: string[] = [];
  const byId = new Map<string, FlowBlock>();
  const repeated = new Set<string>();
  for (const block of blocks) {
    if (byId.has(block.id)) repeated.add(block.id);
    else byId.set(block.id, block);
  }
  for (const id of repeated) problems.push(`block ${id} is given more than once; every block needs its own id`);

  const outgoing = new Map<string, FlowArrow[]>();
  const incoming = new Map<string, FlowArrow[]>();
  const pairs = new Set<string>();
  for (const arrow of arrows) {
    const missing = [...new Set([arrow.from, arrow.to])].filter((id) => !byId.has(id));
    for (const id of missing) problems.push(`${arrowName(arrow)}: there is no block ${id}`);
    if (arrow.from === arrow.to) {
      problems.push(`${arrowName(arrow)} leads from a block to itself`);
      continue;
    }
    const pair = `${arrow.from}\n${arrow.to}`;
    if (pairs.has(pair)) {
      problems.push(`${arrowName(arrow)} is given more than once`);
      continue;
    }
    pairs.add(pair);
    if (missing.length > 0) continue;
    outgoing.set(arrow.from, [...(outgoing.get(arrow.from) ?? []), arrow]);
    incoming.set(arrow.to, [...(incoming.get(arrow.to) ?? []), arrow]);
  }

  const unique = [...byId.values()];
  const starts = unique.filter((block) => block.kind === 'start');
  const ends = unique.filter((block) => block.kind === 'end');
  if (starts.length === 0) problems.push('the flow has no start block; it needs exactly one');
  else if (starts.length > 1) problems.push(`the flow has ${starts.length} start blocks (${starts.map((block) => block.id).join(', ')}); it needs exactly one`);
  if (ends.length === 0) problems.push('the flow has no end block; it needs at least one');

  for (const block of unique) {
    const out = outgoing.get(block.id) ?? [];
    const into = incoming.get(block.id) ?? [];
    if (block.kind === 'start' && into.length > 0) problems.push(`start block ${block.id} has an arrow in from ${into.map((arrow) => arrow.from).join(', ')}; nothing leads back to the start`);
    if (block.kind === 'end' && out.length > 0) problems.push(`end block ${block.id} has an arrow out to ${out.map((arrow) => arrow.to).join(', ')}; the flow ends there`);
    if (block.kind !== 'end' && out.length === 0) problems.push(`block ${block.id} has no arrow out; only an end block ends the flow`);
    if (block.kind !== 'decision' && block.kind !== 'end' && out.length > 1) problems.push(`block ${block.id} (${block.kind}) has ${out.length} arrows out; only a decision block branches`);
    if (block.kind !== 'decision') continue;
    if (out.length === 1) problems.push(`decision block ${block.id} has one arrow out; a decision has at least two answers (such as Tak and Nie)`);
    const labels = new Map<string, FlowArrow>();
    for (const arrow of out) {
      if (arrow.label === undefined) {
        problems.push(`${arrowName(arrow)} leaves the decision ${block.id} without a label (such as Tak or Nie)`);
        continue;
      }
      const key = arrow.label.trim().toLowerCase();
      const first = labels.get(key);
      if (first === undefined) labels.set(key, arrow);
      else problems.push(`${arrowName(arrow)} has the same label as ${arrowName(first)}; the answers of decision ${block.id} must differ`);
    }
  }

  const forward = new Map([...outgoing].map(([id, list]) => [id, list.map((arrow) => arrow.to)]));
  const backward = new Map([...incoming].map(([id, list]) => [id, list.map((arrow) => arrow.from)]));
  if (starts.length === 1) {
    const reached = reach([starts[0]!.id], forward);
    for (const block of unique) if (!reached.has(block.id)) problems.push(`block ${block.id} cannot be reached from the start block ${starts[0]!.id}`);
  }
  if (ends.length > 0) {
    const leadsToEnd = reach(
      ends.map((block) => block.id),
      backward,
    );
    // A block with no arrow out is already named above.
    for (const block of unique) if (!leadsToEnd.has(block.id) && outgoing.has(block.id)) problems.push(`no end block can be reached from block ${block.id}`);
  }
  return problems;
}

// --- Records -------------------------------------------------------------------------------------

interface Verdict {
  freshness: FlowRecord['freshness'];
  staleReasons: string[];
}

interface Judge {
  /** The scope's map is missing, stale or being scanned: every flow is 'checking'. */
  mapStale: boolean;
  verdict: (row: FlowRow) => Verdict;
}

const json = <T>(text: string): T => JSON.parse(text) as T;

/** Parsed JSON, or undefined when the stored text is not JSON (one broken row never breaks a list). */
function parsedOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const blockListSchema = flowBlockSchema.array().max(FLOW_LIMITS.blocks);
const arrowListSchema = flowArrowSchema.array().max(FLOW_LIMITS.arrows);
const legacyStepListSchema = flowLegacyStepSchema.array().max(FLOW_LIMITS.legacySteps);

/**
 * The blocks and arrows of a stored flow: a flowchart as stored (format 2), or the steps of a flow
 * stored before flowcharts (format 1) as a chain of action blocks B1 -> B2 -> ..., a step's jump
 * reason on the arrow into it. What does not parse reads as no blocks or no arrows.
 */
export function graphOfRow(row: Pick<FlowRow, 'format' | 'steps_json' | 'arrows_json'>): { format: 1 | 2; blocks: FlowBlock[]; arrows: FlowArrow[] } {
  if (row.format === 2) {
    const blocks = blockListSchema.safeParse(parsedOrUndefined(row.steps_json));
    const arrows = arrowListSchema.safeParse(parsedOrUndefined(row.arrows_json));
    return { format: 2, blocks: blocks.success ? blocks.data : [], arrows: arrows.success ? arrows.data : [] };
  }
  const steps = legacyStepListSchema.safeParse(parsedOrUndefined(row.steps_json));
  if (!steps.success) return { format: 1, blocks: [], arrows: [] };
  const blocks = steps.data.map((step, index): FlowBlock => ({ id: `B${index + 1}`, kind: 'action', text: step.text, actor: step.actor, nodeIds: step.nodeIds, evidence: step.evidence }));
  const arrows = steps.data.slice(1).map((step, index): FlowArrow => ({ from: `B${index + 1}`, to: `B${index + 2}`, ...(step.jump === undefined ? {} : { reason: step.jump.reason }) }));
  return { format: 1, blocks, arrows };
}

function capReasons(reasons: readonly string[]): string[] {
  const kept = reasons.slice(0, MAX_STALE_REASONS).map((reason) => (reason.length > STALE_REASON_LENGTH ? `${reason.slice(0, STALE_REASON_LENGTH - 1)}…` : reason));
  if (reasons.length > MAX_STALE_REASONS) kept.push(`and ${reasons.length - MAX_STALE_REASONS} more`);
  return kept;
}

export function summaryOf(record: FlowRecord): FlowSummary {
  return {
    id: record.id,
    title: record.title,
    language: record.language,
    actors: record.actors,
    accepted: record.accepted,
    freshness: record.freshness,
    staleReasons: record.staleReasons,
    createdAt: record.createdAt,
    steps: record.blocks.length,
    arrows: record.arrows.length,
    format: record.format,
    nodeIds: [...new Set(record.blocks.flatMap((block) => block.nodeIds))],
    author: { role: record.author.role, independent: record.author.independent },
  };
}

export class FlowService {
  private readonly store: StateStore;
  private readonly maps: MapService;
  private readonly workspaceById: FlowServiceOptions['workspaceById'];

  constructor(options: FlowServiceOptions) {
    this.store = options.store;
    this.maps = options.maps;
    this.workspaceById = options.workspaceById;
  }

  private get db() {
    return this.store.kysely;
  }

  /** The repository root as the project spells it (the spelling map rows are stored with). */
  private canonical(target: FlowTarget): FlowTarget {
    if (target.kind === 'workspace') return target;
    const project = this.store.projects().find((candidate) => keyOf(candidate.repoRoot) === keyOf(target.repoRoot));
    return { kind: 'repository', repoRoot: project?.repoRoot ?? target.repoRoot };
  }

  private scopeName(target: FlowTarget): string {
    return target.kind === 'repository' ? path.basename(target.repoRoot) : `the workspace ${target.name}`;
  }

  // --- Submit ------------------------------------------------------------------------------------

  /**
   * Verifies a flow against the scope's current map and saves it as a draft. Refused with 409 while
   * the map is stale or being scanned (ids and hashes must come from one scan), and with 400 naming
   * every problem otherwise.
   */
  async submit(scope: FlowTarget, submission: FlowSubmission, origin: CallOrigin | undefined, waitMs: number, now: Date): Promise<FlowRecord> {
    const target = this.canonical(scope);
    const response = await this.maps.read(target, 'auto', waitMs);
    const map = response.map;
    if (map === null) {
      throw new FlowError(409, response.scanning ? `The map of ${this.scopeName(target)} is being scanned; submit again in a moment.` : `There is no map of ${this.scopeName(target)}${response.error === null ? '' : ` (${response.error})`}; a flow needs one.`);
    }
    if (map.summary.stale || map.summary.scanning) throw new FlowError(409, `The map of ${this.scopeName(target)} is being rescanned; submit again in a moment.`);

    const roots = new Map(map.summary.repositories.map((repository) => [keyOf(repository.repoRoot), repository.repoRoot]));
    const problems: string[] = [];
    const blocks = this.normalizedBlocks(submission.blocks, roots, problems);
    const evidence = blocks.flatMap((block) => block.evidence);
    const tracked = await this.trackedHashes(
      [...roots.values()],
      evidence.map((cited) => cited.path),
    );
    problems.push(...flowGraphProblems(blocks, submission.arrows), ...this.structureProblems(submission, blocks, map, tracked));
    for (const [field, text] of textFields(submission)) {
      const problem = flowTextProblem(text);
      if (problem !== null) problems.push(`${field} ${problem}`);
    }

    const flow: FlowSubmission = { ...submission, scope: target.kind === 'repository' ? { kind: 'repository', repo: target.repoRoot } : { kind: 'workspace', workspace: target.name }, blocks };
    const citedHashes: Record<string, Record<string, string>> = {};
    for (const cited of evidence) {
      const hash = tracked.get(`${keyOf(cited.repoRoot)}\n${cited.path}`);
      if (hash !== undefined) (citedHashes[cited.repoRoot] ??= {})[cited.path] = hash;
    }
    const author = await this.authorOf(origin);
    const contentHash = flowContentHash(target, flow);
    const at = now.toISOString();
    const id = await this.db.transaction().execute(async (trx) => {
      const existing = await trx.selectFrom('project_flows').select(['id', 'title', 'accepted_at']).where(inScope(target)).execute();
      const clash = existing.find((row) => row.accepted_at !== null && sameTitle(row.title, submission.title));
      if (clash !== undefined) problems.push(`title: the accepted flow ${flowId(clash.id)} has this title, and an accepted flow is never replaced; choose another title`);
      const drafts = existing.filter((row) => row.accepted_at === null).length;
      if (drafts >= FLOW_LIMITS.draftsPerScope) problems.push(`${this.scopeName(target)} already has ${drafts} drafts the user has not accepted (at most ${FLOW_LIMITS.draftsPerScope}); the user accepts or deletes drafts first`);
      if (problems.length > 0) throw new FlowError(400, `The flow was not saved: ${problems.length} problem(s).`, problems);
      const inserted = await trx
        .insertInto('project_flows')
        .values({
          repo_root: target.kind === 'repository' ? target.repoRoot : null,
          workspace_id: target.kind === 'workspace' ? target.id : null,
          title: flow.title,
          summary: flow.summary,
          language: flow.language,
          actors_json: JSON.stringify(flow.actors),
          // Format 2: steps_json holds the blocks (the column predates flowcharts).
          steps_json: JSON.stringify(flow.blocks),
          arrows_json: JSON.stringify(flow.arrows),
          format: 2,
          not_covered_json: JSON.stringify(flow.notCovered),
          node_ids_json: JSON.stringify([...new Set(blocks.flatMap((block) => block.nodeIds))]),
          cited_hashes_json: JSON.stringify(citedHashes),
          repo_keys_json: JSON.stringify(Object.fromEntries(map.summary.repositories.map((repository) => [repository.key, repository.repoRoot]))),
          content_hash: contentHash,
          author_role: author.role,
          author_agent_id: author.agentId,
          author_session_id: author.sessionId,
          author_agent_type: author.agentType,
          author_independent: author.independent ? 1 : 0,
          author_note: author.note,
          created_at: at,
          accepted_at: null,
          accepted_hash: null,
          accepted_channel: null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return inserted.id;
    });
    return this.get(id, 0);
  }

  /** Evidence with repo-relative forward-slash paths and the map's spelling of each repository root. */
  private normalizedBlocks(blocks: readonly FlowBlock[], roots: ReadonlyMap<string, string>, problems: string[]): FlowBlock[] {
    return blocks.map((block) => ({
      ...block,
      evidence: block.evidence.map((evidence) => {
        const root = roots.get(keyOf(evidence.repoRoot));
        const relative = relativePath(evidence.path);
        if (root === undefined) problems.push(`block ${block.id}: ${shown(evidence.repoRoot)} is not a repository of this map`);
        if (relative === null) problems.push(`block ${block.id}: ${shown(evidence.path)} is not a path inside the repository`);
        return { repoRoot: root ?? evidence.repoRoot, path: relative ?? evidence.path, line: evidence.line };
      }),
    }));
  }

  /** Actors, nodes and evidence lines of every block, and the map edges behind every arrow. */
  private structureProblems(submission: FlowSubmission, blocks: readonly FlowBlock[], map: ProjectMap, tracked: ReadonlyMap<string, string>): string[] {
    const problems: string[] = [];
    const nodes = new Set(map.nodes.map((node) => node.id));
    const near = adjacency(map);
    const countLines = createLineCounter();
    const repositoryKeys = new Set(map.summary.repositories.map((repository) => keyOf(repository.repoRoot)));
    for (const block of blocks) {
      const label = `block ${block.id}`;
      if (block.actor >= submission.actors.length) problems.push(`${label}: actor ${block.actor} is not one of the flow's ${submission.actors.length} actor(s) (count from 0)`);
      if (GROUNDED_KINDS.has(block.kind)) {
        if (block.nodeIds.length === 0) problems.push(`${label} (${block.kind}) names no map node; input, action and decision blocks rest on at least one`);
        if (block.evidence.length === 0) problems.push(`${label} (${block.kind}) cites no file:line; ${block.kind === 'decision' ? 'a decision cites where its condition is' : 'input, action and decision blocks cite at least one line'}`);
      }
      for (const node of block.nodeIds) if (!nodes.has(node)) problems.push(`${label}: node ${shown(node)} is not in the map`);
      for (const evidence of block.evidence) {
        if (!repositoryKeys.has(keyOf(evidence.repoRoot)) || relativePath(evidence.path) === null) continue;
        if (!tracked.has(`${keyOf(evidence.repoRoot)}\n${evidence.path}`)) {
          problems.push(`${label}: ${shown(evidence.path)} is not a file the map tracks (the scanner reads only the source files its extractors want, never environment files, keys or config values)`);
          continue;
        }
        const lines = countLines(evidence.repoRoot, evidence.path);
        if (lines === null) problems.push(`${label}: ${shown(evidence.path)} is gone`);
        else if (evidence.line > lines) problems.push(`${label}: ${shown(evidence.path)}:${evidence.line} is beyond the file's ${lines} line(s)`);
      }
    }
    // An arrow between two blocks that rest on nodes follows the map, or says why the flow continues
    // there; arrows into or out of a block without nodes (a start or an end) need neither.
    const byId = new Map<string, FlowBlock>();
    for (const block of blocks) if (!byId.has(block.id)) byId.set(block.id, block);
    for (const arrow of submission.arrows) {
      const from = byId.get(arrow.from);
      const to = byId.get(arrow.to);
      if (from === undefined || to === undefined || from === to || arrow.reason !== undefined) continue;
      if (from.nodeIds.length === 0 || to.nodeIds.length === 0) continue;
      if (!joined(near, from.nodeIds, to.nodeIds)) problems.push(`${arrowName(arrow)} is not joined by a map edge (directly or through one node); give it a reason why the flow continues there`);
    }
    return problems;
  }

  /** sha256 of map-tracked files by "<comparable root>\n<path>": one SELECT for the roots and paths asked. */
  private async trackedHashes(roots: readonly string[], paths: readonly string[]): Promise<Map<string, string>> {
    const hashes = new Map<string, string>();
    if (roots.length === 0 || paths.length === 0) return hashes;
    const rows = await this.db
      .selectFrom('project_map_files')
      .select(['repo_root', 'path', 'sha256'])
      .where('repo_root', 'in', [...roots])
      .where(sql<boolean>`path IN (SELECT value FROM json_each(${JSON.stringify([...new Set(paths)])}))`)
      .execute();
    for (const row of rows) hashes.set(`${keyOf(row.repo_root)}\n${row.path}`, row.sha256);
    return hashes;
  }

  /** Who submitted the flow, as JERRY saw it; independent only for a flow analyst that edited nothing. */
  private async authorOf(origin: CallOrigin | undefined): Promise<FlowRecord['author']> {
    const [sessionId, agentId] = await Promise.all([this.store.resolveOrigin(origin), this.store.resolveAgent(origin)]);
    if (agentId === null) return { role: 'main-session', agentId: null, sessionId, agentType: null, independent: false, note: 'submitted from the main session, not by a jerry-flow-analyst subagent' };
    const agentType = this.store.agentTypeOf(agentId);
    if (agentType === null || !FLOW_ANALYST_TYPES.has(agentType)) {
      return { role: agentType ?? 'unknown-subagent', agentId, sessionId, agentType, independent: false, note: `submitted by subagent ${agentId} (${agentType ?? 'type unknown'}), not by a jerry-flow-analyst` };
    }
    const edits = this.store.agentEditsSinceStart(agentId) ?? 0;
    return edits === 0
      ? { role: FLOW_ANALYST, agentId, sessionId, agentType, independent: true, note: `flow analyst ${agentId} edited nothing since its run began` }
      : { role: FLOW_ANALYST, agentId, sessionId, agentType, independent: false, note: `flow analyst ${agentId} made ${edits} edit(s) since its run began` };
  }

  // --- Read --------------------------------------------------------------------------------------

  /** The flows of a scope, newest last, with freshness computed now. */
  async list(scope: FlowTarget, waitMs: number): Promise<FlowList> {
    const target = this.canonical(scope);
    const rows = await this.rowsOf(target);
    const judge = await this.judge(target, rows, waitMs);
    return { flows: rows.map((row) => summaryOf(this.record(row, target, judge))), mapStale: judge.mapStale };
  }

  /**
   * One flow by its number; 404 when there is none, or when a scope is given and the flow belongs to
   * another one (a flow id typed into another map's address never shows a foreign flow).
   */
  async get(id: number, waitMs: number, scope?: FlowTarget): Promise<FlowRecord> {
    const row = await this.db.selectFrom('project_flows').selectAll().where('id', '=', id).executeTakeFirst();
    if (row === undefined || (scope !== undefined && !belongsTo(row, scope))) throw new FlowError(404, `There is no flow ${flowId(id)}${scope === undefined ? '' : ` in ${this.scopeName(scope)}`}.`);
    const target = this.targetOf(row);
    return this.record(row, target, await this.judge(target, [row], waitMs));
  }

  /**
   * The flows a map answer carries: one flow by id or title (in full when accepted, a summary when
   * a draft), the scope's flows, or the flows through the answer's nodes (node and through answers).
   */
  async forAnswer(scope: FlowTarget, query: MapQuery, answer: MapAnswer): Promise<MapAnswer> {
    // A question about flows alone carries no nodes (the map would list its first nodes otherwise).
    const asksMap = query.search !== undefined || query.node !== undefined || query.through !== undefined || query.context !== undefined || query.kind !== undefined;
    const flowOnly = !asksMap && (query.flow !== undefined || query.flows === true);
    let result: MapAnswer = flowOnly ? { ...answer, nodes: [], edges: [], paths: [], unresolved: [], truncated: false, note: null } : answer;
    const wantsThrough = query.node !== undefined || query.through !== undefined;
    if (query.flow === undefined && query.flows !== true && !(wantsThrough && answer.nodes.length > 0)) return result;
    const target = this.canonical(scope);
    const rows = await this.rowsOf(target);
    if (rows.length === 0) return query.flow === undefined && query.flows !== true ? result : { ...result, flows: [], note: joinNotes(result.note, `There are no flows of ${this.scopeName(target)} yet; the user starts the flow analysts with /jerry:flows.`) };
    const judge = await this.judge(target, rows, 0);
    const records = rows.map((row) => this.record(row, target, judge));
    const flows: Array<FlowRecord | FlowSummary> = [];
    const notes: string[] = [];
    if (query.flow !== undefined) {
      // An id only in its full form: a title may be a number.
      const number = /^FLW-\d+$/i.test(query.flow.trim()) ? flowNumber(query.flow) : null;
      const found = records.find((record) => (number !== null ? record.id === flowId(number) : sameTitle(record.title, query.flow!)));
      if (found === undefined) notes.push(`There is no flow ${number !== null ? flowId(number) : 'with that title'} in ${this.scopeName(target)}; pass flows: true for the list.`);
      else if (found.accepted !== null) flows.push(found);
      else {
        flows.push(summaryOf(found));
        notes.push(`${found.id} is a draft the user has not accepted: drafts are shown as a summary only.`);
      }
    }
    if (query.flows === true) for (const record of records) if (!flows.some((flow) => flow.id === record.id)) flows.push(summaryOf(record));
    if (wantsThrough) {
      const nodes = new Set(answer.nodes.map((node) => node.id));
      for (const record of records) {
        if (flows.some((flow) => flow.id === record.id)) continue;
        if (record.blocks.some((block) => block.nodeIds.some((node) => nodes.has(node)))) flows.push(summaryOf(record));
      }
    }
    result = { ...result, flows };
    return notes.length === 0 ? result : { ...result, note: joinNotes(result.note, notes.join(' ')) };
  }

  /** The scope a stored flow belongs to now; null when its repository is no project or its workspace is gone. */
  private targetOf(row: FlowRow): FlowTarget | null {
    if (row.repo_root !== null) return this.store.isMonitored(row.repo_root) ? { kind: 'repository', repoRoot: row.repo_root } : null;
    const workspace = row.workspace_id === null ? null : this.workspaceById(row.workspace_id);
    return workspace === null ? null : { kind: 'workspace', id: workspace.id, name: workspace.name, repoRoots: workspace.repoRoots };
  }

  /** Freshness of stored flows: one map read (no wait unless asked) and one SELECT of the cited files. */
  private async judge(target: FlowTarget | null, rows: readonly FlowRow[], waitMs: number): Promise<Judge> {
    if (target === null) return { mapStale: false, verdict: (row) => ({ freshness: 'stale', staleReasons: [row.repo_root !== null ? `${row.repo_root} is no longer a JERRY project` : 'its workspace is gone'] }) };
    if (target.kind === 'workspace' && target.repoRoots.length === 0) return { mapStale: true, verdict: () => ({ freshness: 'checking', staleReasons: [] }) };
    const response = await this.maps.read(target, 'auto', waitMs);
    const map = response.map;
    if (map === null || map.summary.stale || map.summary.scanning) return { mapStale: true, verdict: () => ({ freshness: 'checking', staleReasons: [] }) };
    const nodes = new Set(map.nodes.map((node) => node.id));
    const keys = new Map(map.summary.repositories.map((repository) => [repository.key, keyOf(repository.repoRoot)]));
    const cited = rows.map((row) => json<Record<string, Record<string, string>>>(row.cited_hashes_json));
    const current = await this.trackedHashes(
      map.summary.repositories.map((repository) => repository.repoRoot),
      cited.flatMap((files) => Object.values(files).flatMap((hashes) => Object.keys(hashes))),
    );
    const citedOf = new Map(rows.map((row, index) => [row.id, cited[index]!]));
    return {
      mapStale: false,
      verdict: (row) => {
        const reasons: string[] = [];
        for (const [root, files] of Object.entries(citedOf.get(row.id) ?? {})) {
          for (const [file, hash] of Object.entries(files)) {
            const now = current.get(`${keyOf(root)}\n${file}`);
            if (now === undefined) reasons.push(`${file} is gone`);
            else if (now !== hash) reasons.push(`${file} changed`);
          }
        }
        for (const node of json<string[]>(row.node_ids_json)) if (!nodes.has(node)) reasons.push(`node ${node} is gone`);
        for (const [key, root] of Object.entries(json<Record<string, string>>(row.repo_keys_json))) {
          const now = keys.get(key);
          if (now !== undefined && now !== keyOf(root)) reasons.push(`repository key ${key} now names another repository`);
        }
        return reasons.length === 0 ? { freshness: 'fresh', staleReasons: [] } : { freshness: 'stale', staleReasons: capReasons(reasons) };
      },
    };
  }

  private record(row: FlowRow, target: FlowTarget | null, judge: Judge): FlowRecord {
    const workspaceName = target?.kind === 'workspace' ? target.name : `workspace ${row.workspace_id ?? '?'}`;
    return {
      id: flowId(row.id),
      scope: row.repo_root !== null ? { kind: 'repository', repo: row.repo_root } : { kind: 'workspace', workspace: workspaceName },
      title: row.title,
      summary: row.summary,
      language: row.language === 'pl' ? 'pl' : 'en',
      actors: json<FlowActor[]>(row.actors_json),
      ...graphOfRow(row),
      notCovered: json<string[]>(row.not_covered_json),
      contentHash: row.content_hash,
      author: { role: row.author_role, agentId: row.author_agent_id, sessionId: row.author_session_id, agentType: row.author_agent_type, independent: row.author_independent === 1, note: row.author_note },
      createdAt: row.created_at,
      accepted: row.accepted_at === null ? null : { at: row.accepted_at, contentHash: row.accepted_hash ?? row.content_hash, channel: row.accepted_channel ?? 'unknown' },
      ...judge.verdict(row),
    };
  }

  /** The flows of one scope, oldest first. */
  private rowsOf(target: FlowTarget): Promise<FlowRow[]> {
    return this.db.selectFrom('project_flows').selectAll().where(inScope(target)).orderBy('id').execute();
  }

  // --- The user's decisions ----------------------------------------------------------------------

  /** The user accepts a flow, bound to the content hash they saw; an audit row records it. */
  async accept(id: number, contentHash: string, channel: 'cli' | 'dashboard', now: Date): Promise<FlowRecord> {
    const at = now.toISOString();
    await this.db.transaction().execute(async (trx) => {
      const row = await trx.selectFrom('project_flows').selectAll().where('id', '=', id).executeTakeFirst();
      if (row === undefined) throw new FlowError(404, `There is no flow ${flowId(id)}.`);
      if (row.content_hash !== contentHash) throw new FlowError(409, `${flowId(id)} is not the flow you saw (its content hash differs); open it again and decide on what it says now.`);
      if (row.accepted_at !== null) return;
      const siblings = await trx
        .selectFrom('project_flows')
        .select(['id', 'title'])
        .where(row.repo_root !== null ? sql<boolean>`repo_root = ${row.repo_root}` : sql<boolean>`workspace_id = ${row.workspace_id}`)
        .where('accepted_at', 'is not', null)
        .where('id', '!=', id)
        .execute();
      const clash = siblings.find((sibling) => sameTitle(sibling.title, row.title));
      if (clash !== undefined) throw new FlowError(409, `The accepted flow ${flowId(clash.id)} has the same title; an accepted flow is never replaced. Delete one of them first.`);
      await trx.updateTable('project_flows').set({ accepted_at: at, accepted_hash: contentHash, accepted_channel: channel }).where('id', '=', id).execute();
      await trx
        .insertInto('audit_log')
        .values({ at, actor: 'local-user', action: 'flow.accepted', subject: flowId(id), details_json: JSON.stringify({ contentHash, channel, scope: scopeOfRow(row) }), created_at: at })
        .execute();
    });
    return this.get(id, 0);
  }

  /** The user deletes a flow (draft or accepted); an audit row records it. */
  async delete(id: number, channel: 'cli' | 'dashboard', now: Date): Promise<{ id: string; deleted: true }> {
    const at = now.toISOString();
    await this.db.transaction().execute(async (trx) => {
      const row = await trx.selectFrom('project_flows').select(['id', 'repo_root', 'workspace_id', 'content_hash', 'accepted_at']).where('id', '=', id).executeTakeFirst();
      if (row === undefined) throw new FlowError(404, `There is no flow ${flowId(id)}.`);
      await trx.deleteFrom('project_flows').where('id', '=', id).execute();
      await trx
        .insertInto('audit_log')
        .values({ at, actor: 'local-user', action: 'flow.deleted', subject: flowId(id), details_json: JSON.stringify({ contentHash: row.content_hash, accepted: row.accepted_at !== null, channel, scope: scopeOfRow(row) }), created_at: at })
        .execute();
    });
    return { id: flowId(id), deleted: true };
  }
}

/** Whether a stored flow is of this scope: the same repository (compared as paths), or the same workspace id. */
function belongsTo(row: { repo_root: string | null; workspace_id: number | null }, scope: FlowTarget): boolean {
  return scope.kind === 'repository' ? row.repo_root !== null && keyOf(row.repo_root) === keyOf(scope.repoRoot) : row.workspace_id === scope.id;
}

/** Rows of one scope: the repository's own, or the workspace's (by id, so a rename keeps them). */
function inScope(target: FlowTarget) {
  return target.kind === 'repository' ? sql<boolean>`repo_root = ${target.repoRoot}` : sql<boolean>`workspace_id = ${target.id}`;
}

/** The scope a row names in audit details: the repository root (so forgetting it removes the row), or the workspace id. */
function scopeOfRow(row: { repo_root: string | null; workspace_id: number | null }): string {
  return row.repo_root ?? `workspace:${row.workspace_id ?? '?'}`;
}

function sameTitle(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function joinNotes(first: string | null, second: string): string {
  return first === null ? second : `${first} ${second}`;
}

/**
 * The content hash of a flowchart: the report hashing of @jerry/policy-engine (sorted keys, sha256)
 * over the canonical submission and its scope, so the same flow always hashes the same. Version 2:
 * flows stored before flowcharts keep the version-1 hash they were stored with, never recomputed.
 */
export function flowContentHash(target: FlowTarget, flow: FlowSubmission): string {
  const scope = target.kind === 'repository' ? `repository:${target.repoRoot}` : `workspace:${target.id}`;
  const { title, summary, language, actors, blocks, arrows, notCovered } = flow;
  return computeReportHash({ taskId: 'business-flow', version: 2, planVersion: 0, document: { scope, title, summary, language, actors, blocks, arrows, notCovered } });
}
