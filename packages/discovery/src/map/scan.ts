import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { walkRepository } from '../walker.js';
import { isForbiddenFile } from './guard.js';
import { laravelExtractor } from './laravel.js';
import { nextjsExtractor } from './nextjs.js';
import { DEFAULT_MAP_BUDGETS, type MapBudgets, type MapExtractor, type MapFileRecord, type MapScan } from './types.js';

/**
 * One repository scan: a bounded walk (walker.ts: its skip list, no links, its limits), then each
 * file an extractor wants is read once, hashed and turned into facts. Files whose stamp, or whose
 * hash, matches the previous scan keep their facts without being parsed again. Nothing outside
 * the walk's list is opened, and environment files, keys and framework config are never opened.
 */

export const MAP_EXTRACTORS: ReadonlyArray<MapExtractor> = [laravelExtractor as MapExtractor, nextjsExtractor as MapExtractor];

const stampOf = (size: number, mtimeMs: number): string => `${size}:${mtimeMs}`;

/** Every directory that holds a walked file, with its ancestors ('' is the root). */
function walkedDirectories(paths: readonly string[]): string[] {
  const directories = new Set<string>(['']);
  for (const file of paths) {
    let directory = path.posix.dirname(file);
    while (directory !== '.' && directory !== '' && !directories.has(directory)) {
      directories.add(directory);
      directory = path.posix.dirname(directory);
    }
  }
  return [...directories].sort();
}

function directoryStamp(root: string, relative: string): string | null {
  try {
    const stat = fs.statSync(relative === '' ? root : path.join(root, ...relative.split('/')));
    return stat.isDirectory() ? String(stat.mtimeMs) : null;
  } catch {
    return null;
  }
}

export function scanMapRepository(repoRoot: string, options: { now: Date; previous?: readonly MapFileRecord[]; budgets?: Partial<MapBudgets> }): MapScan {
  const started = performance.now();
  const budgets: MapBudgets = { ...DEFAULT_MAP_BUDGETS, ...options.budgets };
  const walk = walkRepository(repoRoot, { maxFiles: budgets.maxFiles });
  const paths = walk.files.map((file) => file.path);
  const extractors = MAP_EXTRACTORS.filter((extractor) => extractor.detect(paths));
  const previous = new Map((options.previous ?? []).map((record) => [record.path, record]));
  const records: MapFileRecord[] = [];
  const unreadable: string[] = [];
  const limits: string[] = [];
  let read = 0;
  let nodes = 0;
  let edges = 0;

  for (const file of walk.files) {
    if (extractors.length === 0) break;
    const extractor = extractors.find((candidate) => candidate.wants(file.path));
    if (extractor === undefined || isForbiddenFile(file.path)) continue;
    if (performance.now() - started >= budgets.maxMs) {
      limits.push(`time budget (${budgets.maxMs} ms)`);
      break;
    }
    if (nodes >= budgets.maxNodes) {
      limits.push(`node budget (${budgets.maxNodes})`);
      break;
    }
    if (edges >= budgets.maxEdges) {
      limits.push(`edge budget (${budgets.maxEdges})`);
      break;
    }
    if (file.size > budgets.maxFileBytes) {
      unreadable.push(file.path);
      continue;
    }
    const stamp = stampOf(file.size, file.mtimeMs);
    const known = previous.get(file.path);
    const sameExtractor = known !== undefined && known.extractor === extractor.id && known.extractorVersion === extractor.version;
    let record: MapFileRecord;
    if (sameExtractor && known.stamp === stamp) {
      record = known;
    } else {
      let buffer: Buffer;
      try {
        buffer = fs.readFileSync(path.join(repoRoot, ...file.path.split('/')));
      } catch {
        unreadable.push(file.path);
        continue;
      }
      const sha256 = createHash('sha256').update(buffer).digest('hex');
      if (sameExtractor && known.sha256 === sha256) {
        record = { ...known, stamp };
      } else {
        read += 1;
        let facts: unknown;
        try {
          facts = extractor.extract(file.path, buffer.toString('utf8'), { maxDepth: budgets.maxDepth });
        } catch {
          facts = { kind: 'error', unresolved: [{ kind: 'other', line: 0, text: file.path.slice(file.path.lastIndexOf('/') + 1), reason: `the ${extractor.id} extractor failed on this file; it is left out of the map` }] };
        }
        record = { path: file.path, stamp, sha256, extractor: extractor.id, extractorVersion: extractor.version, facts };
      }
    }
    const facts = record.facts as { kind?: string } | null;
    if (facts !== null && typeof facts === 'object' && facts.kind !== 'error') {
      const size = extractor.measure(record.facts);
      nodes += size.nodes;
      edges += size.edges;
    }
    records.push(record);
  }
  if (walk.truncated) limits.push(`file budget (${budgets.maxFiles} files, or the walk's depth limit)`);
  const directoryStamps: Record<string, string> = {};
  for (const directory of walkedDirectories(paths)) {
    const stamp = directoryStamp(repoRoot, directory);
    if (stamp !== null) directoryStamps[directory] = stamp;
  }
  return {
    repoRoot,
    records,
    read,
    extractors: extractors.map((extractor) => extractor.id),
    files: walk.files.length,
    complete: limits.length === 0,
    truncated: walk.truncated,
    unreadable,
    durationMs: Math.round(performance.now() - started),
    directoryStamps,
    limits,
  };
}

/**
 * Whether a stored scan is out of date: a recorded file's size:mtime changed or the file is gone,
 * or a walked directory's mtime changed (a file was added or removed). Stats only, no reads.
 */
export function mapScanIsStale(repoRoot: string, records: readonly MapFileRecord[], directoryStamps?: Record<string, string>): boolean {
  for (const record of records) {
    try {
      const stat = fs.statSync(path.join(repoRoot, ...record.path.split('/')));
      if (!stat.isFile() || stampOf(stat.size, stat.mtimeMs) !== record.stamp) return true;
    } catch {
      return true;
    }
  }
  for (const [directory, stamp] of Object.entries(directoryStamps ?? {})) {
    if (directoryStamp(repoRoot, directory) !== stamp) return true;
  }
  return false;
}
