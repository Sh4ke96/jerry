import path from 'node:path';
import type { MapCertainty } from '@jerry/contracts';
import type { MapBuilder } from './builder.js';
import type { EndpointEnum, NextFacts, ScriptFacts, TsconfigFacts } from './nextjs.js';
import type { LinkedFile } from './types.js';

/**
 * Links the Next.js facts of one repository: page files become pages (app router and pages
 * router), other source files modules, exported request functions requests, endpoint enum members
 * endpoints; imports are resolved relative and through tsconfig baseUrl / paths. Front-end calls
 * are handed to the builder for the cross-repository API linking.
 */

const SCRIPT_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const NON_SCRIPT = /\.(css|scss|sass|less|styl|json|svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|md|mdx|txt|html|graphql|gql|ya?ml|wasm)$/i;

export interface PageInfo {
  /** The URL with every parameter as {} (for the id). */
  url: string;
  /** The URL with parameter names ({id}, {...slug}) for people. */
  display: string;
  router: 'app' | 'pages';
  certainty: MapCertainty;
  reason?: string;
}

/** The page a file defines, or null when it is not a page file. */
export function pageOf(file: string): PageInfo | null {
  const relative = file.startsWith('src/') ? file.slice(4) : file;
  const extension = /\.(tsx|jsx|ts|js|mdx)$/.exec(relative);
  if (extension === null) return null;
  if (relative.startsWith('app/')) {
    const parts = relative.split('/');
    const base = parts[parts.length - 1]!;
    if (!/^page\.(tsx|jsx|ts|js|mdx)$/.test(base)) return null;
    const url: string[] = [];
    const display: string[] = [];
    let intercepting = false;
    for (const segment of parts.slice(1, -1)) {
      if (segment.startsWith('_')) return null;
      if (segment.startsWith('@')) continue;
      let name = segment;
      const intercept = /^(\(\.{1,3}\))+/.exec(name);
      if (intercept !== null) {
        intercepting = true;
        name = name.slice(intercept[0].length);
      }
      if (/^\(.*\)$/.test(name) || name === '') continue;
      const dynamic = /^\[\[?(\.\.\.)?([^\]]*)\]\]?$/.exec(name);
      if (dynamic !== null) {
        url.push('{}');
        display.push(`{${dynamic[1] ?? ''}${dynamic[2]}}`);
      } else {
        url.push(name);
        display.push(name);
      }
    }
    const info: PageInfo = { url: `/${url.join('/')}`, display: `/${display.join('/')}`, router: 'app', certainty: intercepting ? 'uncertain' : 'exact' };
    if (intercepting) info.reason = 'an intercepting route: shown over another page when navigated to from within the app';
    return info;
  }
  if (relative.startsWith('pages/')) {
    const withoutExtension = relative.slice(6, -extension[0].length);
    if (withoutExtension.startsWith('api/') || withoutExtension === 'api') return null;
    const parts = withoutExtension.split('/');
    const base = parts[parts.length - 1]!;
    if (/^_(app|document|error|middleware)$/.test(base)) return null;
    if (parts.length === 1 && /^(404|500)$/.test(base)) return { url: `/${base}`, display: `/${base}`, router: 'pages', certainty: 'exact' };
    if (base === 'index') parts.pop();
    const url: string[] = [];
    const display: string[] = [];
    for (const segment of parts) {
      const dynamic = /^\[\[?(\.\.\.)?([^\]]*)\]\]?$/.exec(segment);
      url.push(dynamic === null ? segment : '{}');
      display.push(dynamic === null ? segment : `{${dynamic[1] ?? ''}${dynamic[2]}}`);
    }
    return { url: `/${url.join('/')}`, display: `/${display.join('/')}`, router: 'pages', certainty: 'exact' };
  }
  return null;
}

interface ResolvedConfig {
  /** Repo-relative directory the config lives in. */
  directory: string;
  /** Repo-relative baseUrl directory, or null. */
  baseUrl: string | null;
  /** paths patterns with targets resolved to repo-relative patterns. */
  paths: Array<{ pattern: string; targets: string[] }>;
}

const posixJoin = (...parts: string[]): string => {
  const joined = path.posix.normalize(path.posix.join(...parts.filter((part) => part !== '')));
  return joined === '.' ? '' : joined.replace(/^\.\//, '');
};

export function linkNext(builder: MapBuilder, repo: string, key: string, files: ReadonlyArray<LinkedFile<NextFacts>>): void {
  const scripts = new Map<string, ScriptFacts>();
  const configsRaw = new Map<string, TsconfigFacts>();
  for (const { path: file, facts } of files) {
    if (facts.kind === 'tsconfig') configsRaw.set(file, facts);
    else {
      scripts.set(file, facts);
      for (const unresolved of facts.unresolved) builder.addUnresolved(repo, file, unresolved.line, unresolved.kind, unresolved.text, unresolved.reason);
    }
  }

  // tsconfig / jsconfig: the main one per directory, with extends followed only to listed files.
  const configs = new Map<string, ResolvedConfig>();
  const resolveConfig = (file: string, depth = 0): ResolvedConfig | null => {
    const facts = configsRaw.get(file);
    if (facts === undefined || depth > 5) return null;
    const directory = path.posix.dirname(file) === '.' ? '' : path.posix.dirname(file);
    let inherited: ResolvedConfig | null = null;
    if (facts.extends !== null) {
      const target = facts.extends.startsWith('.') ? posixJoin(directory, facts.extends.endsWith('.json') ? facts.extends : `${facts.extends}.json`) : null;
      if (target !== null && configsRaw.has(target)) inherited = resolveConfig(target, depth + 1);
      else if (depth === 0) builder.addUnresolved(repo, file, 0, 'file', `extends ${facts.extends}`, target === null || target.startsWith('..') ? 'the base configuration is a package or outside the repository: not read' : 'the base configuration was not listed by the walk: not read');
    }
    const baseUrl = facts.baseUrl !== null ? posixJoin(directory, facts.baseUrl) : (inherited?.baseUrl ?? null);
    const pathBase = facts.baseUrl !== null ? baseUrl! : directory;
    const paths = Object.keys(facts.paths).length > 0 ? Object.entries(facts.paths).map(([pattern, targets]) => ({ pattern, targets: targets.map((target) => posixJoin(pathBase, target)) })) : (inherited?.paths ?? []);
    return { directory, baseUrl, paths };
  };
  for (const file of [...configsRaw.keys()].sort()) {
    const base = path.posix.basename(file);
    if (base !== 'tsconfig.json' && base !== 'jsconfig.json') continue;
    const directory = path.posix.dirname(file) === '.' ? '' : path.posix.dirname(file);
    if (configs.has(directory) && base === 'jsconfig.json') continue;
    const resolved = resolveConfig(file);
    if (resolved !== null) configs.set(directory, resolved);
  }
  const configFor = (file: string): ResolvedConfig | null => {
    let directory = path.posix.dirname(file);
    for (;;) {
      const key = directory === '.' ? '' : directory;
      const found = configs.get(key);
      if (found !== undefined) return found;
      if (key === '') return null;
      directory = path.posix.dirname(directory);
    }
  };
  const findScript = (base: string): string | null => {
    if (scripts.has(base)) return base;
    for (const extension of SCRIPT_EXTENSIONS) if (scripts.has(`${base}${extension}`)) return `${base}${extension}`;
    for (const extension of SCRIPT_EXTENSIONS) if (scripts.has(`${base}/index${extension}`)) return `${base}/index${extension}`;
    // import './x.js' written for a .ts source
    const stripped = base.replace(/\.(js|jsx|mjs|cjs)$/, '');
    if (stripped !== base) for (const extension of SCRIPT_EXTENSIONS) if (scripts.has(`${stripped}${extension}`)) return `${stripped}${extension}`;
    return null;
  };
  /** A repo-relative script, 'external' (a package), 'skip' (a stylesheet, image, JSON...) or null (not found). */
  const resolveImport = (from: string, spec: string): string | 'external' | 'skip' | null => {
    if (NON_SCRIPT.test(spec) || spec.includes('?')) return 'skip';
    if (spec.startsWith('./') || spec.startsWith('../') || spec === '.' || spec === '..') {
      const target = posixJoin(path.posix.dirname(from), spec);
      if (target.startsWith('..')) return null;
      return findScript(target);
    }
    if (spec.startsWith('/')) return null;
    const config = configFor(from);
    if (config === null) return 'external';
    for (const { pattern, targets } of config.paths) {
      const star = pattern.indexOf('*');
      let rest: string | null = null;
      if (star === -1 && spec === pattern) rest = '';
      else if (star !== -1 && spec.startsWith(pattern.slice(0, star)) && spec.endsWith(pattern.slice(star + 1)) && spec.length >= pattern.length - 1) rest = spec.slice(star, spec.length - (pattern.length - star - 1));
      if (rest === null) continue;
      for (const target of targets) {
        const found = findScript(target.replace('*', rest));
        if (found !== null) return found;
      }
      return null;
    }
    if (config.baseUrl !== null) {
      const found = findScript(posixJoin(config.baseUrl, spec));
      if (found !== null) return found;
    }
    return 'external';
  };

  // Nodes.
  const pageIds = new Map<string, string>();
  const moduleIds = new Map<string, string>();
  const requestFiles = new Map<string, Map<string, string>>();
  const endpointIndex = new Map<string, { id: string; path: string | null }>();
  for (const [file, facts] of [...scripts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const page = pageOf(file);
    if (page !== null && facts.requests.length === 0) {
      const id = `page:${key}:${page.url}`;
      const existing = builder.nodes.get(id);
      if (existing !== undefined) {
        const also = Array.isArray(existing.attrs['alsoIn']) ? existing.attrs['alsoIn'] : [];
        existing.attrs['alsoIn'] = [...also, file].slice(0, 50);
      } else {
        builder.node({ id, kind: 'page', name: page.display, repo, file, line: 1, certainty: page.certainty, reason: page.reason, attrs: { path: page.display, router: page.router } });
      }
      pageIds.set(file, id);
      continue;
    }
    if (facts.requests.length > 0) {
      const byName = new Map<string, string>();
      const base = path.posix.basename(file).replace(/\.[a-z]+$/, '');
      for (const request of facts.requests) {
        const id = `request:${key}:${file}#${request.name}`;
        const first = request.calls[0];
        const attrs: Record<string, string> = { export: request.name };
        if (first?.method != null) attrs['method'] = first.method;
        if (first?.endpoint != null) attrs['endpoint'] = first.endpoint.member;
        if (first?.path != null) attrs['path'] = first.path;
        builder.node({ id, kind: 'request', name: `${base}.${request.name}`, repo, file, line: request.line, certainty: 'exact', attrs });
        byName.set(request.name, id);
      }
      requestFiles.set(file, byName);
    }
    if (facts.enums.length > 0) {
      for (const declared of facts.enums) addEndpoints(builder, repo, key, file, declared, endpointIndex);
    }
    if (facts.requests.length === 0 && facts.enums.length === 0) {
      const id = `module:${key}:${file}`;
      const relative = file.startsWith('src/') ? file.slice(4) : file;
      const role = relative.includes('/') ? relative.slice(0, relative.indexOf('/')) : 'module';
      builder.node({ id, kind: 'module', name: relative, repo, file, line: 1, certainty: 'exact', attrs: { role } });
      moduleIds.set(file, id);
    }
  }

  const endpointFor = (enumName: string, member: string): { id: string; path: string | null } | undefined => endpointIndex.get(`${enumName}.${member}`);

  // Requests: their endpoint and the call the API linker matches.
  const usedEndpoints = new Set<string>();
  for (const [file, byName] of requestFiles) {
    const facts = scripts.get(file)!;
    for (const request of facts.requests) {
      const id = byName.get(request.name)!;
      for (const call of request.calls) {
        if (call.endpoint !== null) {
          const enumName = importedName(facts, call.endpoint.enum);
          const endpoint = endpointFor(enumName, call.endpoint.member);
          if (endpoint === undefined) {
            builder.addUnresolved(repo, file, call.line, 'request', `${call.endpoint.enum}.${call.endpoint.member}`, 'no endpoint enum member with this name was found');
            continue;
          }
          usedEndpoints.add(endpoint.id);
          builder.edge({ from: id, to: endpoint.id, kind: 'requests', repo, file, line: call.line, certainty: 'exact' });
          builder.requestEndpoints.set(id, endpoint.id);
          if (endpoint.path !== null) builder.clientCalls.push({ from: id, method: call.method, path: endpoint.path, repo, file, line: call.line });
        } else if (call.path !== null) {
          builder.clientCalls.push({ from: id, method: call.method, path: call.path, repo, file, line: call.line });
        }
      }
    }
  }
  for (const [, endpoint] of [...endpointIndex].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (usedEndpoints.has(endpoint.id) || endpoint.path === null) continue;
    const node = builder.nodes.get(endpoint.id)!;
    builder.clientCalls.push({ from: endpoint.id, method: null, path: endpoint.path, repo, file: node.file, line: node.line });
  }

  // Imports, calls and direct endpoint references of pages and modules.
  for (const [file, facts] of [...scripts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const from = pageIds.get(file) ?? moduleIds.get(file);
    if (from === undefined) continue;
    for (const fact of facts.imports) {
      const target = resolveImport(file, fact.spec);
      if (target === 'external' || target === 'skip') continue;
      if (target === null) {
        builder.addUnresolved(repo, file, fact.line, 'import', fact.spec, 'no source file found for this import (a type declaration, a test or generated file, or a missing file)');
        continue;
      }
      const requests = requestFiles.get(target);
      if (requests !== undefined) {
        for (const name of fact.names) {
          const id = requests.get(name.imported);
          if (id !== undefined) builder.edge({ from, to: id, kind: name.used || fact.reexport === true ? 'calls' : 'imports', repo, file, line: fact.line, certainty: 'exact' });
        }
        for (const member of fact.namespace?.members ?? []) {
          const id = requests.get(member);
          if (id !== undefined) builder.edge({ from, to: id, kind: 'calls', repo, file, line: fact.line, certainty: 'exact' });
        }
        continue;
      }
      const module = moduleIds.get(target);
      if (module !== undefined) builder.edge({ from, to: module, kind: 'imports', repo, file, line: fact.line, certainty: 'exact', label: fact.dynamic === true ? 'dynamic' : fact.reexport === true ? 're-export' : undefined });
    }
    for (const reference of facts.endpointRefs) {
      const endpoint = endpointFor(importedName(facts, reference.local), reference.member);
      if (endpoint === undefined) {
        builder.addUnresolved(repo, file, reference.line, 'link', `${reference.local}.${reference.member}`, 'no endpoint enum member with this name was found');
        continue;
      }
      builder.edge({ from, to: endpoint.id, kind: 'requests', repo, file, line: reference.line, certainty: 'inferred', reason: 'the module names the endpoint directly, not through a request function' });
    }
  }
}

/** The exported name behind a local binding (import { Endpoints as E }): the enum's declared name. */
function importedName(facts: ScriptFacts, local: string): string {
  for (const fact of facts.imports) for (const name of fact.names) if (name.local === local) return name.imported;
  return local;
}

function addEndpoints(builder: MapBuilder, repo: string, key: string, file: string, declared: EndpointEnum, index: Map<string, { id: string; path: string | null }>): void {
  for (const member of declared.members) {
    const memberKey = `${declared.name}.${member.name}`;
    if (index.has(memberKey)) continue;
    const id = `endpoint:${key}:${declared.name === 'Endpoints' ? member.name : memberKey}`;
    const attrs: Record<string, string> = { enum: declared.name };
    if (member.path !== null) attrs['path'] = member.path;
    builder.node({ id, kind: 'endpoint', name: member.name, repo, file, line: member.line, certainty: member.path === null ? 'uncertain' : 'exact', reason: member.path === null ? 'the value is not a URL path the scanner can read' : undefined, attrs });
    index.set(memberKey, { id, path: member.path });
  }
}
