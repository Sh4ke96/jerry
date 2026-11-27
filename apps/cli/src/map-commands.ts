import path from 'node:path';
import { MAP_LIMITS, mapAnswerSchema, mapResponseSchema, type MapAnswer, type MapNode, type MapResponse, type MapSummary } from '@jerry/contracts';
import { readCoreRuntimeInfoForUser, requestCore, resolveJerryHome } from '@jerry/platform';
import { mark } from './emoji.js';
import { printable } from './printable.js';

/**
 * `jerry repo map` and `jerry workspace map`: the project map Core keeps, read-only. Core scans on the
 * first read (in a worker thread) and rescans what is stale; these commands wait for a first scan and
 * print the summary, then the answer to --search or --through. Every name and path comes from the
 * scanned repositories, so all of it goes through printable().
 */

/** How long a command waits for a first scan; Core answers with what it has after that. */
const SCAN_WAIT_MS = 60_000;

export interface MapCommandOptions {
  search?: string;
  through?: string;
  /** Steps on each side of the --through node; whole flows by default. */
  depth?: number;
  json: boolean;
}

type Target = { kind: 'repository'; repo: string } | { kind: 'workspace'; name: string };

export async function repositoryMap(target: string | undefined, options: MapCommandOptions): Promise<void> {
  await showMap({ kind: 'repository', repo: path.resolve(target ?? '.') }, options);
}

export async function workspaceMap(name: string, options: MapCommandOptions): Promise<void> {
  await showMap({ kind: 'workspace', name }, options);
}

async function showMap(target: Target, options: MapCommandOptions): Promise<void> {
  const info = readCoreRuntimeInfoForUser(resolveJerryHome());
  const wait = { wait: String(SCAN_WAIT_MS) };
  const mapPath =
    target.kind === 'repository'
      ? `/api/v1/map?${new URLSearchParams({ repo: target.repo, ...wait }).toString()}`
      : `/api/v1/workspaces/${encodeURIComponent(target.name)}/map?${new URLSearchParams(wait).toString()}`;
  const response = mapResponseSchema.parse(await requestCore(info, { method: 'GET', path: mapPath, timeoutMs: SCAN_WAIT_MS + 15_000 }));
  const asking = options.search !== undefined || options.through !== undefined;
  let answer: MapAnswer | null = null;
  if (asking && response.map !== null) {
    const params = new URLSearchParams({
      ...(target.kind === 'repository' ? { repo: target.repo } : { workspace: target.name }),
      ...(options.search === undefined ? {} : { search: options.search }),
      // A path is shown from the page to the table: the engine's default of two steps per side would cut it.
      ...(options.through === undefined ? {} : { through: options.through, depth: String(options.depth ?? MAP_LIMITS.pathDepth) }),
      ...(options.through === undefined && options.depth !== undefined ? { depth: String(options.depth) } : {}),
      ...wait,
    });
    answer = mapAnswerSchema.parse(await requestCore(info, { method: 'GET', path: `/api/v1/map/query?${params.toString()}`, timeoutMs: SCAN_WAIT_MS + 15_000 }));
  }
  if (options.json) {
    console.log(JSON.stringify(answer ?? response, null, 2));
    return;
  }
  for (const line of mapLines(response, answer, options)) console.log(line);
}

/** The printed lines: the summary, then the answer (exported for tests). */
export function mapLines(response: MapResponse, answer: MapAnswer | null, options: Pick<MapCommandOptions, 'search' | 'through'> = {}): string[] {
  const lines: string[] = [];
  if (response.map === null) {
    lines.push(response.scanning ? mark('waiting', 'No map yet: the first scan is still running. Run the command again in a moment.') : mark('info', 'No map yet.'));
    if (response.error !== null) lines.push(mark('fail', `Last scan failed: ${printable(response.error)}`));
    return lines;
  }
  lines.push(...summaryLines(response.map.summary));
  if (response.error !== null) lines.push(`  ${mark('fail', `last scan failed (the map shown is the one before): ${printable(response.error)}`)}`);
  if (answer !== null) lines.push('', ...answerLines(answer, options));
  return lines;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function countsLine(counts: Record<string, number>): string {
  const entries = Object.entries(counts).filter(([, count]) => count > 0);
  return entries.length === 0 ? 'none' : entries.map(([kind, count]) => `${printable(kind)} ${count}`).join(', ');
}

function summaryLines(summary: MapSummary): string[] {
  const state = [summary.complete ? 'complete' : 'incomplete', ...(summary.stale ? ['stale: files changed since the scan'] : []), ...(summary.scanning ? ['a scan is running'] : [])].join(' · ');
  const lines = [mark('repository', `Map of ${summary.scope.kind === 'workspace' ? 'the workspace ' : ''}${printable(summary.scope.name)} · ${state}`)];
  for (const repository of summary.repositories) {
    const notes = [
      `scanned ${repository.scannedAt}`,
      plural(repository.files, 'file'),
      ...(repository.durationMs === null ? [] : [`${repository.durationMs} ms`]),
      ...(repository.extractors.length === 0 ? ['nothing to map'] : [repository.extractors.map(printable).join(', ')]),
      ...(repository.truncated ? ['stopped at a limit'] : []),
      ...(repository.unreadable.length === 0 ? [] : [`${repository.unreadable.length} unreadable`]),
      ...(repository.stale ? ['stale'] : []),
    ];
    lines.push(`  ${printable(repository.key)}  ${printable(repository.repoRoot)}  (${notes.join(', ')})`);
  }
  lines.push(`  nodes:       ${countsLine(summary.counts.nodes)}`);
  lines.push(`  edges:       ${countsLine(summary.counts.edges)}`);
  lines.push(`  contexts:    ${summary.contexts.length === 0 ? 'none found' : summary.contexts.map((context) => `${printable(context.id)}${context.prefix === null ? '' : ` (${printable(context.prefix)})`} ${plural(context.routes, 'route')}`).join(', ')}`);
  lines.push(`  unresolved:  ${summary.unresolved} (seen but not resolved; listed in the map, never dropped)`);
  lines.push(`  unlinked:    ${plural(summary.unlinked.requests, 'front-end request')} reach no API route, ${plural(summary.unlinked.routes, 'API route')} no request reaches`);
  return lines;
}

function nodeLabel(node: MapNode): string {
  return `${printable(node.kind)} ${printable(node.name)}`;
}

function answerLines(answer: MapAnswer, options: Pick<MapCommandOptions, 'search' | 'through'>): string[] {
  const lines: string[] = [];
  const byId = new Map(answer.nodes.map((node) => [node.id, node]));
  if (options.through !== undefined) lines.push(mark('analysis', `Paths through ${printable(options.through)}: ${answer.paths.length}`));
  else lines.push(mark('analysis', `Matches for "${printable(options.search ?? '')}": ${plural(answer.nodes.length, 'node')}`));
  if (answer.note !== null) lines.push(`  ${mark('info', printable(answer.note))}`);
  for (const chain of answer.paths) {
    lines.push(`  ${chain.map((id) => (byId.has(id) ? nodeLabel(byId.get(id)!) : printable(id))).join('  →  ')}`);
  }
  if (options.through === undefined || answer.paths.length === 0) {
    for (const node of answer.nodes) {
      const where = `${printable(node.file)}${node.line > 0 ? `:${node.line}` : ''}`;
      const sure = node.certainty === 'exact' ? '' : `  [${node.certainty}${node.reason === undefined ? '' : `: ${printable(node.reason)}`}]`;
      lines.push(`  ${nodeLabel(node).padEnd(48)} ${where}${sure}`);
    }
  }
  if (answer.unresolved.length > 0) {
    lines.push(`  ${mark('warning', `${plural(answer.unresolved.length, 'unresolved item')} in these files:`)}`);
    for (const item of answer.unresolved.slice(0, 20)) lines.push(`    ${printable(item.file)}:${item.line}  ${printable(item.text)}  (${printable(item.reason)})`);
  }
  if (answer.truncated) lines.push(`  ${mark('info', 'More matched than shown: narrow the question (a longer --search, or --through one node).')}`);
  return lines;
}
