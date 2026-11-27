import { describe, expect, it } from 'vitest';
import { sampleReport } from '../../../tests/helpers/report-fixture.js';
import {
  changeStorySchema,
  FINDING_RECOMMENDATIONS,
  findingBlocksReview,
  findingCardInputSchema,
  findingCardSchema,
  findingRecommendation,
  findingSchema,
  finalReportSchema,
  HUMAN_TEXT_LIMITS,
  implementationReportSchema,
  reportEvidenceSchema,
  reviewSubmissionSchema,
  SEVERITY_WORDS,
  STORY_AUDIENCES,
  storyPointSchema,
} from '../src/index.js';

const POINT = { title: 'Greeting by name', before: 'There was no greeting.', after: 'greet("Ada") answers "Hello, Ada!".', audience: 'developer' as const, paths: ['src/greeting/greet.ts'] };
const CARD = { plain: 'The greeting breaks on an empty name.', ifLeft: 'A user without a name sees an error page instead of the greeting.', plainFix: 'An empty name gets a neutral greeting.', language: 'en' as const };

/** A finding as Core stored it before cards existed. */
const STORED_FINDING = {
  findingId: 'FND-3',
  taskId: 'JRY-0001',
  repoRoot: 'D:/Work/repo',
  ruleId: 'review',
  ruleVersion: '1',
  source: 'review',
  category: 'correctness',
  severity: 'P2',
  confidence: 0.8,
  file: 'src/greeting/greet.ts',
  lineStart: 4,
  lineEnd: 4,
  title: 'greet throws on an empty name',
  evidence: 'return name[0].toUpperCase()',
  whyItMatters: 'An empty string has no first character.',
  suggestedFix: 'Return a neutral greeting for an empty name.',
  planRelated: true,
  status: 'OPEN',
  statusReason: '',
  sessionId: null,
  agentId: 'agent-1',
  firstSeenAt: '2026-11-07T12:00:00.000Z',
  lastSeenAt: '2026-11-07T12:00:00.000Z',
  updatedAt: '2026-11-07T12:00:00.000Z',
};

describe('the change story of an implementation report', () => {
  it('is optional: a report without one parses to the same document, with no story key', () => {
    const report = sampleReport();
    const parsed = implementationReportSchema.parse(report);
    expect(parsed).toEqual(report);
    expect(parsed).not.toHaveProperty('story');
    expect(reportEvidenceSchema.shape.storyCoverage.parse(undefined)).toBeUndefined();
  });

  it('accepts points with before, after, who notices and the files they rest on', () => {
    const story = [POINT, { ...POINT, title: 'Tidier test names', audience: 'nobody' as const, audienceNote: 'porządki', paths: ['tests/greeting/greet.test.ts'] }];
    const parsed = implementationReportSchema.parse({ ...sampleReport(), story, qaLanguage: 'pl' });
    expect(parsed.story).toEqual(story);
    expect(storyPointSchema.parse({ ...POINT, title: '  Greeting by name  ' }).title).toBe('Greeting by name');
  });

  it('holds its limits: count, lengths, known audiences, at least one file per point', () => {
    const tooMany = Array.from({ length: HUMAN_TEXT_LIMITS.storyPoints + 1 }, () => POINT);
    expect(changeStorySchema.safeParse(tooMany).success).toBe(false);
    expect(changeStorySchema.safeParse(tooMany.slice(1)).success).toBe(true);
    expect(changeStorySchema.safeParse([]).success).toBe(false);
    for (const broken of [
      { ...POINT, title: 'x'.repeat(HUMAN_TEXT_LIMITS.storyTitle + 1) },
      { ...POINT, before: 'x'.repeat(HUMAN_TEXT_LIMITS.storyBeforeAfter + 1) },
      { ...POINT, after: '   ' },
      { ...POINT, audience: 'everyone' },
      { ...POINT, audienceNote: 'x'.repeat(HUMAN_TEXT_LIMITS.storyAudienceNote + 1) },
      { ...POINT, paths: [] },
      { ...POINT, paths: Array.from({ length: HUMAN_TEXT_LIMITS.storyPaths + 1 }, (_, index) => `src/file-${index}.ts`) },
    ]) {
      expect(storyPointSchema.safeParse(broken).success, JSON.stringify(broken).slice(0, 80)).toBe(false);
    }
    expect(STORY_AUDIENCES).toContain('nobody');
  });

  it('gives a final report from before the story its empty defaults', () => {
    const shape = finalReportSchema.shape;
    expect(shape.story.parse(undefined)).toEqual([]);
    expect(shape.storyReportVersion.parse(undefined)).toBeNull();
    expect(shape.storyCoverage.parse(undefined)).toBeNull();
    expect(shape.language.parse(undefined)).toBeNull();
    expect(shape.reviewFixes.parse(undefined)).toEqual([]);
  });
});

describe('the card of a finding', () => {
  it('is optional on stored findings and on review submissions', () => {
    expect(findingSchema.parse(STORED_FINDING)).not.toHaveProperty('card');
    const submission = { role: 'jerry-correctness-reviewer', filesReviewed: ['src/greeting/greet.ts'], summary: 'One problem.', findings: [{ title: STORED_FINDING.title, severity: 'P2', file: STORED_FINDING.file, line: 4, evidence: STORED_FINDING.evidence, whyItMatters: STORED_FINDING.whyItMatters, suggestedFix: STORED_FINDING.suggestedFix }] };
    expect(reviewSubmissionSchema.parse(submission).findings[0]).not.toHaveProperty('card');
    const withCard = reviewSubmissionSchema.parse({ ...submission, findings: [{ ...submission.findings[0], card: { ...CARD, effort: 'small' } }] });
    expect(withCard.findings[0]?.card).toEqual({ ...CARD, effort: 'small' });
  });

  it('carries who wrote it only as JERRY records it: a reviewer cannot name the author', () => {
    expect(findingCardInputSchema.parse({ ...CARD, author: 'rule', reviewer: { role: 'x', independent: true } })).toEqual(CARD);
    const shown = findingSchema.parse({ ...STORED_FINDING, card: { ...CARD, author: 'reviewer', reviewer: { role: 'jerry-correctness-reviewer', independent: true } } });
    expect(shown.card).toMatchObject({ author: 'reviewer', reviewer: { independent: true } });
    expect(findingCardSchema.safeParse(CARD).success).toBe(false);
  });

  it('holds its limits and its language', () => {
    for (const broken of [
      { ...CARD, plain: 'x'.repeat(HUMAN_TEXT_LIMITS.cardPlain + 1) },
      { ...CARD, ifLeft: 'x'.repeat(HUMAN_TEXT_LIMITS.cardIfLeft + 1) },
      { ...CARD, plainFix: '' },
      { ...CARD, effort: 'huge' },
      { ...CARD, language: 'de' },
    ]) {
      expect(findingCardInputSchema.safeParse(broken).success, JSON.stringify(broken).slice(0, 80)).toBe(false);
    }
  });
});

describe('severity words and JERRY\'s recommendation', () => {
  it('has a word for every severity in both languages, none from the report-risk scale', () => {
    for (const language of ['pl', 'en'] as const) {
      const words = SEVERITY_WORDS[language];
      expect(Object.keys(words)).toEqual(['P1', 'P2', 'P3', 'P4']);
      expect(new Set(Object.values(words)).size).toBe(4);
      for (const word of Object.values(words)) expect(word).not.toMatch(/critical|high|krytyczn|wysok/i);
    }
  });

  it('recommends by severity, source and category, and never anything but the three answers', () => {
    const cases: Array<[string, string, string, string]> = [
      ['P1', 'review', 'correctness', 'fix-now'],
      ['P2', 'static', 'naming', 'fix-now'],
      ['P3', 'review', 'correctness', 'fix-before-review-passes'],
      ['P3', 'review', 'security', 'fix-now'],
      ['P4', 'security', 'security', 'fix-now'],
      ['P3', 'static', 'comments', 'can-wait'],
      ['P4', 'review', 'design', 'can-wait'],
    ];
    for (const [severity, source, category, expected] of cases) {
      const recommendation = findingRecommendation({ severity: severity as 'P1', source, category });
      expect(recommendation, `${severity} ${source} ${category}`).toBe(expected);
      expect(FINDING_RECOMMENDATIONS).toContain(recommendation);
    }
  });

  it('knows which findings keep the review from passing', () => {
    expect(findingBlocksReview({ severity: 'P3', source: 'review', status: 'OPEN' })).toBe(true);
    expect(findingBlocksReview({ severity: 'P1', source: 'review', status: 'ACCEPTED' })).toBe(true);
    expect(findingBlocksReview({ severity: 'P4', source: 'review', status: 'OPEN' })).toBe(false);
    expect(findingBlocksReview({ severity: 'P2', source: 'review', status: 'FIXED' })).toBe(false);
    expect(findingBlocksReview({ severity: 'P1', source: 'static', status: 'OPEN' })).toBe(false);
  });
});
