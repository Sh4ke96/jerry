import { FLOW_ACTOR_KINDS, FLOW_BLOCK_ID_PATTERN, FLOW_BLOCK_KINDS, FLOW_FRESHNESS, FLOW_ID_PATTERN, type FlowActor, type FlowActorKind, type FlowArrow, type FlowBlock, type FlowBlockKind, type FlowEvidence, type FlowList, type FlowRecord, type FlowSummary } from '@jerry/contracts';

/**
 * Business flows as the dashboard uses them: Core's answers read defensively (an older or newer Core
 * may send less or more), with nothing taken on trust. A flow is Claude's account: its text is kept
 * as text and never turned into markup or links; only its id, checked against Core's pattern, goes
 * into an address.
 */

type Raw = Record<string, unknown>;
type Freshness = FlowSummary['freshness'];

const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const nullableStr = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const strings = (value: unknown): string[] => list(value).filter((item): item is string => typeof item === 'string' && item !== '');
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
const present = <T>(value: T | null): value is T => value !== null;

const CONTENT_HASH = /^sha256:[0-9a-f]{64}$/;

/** A flow id Core could have issued, or null. */
export function flowId(value: unknown): string | null {
  return typeof value === 'string' && FLOW_ID_PATTERN.test(value) ? value : null;
}

function readActor(value: unknown): FlowActor {
  const raw = isObject(value) ? value : {};
  // An unknown kind keeps its place (steps point at actors by index) and is shown as the system.
  const kind = FLOW_ACTOR_KINDS.includes(raw['kind'] as FlowActorKind) ? (raw['kind'] as FlowActorKind) : 'system';
  const name = str(raw['name']).trim();
  return name === '' ? { kind } : { kind, name };
}

function readAccepted(value: unknown): FlowSummary['accepted'] {
  if (!isObject(value)) return null;
  const at = str(value['at']);
  return at === '' ? null : { at, contentHash: str(value['contentHash']), channel: str(value['channel']) };
}

/** Anything Core does not call fresh or checking is shown as possibly out of date: never fresher than it is. */
function readFreshness(value: unknown): Freshness {
  return FLOW_FRESHNESS.includes(value as Freshness) ? (value as Freshness) : 'stale';
}

function readLanguage(value: unknown): FlowSummary['language'] {
  return value === 'pl' ? 'pl' : 'en';
}

/**
 * A flow in a list. `independent` is who wrote it when Core says so (a jerry-flow-analyst that edited
 * nothing, or the main session); null when the list entry does not carry its author.
 */
export type FlowListEntry = FlowSummary & { independent: boolean | null };

/** The flows of the map's scope, as the map view holds them; an older Core does not serve them. */
export interface FlowsState {
  status: 'loading' | 'ready' | 'unavailable' | 'error';
  flows: FlowListEntry[];
  mapStale: boolean;
  error: string | null;
}

function readSummary(value: unknown): FlowListEntry | null {
  if (!isObject(value)) return null;
  const id = flowId(value['id']);
  if (id === null) return null;
  const author = value['author'];
  return {
    independent: isObject(author) && typeof author['independent'] === 'boolean' ? author['independent'] : null,
    id,
    title: str(value['title']).trim() || id,
    language: readLanguage(value['language']),
    actors: list(value['actors']).map(readActor),
    accepted: readAccepted(value['accepted']),
    freshness: readFreshness(value['freshness']),
    staleReasons: strings(value['staleReasons']),
    createdAt: str(value['createdAt']),
    // The number of blocks; a very old answer sent the steps themselves.
    steps: Array.isArray(value['steps']) ? value['steps'].length : count(value['steps']),
    ...(typeof value['arrows'] === 'number' ? { arrows: count(value['arrows']) } : {}),
    ...(value['format'] === 1 || value['format'] === 2 ? { format: value['format'] } : {}),
    nodeIds: strings(value['nodeIds']),
  };
}

/** GET /api/v1/flows: the scope's flows, newest first as Core sends them. */
export function readFlowList(value: unknown): Omit<FlowList, 'flows'> & { flows: FlowListEntry[] } {
  const raw = isObject(value) ? value : {};
  return { flows: list(raw['flows']).map(readSummary).filter(present), mapStale: raw['mapStale'] === true };
}

function readEvidence(value: unknown): FlowEvidence | null {
  if (!isObject(value)) return null;
  const path = str(value['path']);
  if (path === '') return null;
  return { repoRoot: str(value['repoRoot']), path, line: count(value['line']) };
}

const optionalText = (value: unknown): string | undefined => {
  const text = str(value).trim();
  return text === '' ? undefined : text;
};

/**
 * A block as Core sent it. Its id is kept as sent (arrows point at it), never renumbered; a block
 * without a usable id gets its position's id. An unknown kind is drawn as an action; empty text stays
 * empty rather than dropping the block.
 */
function readBlock(value: unknown, index: number): FlowBlock | null {
  if (!isObject(value)) return null;
  const id = str(value['id']);
  return {
    id: FLOW_BLOCK_ID_PATTERN.test(id) ? id : `B${index + 1}`,
    kind: FLOW_BLOCK_KINDS.includes(value['kind'] as FlowBlockKind) ? (value['kind'] as FlowBlockKind) : 'action',
    text: str(value['text']),
    actor: count(value['actor']),
    nodeIds: strings(value['nodeIds']),
    evidence: list(value['evidence']).map(readEvidence).filter(present),
  };
}

function readArrow(value: unknown): FlowArrow | null {
  if (!isObject(value)) return null;
  const from = str(value['from']);
  const to = str(value['to']);
  if (from === '' || to === '') return null;
  const label = optionalText(value['label']);
  const reason = optionalText(value['reason']);
  return { from, to, ...(label === undefined ? {} : { label }), ...(reason === undefined ? {} : { reason }) };
}

type FlowGraphPart = Pick<FlowRecord, 'blocks' | 'arrows' | 'format'>;

/**
 * An older Core sends a flow as an ordered list of steps (format 1): read as a chain of action blocks,
 * B1 -> B2 -> ..., where a step's jump becomes the reason on the arrow that leads to it.
 */
function readLegacySteps(steps: readonly unknown[]): FlowGraphPart {
  const raw = steps.filter(isObject);
  const blocks: FlowBlock[] = raw.map((step, index) => ({
    id: `B${index + 1}`,
    kind: 'action',
    text: str(step['text']),
    actor: count(step['actor']),
    nodeIds: strings(step['nodeIds']),
    evidence: list(step['evidence']).map(readEvidence).filter(present),
  }));
  const arrows: FlowArrow[] = raw.slice(1).map((step, index) => {
    const reason = isObject(step['jump']) ? optionalText(step['jump']['reason']) : undefined;
    return { from: `B${index + 1}`, to: `B${index + 2}`, ...(reason === undefined ? {} : { reason }) };
  });
  return { blocks, arrows, format: 1 };
}

/** A record's blocks and arrows: the first of two blocks with one id wins, arrows to a block the record does not have are left out. */
function readGraph(value: Raw): FlowGraphPart {
  if (!Array.isArray(value['blocks']) && Array.isArray(value['steps'])) return readLegacySteps(value['steps']);
  const ids = new Set<string>();
  const blocks = list(value['blocks'])
    .map(readBlock)
    .filter(present)
    .filter((block) => {
      if (ids.has(block.id)) return false;
      ids.add(block.id);
      return true;
    });
  const arrows = list(value['arrows'])
    .map(readArrow)
    .filter(present)
    .filter((arrow) => ids.has(arrow.from) && ids.has(arrow.to));
  return { blocks, arrows, format: value['format'] === 1 ? 1 : 2 };
}

function readScope(value: unknown): FlowRecord['scope'] {
  const raw = isObject(value) ? value : {};
  return raw['kind'] === 'workspace' ? { kind: 'workspace', workspace: str(raw['workspace']) } : { kind: 'repository', repo: str(raw['repo']) };
}

/** GET /api/v1/flows/:id: one flow with its blocks and arrows, or null when the answer is no flow at all. */
export function readFlowRecord(value: unknown): FlowRecord | null {
  if (!isObject(value)) return null;
  const summary = readSummary({ ...value, steps: 0 });
  if (summary === null) return null;
  const author = isObject(value['author']) ? value['author'] : {};
  const hash = str(value['contentHash']);
  return {
    id: summary.id,
    scope: readScope(value['scope']),
    title: summary.title,
    summary: str(value['summary']),
    language: summary.language,
    actors: summary.actors,
    ...readGraph(value),
    notCovered: strings(value['notCovered']),
    // No hash it could have issued: nothing the user can accept.
    contentHash: CONTENT_HASH.test(hash) ? hash : '',
    author: { role: str(author['role']), agentId: nullableStr(author['agentId']), sessionId: nullableStr(author['sessionId']), agentType: nullableStr(author['agentType']), independent: author['independent'] === true, note: str(author['note']) },
    createdAt: summary.createdAt,
    accepted: summary.accepted,
    freshness: summary.freshness,
    staleReasons: summary.staleReasons,
  };
}

/** Every map item a flow's blocks point at, each once, in block order. */
export function flowNodeIds(flow: Pick<FlowRecord, 'blocks'>): string[] {
  return [...new Set(flow.blocks.flatMap((block) => block.nodeIds))];
}

/**
 * Whether the user accepted this flow. A list entry carries no hash to compare; for a whole record,
 * an acceptance of other content than the one shown does not count: the user is asked again.
 */
export function isAccepted(flow: Pick<FlowRecord, 'accepted'> & { contentHash?: string }): boolean {
  if (flow.accepted === null) return false;
  return flow.contentHash === undefined || flow.accepted.contentHash === flow.contentHash;
}
