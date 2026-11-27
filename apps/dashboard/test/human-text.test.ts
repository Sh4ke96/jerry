import { FINDING_RECOMMENDATIONS, FIX_EFFORTS, SEVERITY_WORDS, STORY_AUDIENCES } from '@jerry/contracts/constants';
import { describe, expect, it } from 'vitest';
import { fill, HUMAN_LANGUAGES, HUMAN_TEXT, humanText, labelLanguage, recordedLanguage, severityCount, severityLabel } from '../src/lib/human-text';

/** Every label of a table by its path ("card.effortLevel.small"). */
function labelsOf(table: unknown, path = ''): Map<string, unknown> {
  const labels = new Map<string, unknown>();
  for (const [key, value] of Object.entries(table as Record<string, unknown>)) {
    const here = path === '' ? key : `${path}.${key}`;
    if (typeof value === 'object' && value !== null) {
      for (const [inner, label] of labelsOf(value, here)) labels.set(inner, label);
    } else {
      labels.set(here, value);
    }
  }
  return labels;
}

/** The `{name}` places of a label, sorted. */
function placesOf(label: string): string[] {
  return [...label.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!).sort();
}

const PL = labelsOf(HUMAN_TEXT.pl);
const EN = labelsOf(HUMAN_TEXT.en);

describe('the labels around the human text of reports and findings', () => {
  it('has one table per language of the setting', () => {
    expect([...HUMAN_LANGUAGES].sort()).toEqual(['en', 'pl']);
    expect(Object.keys(HUMAN_TEXT).sort()).toEqual(['en', 'pl']);
    expect(humanText('pl')).toBe(HUMAN_TEXT.pl);
    expect(humanText('en')).toBe(HUMAN_TEXT.en);
  });

  it('defines exactly the same label keys in both languages, none of them empty', () => {
    expect([...PL.keys()].sort()).toEqual([...EN.keys()].sort());
    expect(PL.size).toBeGreaterThan(50);
    for (const [language, labels] of [
      ['pl', PL],
      ['en', EN],
    ] as const) {
      for (const [key, label] of labels) {
        expect(typeof label, `${language} ${key}`).toBe('string');
        expect((label as string).trim(), `${language} ${key}`).not.toBe('');
        expect(label, `${language} ${key} has no stray space around it`).toBe((label as string).trim());
      }
    }
  });

  it('translates every label: no Polish label is its English one', () => {
    for (const [key, label] of PL) expect(label, key).not.toBe(EN.get(key));
  });

  it('asks for the same values in both languages', () => {
    for (const [key, label] of PL) expect(placesOf(label as string), key).toEqual(placesOf(EN.get(key) as string));
    expect(placesOf(HUMAN_TEXT.en.story.asOfReport)).toEqual(['version']);
    expect(placesOf(HUMAN_TEXT.en.story.unexplained)).toEqual(['count']);
    expect(placesOf(HUMAN_TEXT.en.qa.title)).toEqual(['count']);
  });

  it('names every audience, effort, recommendation and severity the contracts know', () => {
    for (const language of HUMAN_LANGUAGES) {
      const text = humanText(language);
      expect(Object.keys(text.story.audience).sort(), language).toEqual([...STORY_AUDIENCES].sort());
      expect(Object.keys(text.card.effortLevel).sort(), language).toEqual([...FIX_EFFORTS].sort());
      expect(Object.keys(text.card.recommendation).sort(), language).toEqual([...FINDING_RECOMMENDATIONS].sort());
      // The words are the shared ones, so the dashboard and the CLI say the same.
      expect(text.severity, language).toEqual(SEVERITY_WORDS[language]);
    }
  });

  it('keeps the English QA labels the report always had', () => {
    const { qa } = HUMAN_TEXT.en;
    expect(fill(qa.title, { count: 3 })).toBe('Manual QA (3)');
    expect([qa.expected, qa.negative, qa.related, qa.roles, qa.given, qa.data]).toEqual(['Expected', 'Negative', 'Related', 'roles', 'given', 'data']);
  });

  it('says that a P3 review finding is fixed before the review can pass, in words that are not "can wait"', () => {
    expect(HUMAN_TEXT.en.card.recommendation['fix-before-review-passes']).toBe('fix before the review can pass');
    for (const language of HUMAN_LANGUAGES) {
      const { recommendation } = humanText(language).card;
      expect(new Set(Object.values(recommendation)).size, language).toBe(3);
      expect(recommendation['fix-before-review-passes'], language).not.toContain(recommendation['can-wait']);
    }
  });

  it('chooses the labels by the recorded language, then the fallback, then English', () => {
    expect(recordedLanguage('pl')).toBe('pl');
    expect(recordedLanguage('en')).toBe('en');
    for (const other of [undefined, null, '', 'de', 'PL', 1, {}]) expect(recordedLanguage(other), String(other)).toBeNull();
    expect(labelLanguage('pl', 'en')).toBe('pl');
    expect(labelLanguage(undefined, 'pl')).toBe('pl');
    expect(labelLanguage('de', 'pl')).toBe('pl');
    // Reports and findings without any recorded language keep the English they always showed.
    expect(labelLanguage(undefined)).toBe('en');
    expect(labelLanguage(null, null)).toBe('en');
  });

  it('fills the places of a label and leaves an unknown one as written', () => {
    expect(fill('as of report v{version}', { version: 4 })).toBe('as of report v4');
    expect(fill('{count} of {total}', { count: 1 })).toBe('1 of {total}');
    expect(fill('{toString}', {})).toBe('{toString}');
    expect(fill('no places', { count: 2 })).toBe('no places');
  });

  it('shows a severity as its word with the code, never the word alone', () => {
    for (const language of HUMAN_LANGUAGES) {
      for (const severity of ['P1', 'P2', 'P3', 'P4'] as const) {
        const word = SEVERITY_WORDS[language][severity];
        expect(severityLabel(severity, language)).toBe(`${word} · ${severity}`);
        expect(severityCount(severity, 2, language)).toBe(`2 × ${word} (${severity})`);
      }
    }
  });
});
