import path from 'node:path';
import { cleanPath, isIdentifier, isLabel, isPhpClassName, isTableName, shownString, unresolvedText } from './guard.js';
import { lexPhp } from './php-lexer.js';
import { isName, isNameCI, isOpener, isPunct, literalOf, splitArgs, type Token } from './tokens.js';
import type { ExtractContext, MapExtractor, UnresolvedFact } from './types.js';

/**
 * The Laravel extractor: per PHP file, the classes (with their methods, typed properties, what each
 * method uses and the Eloquent relations it declares), the routes and route-file mounts, and the
 * schema operations of migrations. Names are resolved against the file's namespace and use
 * statements; a class named only through a variable is listed as unresolved.
 */

export type UseHow = 'new' | 'static' | 'container' | 'injection' | 'dispatch' | 'parameter';

export interface PhpUse {
  /** Fully qualified class, without a leading backslash. */
  target: string;
  how: UseHow;
  line: number;
}

export interface PhpRelation {
  kind: string;
  /** The model method declaring the relation. */
  method: string;
  /** The related class, or null for morphTo. */
  target: string | null;
  /** The morph name (morphTo's name, or the second argument of morphOne/morphMany/morphToMany/morphedByMany). */
  morph: string | null;
  line: number;
}

export interface PhpMethod {
  name: string;
  visibility: 'public' | 'protected' | 'private';
  static: boolean;
  line: number;
  endLine: number;
  uses: PhpUse[];
  relations: PhpRelation[];
}

export interface PhpClass {
  name: string;
  fqcn: string;
  type: 'class' | 'interface' | 'trait' | 'enum';
  abstract: boolean;
  extends: string | null;
  line: number;
  endLine: number;
  table: { name: string; line: number } | null;
  /** Class constants whose name says they hold a table name (const TABLE = 'carts'), for migrations that write Cart::TABLE. */
  tableConstants?: Record<string, string>;
  methods: PhpMethod[];
}

export type RouteAction =
  | { kind: 'controller'; class: string; method: string }
  | { kind: 'closure' }
  | { kind: 'view' }
  | { kind: 'redirect' }
  | { kind: 'none' };

export interface PhpRoute {
  /** Upper-case verbs; ANY for Route::any and redirects. */
  methods: string[];
  /** The path within the file, group prefixes applied (the mount's prefix is applied by the linker). */
  uri: string;
  action: RouteAction;
  line: number;
  middleware: string[];
  name: string | null;
  certainty: 'exact' | 'inferred' | 'uncertain';
  reason?: string;
}

export interface PhpMount {
  /** Repo-relative route file, or null when the path could not be read. */
  file: string | null;
  prefix: string;
  middleware: string[];
  line: number;
  /** For withRouting(web:, api:): the context the framework gives the file. */
  context?: string;
  certainty: 'exact' | 'uncertain';
  reason?: string;
}

export interface SchemaOp {
  op: 'create' | 'table' | 'rename' | 'drop';
  /** The table name, or null when it is a class constant (tableRef), resolved by the linker. */
  table: string | null;
  tableRef?: { class: string; constant: string };
  to?: string;
  line: number;
  /** Inside up() (or outside any down()): what the migration does when it runs. */
  up: boolean;
}

export interface LaravelFacts {
  kind: 'php';
  namespace: string | null;
  classes: PhpClass[];
  routes: PhpRoute[];
  mounts: PhpMount[];
  schema: SchemaOp[];
  unresolved: UnresolvedFact[];
}

const ROUTE_FACADE = 'illuminate\\support\\facades\\route';
const SCHEMA_FACADE = 'illuminate\\support\\facades\\schema';
const VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'any', 'match']);
const RESOURCES = new Set(['resource', 'apiresource', 'resources', 'apiresources']);
const SPECIAL_CLASSES = new Set(['self', 'static', 'parent']);
const SCALARS = new Set(['int', 'integer', 'string', 'bool', 'boolean', 'float', 'double', 'array', 'callable', 'iterable', 'object', 'mixed', 'void', 'null', 'never', 'false', 'true', 'self', 'static', 'parent', 'resource']);
const MODIFIERS = new Set(['public', 'protected', 'private', 'static', 'abstract', 'final', 'readonly', 'var']);
const RELATION_KINDS = new Set(['hasOne', 'hasMany', 'belongsTo', 'belongsToMany', 'hasOneThrough', 'hasManyThrough', 'morphTo', 'morphOne', 'morphMany', 'morphToMany', 'morphedByMany']);
const DISPATCH_METHODS = new Set(['dispatch', 'dispatchsync', 'dispatchnow', 'dispatchif', 'dispatchunless', 'dispatchafterresponse']);
const CONDITIONS = new Set(['if', 'elseif', 'foreach', 'for', 'while', 'switch']);
const RESOURCE_ACTIONS: ReadonlyArray<[string, string, string, boolean]> = [
  // action, verb, suffix ('' | '/{}' | '/create' | '/{}/edit'), only for full resources (not apiResource)
  ['index', 'GET', '', false],
  ['create', 'GET', '/create', true],
  ['store', 'POST', '', false],
  ['show', 'GET', '/{}', false],
  ['edit', 'GET', '/{}/edit', true],
  ['update', 'PUT', '/{}', false],
  ['update', 'PATCH', '/{}', false],
  ['destroy', 'DELETE', '/{}', false],
];

const stripSlash = (name: string): string => (name.startsWith('\\') ? name.slice(1) : name);
const shortName = (fqcn: string): string => fqcn.slice(fqcn.lastIndexOf('\\') + 1);

/** Joins URL path parts without double slashes; '' and '/' add nothing. */
export function joinUri(...parts: string[]): string {
  const segments = parts.flatMap((part) => part.split('/')).filter((segment) => segment !== '');
  return `/${segments.join('/')}`;
}

/** English singular, close enough for Laravel resource parameters. */
function singular(word: string): string {
  if (/ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(ss|x|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (/s$/.test(word) && !/ss$/.test(word)) return word.slice(0, -1);
  return word;
}

class PhpFile {
  readonly tokens: Token[];
  readonly facts: LaravelFacts;
  private readonly imports = new Map<string, string>();
  private namespace: string | null = null;
  /** The class whose members are being read, for self::class. */
  private currentClass: string | null = null;

  constructor(
    readonly file: string,
    text: string,
    context: ExtractContext,
  ) {
    const lexed = lexPhp(text, context.maxDepth);
    this.tokens = lexed.tokens;
    this.facts = { kind: 'php', namespace: null, classes: [], routes: [], mounts: [], schema: [], unresolved: [] };
    const first = [...lexed.errors].sort((a, b) => a.line - b.line)[0];
    if (first !== undefined) {
      this.brokenFrom = first.line;
      this.unresolved('other', first.line, first.message, lexed.stopped ? 'the file nests too deep: the rest was not read' : 'the file could not be read cleanly; facts after this point may be missing');
    }
  }

  /** The first line where the file stops reading cleanly (unbalanced brackets, unterminated text), or null. */
  private brokenFrom: number | null = null;

  unresolved(kind: UnresolvedFact['kind'], line: number, text: string, reason: string): void {
    if (this.facts.unresolved.length >= 200) return;
    this.facts.unresolved.push({ kind, line, text: unresolvedText(text), reason });
  }

  run(): LaravelFacts {
    this.readHeader();
    this.facts.namespace = this.namespace;
    this.readClasses();
    if (this.tokens.some((token) => token.kind === 'name' && this.isFacade(token, ROUTE_FACADE, 'route'))) this.scanRoutes(0, this.tokens.length, ROOT_GROUP);
    else this.scanRoutingCalls();
    this.readSchema();
    const brokenFrom = this.brokenFrom;
    if (brokenFrom !== null) {
      for (const route of this.facts.routes) {
        if (route.line < brokenFrom) continue;
        route.certainty = 'uncertain';
        route.reason = `the file does not read cleanly from line ${brokenFrom}: this route's path or group may be wrong`;
      }
    }
    return this.facts;
  }

  // -------------------------------------------------------------------------
  // Names
  // -------------------------------------------------------------------------

  /** Fully qualified class for a name as written, or null for self/static/parent and scalar types. */
  resolve(raw: string): string | null {
    if (raw.startsWith('\\')) return isPhpClassName(raw) ? raw.slice(1) : null;
    const lower = raw.toLowerCase();
    if (SPECIAL_CLASSES.has(lower) || SCALARS.has(lower)) return null;
    if (!isPhpClassName(raw)) return null;
    const slash = raw.indexOf('\\');
    const head = (slash === -1 ? raw : raw.slice(0, slash)).toLowerCase();
    const imported = this.imports.get(head);
    if (imported !== undefined) return slash === -1 ? imported : `${imported}${raw.slice(slash)}`;
    return this.namespace === null ? raw : `${this.namespace}\\${raw}`;
  }

  private isFacade(token: Token, fqcn: string, bare: string): boolean {
    const lower = token.value.toLowerCase();
    if (lower === `\\${bare}` || lower === `\\${fqcn}` || lower === fqcn) return true;
    if (lower !== bare) return false;
    const imported = this.imports.get(bare);
    // A bare facade name works through the global alias when nothing else is imported under it.
    return imported === undefined || imported.toLowerCase() === fqcn;
  }

  /** X::class at index, resolved (self::class and static::class: the class being read); null otherwise. */
  private classConstant(at: number): string | null {
    const token = this.tokens[at];
    if (token?.kind !== 'name' || !isPunct(this.tokens[at + 1], '::') || !isNameCI(this.tokens[at + 2], 'class')) return null;
    const lower = token.value.toLowerCase();
    if (lower === 'self' || lower === 'static') return this.currentClass;
    return this.resolve(token.value);
  }

  /** Cls::CONSTANT at index: the resolved class (self/static: the class being read) and the constant's name. */
  private constantReference(at: number): { class: string; constant: string } | null {
    const token = this.tokens[at];
    const constant = this.tokens[at + 2];
    if (token?.kind !== 'name' || !isPunct(this.tokens[at + 1], '::') || constant?.kind !== 'name' || isPunct(this.tokens[at + 3], '(')) return null;
    const lower = token.value.toLowerCase();
    const owner = lower === 'self' || lower === 'static' ? this.currentClass : this.resolve(token.value);
    return owner === null || !isIdentifier(constant.value) ? null : { class: owner, constant: constant.value };
  }

  // -------------------------------------------------------------------------
  // Namespace and use statements
  // -------------------------------------------------------------------------

  private readHeader(): void {
    const tokens = this.tokens;
    let depth = 0;
    let namespaceDepth = 0;
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]!;
      if (token.kind === 'punct') {
        if (token.value === '{') depth += 1;
        else if (token.value === '}') depth -= 1;
        continue;
      }
      if (token.kind !== 'name') continue;
      if (token.value === 'namespace' && depth === 0 && this.namespace === null) {
        const next = tokens[index + 1];
        if (next?.kind === 'name' && isPhpClassName(next.value)) {
          this.namespace = stripSlash(next.value);
          if (isPunct(tokens[index + 2], '{')) namespaceDepth = 1;
        }
        continue;
      }
      if (token.value === 'use' && depth === namespaceDepth) {
        const next = tokens[index + 1];
        if (next?.kind !== 'name' || next.value === 'function' || next.value === 'const') continue;
        index = this.readUse(index + 1);
      }
    }
  }

  /** Reads `A\B [as C], D\{E, F as G}` up to the semicolon; returns the semicolon's index. */
  private readUse(start: number): number {
    const tokens = this.tokens;
    let index = start;
    const clause = (prefix: string): void => {
      const name = tokens[index];
      if (name?.kind !== 'name') return;
      index += 1;
      let full = prefix === '' ? stripSlash(name.value) : `${prefix}\\${stripSlash(name.value)}`;
      if (isPunct(tokens[index], '\\') && isPunct(tokens[index + 1], '{')) {
        const close = tokens[index + 1]!.pair;
        index += 2;
        while (close > 0 && index < close) {
          if (isPunct(tokens[index], ',')) {
            index += 1;
            continue;
          }
          const before = index;
          clause(full);
          if (index === before) index += 1;
        }
        index = close + 1;
        return;
      }
      let alias = shortName(full);
      if (isNameCI(tokens[index], 'as') && tokens[index + 1]?.kind === 'name') {
        alias = tokens[index + 1]!.value;
        index += 2;
      }
      if (!isPhpClassName(full)) return;
      full = stripSlash(full);
      this.imports.set(alias.toLowerCase(), full);
    };
    while (index < tokens.length && !isPunct(tokens[index], ';')) {
      if (isPunct(tokens[index], ',')) {
        index += 1;
        continue;
      }
      const before = index;
      clause('');
      if (index === before) index += 1;
    }
    return index;
  }

  // -------------------------------------------------------------------------
  // Classes
  // -------------------------------------------------------------------------

  private readClasses(): void {
    const tokens = this.tokens;
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]!;
      if (token.kind !== 'name') continue;
      const keyword = token.value.toLowerCase();
      if (keyword !== 'class' && keyword !== 'interface' && keyword !== 'trait' && keyword !== 'enum') continue;
      const previous = tokens[index - 1];
      if (isPunct(previous, '::') || isPunct(previous, '->') || isPunct(previous, '?->') || isName(previous, 'new') || isName(previous, 'function')) continue;
      const nameToken = tokens[index + 1];
      if (nameToken?.kind !== 'name' || !isIdentifier(nameToken.value)) continue;
      let open = index + 2;
      let extendsName: string | null = null;
      while (open < tokens.length && !isPunct(tokens[open], '{') && !isPunct(tokens[open], ';')) {
        if (isNameCI(tokens[open], 'extends') && tokens[open + 1]?.kind === 'name' && extendsName === null) extendsName = this.resolve(tokens[open + 1]!.value);
        open += 1;
      }
      const body = tokens[open];
      if (!isPunct(body, '{') || body!.pair < 0) continue;
      let abstract = false;
      for (let back = index - 1; back >= 0 && tokens[back]?.kind === 'name' && MODIFIERS.has(tokens[back]!.value.toLowerCase()); back -= 1) {
        if (tokens[back]!.value.toLowerCase() === 'abstract') abstract = true;
      }
      const fqcn = this.namespace === null ? nameToken.value : `${this.namespace}\\${nameToken.value}`;
      const parsed: PhpClass = {
        name: nameToken.value,
        fqcn,
        type: keyword as PhpClass['type'],
        abstract,
        extends: extendsName,
        line: token.line,
        endLine: tokens[body!.pair]!.line,
        table: null,
        methods: [],
      };
      this.readMembers(parsed, open, body!.pair);
      this.facts.classes.push(parsed);
      index = body!.pair;
    }
  }

  private readMembers(owner: PhpClass, open: number, close: number): void {
    const tokens = this.tokens;
    const properties = new Map<string, string>();
    const methods: Array<{ method: PhpMethod; params: Param[]; bodyOpen: number }> = [];
    const tableConstants: Record<string, string> = {};
    let tableFromConstant: { constant: string; line: number } | null = null;
    this.currentClass = owner.fqcn;
    let index = open + 1;
    while (index < close) {
      const token = tokens[index]!;
      if (isName(token, 'const') && tokens[index + 1]?.kind === 'name' && isPunct(tokens[index + 2], '=')) {
        const name = tokens[index + 1]!.value;
        const value = tokens[index + 3]?.kind === 'string' && isPunct(tokens[index + 4], ';') ? literalOf(tokens, [index + 3, index + 4]) : null;
        if (/TABLE/i.test(name) && value !== null && isTableName(value)) tableConstants[name] = value;
        index = this.skipTo(index, close, ';') + 1;
        continue;
      }
      if (token.kind === 'var' && token.value === 'table' && isPunct(tokens[index + 1], '=') && isPunct(tokens[index + 5], ';')) {
        const reference = this.constantReference(index + 2);
        if (reference !== null && reference.class === owner.fqcn) tableFromConstant = { constant: reference.constant, line: token.line };
      }
      if (isName(token, 'function')) {
        const parsed = this.readMethodHeader(index, close);
        if (parsed === null) {
          index += 1;
          continue;
        }
        methods.push(parsed);
        index = parsed.end + 1;
        continue;
      }
      if (token.kind === 'var') {
        const declaration = this.propertyDeclaration(index);
        if (declaration !== null) {
          if (declaration.type !== null) properties.set(token.value, declaration.type);
          if (token.value === 'table' && isPunct(tokens[index + 1], '=') && tokens[index + 2]?.kind === 'string' && isPunct(tokens[index + 3], ';')) {
            const table = literalOf(tokens, [index + 2, index + 3]);
            if (table !== null && isTableName(table)) owner.table = { name: table, line: token.line };
            else if (table !== null) this.unresolved('other', token.line, '$table', 'the table name is not a plain name');
          }
          index = this.skipTo(index, close, ';') + 1;
          continue;
        }
      }
      if (isName(token, 'use')) {
        index = this.skipTo(index, close, ';') + 1;
        continue;
      }
      index = isOpener(token) && token.pair > index ? token.pair + 1 : index + 1;
    }
    if (Object.keys(tableConstants).length > 0) owner.tableConstants = tableConstants;
    if (owner.table === null && tableFromConstant !== null && tableConstants[tableFromConstant.constant] !== undefined) owner.table = { name: tableConstants[tableFromConstant.constant]!, line: tableFromConstant.line };
    // Constructor promotion and `$this->x = $param` assignments type the properties.
    const constructor = methods.find((entry) => entry.method.name.toLowerCase() === '__construct');
    if (constructor !== undefined) {
      const byName = new Map(constructor.params.map((param) => [param.name, param]));
      for (const param of constructor.params) if (param.promoted && param.type !== null) properties.set(param.name, param.type);
      if (constructor.bodyOpen >= 0) {
        const end = tokens[constructor.bodyOpen]!.pair;
        for (let at = constructor.bodyOpen; at < end; at += 1) {
          if (tokens[at]?.kind === 'var' && tokens[at]!.value === 'this' && isPunct(tokens[at + 1], '->') && tokens[at + 2]?.kind === 'name' && isPunct(tokens[at + 3], '=') && tokens[at + 4]?.kind === 'var' && isPunct(tokens[at + 5], ';')) {
            const param = byName.get(tokens[at + 4]!.value);
            if (param?.type != null) properties.set(tokens[at + 2]!.value, param.type);
          }
        }
      }
    }
    for (const { method, params, bodyOpen } of methods) {
      const constructorMethod = method.name.toLowerCase() === '__construct';
      for (const param of params) {
        if (param.type === null) continue;
        method.uses.push({ target: param.type, how: constructorMethod ? 'injection' : 'parameter', line: param.line });
      }
      if (bodyOpen >= 0) this.readBody(method, bodyOpen, tokens[bodyOpen]!.pair, properties);
      method.uses = dedupeUses(method.uses, owner.fqcn);
      owner.methods.push(method);
    }
  }

  private skipTo(index: number, limit: number, value: string): number {
    const tokens = this.tokens;
    let at = index;
    while (at < limit && !isPunct(tokens[at], value)) {
      const token = tokens[at]!;
      at = isOpener(token) && token.pair > at ? token.pair + 1 : at + 1;
    }
    return at;
  }

  /** A property declaration when the variable follows modifiers (and maybe a type): its resolved class type. */
  private propertyDeclaration(index: number): { type: string | null } | null {
    const tokens = this.tokens;
    let hasModifier = false;
    let type: string | null = null;
    for (let back = index - 1; back >= 0; back -= 1) {
      const token = tokens[back]!;
      if (token.kind === 'name') {
        if (MODIFIERS.has(token.value.toLowerCase())) hasModifier = true;
        else if (type === null && !hasModifier) type = this.resolve(token.value);
        continue;
      }
      if (token.kind === 'punct' && (token.value === '?' || token.value === '|' || token.value === '&')) continue;
      break;
    }
    return hasModifier ? { type } : null;
  }

  private readMethodHeader(index: number, limit: number): { method: PhpMethod; params: Param[]; bodyOpen: number; end: number } | null {
    const tokens = this.tokens;
    let at = index + 1;
    if (isPunct(tokens[at], '&')) at += 1;
    const nameToken = tokens[at];
    if (nameToken?.kind !== 'name' || !isPunct(tokens[at + 1], '(')) return null;
    const paramsOpen = at + 1;
    const paramsClose = tokens[paramsOpen]!.pair;
    if (paramsClose < 0) return null;
    let visibility: PhpMethod['visibility'] = 'public';
    let isStatic = false;
    for (let back = index - 1; back >= 0 && tokens[back]?.kind === 'name' && MODIFIERS.has(tokens[back]!.value.toLowerCase()); back -= 1) {
      const modifier = tokens[back]!.value.toLowerCase();
      if (modifier === 'protected' || modifier === 'private' || modifier === 'public') visibility = modifier;
      if (modifier === 'static') isStatic = true;
    }
    let end = paramsClose + 1;
    while (end < limit && !isPunct(tokens[end], '{') && !isPunct(tokens[end], ';')) end += 1;
    const bodyOpen = isPunct(tokens[end], '{') && tokens[end]!.pair > end ? end : -1;
    const close = bodyOpen >= 0 ? tokens[bodyOpen]!.pair : end;
    const method: PhpMethod = { name: nameToken.value, visibility, static: isStatic, line: nameToken.line, endLine: tokens[close]?.line ?? nameToken.line, uses: [], relations: [] };
    return { method, params: this.readParams(paramsOpen), bodyOpen, end: close };
  }

  private readParams(open: number): Param[] {
    const tokens = this.tokens;
    const params: Param[] = [];
    for (const [start, end] of splitArgs(tokens, open)) {
      let promoted = false;
      let type: string | null = null;
      let name: string | null = null;
      let line = tokens[start]!.line;
      for (let at = start; at < end; at += 1) {
        const token = tokens[at]!;
        if (token.kind === 'var') {
          name = token.value;
          line = token.line;
          break;
        }
        if (token.kind !== 'name') continue;
        const lower = token.value.toLowerCase();
        if (lower === 'public' || lower === 'protected' || lower === 'private') promoted = true;
        else if (!MODIFIERS.has(lower) && type === null) type = this.resolve(token.value);
      }
      if (name !== null) params.push({ name, type, promoted, line });
    }
    return params;
  }

  /** What one method body uses: new, static calls, the container, dispatch, injected properties; and relations. */
  private readBody(method: PhpMethod, open: number, close: number, properties: ReadonlyMap<string, string>): void {
    const tokens = this.tokens;
    const consumed = new Set<number>();
    for (let at = open + 1; at < close; at += 1) {
      const token = tokens[at]!;
      const previous = tokens[at - 1];
      const memberCall = isPunct(previous, '->') || isPunct(previous, '?->') || isPunct(previous, '::');
      if (token.kind === 'name') {
        const lower = token.value.toLowerCase();
        if (lower === 'new' && !consumed.has(at)) {
          const next = tokens[at + 1];
          if (next?.kind === 'name' && next.value.toLowerCase() !== 'class') {
            const target = this.resolve(next.value);
            if (target !== null) method.uses.push({ target, how: 'new', line: token.line });
          } else if (next?.kind === 'var') {
            this.unresolved('use', token.line, `new $${next.value}`, 'the class is chosen at runtime (a variable)');
          }
          continue;
        }
        if (isPunct(tokens[at + 1], '::') && tokens[at + 2]?.kind === 'name' && isPunct(tokens[at + 3], '(') && !memberCall) {
          const target = this.resolve(token.value);
          if (target !== null) method.uses.push({ target, how: DISPATCH_METHODS.has(tokens[at + 2]!.value.toLowerCase()) ? 'dispatch' : 'static', line: token.line });
          continue;
        }
        if (isPunct(tokens[at + 1], '(') && !isName(previous, 'function')) {
          const container = (lower === 'app' || lower === 'resolve') && !memberCall;
          const make = (lower === 'make' || lower === 'makewith') && memberCall;
          if (container || make) {
            this.containerArgument(method, at + 1);
            continue;
          }
          if ((lower === 'dispatch' || lower === 'dispatch_sync') && !memberCall) {
            const first = splitArgs(tokens, at + 1)[0];
            if (first !== undefined && isName(tokens[first[0]], 'new') && tokens[first[0] + 1]?.kind === 'name') {
              const target = this.resolve(tokens[first[0] + 1]!.value);
              if (target !== null) method.uses.push({ target, how: 'dispatch', line: token.line });
              consumed.add(first[0]);
            } else if (first !== undefined && tokens[first[0]]?.kind === 'var') {
              this.unresolved('use', token.line, `dispatch($${tokens[first[0]]!.value})`, 'the job is chosen at runtime (a variable)');
            }
          }
        }
        continue;
      }
      if (token.kind !== 'var') continue;
      if (token.value !== 'this' && isPunct(tokens[at + 1], '::') && tokens[at + 2]?.kind === 'name' && isPunct(tokens[at + 3], '(')) {
        this.unresolved('use', token.line, `$${token.value}::${tokens[at + 2]!.value}()`, 'the class is chosen at runtime (a variable)');
        continue;
      }
      if (token.value === 'this' && (isPunct(tokens[at + 1], '->') || isPunct(tokens[at + 1], '?->')) && tokens[at + 2]?.kind === 'name') {
        const member = tokens[at + 2]!.value;
        if (isPunct(tokens[at + 3], '(')) {
          if (RELATION_KINDS.has(member)) this.readRelation(method, member, at + 3, tokens[at + 2]!.line);
          continue;
        }
        const type = properties.get(member);
        if (type !== undefined) method.uses.push({ target: type, how: 'injection', line: tokens[at + 2]!.line });
      }
    }
  }

  private containerArgument(method: PhpMethod, open: number): void {
    const tokens = this.tokens;
    const first = splitArgs(tokens, open)[0];
    if (first === undefined) return;
    const target = this.classConstant(first[0]);
    if (target !== null && first[1] - first[0] === 3) {
      method.uses.push({ target, how: 'container', line: tokens[first[0]]!.line });
      return;
    }
    const literal = literalOf(tokens, first);
    if (literal !== null && literal.includes('\\') && isPhpClassName(literal)) {
      method.uses.push({ target: stripSlash(literal), how: 'container', line: tokens[first[0]]!.line });
      return;
    }
    if (tokens[first[0]]?.kind === 'var' && first[1] - first[0] === 1) this.unresolved('use', tokens[first[0]]!.line, `app($${tokens[first[0]]!.value})`, 'the class is chosen at runtime (a variable)');
  }

  private readRelation(method: PhpMethod, kind: string, open: number, line: number): void {
    const tokens = this.tokens;
    const args = splitArgs(tokens, open);
    if (kind === 'morphTo') {
      const name = literalOf(tokens, args[0]);
      method.relations.push({ kind, method: method.name, target: null, morph: name !== null && isIdentifier(name) ? name : method.name, line });
      return;
    }
    const first = args[0];
    let target: string | null = null;
    if (first !== undefined) {
      const constant = first[1] - first[0] === 3 ? this.classConstant(first[0]) : null;
      const literal = literalOf(tokens, first);
      if (constant !== null) target = constant;
      else if (literal !== null && isPhpClassName(literal)) target = stripSlash(literal);
    }
    if (target === null) {
      this.unresolved('relation', line, `${kind}() in ${method.name}`, 'the related model is not written as X::class or a class name');
      return;
    }
    const morphName = kind.startsWith('morph') ? literalOf(tokens, args[1]) : null;
    method.relations.push({ kind, method: method.name, target, morph: morphName !== null && isIdentifier(morphName) ? morphName : null, line });
  }

  // -------------------------------------------------------------------------
  // Routes and mounts
  // -------------------------------------------------------------------------

  private scanRoutes(start: number, end: number, group: Group): void {
    const tokens = this.tokens;
    let index = start;
    while (index < end) {
      const token = tokens[index]!;
      if (token.kind === 'name') {
        const lower = token.value.toLowerCase();
        if (isPunct(tokens[index + 1], '::') && tokens[index + 2]?.kind === 'name' && isPunct(tokens[index + 3], '(') && this.isFacade(token, ROUTE_FACADE, 'route') && !isPunct(tokens[index - 1], '->')) {
          index = this.readChain(index, group);
          continue;
        }
        if (CONDITIONS.has(lower) && isPunct(tokens[index + 1], '(') && tokens[index + 1]!.pair > 0) {
          const condition = tokens[index + 1]!.pair;
          const reason = this.conditionReason(lower, index + 1, condition);
          index = this.scanBlock(condition + 1, end, { ...group, condition: reason });
          continue;
        }
        if (lower === 'else' && !isName(tokens[index + 1], 'if')) {
          index = this.scanBlock(index + 1, end, { ...group, condition: group.condition ?? 'registered only when a condition does not hold' });
          continue;
        }
        if ((lower === 'require' || lower === 'require_once' || lower === 'include' || lower === 'include_once') && !isPunct(tokens[index - 1], '->')) {
          const stop = this.skipTo(index + 1, end, ';');
          this.addMount([index + 1, stop], group, token.line);
          index = stop + 1;
          continue;
        }
      }
      if (token.kind === 'var' && token.value === 'this' && isPunct(tokens[index + 1], '->') && isName(tokens[index + 2], 'loadRoutesFrom') && isPunct(tokens[index + 3], '(')) {
        const first = splitArgs(tokens, index + 3)[0];
        if (first !== undefined) this.addMount(first, group, token.line);
        index = tokens[index + 3]!.pair + 1;
        continue;
      }
      if (isName(token, 'withRouting') && isPunct(tokens[index + 1], '(') && tokens[index + 1]!.pair > 0) {
        this.readWithRouting(index + 1);
        index = tokens[index + 1]!.pair + 1;
        continue;
      }
      index += 1;
    }
  }

  /** Scans the block or single statement that starts at `at` with the given group; returns the index after it. */
  private scanBlock(at: number, end: number, group: Group): number {
    const tokens = this.tokens;
    if (isPunct(tokens[at], '{') && tokens[at]!.pair > at) {
      this.scanRoutes(at + 1, tokens[at]!.pair, group);
      return tokens[at]!.pair + 1;
    }
    if (isPunct(tokens[at], ':')) return at + 1;
    const stop = this.skipTo(at, end, ';');
    this.scanRoutes(at, stop, group);
    return stop + 1;
  }

  private conditionReason(keyword: string, open: number, close: number): string {
    if (keyword === 'foreach' || keyword === 'for' || keyword === 'while') return 'registered in a loop: the paths may differ at runtime';
    for (let at = open; at < close; at += 1) {
      const token = this.tokens[at]!;
      if (token.kind !== 'name') continue;
      if (token.value === 'environment' && isPunct(this.tokens[at + 1], '(')) {
        const environment = literalOf(this.tokens, splitArgs(this.tokens, at + 1)[0]);
        if (environment !== null && isLabel(environment)) return `registered only in the ${environment} environment`;
      }
      if (token.value === 'isLocal') return 'registered only in the local environment';
      if (token.value === 'isProduction') return 'registered only in production';
    }
    return 'registered only when a condition holds';
  }

  /** Reads Route::a(...)->b(...)->...; returns the index after the chain. */
  private readChain(start: number, group: Group): number {
    const tokens = this.tokens;
    const calls: Call[] = [];
    let at = start + 2;
    for (;;) {
      const name = tokens[at];
      const open = at + 1;
      if (name?.kind !== 'name' || !isPunct(tokens[open], '(') || tokens[open]!.pair < 0) break;
      calls.push({ name: name.value, lower: name.value.toLowerCase(), open, line: name.line });
      at = tokens[open]!.pair + 1;
      if ((isPunct(tokens[at], '->') || isPunct(tokens[at], '?->')) && tokens[at + 1]?.kind === 'name') {
        at += 1;
        continue;
      }
      break;
    }
    if (calls.length === 0) return start + 1;
    const verb = calls.findIndex((call) => VERBS.has(call.lower) || RESOURCES.has(call.lower) || call.lower === 'view' || call.lower === 'redirect' || call.lower === 'permanentredirect');
    const groupAt = calls.findIndex((call) => call.lower === 'group');
    if (verb >= 0 && (groupAt < 0 || verb < groupAt)) {
      const attributes = this.applyAttributes(group, calls.slice(0, verb));
      this.addRoute(calls[verb]!, attributes, calls.slice(verb + 1), start);
    } else if (groupAt >= 0) {
      const call = calls[groupAt]!;
      let attributes = this.applyAttributes(group, calls.slice(0, groupAt));
      const args = splitArgs(tokens, call.open);
      let target = args[0];
      if (groupAt === 0 && args.length >= 2 && isPunct(tokens[args[0]![0]], '[')) {
        attributes = this.applyArrayAttributes(attributes, args[0]![0]);
        target = args[args.length - 1];
      }
      if (target !== undefined) {
        const body = this.closureBody(target);
        if (body !== null) this.scanRoutes(body + 1, tokens[body]!.pair, attributes);
        else this.addMount(target, attributes, tokens[start]!.line);
      }
    }
    return at;
  }

  /** The index of a closure's body brace when the range is `function (...) [use (...)] [: T] {` or `static function`. */
  private closureBody(range: [number, number]): number | null {
    const tokens = this.tokens;
    let at = range[0];
    if (isName(tokens[at], 'static')) at += 1;
    if (!isName(tokens[at], 'function')) return null;
    for (; at < range[1]; at += 1) if (isPunct(tokens[at], '{') && tokens[at]!.pair > at) return at;
    return null;
  }

  private applyAttributes(group: Group, calls: readonly Call[]): Group {
    let next = group;
    for (const call of calls) {
      const args = splitArgs(this.tokens, call.open);
      next = this.applyAttribute(next, call.lower, args, call.line);
    }
    return next;
  }

  private applyAttribute(group: Group, key: string, args: Array<[number, number]>, line: number): Group {
    const tokens = this.tokens;
    if (key === 'prefix') {
      const value = literalOf(tokens, args[0]);
      if (value === null) {
        this.unresolved('route', line, 'prefix(...)', 'the prefix is not a plain string: the routes below may have other paths');
        return { ...group, condition: group.condition ?? 'the group prefix is computed at runtime' };
      }
      const clean = cleanPath(value);
      return clean === null ? group : { ...group, prefix: joinUri(group.prefix, clean) };
    }
    if (key === 'middleware') return { ...group, middleware: [...group.middleware, ...args.flatMap((range) => this.middlewareNames(range))] };
    if (key === 'name' || key === 'as') {
      const value = literalOf(tokens, args[0]);
      return value !== null && isLabel(value) ? { ...group, name: group.name + value } : group;
    }
    if (key === 'namespace') {
      const value = literalOf(tokens, args[0]);
      if (value === null || !isPhpClassName(value)) return group;
      const namespace = value.startsWith('\\') || group.namespace === null ? stripSlash(value) : `${group.namespace}\\${value}`;
      return { ...group, namespace };
    }
    if (key === 'controller') {
      const range = args[0];
      const target = range !== undefined && range[1] - range[0] === 3 ? this.classConstant(range[0]) : null;
      const literal = literalOf(tokens, range);
      return { ...group, controller: target ?? (literal !== null && isPhpClassName(literal) ? stripSlash(literal) : group.controller) };
    }
    return group;
  }

  /** Route::group(['prefix' => ..., 'middleware' => ..., 'as' => ..., 'namespace' => ...], ...). */
  private applyArrayAttributes(group: Group, open: number): Group {
    const tokens = this.tokens;
    let next = group;
    for (const [start, end] of splitArgs(tokens, open)) {
      const key = tokens[start];
      if (key?.kind !== 'string' || !isPunct(tokens[start + 1], '=>')) continue;
      next = this.applyAttribute(next, key.value.toLowerCase(), [[start + 2, end]], key.line);
    }
    return next;
  }

  private middlewareNames(range: [number, number]): string[] {
    const tokens = this.tokens;
    if (isPunct(tokens[range[0]], '[')) return splitArgs(tokens, range[0]).flatMap((element) => this.middlewareNames(element));
    const constant = range[1] - range[0] === 3 ? this.classConstant(range[0]) : null;
    if (constant !== null) return [shortName(constant)];
    const literal = literalOf(tokens, range);
    if (literal !== null && isLabel(literal)) return [literal];
    return [];
  }

  private addRoute(call: Call, group: Group, modifiers: readonly Call[], start: number): void {
    const tokens = this.tokens;
    const args = splitArgs(tokens, call.open);
    let middleware = group.middleware;
    let name = group.name === '' ? null : group.name;
    let only: Set<string> | null = null;
    let except: Set<string> | null = null;
    for (const modifier of modifiers) {
      const modifierArgs = splitArgs(tokens, modifier.open);
      if (modifier.lower === 'middleware') middleware = [...middleware, ...modifierArgs.flatMap((range) => this.middlewareNames(range))];
      if (modifier.lower === 'name') {
        const value = literalOf(tokens, modifierArgs[0]);
        if (value !== null && isLabel(value)) name = group.name + value;
      }
      if (modifier.lower === 'only' || modifier.lower === 'except') {
        const names = new Set(modifierArgs.flatMap((range) => this.stringList(range)));
        if (modifier.lower === 'only') only = names;
        else except = names;
      }
    }
    const base = { middleware: [...new Set(middleware)].slice(0, 50), name, certainty: group.condition === null ? ('exact' as const) : ('uncertain' as const), ...(group.condition === null ? {} : { reason: group.condition }) };
    if (RESOURCES.has(call.lower)) {
      this.addResources(call, args, group, base, only, except);
      return;
    }
    let methods: string[];
    let uriRange: [number, number] | undefined;
    let actionRange: [number, number] | undefined;
    if (call.lower === 'match') {
      methods = args[0] !== undefined ? this.stringList(args[0]).map((method) => method.toUpperCase()).filter((method) => /^[A-Z]+$/.test(method)) : [];
      uriRange = args[1];
      actionRange = args[2];
    } else {
      methods = [call.lower === 'any' || call.lower === 'redirect' || call.lower === 'permanentredirect' ? 'ANY' : call.lower === 'view' ? 'GET' : call.lower.toUpperCase()];
      uriRange = args[0];
      actionRange = args[1];
    }
    const uri = literalOf(tokens, uriRange);
    const clean = uri === null ? null : cleanPath(uri === '' ? '/' : uri);
    if (clean === null || methods.length === 0) {
      this.unresolved('route', tokens[start]!.line, `Route::${call.name}(${uriRange === undefined ? '' : this.rangeText(uriRange)})`, uri === null ? 'the path is not a plain string' : 'the path is not a URL path pattern');
      return;
    }
    let action: RouteAction;
    if (call.lower === 'view') action = { kind: 'view' };
    else if (call.lower === 'redirect' || call.lower === 'permanentredirect') action = { kind: 'redirect' };
    else action = this.readAction(actionRange, group, call.line);
    this.facts.routes.push({ methods, uri: joinUri(group.prefix, clean), action, line: tokens[start]!.line, ...base });
  }

  private addResources(call: Call, args: Array<[number, number]>, group: Group, base: Omit<PhpRoute, 'methods' | 'uri' | 'action' | 'line'>, only: Set<string> | null, except: Set<string> | null): void {
    const tokens = this.tokens;
    const api = call.lower.startsWith('api');
    const pairs: Array<[string | null, string | null]> = [];
    if (call.lower === 'resources' || call.lower === 'apiresources') {
      if (args[0] !== undefined && isPunct(tokens[args[0][0]], '[')) {
        for (const [start, end] of splitArgs(tokens, args[0][0])) {
          const key = tokens[start];
          if (key?.kind === 'string' && isPunct(tokens[start + 1], '=>')) pairs.push([key.value, end - start === 5 ? this.classConstant(start + 2) : null]);
        }
      }
    } else {
      const controller = args[1] !== undefined && args[1][1] - args[1][0] === 3 ? this.classConstant(args[1][0]) : null;
      pairs.push([literalOf(tokens, args[0]), controller]);
    }
    for (const [resource, controller] of pairs) {
      const clean = resource === null ? null : cleanPath(resource.replace(/\./g, '/'));
      if (resource === null || clean === null || controller === null) {
        this.unresolved('route', call.line, `Route::${call.name}(...)`, 'the resource name or controller is not written plainly');
        continue;
      }
      const parts = resource.split('.');
      let path = '';
      parts.forEach((part, at) => {
        path = joinUri(path, part);
        if (at < parts.length - 1) path = joinUri(path, `{${singular(part)}}`);
      });
      const parameter = `{${singular(parts[parts.length - 1]!)}}`;
      for (const [action, verb, suffix, fullOnly] of RESOURCE_ACTIONS) {
        if (fullOnly && api) continue;
        if (only !== null && !only.has(action)) continue;
        if (except !== null && except.has(action)) continue;
        const uri = joinUri(group.prefix, path, suffix.replace('{}', parameter));
        this.facts.routes.push({
          methods: [verb],
          uri,
          action: { kind: 'controller', class: controller, method: action },
          line: call.line,
          ...base,
          certainty: base.certainty === 'uncertain' ? 'uncertain' : 'inferred',
          reason: base.reason ?? `expanded from Route::${call.name}`,
        });
      }
    }
  }

  private stringList(range: [number, number]): string[] {
    const tokens = this.tokens;
    if (isPunct(tokens[range[0]], '[')) return splitArgs(tokens, range[0]).flatMap((element) => this.stringList(element));
    const literal = literalOf(tokens, range);
    return literal !== null && isIdentifier(literal) ? [literal] : [];
  }

  private readAction(range: [number, number] | undefined, group: Group, line: number): RouteAction {
    const tokens = this.tokens;
    if (range === undefined) {
      if (group.controller !== null) return { kind: 'none' };
      this.unresolved('route', line, 'route without an action', 'no handler is given');
      return { kind: 'none' };
    }
    const first = tokens[range[0]]!;
    if (isPunct(first, '[') && first.pair === range[1] - 1) {
      const elements = splitArgs(tokens, range[0]);
      if (elements.length === 2) {
        const [classRange, methodRange] = elements as [[number, number], [number, number]];
        const target = classRange[1] - classRange[0] === 3 ? this.classConstant(classRange[0]) : (() => {
          const literal = literalOf(tokens, classRange);
          return literal !== null && isPhpClassName(literal) ? stripSlash(literal) : null;
        })();
        const method = literalOf(tokens, methodRange);
        if (target !== null && method !== null && isIdentifier(method)) return { kind: 'controller', class: target, method };
      }
    }
    if (range[1] - range[0] === 3) {
      const target = this.classConstant(range[0]);
      if (target !== null) return { kind: 'controller', class: target, method: '__invoke' };
    }
    const literal = literalOf(tokens, range);
    if (literal !== null) {
      const at = literal.indexOf('@');
      if (at > 0) {
        const className = literal.slice(0, at);
        const method = literal.slice(at + 1);
        if (isPhpClassName(className) && isIdentifier(method)) {
          const target = className.startsWith('\\') || group.namespace === null ? stripSlash(className) : `${group.namespace}\\${className}`;
          return { kind: 'controller', class: target, method };
        }
      } else if (group.controller !== null && isIdentifier(literal)) {
        return { kind: 'controller', class: group.controller, method: literal };
      }
    }
    if (isName(first, 'function') || isName(first, 'fn') || isName(first, 'static')) return { kind: 'closure' };
    this.unresolved('route', line, this.rangeText(range), 'the route handler could not be read');
    return { kind: 'none' };
  }

  /** A mount of a route file: group(base_path('...')), require __DIR__.'/x.php', loadRoutesFrom(...). */
  private addMount(range: [number, number], group: Group, line: number, context?: string): void {
    const file = this.pathExpression(range);
    const mount: PhpMount = { file: null, prefix: group.prefix, middleware: [...new Set(group.middleware)].slice(0, 50), line, certainty: group.condition === null ? 'exact' : 'uncertain', ...(group.condition === null ? {} : { reason: group.condition }) };
    if (context !== undefined) mount.context = context;
    if (file === null) {
      this.unresolved('file', line, this.rangeText(range), 'the route file path is computed in a way the scanner does not read');
      return;
    }
    if (file === 'outside') {
      this.unresolved('file', line, this.rangeText(range), 'the route file is outside the repository: not read');
      return;
    }
    mount.file = file;
    this.facts.mounts.push(mount);
  }

  /** Evaluates base_path('x'), app_path('x'), __DIR__ . '/x', dirname(__DIR__) . '/x' and plain strings to a repo-relative path. */
  private pathExpression(range: [number, number]): string | null | 'outside' {
    const tokens = this.tokens;
    const directory = path.posix.dirname(this.file);
    let result = '';
    let at = range[0];
    while (at < range[1]) {
      const token = tokens[at]!;
      if (isPunct(token, '.') || isPunct(token, '(') || isPunct(token, ')')) {
        at += 1;
        continue;
      }
      if (token.kind === 'string' && token.dynamic !== true) {
        result += token.value;
        at += 1;
        continue;
      }
      if (isName(token, '__DIR__')) {
        result += directory;
        at += 1;
        continue;
      }
      if ((isName(token, 'base_path') || isName(token, 'app_path') || isName(token, 'dirname')) && isPunct(tokens[at + 1], '(')) {
        const close = tokens[at + 1]!.pair;
        const inner = splitArgs(tokens, at + 1)[0];
        if (token.value === 'dirname') {
          if (inner === undefined || !isName(tokens[inner[0]], '__DIR__') || inner[1] - inner[0] !== 1) return null;
          result += path.posix.dirname(directory);
        } else {
          const literal = inner === undefined ? '' : literalOf(tokens, inner);
          if (literal === null) return null;
          result += token.value === 'app_path' ? `app/${literal}` : literal;
        }
        at = close + 1;
        continue;
      }
      return null;
    }
    if (result === '') return null;
    const normalised = path.posix.normalize(result.replace(/\\/g, '/').replace(/^\.\//, ''));
    if (normalised.startsWith('..') || path.posix.isAbsolute(normalised) || /^[A-Za-z]:/.test(normalised)) return 'outside';
    return normalised.replace(/^\/+/, '');
  }

  /** bootstrap/app.php: ->withRouting(web: ..., api: ..., apiPrefix: '...'). */
  private readWithRouting(open: number): void {
    const tokens = this.tokens;
    const named = new Map<string, [number, number]>();
    for (const [start, end] of splitArgs(tokens, open)) {
      if (tokens[start]?.kind === 'name' && isPunct(tokens[start + 1], ':')) named.set(tokens[start]!.value, [start + 2, end]);
    }
    const apiPrefixRange = named.get('apiPrefix');
    const apiPrefix = apiPrefixRange === undefined ? 'api' : (literalOf(tokens, apiPrefixRange) ?? 'api');
    const web = named.get('web');
    const api = named.get('api');
    if (web !== undefined) this.addMount(web, { ...ROOT_GROUP, middleware: ['web'] }, tokens[web[0]]!.line, 'web');
    if (api !== undefined) this.addMount(api, { ...ROOT_GROUP, prefix: joinUri(cleanPath(apiPrefix) ?? 'api'), middleware: ['api'] }, tokens[api[0]]!.line, 'api');
  }

  /** Files without Route:: chains may still mount route files (loadRoutesFrom, withRouting). */
  private scanRoutingCalls(): void {
    const tokens = this.tokens;
    if (tokens.some((token) => token.kind === 'name' && (token.value === 'loadRoutesFrom' || token.value === 'withRouting'))) this.scanRoutes(0, tokens.length, ROOT_GROUP);
  }

  private rangeText(range: [number, number]): string {
    const parts: string[] = [];
    for (let at = range[0]; at < range[1] && parts.length < 12; at += 1) {
      const token = this.tokens[at]!;
      // A string is shown only when it is name- or path-shaped: never a value.
      parts.push(token.kind === 'string' ? (token.dynamic !== true && shownString(token.value) ? `'${token.value}'` : "'…'") : token.kind === 'var' ? `$${token.value}` : token.value);
    }
    return parts.join(' ');
  }

  // -------------------------------------------------------------------------
  // Migrations
  // -------------------------------------------------------------------------

  private readSchema(): void {
    const tokens = this.tokens;
    if (!tokens.some((token) => token.kind === 'name' && this.isFacade(token, SCHEMA_FACADE, 'schema'))) return;
    const down: Array<[number, number]> = [];
    for (let at = 0; at < tokens.length; at += 1) {
      if (isName(tokens[at], 'function') && isName(tokens[at + 1], 'down') && isPunct(tokens[at + 2], '(')) {
        let open = tokens[at + 2]!.pair + 1;
        while (open < tokens.length && !isPunct(tokens[open], '{') && !isPunct(tokens[open], ';')) open += 1;
        if (isPunct(tokens[open], '{') && tokens[open]!.pair > open) down.push([open, tokens[open]!.pair]);
      }
    }
    for (let at = 0; at < tokens.length; at += 1) {
      const token = tokens[at]!;
      if (token.kind !== 'name' || !isPunct(tokens[at + 1], '::') || !this.isFacade(token, SCHEMA_FACADE, 'schema')) continue;
      let call = at + 2;
      if (isName(tokens[call], 'connection') && isPunct(tokens[call + 1], '(') && tokens[call + 1]!.pair > 0) {
        const after = tokens[call + 1]!.pair + 1;
        if (!isPunct(tokens[after], '->')) continue;
        call = after + 1;
      }
      const op = tokens[call];
      if (op?.kind !== 'name' || !isPunct(tokens[call + 1], '(')) continue;
      const kind = op.value === 'create' ? 'create' : op.value === 'table' ? 'table' : op.value === 'rename' ? 'rename' : op.value === 'drop' || op.value === 'dropIfExists' ? 'drop' : null;
      if (kind === null) continue;
      const args = splitArgs(tokens, call + 1);
      const table = literalOf(tokens, args[0]);
      const reference = table === null && args[0] !== undefined && args[0][1] - args[0][0] === 3 ? this.constantReference(args[0][0]) : null;
      if ((table === null || !isTableName(table)) && reference === null) {
        this.unresolved('other', op.line, `Schema::${op.value}(...)`, 'the table name is neither a plain string nor a class constant');
        continue;
      }
      const up = !down.some(([open, close]) => at > open && at < close);
      const entry: SchemaOp = { op: kind, table: reference === null ? table : null, line: op.line, up };
      if (reference !== null) entry.tableRef = reference;
      if (kind === 'rename') {
        const to = literalOf(tokens, args[1]);
        if (to === null || !isTableName(to)) continue;
        entry.to = to;
      }
      this.facts.schema.push(entry);
    }
  }
}

interface Param {
  name: string;
  type: string | null;
  promoted: boolean;
  line: number;
}

interface Call {
  name: string;
  lower: string;
  open: number;
  line: number;
}

interface Group {
  prefix: string;
  middleware: string[];
  name: string;
  namespace: string | null;
  controller: string | null;
  /** Why routes here are uncertain (a condition or a loop), or null. */
  condition: string | null;
}

const ROOT_GROUP: Group = { prefix: '', middleware: [], name: '', namespace: null, controller: null, condition: null };

function dedupeUses(uses: readonly PhpUse[], self: string): PhpUse[] {
  const seen = new Map<string, PhpUse>();
  const selfLower = self.toLowerCase();
  for (const use of uses) {
    if (use.target.toLowerCase() === selfLower) continue;
    const key = `${use.target.toLowerCase()}|${use.how}`;
    const known = seen.get(key);
    if (known === undefined || use.line < known.line) seen.set(key, use);
  }
  return [...seen.values()].sort((a, b) => a.line - b.line || a.target.localeCompare(b.target));
}

export function extractLaravel(file: string, text: string, context: ExtractContext): LaravelFacts {
  return new PhpFile(file, text, context).run();
}

const LARAVEL_DIRS = /^(app|routes|database\/migrations)\//;

export const laravelExtractor: MapExtractor<LaravelFacts> = {
  id: 'laravel',
  version: '1',
  detect(paths) {
    const set = new Set(paths);
    if (set.has('artisan')) return true;
    return set.has('composer.json') && paths.some((file) => file.startsWith('app/') && file.endsWith('.php'));
  },
  wants(file) {
    if (!file.endsWith('.php') || file.endsWith('.blade.php') || /(^|\/)\.[^/]+\//.test(file)) return false;
    return LARAVEL_DIRS.test(file) || file === 'bootstrap/app.php' || /routes?[^/]*\.php$/i.test(file.slice(file.lastIndexOf('/') + 1));
  },
  extract: extractLaravel,
  measure(facts) {
    const methods = facts.classes.reduce((sum, entry) => sum + entry.methods.length, 0);
    const uses = facts.classes.reduce((sum, entry) => sum + entry.methods.reduce((inner, method) => inner + method.uses.length + method.relations.length, 0), 0);
    return { nodes: facts.classes.length + methods + facts.routes.length + facts.schema.length, edges: uses + facts.routes.length };
  },
};
