import { z } from 'zod';
import { FLOW_ACTOR_KINDS, FLOW_BLOCK_KINDS, FLOW_LIMITS } from './constants.js';

/**
 * The project map: a structure graph of a repository (or a workspace of repositories), extracted
 * statically and read-only. Structure only: names, repo-relative paths, relations and evidence,
 * never code contents or values. Every node and edge says where it comes from (file:line) and how
 * sure the scanner is; whatever it saw but could not resolve is listed, never dropped.
 *
 * Node ids come from what a thing is, never from line numbers, so they stay stable across scans:
 *   route:<repo key>:<METHOD> <path with {} for every parameter>   route:api:GET /admin/recipes/{}
 *   action:<repo key>:<class>@<method>                              action:api:App\Http\Modules\AdminApi\Recipes\Controller@list
 *   controller | class | model:<repo key>:<fully qualified class>
 *   table:<repo key>:<table name>
 *   page:<repo key>:<url path>                                      page:shop:/zamowienie/{}
 *   module:<repo key>:<repo-relative file>
 *   request:<repo key>:<repo-relative file>#<export>
 *   endpoint:<repo key>:<enum key>
 * The repo key is the repository folder's name, made unique within a workspace.
 */

/** Bumped when the stored or served shape changes; older stored maps are rescanned. */
export const MAP_FORMAT = 1;

export const MAP_NODE_KINDS = ['route', 'action', 'controller', 'class', 'model', 'table', 'page', 'module', 'request', 'endpoint'] as const;
export type MapNodeKind = (typeof MAP_NODE_KINDS)[number];

/**
 * route -handled-by-> action; action -member-of-> controller; action | class -uses-> class | model;
 * model -relation-> model (label: the relation kind and name); model -stored-in-> table;
 * page | module -imports-> module | request; module -calls-> request; request -requests-> endpoint;
 * request | endpoint -calls-api-> route (across repositories of a workspace).
 */
export const MAP_EDGE_KINDS = ['handled-by', 'member-of', 'uses', 'relation', 'stored-in', 'imports', 'calls', 'requests', 'calls-api'] as const;
export type MapEdgeKind = (typeof MAP_EDGE_KINDS)[number];

/** exact: read as written; inferred: derived by a rule (naming convention, prefix stripping); uncertain: a guess the user should check. */
export const MAP_CERTAINTIES = ['exact', 'inferred', 'uncertain'] as const;
export type MapCertainty = (typeof MAP_CERTAINTIES)[number];

/** What the scanner saw but could not turn into a node or an edge. */
export const MAP_UNRESOLVED_KINDS = ['route', 'use', 'relation', 'import', 'request', 'link', 'file', 'other'] as const;

/** Upper bounds that keep a map, and an answer to Claude, readable and cheap. */
export const MAP_LIMITS = {
  idLength: 400,
  nameLength: 200,
  reasonLength: 300,
  attrText: 300,
  attrList: 50,
  /** Unresolved items kept per repository; the count goes on. */
  unresolvedKept: 2000,
  /** What one get_project_map answer may carry. */
  answerNodes: 150,
  answerEdges: 300,
  answerPaths: 20,
  pathDepth: 8,
} as const;

const id = z.string().min(1).max(MAP_LIMITS.idLength);
const attrValue = z.union([z.string().max(MAP_LIMITS.attrText), z.number(), z.boolean(), z.array(z.string().max(MAP_LIMITS.attrText)).max(MAP_LIMITS.attrList)]);

export const mapNodeSchema = z.object({
  id,
  kind: z.enum(MAP_NODE_KINDS),
  /** A short human name: the class without its namespace, "GET /admin/recipes/{id}", the page path. */
  name: z.string().min(1).max(MAP_LIMITS.nameLength),
  /** Absolute root of the repository the node lives in. */
  repo: z.string().min(1),
  /** Repo-relative file with forward slashes, and the 1-based line of the evidence (0 for a node without one line). */
  file: z.string(),
  line: z.number().int().nonnegative(),
  /** Context ids (for example "admin", "seller", "customer", "public", "auth"); a shared class gets every context that reaches it. */
  contexts: z.array(z.string().min(1).max(60)).default([]),
  certainty: z.enum(MAP_CERTAINTIES),
  /** Why it is not exact. */
  reason: z.string().max(MAP_LIMITS.reasonLength).optional(),
  /** Kind-specific facts: method, path, role (service, job, observer...), table, middleware names... Names only, never values. */
  attrs: z.record(z.string(), attrValue).default({}),
});
export type MapNode = z.infer<typeof mapNodeSchema>;

export const mapEdgeSchema = z.object({
  from: id,
  to: id,
  kind: z.enum(MAP_EDGE_KINDS),
  /** Where the edge is written: absolute repository root, repo-relative file, 1-based line. */
  repo: z.string().min(1),
  file: z.string(),
  line: z.number().int().nonnegative(),
  certainty: z.enum(MAP_CERTAINTIES),
  reason: z.string().max(MAP_LIMITS.reasonLength).optional(),
  /** For a relation: "hasMany orders"; for uses: how (new, static, container, injection, dispatch). */
  label: z.string().max(MAP_LIMITS.nameLength).optional(),
});
export type MapEdge = z.infer<typeof mapEdgeSchema>;

export const mapUnresolvedSchema = z.object({
  repo: z.string().min(1),
  file: z.string(),
  line: z.number().int().nonnegative(),
  kind: z.enum(MAP_UNRESOLVED_KINDS),
  /** What was seen, shortened and masked (an identifier or a path pattern, never a value). */
  text: z.string().max(MAP_LIMITS.nameLength),
  reason: z.string().max(MAP_LIMITS.reasonLength),
});
export type MapUnresolved = z.infer<typeof mapUnresolvedSchema>;

export const mapContextSchema = z.object({
  id: z.string().min(1).max(60),
  /** As the project names it (the API module, e.g. "AdminApi"); the dashboard shows its own label for known ids. */
  name: z.string().max(MAP_LIMITS.nameLength),
  /** The URL prefix the context is mounted under, when known ("/admin"). */
  prefix: z.string().max(MAP_LIMITS.nameLength).nullable(),
  routes: z.number().int().nonnegative(),
});
export type MapContext = z.infer<typeof mapContextSchema>;

/** One repository's scan: when, how complete, and what could not be read. */
export const mapRepositoryScanSchema = z.object({
  repoRoot: z.string().min(1),
  /** The short key used in node ids. */
  key: z.string().min(1).max(100),
  scannedAt: z.iso.datetime(),
  /** The extractors that recognised something here ("laravel", "nextjs"); empty: nothing to map. */
  extractors: z.array(z.string()),
  files: z.number().int().nonnegative(),
  /** False when a budget stopped the scan or the walk was truncated. */
  complete: z.boolean(),
  truncated: z.boolean(),
  /** Files that could not be read or were over the size limit (repo-relative, capped). */
  unreadable: z.array(z.string()).default([]),
  /** Files changed since the scan (the map is answered anyway and a rescan starts). */
  stale: z.boolean().default(false),
  /** How long the scan took, for the user to judge. */
  durationMs: z.number().int().nonnegative().nullable().default(null),
});
export type MapRepositoryScan = z.infer<typeof mapRepositoryScanSchema>;

export const mapSummarySchema = z.object({
  format: z.number().int().positive(),
  /** A repository map, or the joined map of a workspace. */
  scope: z.object({ kind: z.enum(['repository', 'workspace']), name: z.string() }),
  repositories: z.array(mapRepositoryScanSchema),
  counts: z.object({ nodes: z.record(z.string(), z.number().int().nonnegative()), edges: z.record(z.string(), z.number().int().nonnegative()) }),
  contexts: z.array(mapContextSchema),
  unresolved: z.number().int().nonnegative(),
  /** Front-end requests that match no API route, and API routes no front-end request reaches (within the scope). */
  unlinked: z.object({ requests: z.number().int().nonnegative(), routes: z.number().int().nonnegative() }),
  complete: z.boolean(),
  stale: z.boolean(),
  /** A scan running right now (the map shown is the previous one). */
  scanning: z.boolean().default(false),
});
export type MapSummary = z.infer<typeof mapSummarySchema>;

/** GET /api/v1/map and /api/v1/workspaces/:name/map: the whole map, for the dashboard. */
export const projectMapSchema = z.object({
  summary: mapSummarySchema,
  nodes: z.array(mapNodeSchema),
  edges: z.array(mapEdgeSchema),
  unresolved: z.array(mapUnresolvedSchema),
  unlinked: z.object({ requests: z.array(id), routes: z.array(id) }),
});
export type ProjectMap = z.infer<typeof projectMapSchema>;

/**
 * The answer of GET /api/v1/map?repo=<path> and GET /api/v1/workspaces/:name/map, and of
 * POST /api/v1/map/scan: the stored map (null before the first scan finished), whether a scan is
 * running, and the last scan's error.
 */
export const mapResponseSchema = z.object({
  map: projectMapSchema.nullable(),
  scanning: z.boolean(),
  error: z.string().max(1000).nullable().default(null),
});
export type MapResponse = z.infer<typeof mapResponseSchema>;

/** POST /api/v1/map/scan (the user's Rescan): one repository or a workspace. */
export const mapScanRequestSchema = z
  .object({ repo: z.string().min(1).optional(), workspace: z.string().min(1).optional() })
  .refine((request) => (request.repo === undefined) !== (request.workspace === undefined), { message: 'give repo or workspace' });

/** GET /api/v1/map/query and the get_project_map tool: one scoped question. */
export const mapQuerySchema = z
  .object({
    /** A path inside a project (default: the caller's project). */
    repo: z.string().min(1).optional(),
    /** A workspace name: the joined map of its repositories. */
    workspace: z.string().min(1).optional(),
    /** Words matched against node names, ids, paths and files. */
    search: z.string().trim().min(1).max(200).optional(),
    /** One node id: the node with its neighbours. */
    node: id.optional(),
    /** A node id or an unambiguous name: every path that runs through it, from pages to tables. */
    through: z.string().trim().min(1).max(MAP_LIMITS.idLength).optional(),
    context: z.string().min(1).max(60).optional(),
    kind: z.enum(MAP_NODE_KINDS).optional(),
    /** One flow by id or title, with its blocks and arrows. */
    flow: z.string().trim().min(1).max(FLOW_LIMITS.title).optional(),
    /** List the scope's flows. */
    flows: z.boolean().optional(),
    depth: z.number().int().min(1).max(MAP_LIMITS.pathDepth).default(2),
    limit: z.number().int().min(1).max(MAP_LIMITS.answerNodes).default(50),
  })
  .refine((query) => query.repo === undefined || query.workspace === undefined, { message: 'give repo or workspace, not both' });
export type MapQuery = z.infer<typeof mapQuerySchema>;

// --- Business flows (layer 2) ------------------------------------------------------------------

/**
 * A business flow: Claude's account, in the user's language, of how something works ("placing an
 * order and paying"), as a flowchart: blocks (start, input, action, decision, end) that point at map
 * nodes with file:line evidence, joined by arrows that may carry a label ("Tak", "Nie") and may lead
 * back (loops). JERRY checks the structure (nodes exist, lines are in map-tracked files, arrows follow
 * map edges or say why they continue elsewhere, the graph is well formed) and records the cited
 * files' hashes; it cannot check that the story is true. Only the user accepts or deletes a flow.
 *
 * Flows stored before flowcharts (format 1, an ordered list of steps) are read as a chain of action
 * blocks; their stored content hash, and so their acceptance, never changes. The graph rules live in
 * Core's checks at submit, never in these schemas, so every stored flow keeps parsing.
 */
const flowText = (max: number) => z.string().trim().min(1).max(max);

export const flowActorSchema = z.object({
  kind: z.enum(FLOW_ACTOR_KINDS),
  /** Who exactly, in the user's terms ("Fakturownia", "kuchnia"). */
  name: z.string().trim().min(1).max(FLOW_LIMITS.actorName).optional(),
});
export type FlowActor = z.infer<typeof flowActorSchema>;

export const flowEvidenceSchema = z.object({
  /** Absolute root of the repository the file is in. */
  repoRoot: z.string().min(1),
  /** Repo-relative, forward slashes. */
  path: z.string().min(1).max(500),
  line: z.number().int().positive(),
});
export type FlowEvidence = z.infer<typeof flowEvidenceSchema>;

/** A block id: B1 ... B99, so problems and arrows read "B4 -> B2". */
export const FLOW_BLOCK_ID_PATTERN = /^B[1-9]\d?$/;

export const flowBlockSchema = z.object({
  id: z.string().regex(FLOW_BLOCK_ID_PATTERN),
  kind: z.enum(FLOW_BLOCK_KINDS),
  /** What happens, in plain words; for a decision, the question ("Czy e-mail jest poprawny?"). */
  text: flowText(FLOW_LIMITS.blockText),
  /** Index into the flow's actors: who acts in this block. */
  actor: z.number().int().nonnegative().max(FLOW_LIMITS.actors - 1),
  /** Map node ids of the flow's scope. Core requires at least one for input, action and decision blocks. */
  nodeIds: z.array(id).max(FLOW_LIMITS.nodesPerBlock),
  /** file:line evidence; for a decision, where its condition is. Core requires at least one for input, action and decision blocks. */
  evidence: z.array(flowEvidenceSchema).max(FLOW_LIMITS.evidencePerBlock),
});
export type FlowBlock = z.infer<typeof flowBlockSchema>;

export const flowArrowSchema = z.object({
  from: z.string().regex(FLOW_BLOCK_ID_PATTERN),
  to: z.string().regex(FLOW_BLOCK_ID_PATTERN),
  /** Shown on the arrow: a decision's answer ("Tak", "Nie") or a short condition. */
  label: flowText(FLOW_LIMITS.arrowLabel).optional(),
  /** Set when no map edge joins the two blocks: why the flow continues there. */
  reason: flowText(FLOW_LIMITS.arrowReason).optional(),
});
export type FlowArrow = z.infer<typeof flowArrowSchema>;

/**
 * A step of a flow stored before flowcharts (format 1). Never submitted any more: Core reads old rows
 * with it and turns them into blocks and arrows.
 */
export const flowLegacyStepSchema = z.object({
  text: z.string(),
  actor: z.number().int().nonnegative(),
  nodeIds: z.array(z.string()),
  evidence: z.array(flowEvidenceSchema),
  /** Why this step continues where no map edge leads from the previous one. */
  jump: z.object({ reason: z.string() }).optional(),
});
export type FlowLegacyStep = z.infer<typeof flowLegacyStepSchema>;

/** The scope a flow belongs to and is verified against: one repository's map, or a workspace's. */
export const flowScopeSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('repository'), repo: z.string().min(1) }), z.object({ kind: z.literal('workspace'), workspace: z.string().min(1) })]);
export type FlowScope = z.infer<typeof flowScopeSchema>;

/** What the flow analyst submits (submit_flow, POST /api/v1/flows): always a flowchart. */
export const flowSubmissionSchema = z.object({
  scope: flowScopeSchema,
  title: flowText(FLOW_LIMITS.title),
  summary: flowText(FLOW_LIMITS.summary),
  language: z.enum(['pl', 'en']),
  actors: z.array(flowActorSchema).min(1).max(FLOW_LIMITS.actors),
  blocks: z.array(flowBlockSchema).min(2).max(FLOW_LIMITS.blocks),
  arrows: z.array(flowArrowSchema).min(1).max(FLOW_LIMITS.arrows),
  /** What the description leaves out (roles, rare paths): required, may be empty only when nothing is left out. */
  notCovered: z.array(flowText(FLOW_LIMITS.notCoveredText)).max(FLOW_LIMITS.notCovered),
});
export type FlowSubmission = z.infer<typeof flowSubmissionSchema>;

export const FLOW_ID_PATTERN = /^FLW-\d+$/;
export const flowIdSchema = z.string().regex(FLOW_ID_PATTERN);

/** fresh: every cited file and node is as it was; stale: something cited changed; checking: the map itself is being rescanned. */
export const FLOW_FRESHNESS = ['fresh', 'stale', 'checking'] as const;

/** How a flow was stored: 1 = an ordered list of steps (before flowcharts, read as a chain), 2 = a flowchart. */
export const FLOW_FORMATS = [1, 2] as const;

export const flowRecordSchema = flowSubmissionSchema.extend({
  /** Permissive on purpose: a converted format-1 flow may have no start or end, or no blocks at all. */
  blocks: z.array(flowBlockSchema).max(FLOW_LIMITS.blocks),
  arrows: z.array(flowArrowSchema).max(FLOW_LIMITS.arrows),
  format: z.union([z.literal(1), z.literal(2)]),
  id: flowIdSchema,
  contentHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  /** Who wrote it, as JERRY saw it: the session, the subagent and its type; independent = a jerry-flow-analyst that edited nothing. */
  author: z.object({ role: z.string(), agentId: z.string().nullable(), sessionId: z.string().nullable(), agentType: z.string().nullable(), independent: z.boolean(), note: z.string() }),
  createdAt: z.iso.datetime(),
  /** Only the user sets it, bound to the content hash they saw. Null: a draft. */
  accepted: z.object({ at: z.iso.datetime(), contentHash: z.string(), channel: z.string() }).nullable(),
  /** Computed when read, never stored. */
  freshness: z.enum(FLOW_FRESHNESS),
  /** Why it is stale: "app/Models/Order.php changed", "node model:api:App\\Models\\Cart is gone". */
  staleReasons: z.array(z.string().max(300)).default([]),
});
export type FlowRecord = z.infer<typeof flowRecordSchema>;

/** A flow in a list (and in map answers): no blocks. A number in `steps` is what tells a summary from a record. */
export const flowSummarySchema = flowRecordSchema
  .pick({ id: true, title: true, language: true, actors: true, accepted: true, freshness: true, staleReasons: true, createdAt: true })
  .extend({
    /** How many blocks the flow has (the name stays for older readers). */
    steps: z.number().int().nonnegative(),
    /** How many arrows it has. Absent from older Cores. */
    arrows: z.number().int().nonnegative().optional(),
    /** How it was stored. Absent from older Cores. */
    format: z.union([z.literal(1), z.literal(2)]).optional(),
    nodeIds: z.array(id),
    /** Who wrote it, for the list: the role and whether JERRY saw it as independent. Absent from older Cores. */
    author: z.object({ role: z.string(), independent: z.boolean() }).optional(),
  });
export type FlowSummary = z.infer<typeof flowSummarySchema>;

/** GET /api/v1/flows?repo=|workspace=: the scope's flows; staleness computed from the stored map. */
export const flowListSchema = z.object({ flows: z.array(flowSummarySchema), mapStale: z.boolean() });
export type FlowList = z.infer<typeof flowListSchema>;

/** POST /api/v1/flows/:id/accept: the content hash the user saw. */
export const flowAcceptRequestSchema = z.object({ contentHash: z.string().regex(/^sha256:[0-9a-f]{64}$/), confirmFlowId: z.string().optional() });

export const mapAnswerSchema = z.object({
  summary: mapSummarySchema,
  nodes: z.array(mapNodeSchema),
  edges: z.array(mapEdgeSchema),
  /** Chains of node ids, from the outermost (a page) to the innermost (a table). */
  paths: z.array(z.array(id)),
  /** Unresolved items in the files of the answer's nodes (capped). */
  unresolved: z.array(mapUnresolvedSchema),
  /** More matched than the answer carries: narrow the question. */
  truncated: z.boolean(),
  /** Set when the query named a node or name that does not exist, or nothing matched. */
  note: z.string().nullable(),
  /**
   * Flows of the scope that the answer's nodes take part in, or the flows asked for: accepted ones
   * with their blocks and arrows, drafts as a summary only. Filled by Core; Claude's account, data only.
   */
  flows: z.array(z.union([flowRecordSchema, flowSummarySchema])).optional(),
});
export type MapAnswer = z.infer<typeof mapAnswerSchema>;

/**
 * What a scan stores per file (project_map_files): the extractor's facts for that file, opaque to
 * Core, with the stamp and hash that decide whether the file must be read again. The engine in
 * @jerry/discovery produces and links them; Core only stores, compares and hands them back.
 */
export interface MapFileRecord {
  /** Repo-relative, forward slashes. */
  path: string;
  /** size:mtimeMs, the cheap check. */
  stamp: string;
  /** sha256 of the content, the identity (and the hash flow descriptions cite later). */
  sha256: string;
  extractor: string;
  extractorVersion: string;
  /** The extractor's own facts for the file; JSON-serialisable. */
  facts: unknown;
}

/** What one repository scan hands back to Core: the per-file records and how the scan went. */
export interface MapScanResult {
  repoRoot: string;
  records: MapFileRecord[];
  /** Files re-read in this scan (the rest came from the previous records). */
  read: number;
  extractors: string[];
  files: number;
  complete: boolean;
  truncated: boolean;
  unreadable: string[];
  durationMs: number;
}
