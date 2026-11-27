/**
 * The project map engine: a static, read-only structure scan of Laravel and Next.js repositories,
 * linked into one map per repository or workspace, and answered one question at a time.
 */
export { DEFAULT_MAP_BUDGETS, type MapBudgets, type MapExtractor, type MapScan, type ExtractContext, type UnresolvedFact } from './types.js';
export { scanMapRepository, mapScanIsStale, MAP_EXTRACTORS } from './scan.js';
export { linkProjectMap, repositoryKeys, pathSegments } from './link.js';
export { queryProjectMap } from './query.js';
export { lexPhp } from './php-lexer.js';
export { lexTypeScript } from './ts-lexer.js';
export { extractLaravel, laravelExtractor, type LaravelFacts } from './laravel.js';
export { extractScript, extractTsconfig, nextjsExtractor, type NextFacts, type ScriptFacts, type TsconfigFacts } from './nextjs.js';
export { pageOf } from './next-link.js';
export { conventionalTable } from './laravel-link.js';
