/**
 * Conservative classifiers for shell commands.
 *
 * assessShellCommand answers "can this command modify files?". It is an allowlist: anything it
 * does not positively recognise as read-only is treated as write-capable, which only costs a
 * deviation warning.
 *
 * assessGitUsage answers "does this command change Git state?". Git changes are the user's job
 * alone, so this check blocks; it stays strict but only looks at commands that
 * actually invoke Git tooling. Neither check is an OS sandbox.
 */

export type ShellDialect = 'bash' | 'powershell';

export interface ShellAssessment {
  readOnly: boolean;
  reason: string;
}

const BASH_READ_ONLY = new Set([
  'ls', 'cat', 'head', 'tail', 'wc', 'pwd', 'echo', 'grep', 'egrep', 'fgrep', 'rg', 'find', 'which',
  'file', 'stat', 'du', 'df', 'diff', 'cmp', 'basename', 'dirname', 'realpath', 'readlink', 'date',
  'whoami', 'sort', 'test', '[', 'true', 'false', 'cd', 'pushd', 'popd', 'git', 'node', 'jerry',
  'sed', 'cut', 'nl', 'tac', 'tr', 'uniq', 'tree',
]);

const POWERSHELL_READ_ONLY = new Set([
  'get-childitem', 'gci', 'ls', 'dir', 'get-content', 'gc', 'cat', 'type', 'get-item', 'gi',
  'get-itemproperty', 'test-path', 'resolve-path', 'get-location', 'gl', 'pwd', 'select-string', 'sls',
  'measure-object', 'measure', 'select-object', 'select', 'where-object', 'sort-object', 'sort',
  'format-list', 'fl', 'format-table', 'ft', 'out-string', 'get-command', 'gcm', 'write-output', 'echo',
  'get-date', 'get-filehash', 'join-path', 'split-path', 'convertfrom-json', 'convertto-json',
  'set-location', 'cd', 'sl', 'push-location', 'pop-location', 'git', 'node', 'jerry',
  'compare-object', 'compare', 'diff', 'group-object', 'group', 'get-member', 'gm', 'format-wide', 'fw',
]);

/** sed options that change neither files nor what runs: quiet, extended regex, separate files, NUL lines, unbuffered. */
const SED_SAFE_FLAGS = /^-[nErszu]+$|^--(quiet|silent|regexp-extended|separate|null-data|unbuffered|posix)$/;
/** One sed address: a line number, $, first~step or /regex/ (optionally I). */
const SED_ADDRESS = String.raw`(?:\d+(?:~\d+)?|\$|/(?:[^/\\]|\\.)*/I?)`;
/** A sed script made only of print commands (p, =) on optional addresses or ranges, separated by ";". */
const SED_PRINT_SCRIPT = new RegExp(String.raw`^\s*(?:${SED_ADDRESS}(?:\s*,\s*(?:${SED_ADDRESS}|\+\d+))?)?\s*!?\s*[p=]\s*(?:;\s*(?:${SED_ADDRESS}(?:\s*,\s*(?:${SED_ADDRESS}|\+\d+))?)?\s*!?\s*[p=]\s*)*;?\s*$`);

/**
 * Git subcommands that only read. Some of them also have writing forms; assessGit checks their
 * arguments (branch, tag, remote, config, stash, worktree, reflog).
 */
const GIT_READ_ONLY_SUBCOMMANDS = new Set([
  'status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'blame', 'describe', 'shortlog',
  'cat-file', 'grep', 'branch', 'remote', 'config', 'rev-list', 'merge-base', 'name-rev', 'reflog',
  'for-each-ref', 'show-ref', 'show-branch', 'diff-tree', 'diff-index', 'diff-files', 'whatchanged',
  'count-objects', 'check-ignore', 'check-attr', 'check-ref-format', 'ls-remote', 'cherry', 'range-diff',
  'verify-commit', 'verify-tag', 'var', 'version', 'stash', 'worktree', 'tag',
]);

/** Global git flags that never make a command write; --no-optional-locks even prevents index refreshes. */
const GIT_SAFE_GLOBAL_FLAGS = new Set([
  '--no-pager', '-P', '--no-optional-locks', '--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs',
  '--icase-pathspecs', '--no-replace-objects', '--no-advice', '--version',
]);
/** Global git options whose value is the repository or working tree to read (-C <dir>, --git-dir, --work-tree). */
const GIT_PATH_GLOBAL_OPTIONS = new Set(['-C', '--git-dir', '--work-tree']);
/** `git -c key=value` settings that only change how output looks; any other key (alias.*, core.pager, diff.external, ...) can run programs. */
const GIT_DISPLAY_CONFIG = /^(?:core\.quotepath|core\.abbrev|color\.[a-z]+(?:\.[a-z]+)?)=[^=]*$/i;

const JERRY_READ_ONLY_COMMANDS = new Set(['status', 'doctor', 'events', 'help', '--help', '-h']);

/** How a ref-listing command (branch, tag) reads its arguments; anything else creates, deletes or moves refs. */
interface RefListOptions {
  /** Flags that only change the listing. */
  flags: ReadonlySet<string>;
  flagPattern: RegExp;
  /** Filter or format options that take a value (as --x=value or as the next word). */
  values: ReadonlySet<string>;
  /** Flags that put the command in listing mode, where other words are patterns, not new ref names. */
  listing: ReadonlySet<string>;
}
const GIT_REF_FILTER_OPTIONS = new Set(['--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort', '--format']);
const GIT_BRANCH_LIST: RefListOptions = {
  flags: new Set(['--show-current', '--all', '--remotes', '-vv', '--verbose', '--no-color', '--color', '--column', '--no-column', '--no-abbrev', '-i', '--ignore-case', '--omit-empty']),
  flagPattern: /^-[arv]+$|^--(?:color|column|abbrev)=/,
  values: GIT_REF_FILTER_OPTIONS,
  listing: new Set(['-l', '--list']),
};
const GIT_TAG_LIST: RefListOptions = {
  flags: new Set(['--column', '--no-column', '-i', '--ignore-case', '--omit-empty', '--color', '--no-color']),
  flagPattern: /^-n\d*$|^--(?:color|column)=/,
  values: GIT_REF_FILTER_OPTIONS,
  listing: new Set(['-l', '--list', '-v', '--verify']),
};
/** `git remote <first-arg> ...` forms that only read. */
const GIT_REMOTE_READ_ONLY_FIRST_ARGS = new Set(['-v', '--verbose', 'show', 'get-url']);
const GIT_CONFIG_READ_ONLY_ARGS = new Set([
  '--get', '--get-all', '--get-regexp', '--get-urlmatch', '--list', '-l', '--show-origin', '--show-scope', '--global',
  '--local', '--system', '--worktree', '--name-only', '--null', '-z', '--includes', '--no-includes', '--all',
]);
/** git config options that ask for a read explicitly; with them, the other words are keys and patterns. */
const GIT_CONFIG_GET_ARGS = new Set(['--get', '--get-all', '--get-regexp', '--get-urlmatch', '--list', '-l']);
/** `git reflog` subcommands that delete reflog entries. */
const GIT_REFLOG_WRITE_SUBCOMMANDS = new Set(['expire', 'delete', 'drop']);

/** Redirections that only discard output. */
const DISCARD_REDIRECTIONS = [/\b2>&1/g, /\d?>\s*\/dev\/null/g, /\d?>\s*\$null/gi, /\d?>\s*nul\b/gi];

export function assessShellCommand(command: string, dialect: ShellDialect): ShellAssessment {
  const trimmed = command.trim();
  if (trimmed === '') return { readOnly: false, reason: 'empty command' };
  if (/[\r\n]/.test(trimmed)) return writeCapable('multi-line command');

  // Constructs that execute nested commands. Checked on the raw text, ignoring quoting,
  // which is deliberately over-strict.
  if (trimmed.includes('$(') || trimmed.includes('`')) return writeCapable('command substitution or escape character');
  if (/[<>]\(/.test(trimmed)) return writeCapable('process substitution');
  if (dialect === 'powershell' && /[({]/.test(trimmed)) return writeCapable('PowerShell sub-expression or script block');

  const withoutDiscards = DISCARD_REDIRECTIONS.reduce((text, pattern) => text.replace(pattern, ' '), trimmed);
  const segments = splitTopLevel(withoutDiscards);
  if (segments === null) return writeCapable('unbalanced quotes');

  for (const segment of segments) {
    if (segment.redirectsOutput) return writeCapable('output redirection');
    const verdict = assessSegment(segment.words, dialect);
    if (!verdict.readOnly) return verdict;
  }
  return { readOnly: true, reason: 'all command segments are on the read-only allowlist' };
}

/** A target JERRY cannot resolve from the text alone (variables, globs, home, substitutions): skipped, never guessed. */
const UNRESOLVED_TARGET = /[$*?~%{}`[\]]|^-|^\/dev\//i;

/** PowerShell cmdlets that write the file named by -Path/-FilePath/-LiteralPath or their first positional argument. */
const POWERSHELL_FILE_WRITERS = new Set(['out-file', 'set-content', 'sc', 'add-content', 'ac', 'new-item', 'ni', 'tee-object', 'tee']);
const POWERSHELL_PATH_PARAMETERS = new Set(['-path', '-filepath', '-literalpath', '-pspath', '-lp']);
/** Parameters of those cmdlets that take a value (so the value is not the positional path). */
const POWERSHELL_VALUE_PARAMETERS = new Set(['-value', '-encoding', '-itemtype', '-type', '-name', '-width', '-inputobject', '-stream', '-filter', '-include', '-exclude', '-credential', '-delimiter', '-variable']);
/** touch options whose next word is a value, not a file. */
const TOUCH_VALUE_OPTIONS = new Set(['-d', '-r', '-t', '--date', '--reference']);

/**
 * The files a shell command visibly writes: targets of ">" and ">>", tee, touch, and PowerShell's
 * Out-File, Set-Content, Add-Content, New-Item and Tee-Object. Best effort for the scope check: a
 * target with variables, globs or substitutions is left out, and other writers (cp, mv, sed -i,
 * scripts) are not seen at all. Paths come back as written (relative to the working directory).
 */
export function shellWriteTargets(command: string, dialect: ShellDialect): string[] {
  const text = DISCARD_REDIRECTIONS.reduce((current, pattern) => current.replace(pattern, ' '), command.trim().replace(/[\r\n]+/g, ';'));
  const segments = splitTopLevel(text);
  if (segments === null) return [];
  const targets: string[] = [];
  for (const segment of segments) {
    targets.push(...segment.redirectTargets);
    const [first, ...args] = segment.words;
    if (first === undefined) continue;
    const name = first.toLowerCase().replace(/\.exe$/, '');
    if (dialect === 'bash' && name === 'tee') targets.push(...args.filter((arg) => !arg.startsWith('-')));
    else if (dialect === 'bash' && name === 'touch') {
      for (let index = 0; index < args.length; index += 1) {
        const arg = args[index]!;
        if (TOUCH_VALUE_OPTIONS.has(arg)) index += 1;
        else if (!arg.startsWith('-')) targets.push(arg);
      }
    } else if (dialect === 'powershell' && POWERSHELL_FILE_WRITERS.has(name)) targets.push(...powershellWriteTarget(name, args));
  }
  return [...new Set(targets.filter((target) => target !== '' && !UNRESOLVED_TARGET.test(target)))];
}

function powershellWriteTarget(name: string, args: readonly string[]): string[] {
  let target: string | null = null;
  let childName: string | null = null;
  let directory = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    const option = arg.toLowerCase().replace(/:$/, '');
    if (POWERSHELL_PATH_PARAMETERS.has(option)) {
      target = args[index + 1] ?? null;
      index += 1;
    } else if (POWERSHELL_VALUE_PARAMETERS.has(option)) {
      const value = args[index + 1] ?? '';
      if (option === '-name') childName = value;
      if ((option === '-itemtype' || option === '-type') && /^(directory|d)$/i.test(value)) directory = true;
      index += 1;
    } else if (!arg.startsWith('-') && target === null) {
      target = arg;
    }
  }
  // New-Item -ItemType Directory creates no file.
  if ((name === 'new-item' || name === 'ni') && directory) return [];
  if (target === null) return childName === null ? [] : [childName];
  return [childName === null ? target : `${target.replace(/[\\/]+$/, '')}/${childName}`];
}

function writeCapable(reason: string): ShellAssessment {
  return { readOnly: false, reason };
}

function assessSegment(words: string[], dialect: ShellDialect): ShellAssessment {
  const [first, ...args] = words;
  if (first === undefined) return { readOnly: true, reason: 'empty segment' };
  if (first.includes('=')) return writeCapable(`environment assignment prefix "${first}"`);
  if (first.includes('/') || first.includes('\\')) return writeCapable(`explicit executable path "${first}"`);

  const name = first.toLowerCase().replace(/\.exe$/, '');
  const allowlist = dialect === 'powershell' ? POWERSHELL_READ_ONLY : BASH_READ_ONLY;
  if (!allowlist.has(name)) return writeCapable(`"${first}" is not on the read-only allowlist`);

  switch (name) {
    case 'git':
      return assessGit(args);
    case 'node':
      if (args.length === 1 && (args[0] === '--version' || args[0] === '-v')) return { readOnly: true, reason: 'node version query' };
      if (args[0] !== undefined && /(^|[\\/])jerry\.mjs$/i.test(args[0])) return assessJerry(args.slice(1));
      return writeCapable('node can run arbitrary code');
    case 'jerry':
      return assessJerry(args);
    case 'find': {
      const dangerous = args.find((arg) => /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/.test(arg));
      return dangerous === undefined ? { readOnly: true, reason: 'find without actions' } : writeCapable(`find action ${dangerous}`);
    }
    case 'sort':
      return args.some((arg) => arg === '-o' || arg.startsWith('--output'))
        ? writeCapable('sort writes an output file')
        : { readOnly: true, reason: 'sort to stdout' };
    case 'rg':
      return args.some((arg) => arg.startsWith('--pre'))
        ? writeCapable('rg preprocessor runs a command')
        : { readOnly: true, reason: 'ripgrep search' };
    case 'sed':
      return assessSed(args);
    case 'uniq':
      // "uniq IN OUT" writes OUT.
      return args.filter((arg) => !arg.startsWith('-')).length > 1
        ? writeCapable('uniq writes its second file argument')
        : { readOnly: true, reason: 'uniq to stdout' };
    case 'tree':
      // -o writes a file; -R runs tree again with -o in every directory.
      return args.some((arg) => arg.startsWith('--output') || /^-[A-Za-z]*[oR]/.test(arg))
        ? writeCapable('tree writes an output file')
        : { readOnly: true, reason: 'tree listing' };
    default:
      return { readOnly: true, reason: `"${name}" is read-only` };
  }
}

/**
 * sed is read-only only when every script just prints (p, =). Anything else is write-capable:
 * -i/--in-place, script files (-f), and the w/W/e commands or s///w|e flags, which write files or
 * run commands.
 */
function assessSed(args: string[]): ShellAssessment {
  const scripts: string[] = [];
  let hasExpressionOption = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === '-e' || arg === '--expression') {
      const script = args[index + 1];
      if (script === undefined) return writeCapable('sed -e without a script');
      scripts.push(script);
      hasExpressionOption = true;
      index += 1;
    } else if (arg.startsWith('--expression=')) {
      scripts.push(arg.slice('--expression='.length));
      hasExpressionOption = true;
    } else if (arg.startsWith('-')) {
      if (!SED_SAFE_FLAGS.test(arg)) return writeCapable(`sed option ${arg} may edit files or run a script file`);
    } else if (!hasExpressionOption && scripts.length === 0) {
      scripts.push(arg);
    }
    // Any other word is an input file.
  }
  if (scripts.length === 0) return writeCapable('sed without a script');
  const unsafe = scripts.find((script) => !SED_PRINT_SCRIPT.test(script));
  return unsafe === undefined ? { readOnly: true, reason: 'sed only prints' } : writeCapable(`sed script "${unsafe}" is not print-only`);
}

/** The options of "jerry repo map" and "jerry workspace map" that take a value; each only shapes what is read. */
const JERRY_MAP_VALUE_OPTION = /^--(search|through|depth)(=.*)?$/;

/**
 * Whether the arguments of a map command only read the map: its known options with their values, and
 * at most `maxPositional` (at least `minPositional`) plain values left over, the path or workspace name.
 * --search, --through and --depth take the next argument as their value unless it is given as =value;
 * --json takes none. Any other option, a missing value, a value that looks like an option, or an extra
 * word (say "flows accept FLW-1") makes the command write-capable: the CLI talks to Core with the
 * user's token, so a later subcommand must not pass as a read.
 */
function mapArgumentsOnly(args: readonly string[], minPositional: number, maxPositional: number): boolean {
  let positional = 0;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === '--json') continue;
    const option = JERRY_MAP_VALUE_OPTION.exec(arg);
    if (option !== null) {
      if (option[2] !== undefined) continue;
      const value = args[index + 1];
      if (value === undefined || value.startsWith('-')) return false;
      index += 1;
    } else if (arg.startsWith('-')) {
      return false;
    } else {
      positional += 1;
    }
  }
  return positional >= minPositional && positional <= maxPositional;
}

/** JERRY CLI commands that only read JERRY state. */
function assessJerry(args: string[]): ShellAssessment {
  const [command, subcommand] = args;
  const readOnly =
    (args.length === 1 && command !== undefined && JERRY_READ_ONLY_COMMANDS.has(command)) ||
    (command === 'events' && args.slice(1).every((arg) => /^--(session|verdict|limit)(=.*)?$|^[\w.-]+$/.test(arg))) ||
    (args.length === 2 && (command === 'task' || command === 'repo') && subcommand === 'list') ||
    (args.length === 3 && command === 'task' && subcommand === 'list' && args[2] === '--all') ||
    (command === 'repo' && subcommand === 'scan' && args.length <= 4 && args.slice(2).every((arg) => arg === '--json' || /^[\w.:\\/-]+$/.test(arg))) ||
    (command === 'repo' && subcommand === 'graph' && args.length <= 3 && args.slice(2).every((arg) => arg === '--json')) ||
    (command === 'repo' && subcommand === 'profile' && args.length <= 5 && args.slice(2).every((arg) => arg === '--json' || arg === '--refresh' || /^[\w.:\\/-]+$/.test(arg))) ||
    (command === 'repo' && subcommand === 'map' && mapArgumentsOnly(args.slice(2), 0, 1)) ||
    (command === 'workspace' && subcommand === 'map' && mapArgumentsOnly(args.slice(2), 1, 1)) ||
    (args.length === 3 && command === 'task' && subcommand === 'show' && /^JRY-\d{4,}$/i.test(args[2] ?? '')) ||
    (args.length === 2 && command === 'db' && subcommand === 'backups') ||
    (args.length === 2 && command === 'core' && subcommand === 'status');
  return readOnly ? { readOnly: true, reason: `jerry ${args.join(' ')} only reads JERRY state` } : writeCapable(`jerry ${args.join(' ')} changes JERRY state`);
}

function assessGit(args: string[]): ShellAssessment {
  let index = 0;
  while (index < args.length) {
    const arg = args[index]!;
    if (GIT_SAFE_GLOBAL_FLAGS.has(arg) || /^--(?:git-dir|work-tree)=./.test(arg)) {
      index += 1;
    } else if (GIT_PATH_GLOBAL_OPTIONS.has(arg)) {
      index += 2;
    } else if (arg === '-c') {
      const setting = args[index + 1] ?? '';
      if (!GIT_DISPLAY_CONFIG.test(setting)) return writeCapable(`git global option -c ${setting} may change behaviour`);
      index += 2;
    } else if (arg.startsWith('-')) {
      return writeCapable(`git global option ${arg} may change behaviour`);
    } else {
      break;
    }
  }
  const subcommand = args[index];
  const rest = args.slice(index + 1);
  if (subcommand === undefined) return { readOnly: true, reason: 'bare git' };
  if (!GIT_READ_ONLY_SUBCOMMANDS.has(subcommand)) return writeCapable(`git ${subcommand} is not read-only`);
  if (rest.some((arg) => arg.startsWith('--output') || arg === '-O' || arg.startsWith('--open-files-in-pager'))) {
    return writeCapable(`git ${subcommand} option writes or runs a pager`);
  }
  switch (subcommand) {
    case 'branch':
      if (!listsRefsOnly(rest, GIT_BRANCH_LIST)) return writeCapable('git branch with these arguments can create or delete branches');
      break;
    case 'tag':
      if (!listsRefsOnly(rest, GIT_TAG_LIST)) return writeCapable('git tag with these arguments is not read-only (it can create or delete tags); git tag -l lists them');
      break;
    case 'remote':
      if (rest.length > 0 && !GIT_REMOTE_READ_ONLY_FIRST_ARGS.has(rest[0]!)) return writeCapable('git remote can modify remotes');
      break;
    case 'config': {
      const verdict = assessGitConfig(rest);
      if (verdict !== null) return verdict;
      break;
    }
    case 'stash':
      if (rest[0] !== 'list' && rest[0] !== 'show') return writeCapable('git stash is not read-only (only git stash list and git stash show are)');
      break;
    case 'worktree':
      if (rest[0] !== 'list') return writeCapable('git worktree is not read-only (only git worktree list is)');
      break;
    case 'reflog':
      if (rest[0] !== undefined && GIT_REFLOG_WRITE_SUBCOMMANDS.has(rest[0])) return writeCapable(`git reflog ${rest[0]} is not read-only`);
      break;
  }
  return { readOnly: true, reason: `git ${subcommand} is read-only` };
}

/**
 * True when branch or tag arguments only list refs: known listing flags, filter options with their
 * values, and patterns only in explicit listing mode (-l/--list). A bare word otherwise names a new ref.
 */
function listsRefsOnly(rest: readonly string[], options: RefListOptions): boolean {
  const listing = rest.some((arg) => options.listing.has(arg));
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index]!;
    if (!arg.startsWith('-')) {
      if (!listing) return false;
      continue;
    }
    if (options.listing.has(arg) || options.flags.has(arg) || options.flagPattern.test(arg)) continue;
    const name = arg.split('=', 1)[0]!;
    if (!options.values.has(name)) return false;
    const next = rest[index + 1];
    if (!arg.includes('=') && next !== undefined && !next.startsWith('-')) index += 1;
  }
  return true;
}

/** Null when git config only reads; otherwise why it may write. */
function assessGitConfig(rest: readonly string[]): ShellAssessment | null {
  if (!rest.every((arg) => !arg.startsWith('-') || GIT_CONFIG_READ_ONLY_ARGS.has(arg) || /^--(?:type|default)=/.test(arg))) {
    return writeCapable('git config option may write configuration');
  }
  if (rest.some((arg) => GIT_CONFIG_GET_ARGS.has(arg))) return null;
  const words = rest.filter((arg) => !arg.startsWith('-'));
  // "git config list", "git config get <key>" (Git 2.46+) and "git config <key>" read one setting or all.
  if (words[0] === 'list' && words.length === 1) return null;
  if (words[0] === 'get' && words.length === 2) return null;
  if (words.length === 1 && words[0]!.includes('.')) return null;
  return writeCapable('git config without --get/--list or a single key can write configuration');
}

interface Segment {
  words: string[];
  redirectsOutput: boolean;
  /** The words right after each ">" or ">>" (the files written), when one follows. */
  redirectTargets: string[];
}

/**
 * Splits on ; & && || | and newlines outside quotes and collects words. Returns null on unbalanced quotes.
 * Any ">" outside quotes marks the segment as redirecting output; the word after it is its target
 * (">&2" duplicates a stream and has none).
 */
function splitTopLevel(command: string): Segment[] | null {
  const segments: Segment[] = [];
  let words: string[] = [];
  let word = '';
  let wordStarted = false;
  let redirectsOutput = false;
  let redirectTargets: string[] = [];
  let targetNext = false;
  let quote: '"' | "'" | null = null;

  const endWord = (): void => {
    if (wordStarted) (targetNext ? redirectTargets : words).push(word);
    if (wordStarted) targetNext = false;
    word = '';
    wordStarted = false;
  };
  const endSegment = (): void => {
    endWord();
    segments.push({ words, redirectsOutput, redirectTargets });
    words = [];
    redirectsOutput = false;
    redirectTargets = [];
    targetNext = false;
  };

  for (let i = 0; i < command.length; i += 1) {
    const char = command[i]!;
    if (quote !== null) {
      if (char === quote) {
        quote = null;
      } else {
        word += char;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      wordStarted = true;
    } else if (char === ';' || char === '|' || char === '&' || char === '\n') {
      // A newline outside quotes ends a command like ";" does; inside quotes it stays in the word.
      // Backslash escapes are not interpreted: "\;" still splits, which can only make the
      // classifier stricter.
      endSegment();
      if ((char === '|' || char === '&') && command[i + 1] === char) i += 1;
    } else if (char === '>') {
      redirectsOutput = true;
      // "2>" and PowerShell "*>": the stream number is not a word of the command.
      if (wordStarted && /^(\d|\*)$/.test(word)) {
        word = '';
        wordStarted = false;
      }
      endWord();
      if (command[i + 1] === '>') i += 1;
      if (command[i + 1] === '&') {
        // ">&2", ">&1", ">&-": a stream duplicated or closed, no file.
        i += 1;
        while (/[\d-]/.test(command[i + 1] ?? '')) i += 1;
      } else {
        targetNext = true;
      }
    } else if (/\s/.test(char)) {
      endWord();
    } else {
      word += char;
      wordStarted = true;
    }
  }
  if (quote !== null) return null;
  endSegment();
  return segments.filter((segment) => segment.words.length > 0 || segment.redirectsOutput);
}

// ---------------------------------------------------------------------------
// Git usage (hard rule: only the user changes Git state)
// ---------------------------------------------------------------------------

export interface GitAssessment {
  /** True when the command changes, or may change, Git state (commits, refs, index, remotes, working tree via git). */
  mutating: boolean;
  reason: string;
}

/** Cheap pre-filter on raw text; ".git", "github" and "ghost" do not match. */
const GIT_TOOL_MENTION = /(?:^|[^a-z0-9_.-])(?:git(?:-[a-z0-9-]+)?|gh)(?:\.exe)?(?=$|[^a-z0-9_.-])/i;
const PACKAGE_MANAGER_VERSION = /\b(?:npm|pnpm|yarn)(?:\.cmd)?\s+version\b/i;

const GH_READ_ONLY_VERBS = new Set(['view', 'list', 'status', 'diff', 'checks']);
const GH_READ_ONLY_NOUNS = new Set(['pr', 'issue', 'repo', 'run', 'release', 'workflow']);

/**
 * Does the command change Git state? Every command of a multi-line command is judged on its own
 * line. Words that mention Git are only data (a search for "git push") when nothing in the command
 * runs its arguments: every part is on the read-only allowlist, and PowerShell has no script block
 * or sub-expression. Anything JERRY cannot read with certainty counts as a change.
 */
export function assessGitUsage(command: string, dialect: ShellDialect): GitAssessment {
  const trimmed = command.trim();
  const mentionsGit = GIT_TOOL_MENTION.test(trimmed);
  if (PACKAGE_MANAGER_VERSION.test(trimmed)) return gitMutation('"<package manager> version" creates a Git commit and tag');
  if (!mentionsGit) return { mutating: false, reason: 'no Git tooling invoked' };

  if (trimmed.includes('$(') || trimmed.includes('`')) {
    return gitMutation('a command that mentions Git uses command substitution ($(...) or backticks), which JERRY cannot verify; run the read-only Git command on its own');
  }
  if (/[<>]\(/.test(trimmed)) return gitMutation('a command that mentions Git uses process substitution, which JERRY cannot verify');

  // A backslash at the end of a Bash line continues the command on the next line.
  const text = (dialect === 'bash' ? trimmed.replace(/\\\r?\n/g, ' ') : trimmed).replace(/\r/g, ' ');
  const segments = splitTopLevel(text);
  if (segments === null) return gitMutation('Git command with unbalanced quotes cannot be verified');

  const argumentsAreData = !(dialect === 'powershell' && /[({]/.test(text)) && segments.every((segment) => runsNothingElse(segment.words, dialect));
  for (const { words } of segments) {
    const [first, ...args] = words;
    if (first === undefined) continue;
    const name = toolName(first);
    if (name === 'git') {
      const verdict = assessGit(args);
      if (!verdict.readOnly) return gitMutation(verdict.reason);
    } else if (name.startsWith('git-')) {
      return gitMutation(`${name} is a Git extension that can change repository state`);
    } else if (name === 'gh') {
      if (!isReadOnlyGh(args)) return gitMutation(`gh ${args.slice(0, 2).join(' ')} can change remote or local Git state`);
    } else if (!argumentsAreData && words.slice(1).some((word) => word.split(/[\s;&|(){}]+/).some((token) => isGitToolToken(token)))) {
      return gitMutation(`Git invoked indirectly through "${first}"`);
    }
  }
  return { mutating: false, reason: `read-only Git usage (${dialect})` };
}

/** True when a command part only reads and never runs its arguments (read-only allowlist, read-only gh). */
function runsNothingElse(words: string[], dialect: ShellDialect): boolean {
  const [first, ...args] = words;
  if (first === undefined) return true;
  if (toolName(first) === 'gh' && !/[\\/]/.test(first)) return isReadOnlyGh(args);
  return assessSegment(words, dialect).readOnly;
}

function gitMutation(reason: string): GitAssessment {
  return { mutating: true, reason };
}

/** Executable name of a word: basename, lower-case, without .exe and surrounding punctuation. */
function toolName(word: string): string {
  const stripped = word.replace(/^[({[@&$;,]+|[)}\];,]+$/g, '');
  const base = stripped.split(/[\\/]/).at(-1) ?? stripped;
  return base.toLowerCase().replace(/\.exe$/, '');
}

function isGitToolToken(token: string): boolean {
  const name = toolName(token);
  return name === 'git' || name === 'gh' || /^git-[a-z0-9-]+$/.test(name);
}

function isReadOnlyGh(args: string[]): boolean {
  const [noun, verb] = args;
  if (noun === '--version' || noun === 'version') return true;
  if (noun === 'auth' && verb === 'status') return true;
  return noun !== undefined && verb !== undefined && GH_READ_ONLY_NOUNS.has(noun) && GH_READ_ONLY_VERBS.has(verb);
}
