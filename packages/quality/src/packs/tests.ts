import type { Rule, RuleHit } from '../types.js';
import { braceBlock, eachLine, JS_TS } from './helpers.js';

/** Test quality: tests that do not test, or that silently run less. */

export const focusedOrSkipped: Rule = {
  id: 'tests.focused-or-skipped',
  version: '1.0.0',
  category: 'test-quality',
  source: 'static',
  severity: 'P2',
  confidence: 0.95,
  languages: [...JS_TS, 'python'],
  files: 'test',
  title: 'Focused or skipped test',
  why: '`.only` silently skips every other test in the file; `.skip` hides a test that should run. Both make a green run lie.',
  fix: 'Remove `.only`; fix or delete a skipped test, or mark it with the reason and an issue.',
  card: {
    en: {
      plain: 'Some automatic checks are switched off, so a passing run no longer means everything was checked.',
      ifLeft: 'The checks report success while part of the program was not checked at all. A bug in that part reaches users although everything looked green.',
      plainFix: 'The switch will be removed so that all checks run again; a check that has to stay off will carry the reason.',
    },
    pl: {
      plain: 'Część automatycznych testów jest wyłączona, więc „wszystko przeszło” nie znaczy już, że wszystko sprawdzono.',
      ifLeft: 'Testy zgłoszą sukces, choć część programu nie została w ogóle sprawdzona. Błąd z tej części trafi do użytkowników, mimo że wszystko świeciło się na zielono.',
      plainFix: 'Wyłącznik zostanie usunięty, żeby znów działały wszystkie testy; test, który musi pozostać wyłączony, dostanie opis powodu.',
    },
  },
  effort: 'small',
  examples: { language: 'typescript', testFile: true, positive: ["it.only('parses dates', () => {", "describe.skip('legacy', () => {", "fit('focused', () => {"], negative: ["it('parses dates', () => {", "it.skipIf(process.platform !== 'win32')('Windows only', () => {"] },
  exceptions: 'Conditional skips (`skipIf`, `runIf`) that state when they apply.',
  check: (context) =>
    context.language === 'python'
      ? eachLine(context, /@(?:pytest\.mark\.skip|unittest\.skip)\b(?!If|Unless|_if|if)\s*(?:\(\s*\))?\s*$/)
      : eachLine(context, /(?:^|[^\w.])(?:(?:it|test|describe)\.(?:only|skip)|f(?:it|describe)|x(?:it|describe))\s*\(/),
};

const WEAK_NAMES = /^(works|it works|should work|test|tests|test ?\d+|ok|basic|todo|\d+|check|first test|my test|example|sanity|foo|bar|stuff|new test)$/i;

export const weakTestName: Rule = {
  id: 'tests.weak-name',
  version: '1.0.0',
  category: 'test-quality',
  source: 'static',
  severity: 'P3',
  confidence: 0.75,
  languages: [...JS_TS, 'python'],
  files: 'test',
  title: 'Test name does not say what is checked',
  why: 'When "works" fails, nobody knows what broke; a good name is the first line of the bug report.',
  fix: "Name the behaviour and the condition: `it('rejects an expired token with 401')`.",
  card: {
    en: {
      plain: 'An automatic check has a name that does not say what it checks.',
      ifLeft: 'When this check fails one day, its name gives no hint what broke, so finding the cause takes longer.',
      plainFix: 'The check will be named after the behaviour it checks and the situation, for example "rejects an expired login".',
    },
    pl: {
      plain: 'Automatyczny test ma nazwę, z której nie wynika, co sprawdza.',
      ifLeft: 'Gdy ten test kiedyś nie przejdzie, jego nazwa nie podpowie, co się zepsuło, więc szukanie przyczyny potrwa dłużej.',
      plainFix: 'Test dostanie nazwę opisującą sprawdzane zachowanie i sytuację, na przykład „odrzuca wygasłe logowanie”.',
    },
  },
  effort: 'small',
  examples: { language: 'typescript', testFile: true, positive: ["it('works', () => {", "test('test 1', async () => {"], negative: ["it('rejects an expired token with 401', () => {"] },
  exceptions: 'Names of three or more meaningful words.',
  check: (context) =>
    context.language === 'python'
      ? eachLine(context, /^\s*def (test_?\d*|test_(works|it|ok|basic|stuff|foo|example))\s*\(/)
      : eachLine(context, /\b(?:it|test)\s*\(\s*(['"`])(.*?)\1/, (match, line, text) => (WEAK_NAMES.test((match[2] ?? '').trim()) ? { line, evidence: text.trim() } : null)),
};

const ASSERTION = /\b(expect|assert\w*|should|verify|toMatch\w*|toBe\w*|toEqual|toThrow\w*|toHave\w*|t\.(is|deepEqual|true|false|throws)|snapshot|rejects|resolves|fail)\b/;

export const testWithoutAssertion: Rule = {
  id: 'tests.no-assertion',
  version: '1.0.0',
  category: 'test-quality',
  source: 'static',
  severity: 'P2',
  confidence: 0.65,
  languages: JS_TS,
  files: 'test',
  title: 'Test without an assertion',
  why: 'A test that asserts nothing passes whatever the code does; it gives false confidence.',
  fix: 'Assert the observable result (`expect(…)`), or the error it should throw.',
  card: {
    en: {
      plain: 'An automatic check runs the code but never looks at whether the result is right.',
      ifLeft: 'The check passes whatever the program does. It gives a false sense of safety: the feature can break completely and the checks stay green.',
      plainFix: 'The check will compare the result with what is expected, or confirm that the right error appears.',
    },
    pl: {
      plain: 'Automatyczny test uruchamia kod, ale nie sprawdza, czy wynik jest poprawny.',
      ifLeft: 'Test przechodzi niezależnie od tego, co robi program. Daje złudne poczucie bezpieczeństwa: funkcja może przestać działać, a testy nadal będą zielone.',
      plainFix: 'Test będzie porównywał wynik z oczekiwanym albo potwierdzał, że pojawia się właściwy błąd.',
    },
  },
  effort: 'small',
  examples: { language: 'typescript', testFile: true, positive: ["it('saves the order', async () => {\n  await save(order);\n});"], negative: ["it('saves the order', async () => {\n  await save(order);\n  expect(store.size).toBe(1);\n});", "it('saves', () => helper(order));", "it('accepts the same input', () => {\n  expectEquivalent(guard, schema);\n});"] },
  exceptions: 'One-line tests that delegate to a helper, and tests calling a project helper that asserts (named expect…, check…, verify…, assert…).',
  check: (context) => {
    const hits: RuleHit[] = [];
    context.lines.forEach((text, index) => {
      const line = index + 1;
      if (!/\b(?:it|test)(?:\.\w+)?\s*\(\s*['"`].*?['"`]\s*,\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>\s*\{\s*$/.test(text)) return;
      const block = braceBlock(context, line, 120);
      if (block === null) return;
      const body = block.body.join('\n');
      // Helpers named expect…, assert…, check… or verify… assert for the test.
      if (!ASSERTION.test(body) && !/\b(expect|check|verify|assert|should)\w*\s*\(/i.test(body)) hits.push({ line, lineEnd: block.end, evidence: text.trim() });
    });
    return hits;
  },
};

export const TEST_PACK: readonly Rule[] = [focusedOrSkipped, weakTestName, testWithoutAssertion];
