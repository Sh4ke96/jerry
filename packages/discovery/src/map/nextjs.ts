import { cleanPath, cleanSpecifier, isIdentifier, shownString, unresolvedText } from './guard.js';
import { isName, isOpener, isPunct, literalOf, splitArgs, type Token } from './tokens.js';
import { lexTypeScript } from './ts-lexer.js';
import type { ExtractContext, MapExtractor, UnresolvedFact } from './types.js';

/**
 * The Next.js extractor: per script file, its imports (with which imported names the file uses),
 * its exports, the request functions it defines (exported functions calling request({ method,
 * path })), the endpoint enums it declares (member names and their path values, nothing else),
 * the endpoint members it names directly, and requests to built URLs it cannot read. Per
 * tsconfig.json / jsconfig.json: baseUrl, paths and extends, for module resolution.
 */

export interface ImportFact {
  spec: string;
  line: number;
  /** Named and default bindings: the exported name, the local name, and whether the file uses the local name. */
  names: Array<{ imported: string; local: string; used: boolean }>;
  /** import * as ns: the local name and the members the file reads from it. */
  namespace?: { local: string; members: string[] };
  /** export ... from: the module re-exports the target. */
  reexport?: boolean;
  dynamic?: boolean;
  typeOnly?: boolean;
}

export interface RequestCall {
  method: string | null;
  /** The endpoint enum member, or a literal path, or null when the path could not be read. */
  endpoint: { enum: string; member: string } | null;
  path: string | null;
  line: number;
}

export interface RequestFunction {
  name: string;
  line: number;
  calls: RequestCall[];
}

export interface EndpointEnum {
  name: string;
  line: number;
  members: Array<{ name: string; path: string | null; line: number }>;
}

export interface ScriptFacts {
  kind: 'script';
  imports: ImportFact[];
  exports: string[];
  requests: RequestFunction[];
  enums: EndpointEnum[];
  /** Enum.Member references outside the request functions, by the imported or declared enum name. */
  endpointRefs: Array<{ local: string; member: string; line: number }>;
  unresolved: UnresolvedFact[];
}

export interface TsconfigFacts {
  kind: 'tsconfig';
  baseUrl: string | null;
  paths: Record<string, string[]>;
  extends: string | null;
}

export type NextFacts = ScriptFacts | TsconfigFacts;

const ENDPOINT_ENUM = /endpoint/i;
const REQUEST_CALLEE = /^(request|apiRequest|pureRequest|.*Request)$/;
const HTTP_CLIENT_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'request']);
const SCRIPT = /\.(tsx?|jsx?|mjs|cjs)$/;

class ScriptFile {
  readonly tokens: Token[];
  readonly facts: ScriptFacts = { kind: 'script', imports: [], exports: [], requests: [], enums: [], endpointRefs: [], unresolved: [] };
  /** Token ranges of import / export-from declarations: names there are not uses. */
  private readonly declarationRanges: Array<[number, number]> = [];
  private readonly requestRanges: Array<[number, number]> = [];

  constructor(text: string, context: ExtractContext) {
    const lexed = lexTypeScript(text, context.maxDepth);
    this.tokens = lexed.tokens;
    const first = lexed.errors[0];
    if (first !== undefined && lexed.stopped) this.unresolved('other', first.line, first.message, 'the file nests too deep: the rest was not read');
  }

  unresolved(kind: UnresolvedFact['kind'], line: number, text: string, reason: string): void {
    if (this.facts.unresolved.length >= 200) return;
    this.facts.unresolved.push({ kind, line, text: unresolvedText(text), reason });
  }

  run(): ScriptFacts {
    this.readImportsAndExports();
    this.readEnums();
    this.readRequestFunctions();
    this.readUsage();
    this.readStrayRequests();
    return this.facts;
  }

  // -------------------------------------------------------------------------
  // Imports and exports
  // -------------------------------------------------------------------------

  private readImportsAndExports(): void {
    const tokens = this.tokens;
    for (let at = 0; at < tokens.length; at += 1) {
      const token = tokens[at]!;
      if (token.kind !== 'name') continue;
      const previous = tokens[at - 1];
      if (isPunct(previous, '.') || isPunct(previous, '?.')) continue;
      if (token.value === 'import') {
        if (isPunct(tokens[at + 1], '(')) {
          const spec = literalOf(tokens, splitArgs(tokens, at + 1)[0]);
          if (spec !== null) this.addImport({ spec, line: token.line, names: [], dynamic: true });
          continue;
        }
        if (isPunct(tokens[at + 1], '.')) continue;
        at = this.readImport(at);
        continue;
      }
      if (token.value === 'require' && isPunct(tokens[at + 1], '(') && tokens[at + 1]!.pair === at + 3 && tokens[at + 2]?.kind === 'string') {
        this.addImport({ spec: tokens[at + 2]!.value, line: token.line, names: [] });
        continue;
      }
      if (token.value === 'export') at = this.readExport(at);
    }
  }

  private addImport(fact: ImportFact): void {
    const spec = cleanSpecifier(fact.spec);
    if (spec === null) {
      this.unresolved('import', fact.line, fact.spec, 'the module specifier is not a plain path');
      return;
    }
    this.facts.imports.push({ ...fact, spec });
  }

  /** Reads one import declaration: default and named bindings (with aliases), a namespace binding, a side-effect import, or a type-only import. */
  private readImport(start: number): number {
    const tokens = this.tokens;
    let at = start + 1;
    let typeOnly = false;
    if (isName(tokens[at], 'type') && !isName(tokens[at + 1], 'from') && !isPunct(tokens[at + 1], ',')) {
      typeOnly = true;
      at += 1;
    }
    const names: ImportFact['names'] = [];
    let namespace: ImportFact['namespace'];
    if (tokens[at]?.kind === 'string') {
      this.addImport({ spec: tokens[at]!.value, line: tokens[start]!.line, names: [] });
      this.declarationRanges.push([start, at + 1]);
      return at;
    }
    for (let guard = 0; at < tokens.length && guard < 1000; guard += 1) {
      const token = tokens[at]!;
      if (isName(token, 'from') && tokens[at + 1]?.kind === 'string') {
        const fact: ImportFact = { spec: tokens[at + 1]!.value, line: tokens[start]!.line, names };
        if (namespace !== undefined) fact.namespace = namespace;
        if (typeOnly) fact.typeOnly = true;
        this.addImport(fact);
        this.declarationRanges.push([start, at + 2]);
        return at + 1;
      }
      if (isPunct(token, '{') && token.pair > at) {
        this.readBindings(at, names);
        at = token.pair + 1;
        continue;
      }
      if (isPunct(token, '*') && isName(tokens[at + 1], 'as') && tokens[at + 2]?.kind === 'name') {
        namespace = { local: tokens[at + 2]!.value, members: [] };
        at += 3;
        continue;
      }
      if (token.kind === 'name' && isIdentifier(token.value)) {
        names.push({ imported: 'default', local: token.value, used: false });
        at += 1;
        continue;
      }
      if (isPunct(token, ',')) {
        at += 1;
        continue;
      }
      break;
    }
    return start;
  }

  private readBindings(open: number, names: ImportFact['names']): void {
    const tokens = this.tokens;
    for (const [start, end] of splitArgs(tokens, open)) {
      let at = start;
      if (isName(tokens[at], 'type') && end - start > 1 && !isName(tokens[at + 1], 'as')) at += 1;
      const imported = tokens[at];
      if (imported === undefined || (imported.kind !== 'name' && imported.kind !== 'string')) continue;
      const local = isName(tokens[at + 1], 'as') && tokens[at + 2]?.kind === 'name' ? tokens[at + 2]!.value : imported.value;
      if (isIdentifier(local) && isIdentifier(imported.value)) names.push({ imported: imported.value, local, used: false });
    }
  }

  /** Reads one export: a declared name, the default export, an export list, or a re-export from another module (an import too). */
  private readExport(start: number): number {
    const tokens = this.tokens;
    let at = start + 1;
    const next = tokens[at];
    if (next === undefined) return start;
    if (isName(next, 'default')) {
      this.facts.exports.push('default');
      return start;
    }
    if (isName(next, 'type') && isPunct(tokens[at + 1], '{')) at += 1;
    if (isPunct(tokens[at], '{') && tokens[at]!.pair > at) {
      const close = tokens[at]!.pair;
      const names: ImportFact['names'] = [];
      this.readBindings(at, names);
      if (isName(tokens[close + 1], 'from') && tokens[close + 2]?.kind === 'string') {
        this.addImport({ spec: tokens[close + 2]!.value, line: tokens[start]!.line, names, reexport: true });
        this.declarationRanges.push([start, close + 3]);
        for (const name of names) this.facts.exports.push(name.local);
        return close + 2;
      }
      for (const name of names) this.facts.exports.push(name.local);
      this.declarationRanges.push([start, close + 1]);
      return close;
    }
    if (isPunct(tokens[at], '*')) {
      let cursor = at + 1;
      if (isName(tokens[cursor], 'as') && tokens[cursor + 1]?.kind === 'name') {
        this.facts.exports.push(tokens[cursor + 1]!.value);
        cursor += 2;
      }
      if (isName(tokens[cursor], 'from') && tokens[cursor + 1]?.kind === 'string') {
        this.addImport({ spec: tokens[cursor + 1]!.value, line: tokens[start]!.line, names: [], reexport: true });
        this.declarationRanges.push([start, cursor + 2]);
        return cursor + 1;
      }
      return start;
    }
    let cursor = at;
    while (tokens[cursor]?.kind === 'name' && ['async', 'declare', 'abstract', 'const', 'let', 'var', 'function', 'class', 'enum', 'interface', 'type', 'namespace'].includes(tokens[cursor]!.value)) cursor += 1;
    if (isPunct(tokens[cursor], '*')) cursor += 1;
    const name = tokens[cursor];
    if (name?.kind === 'name' && cursor > at && isIdentifier(name.value)) this.facts.exports.push(name.value);
    return start;
  }

  // -------------------------------------------------------------------------
  // Endpoint enums
  // -------------------------------------------------------------------------

  private readEnums(): void {
    const tokens = this.tokens;
    for (let at = 0; at < tokens.length; at += 1) {
      if (!isName(tokens[at], 'enum') || tokens[at + 1]?.kind !== 'name' || !isPunct(tokens[at + 2], '{')) continue;
      const name = tokens[at + 1]!.value;
      const open = at + 2;
      if (!ENDPOINT_ENUM.test(name) || tokens[open]!.pair < 0) continue;
      const declared: EndpointEnum = { name, line: tokens[at]!.line, members: [] };
      for (const [start, end] of splitArgs(tokens, open)) {
        const member = tokens[start];
        if (member === undefined || (member.kind !== 'name' && member.kind !== 'string') || !isIdentifier(member.value)) continue;
        let value: string | null = null;
        if (isPunct(tokens[start + 1], '=')) {
          const literal = literalOf(tokens, [start + 2, end]);
          value = literal === null ? null : cleanPath(literal.split('?')[0]!);
          if (value === null) this.unresolved('link', member.line, `${name}.${member.value}`, 'the endpoint value is not a URL path (a host, or computed)');
        }
        declared.members.push({ name: member.value, path: value, line: member.line });
      }
      this.facts.enums.push(declared);
      at = tokens[open]!.pair;
    }
  }

  // -------------------------------------------------------------------------
  // Request functions
  // -------------------------------------------------------------------------

  private readRequestFunctions(): void {
    const tokens = this.tokens;
    for (let at = 0; at < tokens.length; at += 1) {
      if (!isName(tokens[at], 'export')) continue;
      let cursor = at + 1;
      let name: string | null = null;
      let bodyStart = -1;
      let bodyEnd = -1;
      if (isName(tokens[cursor], 'default')) cursor += 1;
      if (isName(tokens[cursor], 'async')) cursor += 1;
      if (isName(tokens[cursor], 'function')) {
        cursor += 1;
        if (isPunct(tokens[cursor], '*')) cursor += 1;
        name = tokens[cursor]?.kind === 'name' && !isPunct(tokens[cursor], '(') ? tokens[cursor]!.value : 'default';
        while (cursor < tokens.length && !isPunct(tokens[cursor], '(')) cursor += 1;
        const close = tokens[cursor]?.pair ?? -1;
        if (close < 0) continue;
        let body = close + 1;
        while (body < tokens.length && !isPunct(tokens[body], '{') && !isPunct(tokens[body], ';')) body += isOpener(tokens[body]) && tokens[body]!.pair > body ? tokens[body]!.pair - body + 1 : 1;
        if (!isPunct(tokens[body], '{') || tokens[body]!.pair < 0) continue;
        bodyStart = body;
        bodyEnd = tokens[body]!.pair;
      } else if (isName(tokens[cursor], 'const') || isName(tokens[cursor], 'let')) {
        const nameToken = tokens[cursor + 1];
        if (nameToken?.kind !== 'name') continue;
        name = nameToken.value;
        let probe = cursor + 2;
        while (probe < tokens.length && !isPunct(tokens[probe], '=') && !isPunct(tokens[probe], ';')) probe += 1;
        if (!isPunct(tokens[probe], '=')) continue;
        // The value runs to the semicolon (or the next export) at this level.
        bodyStart = probe + 1;
        bodyEnd = probe + 1;
        while (bodyEnd < tokens.length && !isPunct(tokens[bodyEnd], ';') && !isName(tokens[bodyEnd], 'export')) {
          const token = tokens[bodyEnd]!;
          bodyEnd = isOpener(token) && token.pair > bodyEnd ? token.pair + 1 : bodyEnd + 1;
        }
      } else {
        continue;
      }
      if (name === null || !isIdentifier(name)) continue;
      const calls = this.requestCalls(bodyStart, bodyEnd);
      if (calls.length > 0) {
        this.facts.requests.push({ name, line: tokens[at]!.line, calls });
        this.requestRanges.push([bodyStart, bodyEnd]);
      }
      at = Math.max(at, bodyEnd - 1);
    }
  }

  /** request({ method: 'GET', path: ... }) calls within a token range. */
  private requestCalls(start: number, end: number): RequestCall[] {
    const tokens = this.tokens;
    const calls: RequestCall[] = [];
    for (let at = start; at < end; at += 1) {
      const open = this.requestCallOpen(at);
      if (open < 0) continue;
      const call = this.readRequestObject(open + 1, tokens[at]!.line);
      if (call !== null) calls.push(call);
    }
    return calls;
  }

  /** The index of the ( of a request(...) / request<T>(...) call whose first argument is an object literal; -1 otherwise. */
  private requestCallOpen(at: number): number {
    const tokens = this.tokens;
    const token = tokens[at]!;
    if (token.kind !== 'name' || !REQUEST_CALLEE.test(token.value) || isPunct(tokens[at - 1], '.')) return -1;
    let open = at + 1;
    if (isPunct(tokens[open], '<')) {
      let probe = open + 1;
      while (probe < tokens.length && probe < open + 30 && !isPunct(tokens[probe], '>')) probe += 1;
      open = probe + 1;
    }
    if (!isPunct(tokens[open], '(') || !isPunct(tokens[open + 1], '{')) return -1;
    return open;
  }

  /** Reads { method: 'GET', path: Endpoints.X | withVariables(Endpoints.X, ...) | '/literal' | `...` }. */
  private readRequestObject(open: number, line: number): RequestCall | null {
    const tokens = this.tokens;
    let method: string | null = null;
    let methodSeen = false;
    let pathRange: [number, number] | null = null;
    for (const [start, end] of splitArgs(tokens, open)) {
      const key = tokens[start];
      if (key === undefined || (key.kind !== 'name' && key.kind !== 'string') || !isPunct(tokens[start + 1], ':')) continue;
      if (key.value === 'method') {
        methodSeen = true;
        const literal = literalOf(tokens, [start + 2, end]);
        method = literal !== null && /^[A-Za-z]+$/.test(literal) ? literal.toUpperCase() : null;
      }
      if (key.value === 'path' || key.value === 'url') pathRange = [start + 2, end];
    }
    if (!methodSeen && pathRange === null) return null;
    const call: RequestCall = { method, endpoint: null, path: null, line };
    if (pathRange === null) {
      this.unresolved('request', line, 'request({...})', 'the request has no path the scanner can read');
      return call;
    }
    let range = pathRange;
    // withVariables(Endpoints.X, ...) or any wrapper whose first argument is the endpoint.
    if (tokens[range[0]]?.kind === 'name' && isPunct(tokens[range[0] + 1], '(') && tokens[range[0] + 1]!.pair === range[1] - 1) {
      const first = splitArgs(tokens, range[0] + 1)[0];
      if (first !== undefined) range = first;
    }
    if (range[1] - range[0] === 3 && tokens[range[0]]?.kind === 'name' && isPunct(tokens[range[0] + 1], '.') && tokens[range[0] + 2]?.kind === 'name') {
      call.endpoint = { enum: tokens[range[0]]!.value, member: tokens[range[0] + 2]!.value };
      return call;
    }
    const token = tokens[range[0]];
    const single = token !== undefined && (range[1] - range[0] === 1 || (token.kind === 'template' && token.extent === range[1]));
    if (single && (token.kind === 'string' || token.kind === 'template')) {
      const literal = token.value.split('?')[0]!;
      const clean = literal.startsWith('/') || literal.startsWith('${}') ? cleanPath(literal) : null;
      if (clean !== null) {
        call.path = clean;
        return call;
      }
    }
    this.unresolved('request', line, `request path ${this.rangeText(range)}`, 'the path is built in a way the scanner does not read');
    return call;
  }

  // -------------------------------------------------------------------------
  // Usage
  // -------------------------------------------------------------------------

  private readUsage(): void {
    const tokens = this.tokens;
    const bindings = new Map<string, { used: boolean }>();
    const namespaces = new Map<string, Set<string>>();
    const enums = new Set<string>();
    for (const fact of this.facts.imports) {
      for (const name of fact.names) {
        bindings.set(name.local, name);
        if (ENDPOINT_ENUM.test(name.imported)) enums.add(name.local);
      }
      if (fact.namespace !== undefined) namespaces.set(fact.namespace.local, new Set());
    }
    for (const declared of this.facts.enums) enums.add(declared.name);
    const declarations = [...this.declarationRanges].sort((a, b) => a[0] - b[0]);
    const requests = [...this.requestRanges].sort((a, b) => a[0] - b[0]);
    let declarationAt = 0;
    let requestAt = 0;
    for (let at = 0; at < tokens.length; at += 1) {
      while (declarationAt < declarations.length && declarations[declarationAt]![1] <= at) declarationAt += 1;
      while (requestAt < requests.length && requests[requestAt]![1] <= at) requestAt += 1;
      const declaration = declarations[declarationAt];
      if (declaration !== undefined && at >= declaration[0] && at < declaration[1]) continue;
      const token = tokens[at]!;
      if (token.kind !== 'name') continue;
      const previous = tokens[at - 1];
      if (isPunct(previous, '.') || isPunct(previous, '?.')) continue;
      const binding = bindings.get(token.value);
      if (binding !== undefined) binding.used = true;
      const member = isPunct(tokens[at + 1], '.') && tokens[at + 2]?.kind === 'name' ? tokens[at + 2]!.value : null;
      if (member === null) continue;
      namespaces.get(token.value)?.add(member);
      const inRequest = requests[requestAt] !== undefined && at >= requests[requestAt]![0] && at < requests[requestAt]![1];
      if (enums.has(token.value) && !inRequest && this.facts.endpointRefs.length < 500 && !(isName(tokens[at - 1], 'enum'))) this.facts.endpointRefs.push({ local: token.value, member, line: token.line });
    }
    for (const fact of this.facts.imports) {
      if (fact.namespace !== undefined) fact.namespace.members = [...(namespaces.get(fact.namespace.local) ?? [])].filter(isIdentifier).sort().slice(0, 200);
    }
  }

  /** request({...}) outside exported functions, and fetch / axios calls: requests the map cannot link. */
  private readStrayRequests(): void {
    const tokens = this.tokens;
    const inside = (at: number): boolean => this.requestRanges.some(([start, end]) => at >= start && at < end);
    for (let at = 0; at < tokens.length; at += 1) {
      const token = tokens[at]!;
      if (token.kind === 'template' && token.value.startsWith('${}/') && !inside(at)) {
        // `${API_URL}/auth/login`: a URL built on a base read at runtime (NextAuth providers, fetch, axios...).
        let base = false;
        for (let probe = at + 1; probe < Math.min(at + 6, tokens.length); probe += 1) if (tokens[probe]!.kind === 'name' && /url|api|host|base|origin|endpoint/i.test(tokens[probe]!.value)) base = true;
        const clean = cleanPath(token.value.slice(3).split('?')[0]!);
        if (base && clean !== null && clean.startsWith('/')) {
          const caller = isPunct(tokens[at - 1], '(') ? tokens[at - 2] : undefined;
          const how = caller?.kind === 'name' && (caller.value === 'fetch' || HTTP_CLIENT_METHODS.has(caller.value)) ? caller.value : 'URL';
          this.unresolved('request', token.line, `${how} \${…}${clean}`, 'a request to a URL built on a base read at runtime: not linked to an API route');
        }
        continue;
      }
      if (token.kind !== 'name') continue;
      const open = this.requestCallOpen(at);
      if (open >= 0 && !inside(at)) {
        const call = this.readRequestObject(open + 1, token.line);
        if (call !== null) {
          const target = call.endpoint !== null ? `${call.endpoint.enum}.${call.endpoint.member}` : (call.path ?? 'a built path');
          this.unresolved('request', token.line, `${call.method ?? 'request'} ${target}`, 'a request outside an exported request function: not linked to a page or module');
        }
        continue;
      }
      const fetchCall = token.value === 'fetch' && !isPunct(tokens[at - 1], '.') && isPunct(tokens[at + 1], '(');
      const clientCall = HTTP_CLIENT_METHODS.has(token.value) && isPunct(tokens[at - 1], '.') && isName(tokens[at - 2], 'axios') && isPunct(tokens[at + 1], '(');
      if (!fetchCall && !clientCall) continue;
      const first = splitArgs(tokens, at + 1)[0];
      const argument = first === undefined ? undefined : tokens[first[0]];
      if (argument === undefined || (argument.kind !== 'string' && argument.kind !== 'template')) continue;
      // Templates built on a base are listed above; here plain paths.
      if (argument.kind === 'template' && argument.dynamic === true) continue;
      const clean = cleanPath(argument.value.split('?')[0]!);
      if (clean !== null && clean.startsWith('/')) {
        this.unresolved('request', token.line, `${fetchCall ? 'fetch' : `axios.${token.value}`} ${clean}`, 'a request outside the request functions: not linked to an API route');
      }
    }
  }

  private rangeText(range: [number, number]): string {
    const parts: string[] = [];
    for (let at = range[0]; at < range[1] && parts.length < 12; at += 1) {
      const token = this.tokens[at]!;
      // A string is shown only when it is name- or path-shaped: never a value.
      parts.push(token.kind === 'string' ? (shownString(token.value) ? `'${token.value}'` : "'…'") : token.kind === 'template' ? '`…`' : token.value);
    }
    return parts.join('');
  }
}

/** tsconfig.json / jsconfig.json (JSON with comments and trailing commas): baseUrl, paths, extends. */
export function extractTsconfig(text: string, context: ExtractContext): TsconfigFacts {
  const { tokens } = lexTypeScript(text, context.maxDepth);
  const facts: TsconfigFacts = { kind: 'tsconfig', baseUrl: null, paths: {}, extends: null };
  const objectValue = (open: number, key: string): [number, number] | null => {
    if (!isPunct(tokens[open], '{')) return null;
    for (const [start, end] of splitArgs(tokens, open)) {
      if (tokens[start]?.kind === 'string' && tokens[start]!.value === key && isPunct(tokens[start + 1], ':')) return [start + 2, end];
    }
    return null;
  };
  const root = tokens.findIndex((token) => isPunct(token, '{'));
  if (root < 0) return facts;
  const extendsRange = objectValue(root, 'extends');
  const extendsValue = extendsRange === null ? null : literalOf(tokens, extendsRange);
  if (extendsValue !== null) facts.extends = cleanSpecifier(extendsValue);
  const options = objectValue(root, 'compilerOptions');
  if (options === null) return facts;
  const baseUrl = objectValue(options[0], 'baseUrl');
  const baseValue = baseUrl === null ? null : literalOf(tokens, baseUrl);
  if (baseValue !== null) facts.baseUrl = cleanSpecifier(baseValue);
  const paths = objectValue(options[0], 'paths');
  if (paths !== null && isPunct(tokens[paths[0]], '{')) {
    for (const [start, end] of splitArgs(tokens, paths[0]).slice(0, 100)) {
      const key = tokens[start];
      if (key?.kind !== 'string' || !isPunct(tokens[start + 1], ':') || !isPunct(tokens[start + 2], '[')) continue;
      const pattern = cleanSpecifier(key.value);
      if (pattern === null) continue;
      const targets = splitArgs(tokens, start + 2)
        .map((range) => literalOf(tokens, range))
        .filter((value): value is string => value !== null)
        .map((value) => cleanSpecifier(value))
        .filter((value): value is string => value !== null);
      if (end > start) facts.paths[pattern] = targets.slice(0, 10);
    }
  }
  return facts;
}

export function extractScript(text: string, context: ExtractContext): ScriptFacts {
  return new ScriptFile(text, context).run();
}

const PAGE_ROOTS = /^(src\/)?(app|pages)\//;
const EXCLUDED = /(^|\/)(__tests__|__mocks__|test|tests|e2e|cypress|playwright|public|storybook-static|\.[^/]+)\/|\.(test|spec|stories|story)\.[a-z]+$|\.d\.ts$/;
const ROOT_CONFIG = /^[^/]*\.config\.[a-z]+$/;

export const nextjsExtractor: MapExtractor<NextFacts> = {
  id: 'nextjs',
  version: '1',
  detect(paths) {
    if (paths.some((file) => /^next\.config\.(js|mjs|cjs|ts|mts)$/.test(file))) return true;
    return paths.includes('package.json') && paths.some((file) => PAGE_ROOTS.test(file) && /\.(tsx|jsx)$/.test(file));
  },
  wants(file) {
    if (file === 'tsconfig.json' || file === 'jsconfig.json' || /(^|\/)tsconfig(\.[a-z]+)?\.json$/.test(file)) return true;
    if (!SCRIPT.test(file) || EXCLUDED.test(file) || ROOT_CONFIG.test(file)) return false;
    return true;
  },
  extract(file, text, context) {
    if (file.endsWith('.json')) return extractTsconfig(text, context);
    return extractScript(text, context);
  },
  measure(facts) {
    if (facts.kind === 'tsconfig') return { nodes: 0, edges: 0 };
    const members = facts.enums.reduce((sum, declared) => sum + declared.members.length, 0);
    return { nodes: 1 + facts.requests.length + members, edges: facts.imports.reduce((sum, fact) => sum + Math.max(1, fact.names.length), 0) + facts.requests.length + facts.endpointRefs.length };
  },
};
