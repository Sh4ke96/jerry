import { SEVERITY_WORDS, type FindingRecommendation, type FixEffort, type StoryAudience } from '@jerry/contracts/constants';

/**
 * The labels around the human text of reports and findings: the change story, the finding cards and
 * the QA scenarios. Claude, a reviewer or a rule writes that text in the language its record names,
 * and the labels follow it, so a Polish story is not framed by English headings. One table per
 * language; the rest of the dashboard stays English.
 */

export type HumanLanguage = 'pl' | 'en';
export const HUMAN_LANGUAGES: readonly HumanLanguage[] = ['pl', 'en'];

type SeverityCode = 'P1' | 'P2' | 'P3' | 'P4';

/** Every label of one language. A `{name}` in a label is filled in with `fill`. */
export interface HumanText {
  story: {
    heading: string;
    /** `{version}`: the report the story was written for. */
    asOfReport: string;
    before: string;
    after: string;
    whoNotices: string;
    audience: Record<StoryAudience, string>;
    files: string;
    /** Whose words the story is, and the one thing JERRY checked about it. */
    account: string;
    /** `{count}`: heading of the changed files no point names. */
    unexplained: string;
    /** `{count}`: the same fact as one line, for a decision dialog. */
    unexplainedCount: string;
    /** Heading of the points told as clean-up whose files have open findings. */
    cleanUp: string;
    cleanUpFindings: string;
    /** `{count}`: heading of the fixes made after the report the story belongs to. */
    reviewFixes: string;
    reviewFixesNote: string;
    /** `{round}`: the review round whose fix plan the fixes come from. */
    reviewFixesRound: string;
    reviewFixesFindings: string;
  };
  card: {
    plain: string;
    ifLeft: string;
    plainFix: string;
    effort: string;
    estimate: string;
    effortLevel: Record<FixEffort, string>;
    writtenBy: string;
    author: { reviewerIndependent: string; reviewerNotIndependent: string; reviewer: string; rule: string };
    recommends: string;
    recommendation: Record<FindingRecommendation, string>;
    blocksReview: string;
    showCode: string;
    /** Said above the reason Claude gave in the fix plan for leaving the finding. */
    implementerView: string;
    technicalWhy: string;
    technicalFix: string;
    rule: string;
    firstSeen: string;
    lastSeen: string;
  };
  fixPlan: {
    /** `{count}`: findings the fix plan answers with a change. */
    fixes: string;
    /** `{count}`: findings the fix plan names as not fixed. */
    leaves: string;
    change: string;
    claudeReason: string;
  };
  qa: {
    /** `{count}`: scenarios in the report. */
    title: string;
    expected: string;
    negative: string;
    related: string;
    roles: string;
    given: string;
    data: string;
  };
  report: {
    /** Says which language the report's human text is in (the badge's tooltip). */
    language: string;
  };
  severity: Record<SeverityCode, string>;
}

const EN: HumanText = {
  story: {
    heading: 'What changed',
    asOfReport: 'as of report v{version}',
    before: 'Before',
    after: 'Now',
    whoNotices: 'Who notices',
    audience: {
      'end-user': 'end users',
      admin: 'administrators',
      'api-client': 'programs that call the API',
      developer: 'developers working on the code',
      nobody: 'nobody: clean-up with no visible effect',
    },
    files: 'Files',
    account: "This is Claude's account, accepted together with the report. JERRY only checked that every point names changed files.",
    unexplained: 'Changed files no point explains ({count})',
    unexplainedCount: 'Changed files the story does not explain: {count}',
    cleanUp: 'Told as clean-up, but these files have open findings',
    cleanUpFindings: 'Open findings',
    reviewFixes: 'Fixes after the review ({count})',
    reviewFixesNote: 'Made after that report, so the story above does not cover them.',
    reviewFixesRound: 'Round {round}',
    reviewFixesFindings: 'Answers findings',
  },
  card: {
    plain: 'What is wrong',
    ifLeft: 'If it is left',
    plainFix: 'What will change',
    effort: 'Effort',
    estimate: 'estimate',
    effortLevel: { small: 'small', medium: 'medium', large: 'large' },
    writtenBy: 'Written by',
    author: {
      reviewerIndependent: 'independent reviewer',
      reviewerNotIndependent: 'reviewer JERRY did not see as independent',
      reviewer: 'reviewer',
      rule: 'JERRY rule',
    },
    recommends: 'JERRY recommends',
    recommendation: {
      'fix-now': 'fix now',
      'fix-before-review-passes': 'fix before the review can pass',
      'can-wait': 'can wait',
    },
    blocksReview: 'keeps the review from passing',
    showCode: 'Show code',
    implementerView: 'Claude, who wrote the code, proposes not to fix it',
    technicalWhy: 'Why it matters (technical)',
    technicalFix: 'Suggested fix (technical)',
    rule: 'rule',
    firstSeen: 'first seen',
    lastSeen: 'last seen',
  },
  fixPlan: {
    fixes: 'The plan fixes ({count})',
    leaves: 'The plan leaves unfixed ({count})',
    change: 'Change',
    claudeReason: "Claude's reason",
  },
  qa: {
    title: 'Manual QA ({count})',
    expected: 'Expected',
    negative: 'Negative',
    related: 'Related',
    roles: 'roles',
    given: 'given',
    data: 'data',
  },
  report: {
    language: "The report's human text (change story, QA scenarios) is written in English",
  },
  severity: SEVERITY_WORDS.en,
};

const PL: HumanText = {
  story: {
    heading: 'Co się zmieniło',
    asOfReport: 'stan z raportu v{version}',
    before: 'Wcześniej',
    after: 'Teraz',
    whoNotices: 'Kto to zauważy',
    audience: {
      'end-user': 'użytkownicy aplikacji',
      admin: 'administratorzy',
      'api-client': 'programy korzystające z API',
      developer: 'programiści pracujący nad kodem',
      nobody: 'nikt: to porządki bez widocznego efektu',
    },
    files: 'Pliki',
    account: 'To relacja Claude’a, przyjmowana razem z raportem. JERRY sprawdził tylko, czy każdy punkt wskazuje zmienione pliki.',
    unexplained: 'Zmienione pliki, których nie wyjaśnia żaden punkt ({count})',
    unexplainedCount: 'Zmienione pliki bez wyjaśnienia w opisie: {count}',
    cleanUp: 'Opisane jako porządki, ale w tych plikach są otwarte uwagi',
    cleanUpFindings: 'Otwarte uwagi',
    reviewFixes: 'Poprawki po przeglądzie ({count})',
    reviewFixesNote: 'Powstały po tamtym raporcie, więc opis powyżej ich nie obejmuje.',
    reviewFixesRound: 'Runda {round}',
    reviewFixesFindings: 'Odpowiada na uwagi',
  },
  card: {
    plain: 'Co jest nie tak',
    ifLeft: 'Jeśli to zostanie',
    plainFix: 'Co się zmieni',
    effort: 'Nakład pracy',
    estimate: 'szacunek',
    effortLevel: { small: 'mały', medium: 'średni', large: 'duży' },
    writtenBy: 'Autor opisu',
    author: {
      reviewerIndependent: 'niezależny recenzent',
      reviewerNotIndependent: 'recenzent, którego JERRY nie uznał za niezależnego',
      reviewer: 'recenzent',
      rule: 'reguła JERRY',
    },
    recommends: 'JERRY zaleca',
    recommendation: {
      'fix-now': 'naprawić teraz',
      'fix-before-review-passes': 'naprawić, żeby przegląd mógł zostać zaliczony',
      'can-wait': 'może poczekać',
    },
    blocksReview: 'blokuje zaliczenie przeglądu',
    showCode: 'Pokaż kod',
    implementerView: 'Claude, który pisał ten kod, proponuje tego nie naprawiać',
    technicalWhy: 'Dlaczego to ważne (technicznie)',
    technicalFix: 'Proponowana poprawka (technicznie)',
    rule: 'reguła',
    firstSeen: 'zauważone pierwszy raz',
    lastSeen: 'zauważone ostatnio',
  },
  fixPlan: {
    fixes: 'Plan naprawia ({count})',
    leaves: 'Plan zostawia bez poprawki ({count})',
    change: 'Zmiana',
    claudeReason: 'Powód Claude’a',
  },
  qa: {
    title: 'Testy ręczne ({count})',
    expected: 'Oczekiwany wynik',
    negative: 'Wariant negatywny',
    related: 'Powiązane',
    roles: 'role',
    given: 'warunki początkowe',
    data: 'dane',
  },
  report: {
    language: 'Opis zmian i scenariusze testów w tym raporcie są po polsku',
  },
  severity: SEVERITY_WORDS.pl,
};

export const HUMAN_TEXT: Readonly<Record<HumanLanguage, HumanText>> = { pl: PL, en: EN };

/** The labels of a language. */
export function humanText(language: HumanLanguage): HumanText {
  return HUMAN_TEXT[language];
}

/** A language as a report, a card or the settings recorded it; null for anything else. */
export function recordedLanguage(value: unknown): HumanLanguage | null {
  return value === 'pl' || value === 'en' ? value : null;
}

/**
 * The language of the labels around a piece of human text: the one its record names, else the
 * fallback (the user's setting, where there is new human text without a recorded language), else
 * English, which is what reports and findings without any of it have always shown.
 */
export function labelLanguage(recorded: unknown, fallback: HumanLanguage | null = null): HumanLanguage {
  return recordedLanguage(recorded) ?? fallback ?? 'en';
}

/** A label with its `{name}` places filled in; an unknown name stays as written. */
export function fill(label: string, values: Readonly<Record<string, string | number>>): string {
  return label.replace(/\{(\w+)\}/g, (place, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : place));
}

/** A severity for people: the word with the code next to it, e.g. "Serious · P2". The code is never dropped. */
export function severityLabel(severity: SeverityCode, language: HumanLanguage): string {
  return `${HUMAN_TEXT[language].severity[severity]} · ${severity}`;
}

/** How many findings of a severity, e.g. "2 × Serious (P2)". */
export function severityCount(severity: SeverityCode, count: number, language: HumanLanguage): string {
  return `${count} × ${HUMAN_TEXT[language].severity[severity]} (${severity})`;
}
