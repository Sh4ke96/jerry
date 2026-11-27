import type { Rule, RuleHit } from '../types.js';
import { C_LIKE, eachLine, isCode, JS_TS, words } from './helpers.js';

/**
 * Naming and prose (Harry-inspired): what an agent writes for people to read. Each rule
 * checks only changed lines and stays quiet where a project's convention could reasonably differ.
 */

/**
 * A statement, not a sentence: a keyword start, an assignment, a call, or a lone brace. A sentence
 * that merely ends with a semicolon (prose in block comments) is not code.
 */
const CODE_IN_COMMENT = /^(?:(?:const|let|var|return|import|export|function|def|class|await|if\s*\(|for\s*\(|while\s*\()\b.*|[\w.$[\]'"]+\s*(?:=|\+=|-=|\*=)\s*[^=].*[;)\]}]\s*$|[\w.$]+\(.*\);?\s*$|\}\s*$)/;
const NOT_CODE = /^(eslint|@ts-|prettier|istanbul|c8|noqa|type:|pylint|TODO|FIXME|NOTE|HACK|XXX|e\.g\.|i\.e\.|see |https?:)/i;

export const commentedOutCode: Rule = {
  id: 'prose.commented-out-code',
  version: '1.0.0',
  category: 'comments',
  source: 'static',
  severity: 'P3',
  confidence: 0.7,
  languages: [...C_LIKE, 'python', 'ruby'],
  files: 'all',
  title: 'Commented-out code',
  why: 'Dead code in comments goes stale, misleads readers and hides what the code really does; version control keeps old code.',
  fix: 'Delete the commented-out code (Git keeps it), or explain in prose why it matters.',
  card: {
    en: {
      plain: 'Old code was left in the file, switched off, instead of being removed.',
      ifLeft: 'The next person reading the file cannot tell whether the switched-off part still matters. They lose time on it, or switch it back on by mistake although it no longer fits the rest.',
      plainFix: 'The switched-off code will be deleted (the project history keeps it), or replaced by a sentence saying why it matters.',
    },
    pl: {
      plain: 'W pliku został stary, wyłączony kod, zamiast zostać usunięty.',
      ifLeft: 'Kolejna osoba czytająca plik nie będzie wiedziała, czy wyłączony fragment jest jeszcze ważny. Straci na niego czas albo przez pomyłkę włączy go z powrotem, choć już nie pasuje do reszty.',
      plainFix: 'Wyłączony kod zostanie usunięty (historia projektu go przechowuje) albo zastąpiony zdaniem, które wyjaśnia, dlaczego jest ważny.',
    },
  },
  effort: 'small',
  examples: {
    language: 'typescript',
    positive: ['// const total = items.reduce((sum, item) => sum + item.price, 0);', '// return cache.get(key);', '// user.name = input.trim();', '// renderAll(items);'],
    negative: [
      '// The cache is warmed on start, so the first request is fast.',
      '// eslint-disable-next-line no-console',
      '// See https://example.com/docs',
      ' * HttpOnly, SameSite=Strict session cookie;',
      '// 1. the user runs `jerry ui`; the CLI (token-authenticated) asks Core for a code;',
    ],
  },
  exceptions: 'Linter and type-checker directives, links, TODO notes, and comments that read as prose.',
  check: (context) =>
    eachLine(context, /.*/, (_match, line) => {
      const comment = context.comment(line);
      if (comment === null || comment === '' || NOT_CODE.test(comment)) return null;
      // Prose ends with a full stop and has spaces between plain words.
      if (/^[A-Z][^;{}()=]*[.!?:]$/.test(comment)) return null;
      return CODE_IN_COMMENT.test(comment) && /[=();{}]/.test(comment) ? { line, evidence: comment } : null;
    }),
};

/**
 * `result` and `info` stay off the list: right after the call that returns them they are idiomatic
 * (calibrated on JERRY's own code).
 */
const VAGUE = ['data', 'temp', 'tmp', 'obj', 'val', 'foo', 'bar', 'stuff', 'thing', 'item2', 'x1'];

export const vagueName: Rule = {
  id: 'naming.vague-name',
  version: '1.0.0',
  category: 'naming',
  source: 'static',
  severity: 'P4',
  confidence: 0.55,
  languages: [...JS_TS, 'python'],
  files: 'code',
  title: 'Vague name',
  why: 'Names like data, temp or obj say nothing about what the value is, so every reader has to work it out again.',
  fix: 'Name the value after what it holds (e.g. `invoices`, `retryDelayMs`, `parsedConfig`).',
  card: {
    en: {
      plain: 'A value has a name that says nothing about what it holds.',
      ifLeft: 'Everyone who works on this part later has to work out what the value is. That slows changes down and makes it easier to use the wrong value by mistake.',
      plainFix: 'The value will get a name that says what it holds, for example "invoices" instead of "data".',
    },
    pl: {
      plain: 'Wartość ma nazwę, która nic nie mówi o tym, co zawiera.',
      ifLeft: 'Każdy, kto później będzie pracował nad tym fragmentem, musi sam ustalać, czym ta wartość jest. To spowalnia zmiany i ułatwia pomyłkę: użycie nie tej wartości, co trzeba.',
      plainFix: 'Wartość dostanie nazwę mówiącą, co zawiera, na przykład „faktury” zamiast „dane”.',
    },
  },
  effort: 'small',
  examples: { language: 'typescript', positive: ['const data = await fetchUsers();', 'let temp = a + b;'], negative: ['const users = await fetchUsers();', 'const metadata = read();', 'const result = spawnSync(binary, args);'] },
  exceptions: 'Test files; names that only contain one of these words (metadata); `result` and `info` right after the call that returns them.',
  check: (context) => {
    const declaration = context.language === 'python' ? new RegExp(`^\\s*(${VAGUE.join('|')})\\s*=[^=]`) : new RegExp(`\\b(?:const|let|var)\\s+(${VAGUE.join('|')})\\s*(?::[^=]+)?=`);
    return eachLine(context, declaration, (match, line, text) => ({ line, evidence: text.trim(), title: `Vague name "${match[1]}"` }));
  },
};

const BOOLEAN_PREFIX = /^(is|has|can|should|was|were|will|did|does|needs?|allow|allows|enable|enabled|disable|show|use|include|skip|must|may|want|wants|are|keep|force|dry|hide|ignore|only|any|all)/i;

export const booleanName: Rule = {
  id: 'naming.boolean-intent',
  version: '1.0.0',
  category: 'naming',
  source: 'static',
  severity: 'P4',
  confidence: 0.55,
  languages: JS_TS,
  files: 'code',
  title: 'Boolean name does not express intent',
  why: 'A boolean named flag, status or check does not say what is true; conditions using it read ambiguously.',
  fix: 'Name it as a yes/no question: `isVisible`, `hasAccess`, `shouldRetry`.',
  card: {
    en: {
      plain: 'A yes/no switch has a name that does not say what "yes" means.',
      ifLeft: 'Someone changing this part later may read the switch the wrong way round and, for example, hide something that should be shown.',
      plainFix: 'The switch will be renamed as a yes/no question, for example "is visible" or "has access".',
    },
    pl: {
      plain: 'Przełącznik typu tak/nie ma nazwę, z której nie wynika, co oznacza „tak”.',
      ifLeft: 'Osoba zmieniająca ten fragment może odczytać przełącznik odwrotnie i na przykład ukryć coś, co powinno być widoczne.',
      plainFix: 'Przełącznik dostanie nazwę w formie pytania tak/nie, na przykład „czy widoczny” albo „ma dostęp”.',
    },
  },
  effort: 'small',
  examples: { language: 'typescript', positive: ['let flag = false;', 'const status: boolean = true;'], negative: ['let isReady = false;', 'const hasAccess = true;', 'const count = 0;'] },
  exceptions: 'Names that already start with a question word (is, has, can, should, …).',
  check: (context) =>
    eachLine(context, /\b(?:const|let|var)\s+(\w+)\s*(?::\s*boolean\s*)?=\s*(?:true|false)\s*[;,)]?\s*$/, (match, line, text) => {
      const name = match[1] ?? '';
      if (BOOLEAN_PREFIX.test(name)) return null;
      return /^(flag|status|check|state|value|bool|boolean|ok|done|mode|switch)$|flag$/i.test(name) ? { line, evidence: text.trim(), title: `Boolean "${name}" does not say what is true` } : null;
    }),
};

const TIME_NAME = /\b(?:const|let|var|private|public|readonly)?\s*(timeout|delay|interval|ttl|duration|wait|expiry|expires|maxAge|retryDelay|backoff)\s*(?::\s*number\s*)?=\s*\d[\d_]*\s*[;,]?\s*$/i;
const UNIT_SUFFIX = /\b\w+(?:Ms|Millis|Milliseconds|Seconds|Secs|Sec|Minutes|Mins|Hours|Days|Bytes|Kb|Mb|_ms|_MS|_seconds|_SECONDS|_secs|_SECS|_bytes|_BYTES)\b/;

export const unitInName: Rule = {
  id: 'naming.missing-unit',
  version: '1.0.0',
  category: 'naming',
  source: 'static',
  severity: 'P4',
  confidence: 0.5,
  languages: [...JS_TS, 'python'],
  files: 'code',
  title: 'Time value without a unit in its name',
  why: 'A bare `timeout = 30` can mean seconds or milliseconds; mixing them is a classic source of bugs.',
  fix: 'Put the unit in the name (`timeoutMs`, `retryDelaySeconds`), as the file already does elsewhere.',
  card: {
    en: {
      plain: 'A time setting does not say whether it is in seconds or in thousandths of a second.',
      ifLeft: 'Someone reads 30 as seconds where the program means thousandths of a second. A wait that should take half a minute ends at once, or one that should be instant blocks the user for a long time.',
      plainFix: "The unit will be added to the setting's name, the way the rest of this file already does it.",
    },
    pl: {
      plain: 'Ustawienie czasu nie mówi, czy podano je w sekundach, czy w tysięcznych częściach sekundy.',
      ifLeft: 'Ktoś odczyta 30 jako sekundy, a program rozumie je jako tysięczne części sekundy. Oczekiwanie, które miało trwać pół minuty, skończy się od razu, albo to, które miało być natychmiastowe, zablokuje użytkownika na długo.',
      plainFix: 'Do nazwy ustawienia zostanie dodana jednostka, tak jak w pozostałych miejscach tego pliku.',
    },
  },
  effort: 'small',
  examples: { language: 'typescript', positive: ['const RETRY_MS = 5;\nconst timeout = 3000;'], negative: ['const timeoutMs = 3000;', 'const timeout = 3000; // no unit names elsewhere'] },
  exceptions: 'Only where the file already names units elsewhere (the project convention); otherwise the rule stays quiet.',
  check: (context) => {
    // The project convention: some other identifier in the file carries a unit.
    if (!context.lines.some((text) => UNIT_SUFFIX.test(text))) return [];
    return eachLine(context, TIME_NAME, (match, line, text) => ({ line, evidence: text.trim(), title: `"${match[1]}" has no unit` }));
  },
};

const VAGUE_TODO = /^(fix|fix this|fix later|fix me|later|todo|refactor|cleanup|clean up|improve|hack|temp|temporary|change this|check|wip|\?+|\.\.\.)?\.?$/i;

export const vagueTodo: Rule = {
  id: 'prose.vague-todo',
  version: '1.0.0',
  category: 'comments',
  source: 'static',
  severity: 'P3',
  confidence: 0.8,
  languages: 'any',
  files: 'all',
  title: 'Empty or vague TODO',
  why: 'A TODO without what, why or who is never done: nobody knows what was left open.',
  fix: 'Say what is missing and why, ideally with an issue: `// TODO(#123): retry on 429 once the API sends Retry-After`.',
  card: {
    en: {
      plain: 'A note says something is still to be done here, but not what or why.',
      ifLeft: 'The unfinished part is forgotten: nobody knows what was missing, so it is never completed, and the gap shows up later as a bug.',
      plainFix: 'The note will say what is missing and why, ideally with a link to the task that tracks it.',
    },
    pl: {
      plain: 'Notatka mówi, że coś tu zostało do zrobienia, ale nie wiadomo co ani dlaczego.',
      ifLeft: 'Niedokończony fragment pójdzie w zapomnienie: nikt nie wie, czego brakowało, więc nikt tego nie dokończy, a brak wyjdzie później jako błąd.',
      plainFix: 'Notatka będzie mówić, czego brakuje i dlaczego, najlepiej z odnośnikiem do zadania, w którym to zaplanowano.',
    },
  },
  effort: 'small',
  examples: {
    language: 'typescript',
    positive: ['// TODO', '// FIXME: fix later', '/* TODO: refactor */', 'await save(); // TODO'],
    negative: ['// TODO(#42): paginate once the API supports cursors', '// TODO: handle the 429 response with a backoff', "const label = 'TODO list';"],
  },
  exceptions: 'TODOs with at least four words of explanation or an issue reference.',
  check: (context) =>
    eachLine(context, /.*/, (_match, line, text) => {
      // A whole-line comment, or a TODO comment at the end of a code line.
      const trailing = /(?:\/\/|#)\s*((?:TODO|FIXME|XXX|HACK)\b.*)$/i.exec(text);
      const comment = context.comment(line) ?? (trailing !== null && !/['"`][^'"`]*$/.test(text.slice(0, trailing.index)) ? trailing[1]! : null);
      if (comment === null) return null;
      const todo = /^(TODO|FIXME|XXX|HACK)\b[:(\s-]*(.*)$/i.exec(comment);
      if (todo === null) return null;
      const rest = (todo[2] ?? '').replace(/^[^)]*\)\s*:?\s*/, (prefix) => (/#\d+|[A-Z]+-\d+/.test(prefix) ? 'ISSUE ' : '')).trim();
      if (rest.startsWith('ISSUE')) return null;
      return VAGUE_TODO.test(rest) || words(rest).length < 3 ? { line, evidence: comment } : null;
    }),
};

const GENERIC_MESSAGE = /^(error|errors|failed|failure|fail|something went wrong|invalid|invalid input|oops|unknown error|an error occurred|error occurred|bad request|not found|unexpected error|exception)\.?!?$/i;

export const errorWithoutContext: Rule = {
  id: 'prose.error-without-context',
  version: '1.0.0',
  category: 'error-handling',
  source: 'static',
  severity: 'P3',
  confidence: 0.75,
  languages: [...C_LIKE, 'python', 'ruby'],
  files: 'code',
  title: 'Error message without context',
  why: 'A message like "Error" or "Invalid input" does not say what failed, with which value, or what to do; it costs time in every incident.',
  fix: 'Say what failed and with what: `throw new Error(`Cannot parse config ${file}: ${reason}`)`.',
  card: {
    en: {
      plain: 'An error message here says only that something failed, not what or why.',
      ifLeft: 'A user or a support person sees a bare "Error" and cannot tell what went wrong or what to do. Finding the cause takes much longer every time it happens.',
      plainFix: 'The message will say what failed and with which value, so the cause can be read from the message alone.',
    },
    pl: {
      plain: 'Komunikat o błędzie mówi tylko, że coś się nie udało, bez informacji co i dlaczego.',
      ifLeft: 'Użytkownik albo osoba z pomocy technicznej zobaczy samo „Błąd” i nie będzie wiedzieć, co poszło nie tak ani co zrobić. Szukanie przyczyny zajmie dużo więcej czasu przy każdym takim zdarzeniu.',
      plainFix: 'Komunikat będzie mówił, co się nie udało i dla jakiej wartości, tak żeby przyczynę dało się odczytać z samego komunikatu.',
    },
  },
  effort: 'small',
  examples: { language: 'typescript', positive: ["throw new Error('Something went wrong');", 'throw new Error();', 'throw new ValidationError("Invalid input")'], negative: ['throw new Error(`Unknown task ${taskId}`);', "throw new Error('The plan has no steps; add at least one');", 'if (response.status === 401) throw new SignedOutError();'] },
  exceptions: 'Messages built from values, and messages longer than a generic phrase.',
  check: (context) =>
    eachLine(context, /\b(?:throw\s+new|raise)\s+\w*(?:Error|Exception)\s*\(\s*(?:(['"`])(.*?)\1)?\s*\)/, (match, line, text) => {
      const message = match[2];
      // A specific error class names the problem itself (`new SignedOutError()`); a bare Error does not.
      if (match[1] === undefined) return /\b(?:new|raise)\s+(?:Error|Exception|RuntimeError|ValueError|TypeError)\s*\(/.test(text) ? { line, evidence: text.trim(), title: 'Error without a message' } : null;
      return message !== undefined && !message.includes('${') && GENERIC_MESSAGE.test(message.trim()) ? { line, evidence: text.trim() } : null;
    }),
};

const STOP = new Set(['the', 'an', 'to', 'of', 'and', 'is', 'we', 'this', 'it', 'in', 'on', 'for', 'then', 'here', 'now', 'value', 'variable']);

export const commentRestatesCode: Rule = {
  id: 'prose.comment-restates-code',
  version: '1.0.0',
  category: 'comments',
  source: 'static',
  severity: 'P4',
  confidence: 0.5,
  languages: [...C_LIKE, 'python', 'ruby'],
  files: 'all',
  title: 'Comment repeats the code',
  why: 'A comment that says what the next line says adds reading time and drifts out of date; comments should say why.',
  fix: 'Remove it, or replace it with the reason behind the code.',
  card: {
    en: {
      plain: 'A note in the code only repeats what the line below it already says.',
      ifLeft: 'The note adds reading without adding knowledge. When the code changes and the note does not, it starts to say something untrue and misleads the next reader.',
      plainFix: 'The note will be removed, or replaced with the reason why the code does what it does.',
    },
    pl: {
      plain: 'Notatka w kodzie tylko powtarza to, co mówi linijka pod nią.',
      ifLeft: 'Notatka wydłuża czytanie i niczego nie wyjaśnia. Gdy kod się zmieni, a notatka nie, zacznie mówić nieprawdę i wprowadzi w błąd kolejną osobę.',
      plainFix: 'Notatka zostanie usunięta albo zastąpiona wyjaśnieniem, dlaczego kod robi to, co robi.',
    },
  },
  effort: 'small',
  examples: { language: 'typescript', positive: ['// increment counter\ncounter++;', '// return the user\nreturn user;'], negative: ['// Retries are capped: the API bans clients after five.\nretries++;', '// increment counter\n\nfoo();'] },
  exceptions: 'Comments with words the code does not contain (they explain something).',
  check: (context) => {
    const hits: RuleHit[] = [];
    context.lines.forEach((_text, index) => {
      const line = index + 1;
      const comment = context.comment(line);
      if (comment === null || !context.changed(line) || !isCode(context, line + 1)) return;
      // Section dividers (`// --- System ---`) are headings, not explanations.
      if (/[-=*#~_]{3,}/.test(comment)) return;
      const said = words(comment).filter((word) => !STOP.has(word));
      if (said.length === 0 || said.length > 5) return;
      const code = new Set(words(context.lines[line] ?? '').map((word) => word.replace(/s$/, '')));
      const synonyms: Record<string, string> = { increment: '', increase: '', decrement: '', add: '', get: '', set: '', call: '', create: 'new' };
      if (said.every((word) => code.has(word.replace(/s$/, '')) || (word in synonyms && /\+\+|--|\+=|-=|=|\(|new\b/.test(context.lines[line] ?? '')))) {
        hits.push({ line, evidence: comment });
      }
    });
    return hits;
  },
};

export const PROSE_PACK: readonly Rule[] = [commentedOutCode, vagueName, booleanName, unitInName, vagueTodo, errorWithoutContext, commentRestatesCode];
