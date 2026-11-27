import { checkFile } from '../engine.js';
import type { CheckedFile, DetectedFinding, Rule, SecurityScanner } from '../types.js';
import { eachLine, JS_TS } from './helpers.js';

/**
 * Security checks: a first, conservative set of patterns behind the
 * SecurityScanner interface. Evidence never contains a secret value: it is masked before it is stored.
 */

export const dynamicEval: Rule = {
  id: 'security.dynamic-eval',
  version: '1.0.0',
  category: 'security',
  source: 'security',
  severity: 'P1',
  confidence: 0.8,
  languages: [...JS_TS, 'python', 'php', 'ruby'],
  files: 'code',
  title: 'Code built and run at runtime',
  why: 'eval, exec and new Function run whatever string reaches them; with any outside input that is remote code execution.',
  fix: 'Parse the data instead (JSON.parse, a lookup table, a real parser); never run strings as code.',
  card: {
    en: {
      plain: 'The program runs a piece of text as if it were its own instructions.',
      ifLeft: 'If any of that text comes from outside, for example from a form or a file, an attacker can make the program do anything: read data, delete it or take over the server.',
      plainFix: 'The text will be read as data only, with a tool made for that, so nothing in it can ever be run as instructions.',
    },
    pl: {
      plain: 'Program uruchamia fragment tekstu tak, jakby był jego własnymi instrukcjami.',
      ifLeft: 'Jeśli choć część tego tekstu pochodzi z zewnątrz, na przykład z formularza albo pliku, atakujący może zmusić program do wszystkiego: odczytać dane, usunąć je albo przejąć serwer.',
      plainFix: 'Tekst będzie odczytywany wyłącznie jako dane, narzędziem do tego przeznaczonym, tak żeby nic z niego nie mogło zostać uruchomione jako instrukcje.',
    },
  },
  effort: 'medium',
  examples: { language: 'typescript', positive: ['const value = eval(input);', "const run = new Function('a', body);"], negative: ['const value = JSON.parse(input);', 'evaluate(input);'] },
  exceptions: 'Method names that merely contain eval (evaluate, retrieval).',
  check: (context) => eachLine(context, context.language === 'python' ? /(?<![\w.])(?:eval|exec)\s*\(/ : /(?<![\w.])eval\s*\(|\bnew\s+Function\s*\(/),
};

export const shellInjection: Rule = {
  id: 'security.shell-injection',
  version: '1.0.0',
  category: 'security',
  source: 'security',
  severity: 'P1',
  confidence: 0.7,
  languages: [...JS_TS, 'python'],
  files: 'code',
  title: 'Shell command built from variables',
  why: 'A shell command assembled from strings lets a crafted value run extra commands (command injection).',
  fix: 'Pass arguments as an array without a shell (execFile/spawn with shell: false; subprocess.run([...]) without shell=True).',
  card: {
    en: {
      plain: 'A system command is put together from pieces of text that may come from outside.',
      ifLeft: 'Someone enters a specially prepared file name or value, and the system runs extra commands of their choice, for example deleting files or sending data out.',
      plainFix: 'The command will receive its values as separate items, never as one joined text, so a value can never turn into a command.',
    },
    pl: {
      plain: 'Polecenie systemowe jest sklejane z fragmentów tekstu, które mogą pochodzić z zewnątrz.',
      ifLeft: 'Ktoś poda specjalnie przygotowaną nazwę pliku albo inną wartość, a system wykona dodatkowe, wybrane przez niego polecenia, na przykład usunie pliki albo wyśle dane na zewnątrz.',
      plainFix: 'Polecenie będzie dostawać wartości jako osobne elementy, a nie jako jeden sklejony tekst, więc żadna wartość nie zamieni się w polecenie.',
    },
  },
  effort: 'medium',
  examples: { language: 'typescript', positive: ['execSync(`git log ${branch}`);', "exec('convert ' + file + ' out.png');"], negative: ["execFileSync('git', ['log', branch]);", "execSync('npm --version');"] },
  exceptions: 'Constant command strings without interpolation.',
  check: (context) =>
    context.language === 'python'
      ? eachLine(context, /\b(?:subprocess\.\w+\(.*shell\s*=\s*True|os\.system\(\s*(?:f['"]|.*\+|.*%|.*\.format\())/)
      : eachLine(context, /\b(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{|['"][^'"]*['"]\s*\+|\w+\s*\+)/),
};

export const unsafeHtml: Rule = {
  id: 'security.unsafe-html',
  version: '1.0.0',
  category: 'security',
  source: 'security',
  severity: 'P2',
  confidence: 0.6,
  languages: [...JS_TS],
  files: 'code',
  title: 'HTML inserted without escaping',
  why: 'innerHTML, dangerouslySetInnerHTML and v-html render markup as-is; user-controlled text becomes cross-site scripting.',
  fix: 'Insert text (textContent, normal template binding) or sanitize with a vetted library first.',
  card: {
    en: {
      plain: 'Text is put on the page in a way that lets it act as page code instead of plain text.',
      ifLeft: 'Someone types a script into a comment or a name. It runs for everyone who opens that page, and it can read what they see or act in their name.',
      plainFix: 'The text will be shown as plain text, or cleaned with a trusted tool before it is shown.',
    },
    pl: {
      plain: 'Tekst trafia na stronę w sposób, który pozwala mu zadziałać jak kod strony, a nie zwykły tekst.',
      ifLeft: 'Ktoś wpisze skrypt w komentarzu albo w nazwie. Uruchomi się on u każdego, kto otworzy tę stronę, i będzie mógł odczytać to, co ta osoba widzi, albo działać w jej imieniu.',
      plainFix: 'Tekst będzie wyświetlany jako zwykły tekst albo przed wyświetleniem oczyszczony sprawdzonym narzędziem.',
    },
  },
  effort: 'medium',
  examples: { language: 'typescript', positive: ['element.innerHTML = message;', '<div dangerouslySetInnerHTML={{ __html: html }} />'], negative: ["element.innerHTML = '';", 'element.textContent = message;'] },
  exceptions: 'Clearing an element (`innerHTML = ""`).',
  check: (context) => eachLine(context, /\.(?:inner|outer)HTML\s*=\s*(?!\s*['"`]\s*['"`])|dangerouslySetInnerHTML|\bv-html\s*=/),
};

export const tlsDisabled: Rule = {
  id: 'security.tls-verification-off',
  version: '1.0.0',
  category: 'security',
  source: 'security',
  severity: 'P1',
  confidence: 0.85,
  languages: [...JS_TS, 'python'],
  files: 'code',
  title: 'TLS certificate checks turned off',
  why: 'Without certificate verification anyone on the network path can read and change the traffic.',
  fix: 'Keep verification on; trust a private CA by adding its certificate instead.',
  card: {
    en: {
      plain: 'The program stops checking that it is really talking to the server it meant to reach.',
      ifLeft: 'Anyone on the same network, for example on public Wi-Fi, can pose as that server, read what is sent, passwords included, and change the answers.',
      plainFix: "The identity check will stay on. If the server uses the company's own certificate, that certificate will be added as trusted instead.",
    },
    pl: {
      plain: 'Program przestaje sprawdzać, czy naprawdę łączy się z tym serwerem, z którym chciał.',
      ifLeft: 'Każdy w tej samej sieci, na przykład w publicznym Wi-Fi, może podszyć się pod ten serwer, odczytać przesyłane dane razem z hasłami i podmienić odpowiedzi.',
      plainFix: 'Sprawdzanie tożsamości serwera pozostanie włączone. Jeśli serwer używa firmowego certyfikatu, ten certyfikat zostanie dodany jako zaufany.',
    },
  },
  effort: 'small',
  examples: { language: 'typescript', positive: ['const agent = new https.Agent({ rejectUnauthorized: false });', "process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';"], negative: ['const agent = new https.Agent({ ca: corporateCa });'] },
  exceptions: 'None in production code; test files are not checked.',
  check: (context) => eachLine(context, context.language === 'python' ? /\bverify\s*=\s*False\b/ : /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/),
};

const SECRET_NAME = /\b([\w-]*(?:password|passwd|pwd|secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|private[_-]?key|client[_-]?secret)[\w-]*)\s*['"]?\s*[:=]\s*(['"])([^'"\s]{8,})\2/i;
const PLACEHOLDER = /^(?:changeme|change-me|example|placeholder|dummy|sample|redacted|your[_-].*|<.*>|\$\{.*\}|\*+|x{4,}|\.{3,}|todo|null|undefined|none|password|secret)$/i;
/** PEM header of a private key, assembled so this file does not contain one. */
const PRIVATE_KEY = new RegExp(['-----BEGIN', ' (?:RSA |EC |OPENSSH |DSA )?', 'PRIVATE KEY', '-----'].join(''));

export const hardcodedSecret: Rule = {
  id: 'security.hardcoded-secret',
  version: '1.0.0',
  category: 'security',
  source: 'security',
  severity: 'P1',
  confidence: 0.7,
  languages: 'any',
  files: 'code',
  title: 'Secret written into the code',
  why: 'Secrets in source end up in Git history, logs and every copy of the repository; rotating them is the only fix.',
  fix: 'Read it from the environment or a secret store; rotate the exposed value.',
  card: {
    en: {
      plain: 'A password or an access key is written straight into the code.',
      ifLeft: 'Everyone who has a copy of the code, now or later, has that password. It stays in the project history even after it is deleted, so someone can use it to get into the service.',
      plainFix: 'The password will be read from a protected place outside the code, and the exposed one will have to be replaced with a new one.',
    },
    pl: {
      plain: 'Hasło albo klucz dostępu jest wpisany wprost w kodzie.',
      ifLeft: 'Każdy, kto ma lub kiedykolwiek będzie miał kopię kodu, zna to hasło. Zostaje ono w historii projektu nawet po usunięciu, więc ktoś może go użyć, żeby dostać się do usługi.',
      plainFix: 'Hasło będzie odczytywane z chronionego miejsca poza kodem, a ujawnione trzeba będzie wymienić na nowe.',
    },
  },
  effort: 'medium',
  examples: {
    language: 'typescript',
    // Built from fragments: the repository is scanned for secret-shaped literals.
    positive: [['const db', 'Pass', 'word = ', "'", 'Zq8m', 'N3vR', 'tx7L', "';"].join(''), ['api', '_key: "', 'k9Fq', '2LmZ', 'p0Rt', '"'].join('')],
    negative: ['const password = process.env.DB_PASSWORD;', "const apiKey = 'changeme';", "const passwordField = 'input';"],
  },
  exceptions: 'Placeholders (changeme, <…>, ${…}, ****), environment lookups and test files. The value is masked in the evidence.',
  check: (context) => [
    ...eachLine(context, SECRET_NAME, (match, line, text) => {
      const value = match[3] ?? '';
      if (PLACEHOLDER.test(value) || /^(?:process\.env|os\.environ|getenv)/.test(value)) return null;
      return { line, evidence: text.trim().replace(value, '***'), title: `Secret in "${match[1]}"` };
    }),
    ...eachLine(context, PRIVATE_KEY, (_match, line) => ({ line, evidence: 'private key block (masked)', title: 'Private key in the code' })),
  ],
};

export const SECURITY_PACK: readonly Rule[] = [dynamicEval, shellInjection, unsafeHtml, tlsDisabled, hardcodedSecret];

/** The built-in scanner behind the SecurityScanner interface. */
export const builtInSecurityScanner: SecurityScanner = {
  name: 'jerry-static-security',
  scan: (files: readonly CheckedFile[]): DetectedFinding[] => files.flatMap((file) => checkFile(file, SECURITY_PACK)),
};
