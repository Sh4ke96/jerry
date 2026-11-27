import path from 'node:path';
import type { MapCertainty, MapNodeKind } from '@jerry/contracts';
import { weaker, type MapBuilder } from './builder.js';
import { joinUri, type LaravelFacts, type PhpClass, type PhpMount, type PhpRelation } from './laravel.js';
import type { LinkedFile } from './types.js';

/**
 * Links the Laravel facts of one repository: classes become controllers, models or classes (with a
 * role from their folder), routes are mounted under their provider's prefix and context and
 * handed to actions, uses and relations become edges (or unresolved items when the target is
 * missing), migrations become tables, and models are stored in tables.
 */

interface ClassEntry {
  cls: PhpClass;
  file: string;
  kind: MapNodeKind;
  id: string;
}

const FRAMEWORK_MODELS = new Set([
  'illuminate\\database\\eloquent\\model',
  'illuminate\\foundation\\auth\\user',
  'illuminate\\database\\eloquent\\relations\\pivot',
  'illuminate\\database\\eloquent\\relations\\morphpivot',
  'mongodb\\laravel\\eloquent\\model',
  'jenssegers\\mongodb\\eloquent\\model',
]);

const ROLE_FOLDERS: Record<string, string> = {
  services: 'service',
  jobs: 'job',
  observers: 'observer',
  notifications: 'notification',
  listeners: 'listener',
  events: 'event',
  mail: 'mail',
  policies: 'policy',
  middleware: 'middleware',
  requests: 'form-request',
  resources: 'resource',
  commands: 'command',
  console: 'command',
  providers: 'provider',
  exceptions: 'exception',
  rules: 'rule',
  enums: 'enum',
  integrations: 'integration',
  exports: 'export',
  imports: 'import',
  dtos: 'dto',
  helpers: 'helper',
  scopes: 'scope',
  traits: 'trait',
  interfaces: 'interface',
  consts: 'constants',
  casts: 'cast',
  actions: 'action',
  repositories: 'repository',
  controllers: 'controller',
  models: 'model-support',
};

const IRREGULAR: Record<string, string> = { person: 'people', man: 'men', woman: 'women', child: 'children', tooth: 'teeth', foot: 'feet', mouse: 'mice', goose: 'geese', ox: 'oxen' };
const UNCOUNTABLE = new Set(['audio', 'data', 'equipment', 'feedback', 'information', 'metadata', 'money', 'news', 'rice', 'series', 'sheep', 'species', 'fish', 'deer', 'staff', 'traffic', 'knowledge', 'software', 'hardware']);

/** English plural of one word, close to Laravel's pluralizer. */
export function pluralWord(word: string): string {
  const lower = word.toLowerCase();
  if (UNCOUNTABLE.has(lower)) return word;
  if (IRREGULAR[lower] !== undefined) return IRREGULAR[lower];
  if (/(quiz)$/i.test(word)) return `${word}zes`;
  if (/(matr|vert|ind)(ix|ex)$/i.test(word)) return word.replace(/(ix|ex)$/i, 'ices');
  if (/(x|ch|ss|sh|s|z)$/i.test(word)) return `${word}es`;
  if (/([^aeiouy]|qu)y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  if (/([^f])fe$/i.test(word)) return `${word.slice(0, -2)}ves`;
  if (/([lr])f$/i.test(word)) return `${word.slice(0, -1)}ves`;
  return `${word}s`;
}

/** Laravel's default table of a model: snake case of the class name with its last word plural ("CartItem" -> "cart_items"). */
export function conventionalTable(className: string): string {
  const words = className.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z0-9]+/g) ?? [className];
  const last = words.length - 1;
  return words.map((word, index) => (index === last ? pluralWord(word) : word).toLowerCase()).join('_');
}

const lower = (text: string): string => text.toLowerCase();
const shortName = (fqcn: string): string => fqcn.slice(fqcn.lastIndexOf('\\') + 1);
const rootOf = (fqcn: string): string => lower(fqcn.split('\\')[0] ?? '');
const contextId = (text: string): string => lower(text).replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'root';

function roleOf(file: string, cls: PhpClass): string {
  if (cls.type !== 'class') return cls.type;
  const segments = path.posix.dirname(file).split('/');
  const inApp = segments[0] === 'app' ? segments.slice(1) : segments;
  for (let index = inApp.length - 1; index >= 0; index -= 1) {
    const role = ROLE_FOLDERS[lower(inApp[index]!)];
    if (role !== undefined) return role;
  }
  const first = inApp[0];
  if (first === undefined || first === '' || first === '.') return 'class';
  return first.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** The readable name of a class: its short name, with the parent namespace when the short name is generic ("Carts\Controller"). */
function displayName(fqcn: string): string {
  const parts = fqcn.split('\\');
  const last = parts[parts.length - 1]!;
  if (parts.length > 1 && /^(Controller|Resource|Request|Service|Model|Job|Handler|Index)$/.test(last)) return `${parts[parts.length - 2]}\\${last}`;
  return last;
}

interface MountUse {
  prefix: string;
  middleware: string[];
  context: { id: string; name: string } | null;
  certainty: MapCertainty;
  reason?: string;
  by: string | null;
}

export function linkLaravel(builder: MapBuilder, repo: string, key: string, files: ReadonlyArray<LinkedFile<LaravelFacts>>): void {
  const classes = new Map<string, ClassEntry>();
  for (const { path: file, facts } of files) {
    for (const unresolved of facts.unresolved) builder.addUnresolved(repo, file, unresolved.line, unresolved.kind, unresolved.text, unresolved.reason);
    for (const cls of facts.classes) {
      const known = classes.get(lower(cls.fqcn));
      if (known !== undefined) {
        builder.addUnresolved(repo, file, cls.line, 'other', cls.fqcn, `the class is declared twice; the map uses ${known.file}`);
        continue;
      }
      classes.set(lower(cls.fqcn), { cls, file, kind: 'class', id: '' });
    }
  }
  const roots = new Set([...classes.values()].map((entry) => rootOf(entry.cls.fqcn)));
  const isExternal = (fqcn: string): boolean => !roots.has(rootOf(fqcn));

  // Models: in app/Models, or extending Eloquent's Model (directly or through project classes).
  const modelBase = new Map<string, boolean>();
  const extendsModel = (fqcn: string, depth = 0): boolean => {
    const key = lower(fqcn);
    if (FRAMEWORK_MODELS.has(key)) return true;
    const cached = modelBase.get(key);
    if (cached !== undefined) return cached;
    const entry = classes.get(key);
    modelBase.set(key, false);
    const result = entry !== undefined && entry.cls.extends !== null && depth < 20 && extendsModel(entry.cls.extends, depth + 1);
    modelBase.set(key, result);
    return result;
  };
  const extendsController = (fqcn: string, depth = 0): boolean => {
    const entry = classes.get(lower(fqcn));
    if (entry?.cls.extends == null || depth > 20) return false;
    if (/Controller$/.test(entry.cls.extends)) return true;
    return extendsController(entry.cls.extends, depth + 1);
  };
  const routedClasses = new Set<string>();
  for (const { facts } of files) for (const route of facts.routes) if (route.action.kind === 'controller') routedClasses.add(lower(route.action.class));

  for (const entry of classes.values()) {
    const { cls, file } = entry;
    const directory = path.posix.dirname(file);
    if (cls.type === 'class' && (directory === 'app/Models' || (!cls.abstract && cls.extends !== null && extendsModel(cls.extends)))) entry.kind = 'model';
    else if (cls.type === 'class' && (routedClasses.has(lower(cls.fqcn)) || /Controller$/.test(cls.name) || extendsController(cls.fqcn))) entry.kind = 'controller';
    entry.id = `${entry.kind}:${key}:${cls.fqcn}`;
    const attrs: Record<string, string | boolean | string[]> = {};
    if (entry.kind === 'class') attrs['role'] = roleOf(file, cls);
    if (cls.type !== 'class') attrs['type'] = cls.type;
    if (cls.abstract) attrs['abstract'] = true;
    if (cls.extends !== null) attrs['extends'] = shortName(cls.extends);
    builder.node({ id: entry.id, kind: entry.kind, name: displayName(cls.fqcn), repo, file, line: cls.line, certainty: 'exact', attrs });
  }
  const targetOf = (fqcn: string): ClassEntry | undefined => classes.get(lower(fqcn));

  // Contexts and mounts.
  const mountsByFile = new Map<string, Array<PhpMount & { source: string }>>();
  let explicitMounts = false;
  for (const { path: file, facts } of files) {
    for (const mount of facts.mounts) {
      explicitMounts = true;
      if (mount.file === null) continue;
      const list = mountsByFile.get(mount.file) ?? [];
      list.push({ ...mount, source: file });
      mountsByFile.set(mount.file, list);
    }
  }
  const known = new Set(files.map((file) => file.path));
  for (const [file, mounts] of mountsByFile) {
    if (known.has(file)) continue;
    for (const mount of mounts) builder.addUnresolved(repo, mount.source, mount.line, 'file', file, 'the mounted route file was not read: the walk did not list it, or it is not a PHP file the scanner reads');
  }
  const contextFor = (mount: PhpMount): { id: string; name: string } | null => {
    if (mount.context !== undefined) return { id: contextId(mount.context), name: mount.context };
    const module = /(?:^|\/)Modules\/([^/]+)\//.exec(mount.file ?? '');
    if (module !== null) return { id: contextId(module[1]!.replace(/Api$/i, '') || module[1]!), name: module[1]! };
    const first = mount.prefix.split('/').find((segment) => segment !== '' && !segment.startsWith('{'));
    if (first !== undefined) return { id: contextId(first), name: first };
    const base = path.posix.basename(mount.file ?? '', '.php');
    return base === '' ? null : { id: contextId(base), name: base };
  };
  const mountUses = (file: string, facts: LaravelFacts): MountUse[] => {
    const mounts = mountsByFile.get(file);
    if (mounts !== undefined && mounts.length > 0) {
      return mounts.map((mount) => {
        const use: MountUse = { prefix: mount.prefix, middleware: mount.middleware, context: contextFor(mount), certainty: mount.certainty, by: `${mount.source}:${mount.line}` };
        if (mount.reason !== undefined) use.reason = `the route file is mounted ${mount.reason.replace(/^registered /, '')}`;
        return use;
      });
    }
    if (facts.classes.length > 0) return [{ prefix: '', middleware: [], context: null, certainty: 'exact', by: null }];
    if (!explicitMounts && file === 'routes/api.php') return [{ prefix: '/api', middleware: ['api'], context: { id: 'api', name: 'api' }, certainty: 'inferred', reason: 'Laravel convention: routes/api.php is served under /api', by: null }];
    if (!explicitMounts && file === 'routes/web.php') return [{ prefix: '', middleware: ['web'], context: { id: 'web', name: 'web' }, certainty: 'inferred', reason: 'Laravel convention: routes/web.php is served at the root', by: null }];
    return [{ prefix: '', middleware: [], context: null, certainty: 'uncertain', reason: 'no provider the scan read mounts this route file: it may not be loaded at all', by: null }];
  };

  // Routes and actions.
  const actions = new Set<string>();
  const routeIds = new Map<string, string>();
  for (const { path: file, facts } of files) {
    if (facts.routes.length === 0) continue;
    for (const mount of mountUses(file, facts)) {
      if (mount.context !== null && !builder.contexts.has(mount.context.id)) builder.contexts.set(mount.context.id, { ...mount.context, prefix: joinUri(mount.prefix) });
      for (const route of facts.routes) {
        const full = joinUri(mount.prefix, route.uri);
        const idPath = full.replace(/\{[^/}]*\}/g, '{}');
        for (const method of route.methods) {
          const id = `route:${key}:${method} ${idPath}`;
          const earlier = routeIds.get(id);
          if (earlier !== undefined) {
            builder.addUnresolved(repo, file, route.line, 'route', `${method} ${full}`, `the same method and path are registered at ${earlier}; at runtime the later registration wins`);
            continue;
          }
          routeIds.set(id, `${file}:${route.line}`);
          let certainty: MapCertainty = weaker(route.certainty, mount.certainty);
          const reason = route.reason ?? mount.reason;
          const attrs: Record<string, string | string[]> = { method, path: full, handler: route.action.kind, middleware: [...new Set([...mount.middleware, ...route.middleware])] };
          if (route.name !== null) attrs['routeName'] = route.name;
          if (mount.by !== null) attrs['mountedBy'] = mount.by;
          if (certainty === 'exact' && reason !== undefined) certainty = 'inferred';
          builder.node({ id, kind: 'route', name: `${method} ${full}`, repo, file, line: route.line, certainty, reason, attrs, contexts: mount.context === null ? [] : [mount.context.id] });
          builder.apiRoutes.push({ id, method, path: full });
          if (route.action.kind !== 'controller') continue;
          const { class: controller, method: actionMethod } = route.action;
          const target = targetOf(controller);
          if (target === undefined) {
            builder.addUnresolved(repo, file, route.line, 'route', `${shortName(controller)}@${actionMethod}`, isExternal(controller) ? 'the controller is outside the scanned code (a package or the framework)' : 'the controller class was not found in the scan');
            continue;
          }
          if (target.kind === 'class') {
            // A routed class is a controller even without the usual name or folder.
            builder.nodes.delete(target.id);
            target.kind = 'controller';
            target.id = `controller:${key}:${target.cls.fqcn}`;
            builder.node({ id: target.id, kind: 'controller', name: displayName(target.cls.fqcn), repo, file: target.file, line: target.cls.line, certainty: 'exact' });
          }
          const declared = target.cls.methods.find((entry) => lower(entry.name) === lower(actionMethod));
          const actionId = `action:${key}:${target.cls.fqcn}@${declared?.name ?? actionMethod}`;
          if (!builder.has(actionId)) {
            builder.node({
              id: actionId,
              kind: 'action',
              name: `${displayName(target.cls.fqcn)}@${declared?.name ?? actionMethod}`,
              repo,
              file: target.file,
              line: declared?.line ?? target.cls.line,
              certainty: declared === undefined ? 'uncertain' : 'exact',
              reason: declared === undefined ? 'the method is not declared in this class (inherited or magic)' : undefined,
              attrs: { class: target.cls.fqcn, method: declared?.name ?? actionMethod, ...(declared === undefined ? {} : { endLine: declared.endLine }) },
            });
            builder.edge({ from: actionId, to: target.id, kind: 'member-of', repo, file: target.file, line: declared?.line ?? target.cls.line, certainty: 'exact' });
          }
          actions.add(lower(`${target.cls.fqcn}@${declared?.name ?? actionMethod}`));
          builder.edge({ from: id, to: actionId, kind: 'handled-by', repo, file, line: route.line, certainty: 'exact' });
        }
      }
    }
  }

  // Uses and relations.
  const morphOwners = new Map<string, Array<{ owner: ClassEntry; relation: PhpRelation }>>();
  for (const entry of classes.values()) {
    for (const method of entry.cls.methods) {
      for (const relation of method.relations) {
        if ((relation.kind === 'morphOne' || relation.kind === 'morphMany') && relation.target !== null && relation.morph !== null) {
          const morphKey = `${lower(relation.target)}|${lower(relation.morph)}`;
          const list = morphOwners.get(morphKey) ?? [];
          list.push({ owner: entry, relation });
          morphOwners.set(morphKey, list);
        }
      }
    }
  }
  for (const entry of classes.values()) {
    for (const method of entry.cls.methods) {
      const actionKey = lower(`${entry.cls.fqcn}@${method.name}`);
      const from = actions.has(actionKey) ? `action:${key}:${entry.cls.fqcn}@${method.name}` : entry.id;
      for (const use of method.uses) {
        const target = targetOf(use.target);
        if (target === undefined) {
          if (!isExternal(use.target)) builder.addUnresolved(repo, entry.file, use.line, 'use', use.target, 'the class was not found in the scan');
          continue;
        }
        if (target.id === entry.id) continue;
        builder.edge({ from, to: target.id, kind: 'uses', repo, file: entry.file, line: use.line, certainty: 'exact', label: use.how });
      }
      for (const relation of method.relations) {
        const label = `${relation.kind} ${relation.method}`;
        if (relation.target === null) {
          const owners = morphOwners.get(`${lower(entry.cls.fqcn)}|${lower(relation.morph ?? relation.method)}`) ?? [];
          for (const { owner } of owners) {
            builder.edge({ from: entry.id, to: owner.id, kind: 'relation', repo, file: entry.file, line: relation.line, certainty: 'uncertain', reason: 'morphTo: the related model is chosen at runtime; inferred from the morphOne/morphMany relations that name it', label });
          }
          if (owners.length === 0) builder.addUnresolved(repo, entry.file, relation.line, 'relation', label, 'morphTo: the related model is chosen at runtime and no morphOne/morphMany names this one');
          continue;
        }
        const target = targetOf(relation.target);
        if (target === undefined) {
          builder.addUnresolved(repo, entry.file, relation.line, 'relation', `${label} -> ${shortName(relation.target)}`, isExternal(relation.target) ? 'the related model is outside the scanned code' : 'the related model was not found in the scan');
          continue;
        }
        builder.edge({ from: entry.id, to: target.id, kind: 'relation', repo, file: entry.file, line: relation.line, certainty: 'exact', label });
      }
    }
  }

  // Tables from migrations, in file order (migration file names start with their timestamp).
  const tables = new Map<string, { file: string; line: number; created: boolean; migrations: Set<string>; dropped: boolean; renamedTo?: string }>();
  const touch = (name: string, file: string, line: number): NonNullable<ReturnType<typeof tables.get>> => {
    let table = tables.get(name);
    if (table === undefined) {
      table = { file, line, created: false, migrations: new Set(), dropped: false };
      tables.set(name, table);
    }
    table.migrations.add(path.posix.basename(file));
    return table;
  };
  for (const { path: file, facts } of files) {
    for (const op of facts.schema) {
      if (!op.up) continue;
      let name = op.table;
      if (name === null && op.tableRef !== undefined) {
        name = targetOf(op.tableRef.class)?.cls.tableConstants?.[op.tableRef.constant] ?? null;
        if (name === null) {
          builder.addUnresolved(repo, file, op.line, 'other', `${shortName(op.tableRef.class)}::${op.tableRef.constant}`, 'the table name is a class constant the scan could not find');
          continue;
        }
      }
      if (name === null) continue;
      const table = touch(name, file, op.line);
      if (op.op === 'create') {
        if (!table.created) {
          table.file = file;
          table.line = op.line;
        }
        table.created = true;
        table.dropped = false;
      } else if (op.op === 'drop') {
        table.dropped = true;
      } else if (op.op === 'rename' && op.to !== undefined) {
        table.renamedTo = op.to;
        const renamed = touch(op.to, file, op.line);
        if (!renamed.created) {
          renamed.file = file;
          renamed.line = op.line;
          renamed.created = true;
        }
      }
    }
  }
  for (const [name, table] of [...tables].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const migrations = [...table.migrations].sort();
    const attrs: Record<string, string | number | boolean | string[]> = { migrations, migrationCount: migrations.length };
    if (table.dropped) attrs['dropped'] = true;
    if (table.renamedTo !== undefined) attrs['renamedTo'] = table.renamedTo;
    builder.node({ id: `table:${key}:${name}`, kind: 'table', name, repo, file: table.file, line: table.line, certainty: table.created ? 'exact' : 'inferred', reason: table.created ? undefined : 'only altered by migrations (Schema::table); its creation was not found', attrs });
  }

  // Models are stored in tables: $table, or Laravel's naming convention.
  for (const entry of classes.values()) {
    if (entry.kind !== 'model' || entry.cls.abstract) continue;
    const explicit = entry.cls.table;
    const name = explicit?.name ?? conventionalTable(entry.cls.name);
    const tableId = `table:${key}:${name}`;
    if (!builder.has(tableId)) {
      builder.node({ id: tableId, kind: 'table', name, repo, file: entry.file, line: explicit?.line ?? entry.cls.line, certainty: 'uncertain', reason: 'no migration in the scan creates this table', attrs: { migrations: [], migrationCount: 0 } });
    }
    const node = builder.nodes.get(entry.id);
    if (node !== undefined) node.attrs['table'] = name;
    builder.edge({
      from: entry.id,
      to: tableId,
      kind: 'stored-in',
      repo,
      file: entry.file,
      line: explicit?.line ?? entry.cls.line,
      certainty: explicit === null ? 'inferred' : 'exact',
      reason: explicit === null ? "Laravel's naming convention (the model sets no $table)" : undefined,
    });
  }
}
