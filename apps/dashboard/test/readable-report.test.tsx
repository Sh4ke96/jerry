// @vitest-environment happy-dom
import type { Finding, ImplementationReportRecord, ReviewState, StoryCoverage, StoryPoint, TaskSummary } from '@jerry/contracts';
import { EMOJI, SEVERITY_EMOJI } from '@jerry/contracts/emoji';
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { samplePlan } from '../../../tests/helpers/plan-fixture';
import { sampleReport } from '../../../tests/helpers/report-fixture';
import { ChangeStory } from '../src/components/ChangeStory';
import { FinalReportView } from '../src/components/FinalReport';
import { FindingCard } from '../src/components/FindingCard';
import { FindingsPanel } from '../src/components/Findings';
import { ImplementationReportView } from '../src/components/ImplementationReport';
import { ReviewPanel } from '../src/components/Review';
import { SeverityBadge } from '../src/components/StatusBadge';
import { TaskActions } from '../src/components/TaskActions';
import { findingsSummary } from '../src/components/TaskTile';
import type { WorkflowSettings } from '../src/settings';
import { state } from '../src/state';

const NOW = new Date().toISOString();
const SHOP = 'D:\\Work\\shop';

/** A change story as Claude writes it for a Polish reader: one visible change and one clean-up. */
const STORY_PL: StoryPoint[] = [
  { title: 'Powitanie po imieniu', before: 'Aplikacja nie witała użytkownika.', after: 'Po zalogowaniu widać „Cześć, Ada!”.', audience: 'end-user', audienceNote: 'klient sklepu', paths: ['src/greeting/greet.ts'] },
  { title: 'Porządki w testach', before: 'Nazwy testów nie mówiły, co sprawdzają.', after: 'Każdy test ma nazwę opisującą zachowanie.', audience: 'nobody', paths: ['tests/greeting/greet.test.ts'] },
];
const STORY_EN: StoryPoint[] = [{ title: 'Greeting by name', before: 'The app did not greet the user.', after: 'After signing in the user sees "Hello, Ada!".', audience: 'end-user', paths: ['src/greeting/greet.ts'] }];

/** What JERRY found when it held the story against the changes: one file unexplained, one clean-up point with an open finding. */
const COVERAGE: StoryCoverage = {
  unexplained: ['README.md'],
  cleanUpWithFindings: [{ title: 'Porządki w testach', paths: ['tests/greeting/greet.test.ts'], findings: ['FND-3 P2 Test asserts nothing'] }],
};

function reportRecord(extra: { story?: StoryPoint[]; qaLanguage?: 'pl' | 'en'; storyCoverage?: StoryCoverage } = {}): ImplementationReportRecord {
  return {
    taskId: 'JRY-0004',
    version: 2,
    planVersion: 1,
    contentHash: `sha256:${'b'.repeat(64)}`,
    document: { ...sampleReport(), ...(extra.story === undefined ? {} : { story: extra.story }), ...(extra.qaLanguage === undefined ? {} : { qaLanguage: extra.qaLanguage }) },
    evidence: {
      since: NOW,
      deviations: [],
      deviationCount: 0,
      blockedCount: 0,
      observedEdits: ['README.md', 'src/greeting/greet.ts'],
      unreportedEdits: [],
      failedOrNotRunChecks: 1,
      git: null,
      ...(extra.storyCoverage === undefined ? {} : { storyCoverage: extra.storyCoverage }),
    },
    submittedBy: 'claude',
    sessionId: 's9',
    createdAt: NOW,
  };
}

function task(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return {
    taskId: 'JRY-0004',
    title: 'Greeting helper',
    repoRoot: SHOP,
    createdAt: NOW,
    state: 'WAIT_IMPLEMENTATION_ACCEPTANCE',
    plan: { version: 1, contentHash: `sha256:${'a'.repeat(64)}`, scope: ['src/greeting/**'], createdAt: NOW, document: samplePlan(SHOP, ['src/greeting/**']) },
    planDecision: { approvalId: 'apr_4', taskId: 'JRY-0004', stage: 'PLAN', version: 1, contentHash: `sha256:${'a'.repeat(64)}`, decision: 'APPROVED', approvedBy: 'local-user', approvedAt: NOW, comment: '' },
    activity: { sessionCount: 1, lastSessionId: 's9', lastActivityAt: NOW, lastSessionEndedAt: NOW },
    lastCheckpoint: null,
    lastReport: null,
    reportDecision: null,
    finalCheck: null,
    analyses: [],
    agentRuns: [],
    findings: null,
    lastTestRun: null,
    reviewRequested: null,
    effectiveReviewMode: 'optional',
    planGrade: null,
    ...overrides,
  };
}

/** A rule finding as Core stored it before cards existed. */
function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    findingId: 'FND-1',
    taskId: 'JRY-0004',
    repoRoot: SHOP,
    ruleId: 'errors.empty-catch',
    ruleVersion: '1.0.0',
    source: 'static',
    category: 'error-handling',
    severity: 'P2',
    confidence: 0.9,
    file: 'src/auth/login.ts',
    lineStart: 10,
    lineEnd: 10,
    title: 'Exception swallowed silently',
    evidence: 'run().then(done, ignore);',
    whyItMatters: 'An empty catch hides failures.',
    suggestedFix: 'Handle or rethrow.',
    planRelated: true,
    status: 'OPEN',
    statusReason: '',
    sessionId: 's2',
    agentId: null,
    firstSeenAt: NOW,
    lastSeenAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** A P3 review finding with the card an independent reviewer wrote in Polish. */
const REVIEW_FINDING_PL = finding({
  findingId: 'FND-2',
  ruleId: 'review',
  source: 'review',
  category: 'correctness',
  severity: 'P3',
  lineStart: 20,
  lineEnd: 20,
  title: 'greet throws on an empty name',
  evidence: 'return name[0].toUpperCase()',
  whyItMatters: 'An empty string has no first character.',
  suggestedFix: 'Return a neutral greeting for an empty name.',
  card: {
    plain: 'Powitanie psuje się, gdy ktoś nie podał imienia.',
    ifLeft: 'Osoba bez imienia w profilu zobaczy stronę błędu zamiast powitania.',
    plainFix: 'Dla pustego imienia pojawi się neutralne „Cześć!”.',
    effort: 'small',
    language: 'pl',
    author: 'reviewer',
    reviewer: { role: 'jerry-correctness-reviewer', independent: true },
  },
});

const REVIEW_FINDING_EN = finding({
  ...REVIEW_FINDING_PL,
  card: {
    plain: 'The greeting breaks when someone gave no name.',
    ifLeft: 'A person without a name in the profile sees an error page instead of the greeting.',
    plainFix: 'An empty name gets a neutral "Hello!".',
    effort: 'medium',
    language: 'en',
    author: 'reviewer',
    reviewer: { role: 'jerry-correctness-reviewer', independent: false },
  },
});

const SETTINGS_PL: WorkflowSettings = { reviewMode: 'optional', qaLanguage: 'pl', usageShowBar: true, decisionConfirmation: 'click' };

type Call = { url: string; init: RequestInit | undefined };

/** True when `first` comes before `second` in the document. */
function precedes(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/**
 * True for the content of a fold that is closed and still in the page. In a browser reka-ui hides
 * it with hidden="until-found", so the page search finds and opens it; happy-dom keeps `hidden` as
 * a plain boolean attribute, so the test reads the fold's state and that the content is rendered.
 */
function folded(content: Pick<DOMWrapper<Element>, 'attributes' | 'element'>): boolean {
  return content.attributes('hidden') !== undefined && content.attributes('data-state') === 'closed' && content.element.childElementCount > 0;
}

/** True when nothing around the element hides it: it is in no folded part. */
function inSight(element: Element): boolean {
  return element.closest('[hidden]') === null;
}

/**
 * A key press on a button as a browser handles it. happy-dom dispatches key events but does not
 * perform their default action: the click a native, enabled button gets from Enter and Space unless
 * a handler prevented the key.
 */
async function press(button: Pick<DOMWrapper<Element>, 'element'>, key: 'Enter' | ' '): Promise<void> {
  const element = button.element as HTMLButtonElement;
  const allowed = [new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }), new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true })].map((event) => element.dispatchEvent(event));
  if (element.tagName === 'BUTTON' && !element.disabled && allowed.every(Boolean)) element.click();
  await flushPromises();
}

describe('Readable report and review', () => {
  let calls: Call[];
  /** What Core answers to a GET, by URL; anything else the dashboard reads after a decision gets an empty answer. */
  let answers: Record<string, unknown>;
  let settings: WorkflowSettings | null;
  const mounted: VueWrapper[] = [];

  const body = () => new DOMWrapper(document.body);
  const show = <T extends VueWrapper>(wrapper: T): T => {
    mounted.push(wrapper);
    return wrapper;
  };
  const posted = (url: string) => calls.filter((call) => call.url === url && call.init?.method === 'POST').map((call) => JSON.parse(String(call.init?.body)) as Record<string, unknown>);
  const buttonIn = (scope: Pick<DOMWrapper<Element>, 'findAll'>, label: string) => scope.findAll('button').find((candidate) => candidate.text() === label);
  const useSettings = (next: WorkflowSettings | null): void => {
    settings = next;
    state.settings = next;
  };

  beforeEach(() => {
    calls = [];
    answers = {};
    settings = null;
    Object.assign(state, { phase: 'ready', error: null, notice: null, status: null, tasks: [], events: [], projects: [], repositories: [], settings: null, refreshedAt: null });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const json = (answer: unknown, status = 200) => new Response(JSON.stringify(answer), { status, headers: { 'content-type': 'application/json' } });
      if (init?.method === 'POST') return json({});
      if (Object.hasOwn(answers, url)) return json(answers[url]);
      if (url === '/api/v1/settings') return settings === null ? json({ error: 'Not Found' }, 404) : json(settings);
      if (url === '/api/v1/workspace/graph') return json({ nodes: [], edges: [] });
      if (url === '/api/v1/status') return json({ status: 'ok' });
      if (['/api/v1/tasks', '/api/v1/projects', '/api/v1/repositories'].includes(url) || url.startsWith('/api/v1/events')) return json([]);
      return json({ error: `unexpected ${url}` }, 404);
    });
  });
  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount();
    vi.unstubAllGlobals();
  });

  describe('the change story of an implementation report', () => {
    it('opens the report, above what JERRY recorded, which stays unfolded, and above the folded file list', () => {
      const wrapper = show(mount(ImplementationReportView, { props: { report: reportRecord({ story: STORY_PL, qaLanguage: 'pl', storyCoverage: COVERAGE }), bare: true } }));
      const story = wrapper.get('.change-story');
      const evidence = wrapper.get('.evidence');
      const changes = wrapper.get('.report-changes');

      // Summary, story, JERRY's record, then the sections.
      expect(precedes(wrapper.get('h3').element, story.element)).toBe(true);
      expect(precedes(story.element, evidence.element)).toBe(true);
      expect(precedes(evidence.element, changes.element)).toBe(true);

      // Every point is a heading with before, now, who notices and its files as chips.
      expect(story.get('h4').text()).toContain('Co się zmieniło');
      expect(story.findAll('.story-point h5').map((heading) => heading.text())).toEqual(['Powitanie po imieniu', 'Porządki w testach']);
      const [first, second] = story.findAll('.story-point');
      expect(first!.findAll('dt').map((label) => label.text())).toEqual(['Wcześniej', 'Teraz', 'Kto to zauważy', 'Pliki']);
      expect(first!.findAll('dd').map((value) => value.text())).toEqual(['Aplikacja nie witała użytkownika.', 'Po zalogowaniu widać „Cześć, Ada!”.', 'użytkownicy aplikacji · klient sklepu', 'src/greeting/greet.ts']);
      expect(first!.get('dd code').classes()).toContain('break-all');
      expect(second!.get('[data-story-audience="nobody"]').text()).toBe('nikt: to porządki bez widocznego efektu');
      // The story is Claude's account, and says so.
      expect(story.get('.change-story__account').text()).toBe('To relacja Claude’a, przyjmowana razem z raportem. JERRY sprawdził tylko, czy każdy punkt wskazuje zmienione pliki.');
      expect(story.attributes('lang')).toBe('pl');

      // JERRY's own record is a plain box, never a fold.
      expect(evidence.text()).toContain('Recorded by JERRY since the plan approval');
      expect(evidence.element.closest('[data-slot="collapsible"]')).toBeNull();
      expect(inSight(evidence.element)).toBe(true);

      // The per-file list is folded, and still in the page for the browser's search.
      expect(changes.get('[data-slot="collapsible-trigger"]').attributes('aria-expanded')).toBe('false');
      expect(folded(changes.get('[data-slot="collapsible-content"]'))).toBe(true);
      expect(changes.text()).toContain('Changes (2)');
      expect(changes.text()).toContain('src/greeting/greet.ts: greet helper');
    });

    it('keeps the files no point explains and the flagged clean-up points in sight, as warnings', () => {
      const wrapper = show(mount(ImplementationReportView, { props: { report: reportRecord({ story: STORY_PL, qaLanguage: 'pl', storyCoverage: COVERAGE }), bare: true } }));
      const unexplained = wrapper.get('.change-story__unexplained');
      expect(unexplained.get('h5').text()).toContain('Zmienione pliki, których nie wyjaśnia żaden punkt (1)');
      expect(unexplained.findAll('code').map((chip) => chip.text())).toEqual(['README.md']);
      const cleanUp = wrapper.get('.change-story__clean-up');
      expect(cleanUp.get('h5').text()).toContain('Opisane jako porządki, ale w tych plikach są otwarte uwagi');
      expect(cleanUp.text()).toContain('Porządki w testach');
      expect(cleanUp.text()).toContain('tests/greeting/greet.test.ts');
      expect(cleanUp.text()).toContain('Otwarte uwagi: FND-3 P2 Test asserts nothing');
      for (const warning of [unexplained, cleanUp]) {
        expect(inSight(warning.element)).toBe(true);
        expect(warning.element.closest('[data-slot="collapsible"]')).toBeNull();
        // A warning by its frame, its heading's emoji and its words: not by colour alone.
        expect(warning.classes()).toContain('border-amber-500/50');
        expect(warning.get('h5 .emoji').attributes('aria-hidden')).toBe('true');
      }

      // A story that explains every changed file has no warning.
      const clean = show(mount(ImplementationReportView, { props: { report: reportRecord({ story: STORY_PL, qaLanguage: 'pl', storyCoverage: { unexplained: [], cleanUpWithFindings: [] } }), bare: true } }));
      expect(clean.find('.change-story__unexplained').exists()).toBe(false);
      expect(clean.find('.change-story__clean-up').exists()).toBe(false);
    });

    it('renders a report without a story as it always did', () => {
      const wrapper = show(mount(ImplementationReportView, { props: { report: reportRecord(), bare: true } }));
      expect(wrapper.find('.change-story').exists()).toBe(false);
      // What JERRY recorded follows the summary directly, and the file list is open.
      expect(wrapper.get('.report > p').element.nextElementSibling).toBe(wrapper.get('.evidence').element);
      expect(wrapper.get('.report-changes [data-slot="collapsible-trigger"]').attributes('aria-expanded')).toBe('true');
      expect(wrapper.get('.report-changes [data-slot="collapsible-content"]').attributes('hidden')).toBeUndefined();
      // The QA scenarios keep their English labels, and no language badge appears.
      const qa = wrapper.get('.qa');
      expect(qa.get('[data-slot="collapsible-trigger"]').text()).toBe(`${EMOJI.tests}Manual QA (1)`);
      expect(qa.text()).toContain("node -e \"greet('Ada')\" · data: name: Ada");
      expect(qa.text()).toContain('Expected: Returns "Hello, Ada!"');
      expect(qa.text()).toContain('Negative: An empty name does not throw');
      expect(wrapper.find('.qa-language').exists()).toBe(false);
    });

    it('puts Polish labels around a Polish report and English ones around an English report', () => {
      const polish = show(mount(ImplementationReportView, { props: { report: reportRecord({ story: STORY_PL, qaLanguage: 'pl' }), bare: true } }));
      expect(polish.get('.qa [data-slot="collapsible-trigger"]').text()).toBe(`${EMOJI.tests}Testy ręczne (1)PL`);
      expect(polish.get('.qa-language').attributes('title')).toBe('Opis zmian i scenariusze testów w tym raporcie są po polsku');
      expect(polish.get('.qa').text()).toContain('· dane: name: Ada');
      expect(polish.get('.qa').text()).toContain('Oczekiwany wynik: Returns "Hello, Ada!"');
      expect(polish.get('.qa').text()).toContain('Wariant negatywny: An empty name does not throw');
      // The rest of the report stays English.
      expect(polish.text()).toContain('Implementation report v2');
      expect(polish.text()).toContain('Checks (2)');

      const english = show(mount(ImplementationReportView, { props: { report: reportRecord({ story: STORY_EN, qaLanguage: 'en' }), bare: true } }));
      const story = english.get('.change-story');
      expect(story.attributes('lang')).toBe('en');
      expect(story.get('h4').text()).toContain('What changed');
      expect(story.findAll('dt').map((label) => label.text())).toEqual(['Before', 'Now', 'Who notices', 'Files']);
      expect(story.get('[data-story-audience]').text()).toBe('end users');
      expect(story.get('.change-story__account').text()).toBe("This is Claude's account, accepted together with the report. JERRY only checked that every point names changed files.");
      expect(english.get('.qa [data-slot="collapsible-trigger"]').text()).toBe(`${EMOJI.tests}Manual QA (1)EN`);
      expect(english.get('.qa-language').attributes('title')).toBe("The report's human text (change story, QA scenarios) is written in English");
      expect(english.get('.qa').text()).toContain('Expected: Returns "Hello, Ada!"');
    });

    it('labels a story without a recorded language in the user’s language, English when there is no setting', () => {
      const unknown = show(mount(ImplementationReportView, { props: { report: reportRecord({ story: STORY_EN }), bare: true } }));
      expect(unknown.get('.change-story h4').text()).toContain('What changed');
      useSettings(SETTINGS_PL);
      const polish = show(mount(ImplementationReportView, { props: { report: reportRecord({ story: STORY_PL }), bare: true } }));
      expect(polish.get('.change-story h4').text()).toContain('Co się zmieniło');
      // The setting never relabels a report that has no story: it stays as it was.
      const older = show(mount(ImplementationReportView, { props: { report: reportRecord(), bare: true } }));
      expect(older.get('.qa [data-slot="collapsible-trigger"]').text()).toBe(`${EMOJI.tests}Manual QA (1)`);
    });

    it('renders what Claude wrote as text, never as markup', () => {
      const hostile: StoryPoint = { title: '<img src=x onerror=alert(1)>', before: '<script>alert(2)</script>', after: '<a href="javascript:alert(3)">click</a>', audience: 'developer', audienceNote: '<b>bold</b>', paths: ['<svg onload=alert(4)>'] };
      const wrapper = show(mount(ChangeStory, { props: { story: [hostile], coverage: { unexplained: ['<img src=y>'], cleanUpWithFindings: [] }, language: 'en' } }));
      expect(wrapper.findAll('img, script, a, b, svg')).toEqual([]);
      expect(wrapper.text()).toContain('<img src=x onerror=alert(1)>');
      expect(wrapper.text()).toContain('<a href="javascript:alert(3)">click</a>');
      expect(wrapper.text()).toContain('<img src=y>');
    });
  });

  describe('the final report', () => {
    const finalReport = (extra: Record<string, unknown> = {}) => ({
      taskId: 'JRY-0004',
      title: 'Greeting helper',
      state: 'DONE',
      status: 'final',
      completedAt: NOW,
      generatedAt: NOW,
      goal: 'Add a greeting helper.',
      repositories: [{ repository: SHOP, changes: [{ path: 'src/greeting/greet.ts', kind: 'added', description: 'greet helper' }] }],
      diffSummary: { files: 1, added: 1, modified: 0, deleted: 0, renamed: 0, seenByGit: [], unreported: [] },
      tests: { checks: [{ kind: 'test', command: 'npm test', result: 'PASS', details: '' }], observedRuns: [], claimedVsObserved: [] },
      qa: [],
      security: { risks: [], openFindings: [], securityFindings: [] },
      review: { requested: true, outcome: 'passed', rounds: 2, reviewers: [], findings: { total: 1, fixed: 1, open: [] }, uncovered: [] },
      rules: { skills: [], deviations: 0, blocked: 0, planDeviations: [] },
      commitSubjects: ['feat(greeting): add greet helper'],
      artifact: { planned: '', decision: 'not-asked', kind: null, title: null, url: null },
      coverage: { reviewedFiles: ['src/greeting/greet.ts'], notReviewed: [], checksNotRun: [] },
      limitations: [],
      decisions: [],
      definitionOfDone: { items: ['greet implemented'], passed: true, evidence: [] },
      ...extra,
    });

    it('shows the story after the goal as of its report, then the review fixes, and folds the file list', async () => {
      answers['/api/v1/tasks/JRY-0004/final-report'] = finalReport({
        story: STORY_PL,
        storyReportVersion: 2,
        storyCoverage: COVERAGE,
        language: 'pl',
        reviewFixes: [
          { round: 2, change: 'Trim the name before greeting', files: ['src/greeting/greet.ts'], findings: [] },
          { round: 1, change: 'Return a neutral greeting for an empty name', files: ['src/greeting/greet.ts', 'tests/greeting/greet.test.ts'], findings: ['FND-2 P3 greet throws on an empty name'] },
        ],
      });
      const wrapper = show(mount(FinalReportView, { props: { taskId: 'JRY-0004' } }));
      await flushPromises();
      const report = wrapper.get('.final-report');
      const goal = report.findAll('p').find((paragraph) => paragraph.text() === 'Add a greeting helper.')!;
      const story = report.get('.change-story');
      const fixes = report.get('.final-report__review-fixes');
      const changes = report.get('.final-report__changes');
      expect(precedes(goal.element, story.element)).toBe(true);
      expect(precedes(story.element, fixes.element)).toBe(true);
      expect(precedes(fixes.element, changes.element)).toBe(true);

      expect(story.get('h4').text()).toBe(`${EMOJI.implementation}Co się zmieniło stan z raportu v2`);
      expect(story.get('.change-story__version').text()).toBe('stan z raportu v2');
      expect(story.findAll('.story-point h5')).toHaveLength(2);
      expect(inSight(story.get('.change-story__unexplained').element)).toBe(true);

      // The fixes came after that report: what each changes, its files and the findings it answers.
      expect(fixes.get('h4').text()).toContain('Poprawki po przeglądzie (2)');
      expect(fixes.text()).toContain('Powstały po tamtym raporcie, więc opis powyżej ich nie obejmuje.');
      // Round by round, in order.
      expect(fixes.findAll('[data-review-fix-round]').map((round) => round.get('p').text())).toEqual(['Runda 1', 'Runda 2']);
      const first = fixes.get('[data-review-fix-round="1"]');
      expect(first.findAll('li').map((item) => item.get('p').text())).toEqual(['Return a neutral greeting for an empty name']);
      expect(first.findAll('code').map((chip) => chip.text())).toEqual(['src/greeting/greet.ts', 'tests/greeting/greet.test.ts']);
      expect(first.text()).toContain('Odpowiada na uwagi: FND-2 P3 greet throws on an empty name');
      const second = fixes.get('[data-review-fix-round="2"]');
      expect(second.text()).toContain('Trim the name before greeting');
      expect(second.text()).not.toContain('Odpowiada na uwagi');

      // The per-file list is a fold now, still in the page.
      expect(changes.get('[data-slot="collapsible-trigger"]').text()).toBe(`${EMOJI.implementation}Changes (1)`);
      expect(changes.get('[data-slot="collapsible-trigger"]').attributes('aria-expanded')).toBe('false');
      expect(folded(changes.get('[data-slot="collapsible-content"]'))).toBe(true);
      expect(changes.text()).toContain('src/greeting/greet.ts added greet helper');
    });

    it('renders a final report without a story as it always did: the file list under its heading, no fold', async () => {
      // An older Core sends none of the new fields; a report without a story sends them empty.
      answers['/api/v1/tasks/JRY-0004/final-report'] = finalReport();
      answers['/api/v1/tasks/JRY-0005/final-report'] = finalReport({ taskId: 'JRY-0005', story: [], storyReportVersion: null, storyCoverage: null, language: null, reviewFixes: [] });
      for (const taskId of ['JRY-0004', 'JRY-0005']) {
        const wrapper = show(mount(FinalReportView, { props: { taskId } }));
        await flushPromises();
        const report = wrapper.get('.final-report');
        expect(report.find('.change-story').exists(), taskId).toBe(false);
        expect(report.find('.final-report__review-fixes').exists(), taskId).toBe(false);
        expect(report.find('.final-report__changes').exists(), taskId).toBe(false);
        expect(report.find('[data-slot="collapsible"]').exists(), taskId).toBe(false);
        const heading = report.findAll('h4').find((candidate) => candidate.text() === `${EMOJI.implementation}Changes (1)`)!;
        expect(heading.element.nextElementSibling!.textContent, taskId).toContain('src/greeting/greet.ts added greet helper');
      }
    });

    it('lists review fixes in English when the report recorded no language', async () => {
      answers['/api/v1/tasks/JRY-0004/final-report'] = finalReport({ reviewFixes: [{ round: 2, change: 'Escape the name', files: ['src/greeting/greet.ts'], findings: [] }] });
      const wrapper = show(mount(FinalReportView, { props: { taskId: 'JRY-0004' } }));
      await flushPromises();
      const fixes = wrapper.get('.final-report__review-fixes');
      expect(fixes.get('h4').text()).toContain('Fixes after the review (1)');
      expect(fixes.get('[data-review-fix-round="2"]').findAll('p').map((line) => line.text())).toEqual(['Round 2', 'Escape the name']);
      expect(fixes.text()).not.toContain('Answers findings');
      // Without a story there is nothing "above" to refer to, and the file list still leads.
      expect(fixes.text()).not.toContain('Made after that report');
      const changesHeading = wrapper.findAll('.final-report h4').find((candidate) => candidate.text() === `${EMOJI.implementation}Changes (1)`)!;
      expect(precedes(changesHeading.element, fixes.element)).toBe(true);
      expect(wrapper.find('.final-report__changes').exists()).toBe(false);
    });
  });

  describe('a finding as a decision card', () => {
    it('shows what is wrong, what happens if it is left, what will change, the estimate with its author and JERRY’s recommendation', () => {
      const wrapper = show(mount(FindingCard, { props: { finding: REVIEW_FINDING_PL } }));
      const card = wrapper.get('.finding-card');
      expect(card.attributes()).toMatchObject({ 'data-finding': 'FND-2', 'data-severity': 'P3', 'data-card': 'reviewer' });
      // The severity is a word with its code, with an emoji of its own.
      expect(card.get('[data-severity="P3"][data-slot="badge"]').text()).toBe(`${SEVERITY_EMOJI.P3}Umiarkowane · P3`);
      expect(card.get('.finding-card__meta').text()).toContain('correctness');
      expect(card.get('.finding-card__meta').text()).toContain('FND-2');
      // The plain sentence is the card's heading.
      expect(card.get('h4').text()).toBe('Co jest nie tak: Powitanie psuje się, gdy ktoś nie podał imienia.');
      expect(card.findAll('dt').map((label) => label.text())).toEqual(['Jeśli to zostanie', 'Co się zmieni', 'Nakład pracy', 'JERRY zaleca']);
      expect(card.get('[data-card-part="if-left"]').text()).toBe('Osoba bez imienia w profilu zobaczy stronę błędu zamiast powitania.');
      expect(card.get('[data-card-part="plain-fix"]').text()).toBe('Dla pustego imienia pojawi się neutralne „Cześć!”.');
      // The effort is an estimate, and says whose.
      expect(card.get('[data-card-part="effort"]').text()).toBe('mały (szacunek: niezależny recenzent)');
      // JERRY's own line: a P3 review finding is fixed before the review can pass.
      const recommendation = card.get('[data-card-part="recommendation"]');
      expect(recommendation.attributes('data-recommendation')).toBe('fix-before-review-passes');
      expect(recommendation.text()).toBe('naprawić, żeby przegląd mógł zostać zaliczony · blokuje zaliczenie przeglądu');
      expect(card.text()).not.toContain('może poczekać');
    });

    it('never tells the user that a P3 review finding can wait', () => {
      const wrapper = show(mount(FindingCard, { props: { finding: REVIEW_FINDING_EN } }));
      const recommendation = wrapper.get('[data-card-part="recommendation"]');
      expect(recommendation.text()).toBe('fix before the review can pass · keeps the review from passing');
      expect(wrapper.text()).not.toContain('can wait');
      expect(wrapper.get('h4').text()).toBe('What is wrong: The greeting breaks when someone gave no name.');
      // A reviewer that edited the task is named as not independent.
      expect(wrapper.get('[data-card-part="effort"]').text()).toBe('medium (estimate: reviewer JERRY did not see as independent)');
    });

    it('computes the recommendation from the severity, the source and the category, and only for a finding still to settle', () => {
      const card = REVIEW_FINDING_EN.card!;
      const recommended = (overrides: Partial<Finding>) => {
        const wrapper = show(mount(FindingCard, { props: { finding: finding({ ...REVIEW_FINDING_EN, ...overrides }) } }));
        const part = wrapper.find('[data-card-part="recommendation"]');
        return part.exists() ? part.text() : null;
      };
      expect(recommended({ severity: 'P1' })).toBe('fix now · keeps the review from passing');
      expect(recommended({ severity: 'P3', category: 'security' })).toBe('fix now · keeps the review from passing');
      expect(recommended({ severity: 'P3', status: 'ACCEPTED' })).toBe('fix before the review can pass · keeps the review from passing');
      expect(recommended({ severity: 'P4' })).toBe('can wait');
      // A rule finding keeps no review from passing.
      expect(recommended({ severity: 'P2', source: 'static', card: { ...card, author: 'rule', reviewer: undefined } })).toBe('fix now');
      expect(recommended({ severity: 'P3', source: 'static', card: { ...card, author: 'rule', reviewer: undefined } })).toBe('can wait');
      for (const status of ['FIXED', 'WONT_FIX', 'FALSE_POSITIVE'] as const) expect(recommended({ status }), status).toBeNull();
    });

    it('says who wrote the card: a rule, or a reviewer without an estimate', () => {
      const card = REVIEW_FINDING_EN.card!;
      const rule = show(mount(FindingCard, { props: { finding: finding({ card: { ...card, effort: 'large', author: 'rule', reviewer: undefined } }) } }));
      expect(rule.get('.finding-card').attributes('data-card')).toBe('rule');
      expect(rule.get('[data-card-part="effort"]').text()).toBe('large (estimate: JERRY rule)');
      const noEstimate = show(mount(FindingCard, { props: { finding: finding({ ...REVIEW_FINDING_EN, card: { ...card, effort: undefined, reviewer: { role: 'jerry-design-reviewer', independent: true } } }) } }));
      expect(noEstimate.find('[data-card-part="effort"]').exists()).toBe(false);
      expect(noEstimate.findAll('dt').map((label) => label.text())).toContain('Written by');
      expect(noEstimate.get('[data-card-part="author"]').text()).toBe('independent reviewer');
    });

    it('folds the code under "show code", where it stays in the page', () => {
      const wrapper = show(mount(FindingCard, { props: { finding: REVIEW_FINDING_PL } }));
      const fold = wrapper.get('.finding-card__code');
      const trigger = fold.get('[data-slot="collapsible-trigger"]');
      expect(trigger.text()).toBe('Pokaż kod');
      expect(trigger.attributes('aria-expanded')).toBe('false');
      const content = fold.get('[data-slot="collapsible-content"]');
      expect(folded(content)).toBe(true);
      expect(content.get('code').text()).toBe('src/auth/login.ts:20');
      expect(content.get('pre').text()).toBe('return name[0].toUpperCase()');
      expect(content.text()).toContain('greet throws on an empty name');
      expect(content.text()).toContain('Dlaczego to ważne (technicznie): An empty string has no first character.');
      expect(content.text()).toContain('Proponowana poprawka (technicznie): Return a neutral greeting for an empty name.');
      expect(content.text()).toContain('FND-2 · reguła review · zauważone pierwszy raz');
      expect(content.text()).toContain('zauważone ostatnio');
      // Nothing technical outside the fold: the user reads the card without reading code.
      expect(inSight(wrapper.get('h4').element)).toBe(true);
      expect(wrapper.findAll('pre').every((block) => !inSight(block.element))).toBe(true);
    });

    it('opens "show code" with the keyboard: its trigger is a real button', async () => {
      const wrapper = show(mount(FindingCard, { attachTo: document.body, props: { finding: REVIEW_FINDING_PL } }));
      const trigger = wrapper.get('.finding-card__code [data-slot="collapsible-trigger"]');
      const content = wrapper.get('.finding-card__code [data-slot="collapsible-content"]');
      expect(trigger.element.tagName).toBe('BUTTON');
      expect(trigger.attributes('type')).toBe('button');
      expect(trigger.attributes('disabled')).toBeUndefined();
      expect(trigger.attributes('tabindex')).toBeUndefined();
      (trigger.element as HTMLElement).focus();
      expect(document.activeElement).toBe(trigger.element);

      await press(trigger, 'Enter');
      expect(trigger.attributes('aria-expanded')).toBe('true');
      expect(content.attributes('hidden')).toBeUndefined();
      expect(inSight(content.get('pre').element)).toBe(true);
      await press(trigger, ' ');
      expect(trigger.attributes('aria-expanded')).toBe('false');
      // The chevron does not turn for a user who asked for reduced motion.
      expect(trigger.get('svg').classes()).toContain('motion-reduce:transition-none');
    });

    it('renders a finding without a card as it always did, with the severity word and code', () => {
      const wrapper = show(mount(FindingCard, { props: { finding: finding() } }));
      const card = wrapper.get('.finding-card');
      expect(card.attributes('data-card')).toBe('none');
      expect(card.get('[data-severity="P2"][data-slot="badge"]').text()).toBe(`${SEVERITY_EMOJI.P2}Serious · P2`);
      expect(card.get('h4').text()).toBe('Exception swallowed silently');
      expect(card.get('code').text()).toBe('src/auth/login.ts:10');
      expect(card.get('.finding-card__meta').text()).toContain('FND-1');
      expect(card.get('.finding-card__meta').text()).toContain('open');
      expect(card.text()).toContain('errors.empty-catch · seen ');
      expect(card.get('pre').text()).toBe('run().then(done, ignore);');
      expect(card.text()).toContain('An empty catch hides failures. Fix: Handle or rethrow.');
      // No card: no plain parts, no fold, and the evidence stays in sight.
      expect(card.findAll('[data-card-part]')).toEqual([]);
      expect(card.find('.finding-card__code').exists()).toBe(false);
      expect(inSight(card.get('pre').element)).toBe(true);

      // A card that lacks one of its three sentences is no card.
      const partial = show(mount(FindingCard, { props: { finding: { ...finding(), card: { plain: 'Only this.', language: 'pl' } } as unknown as Finding } }));
      expect(partial.get('.finding-card').attributes('data-card')).toBe('none');
      expect(partial.get('h4').text()).toBe('Exception swallowed silently');
    });

    it('shows Claude’s reason for leaving a finding as the implementer’s view, and a dismissed finding’s reason', () => {
      const left = show(mount(FindingCard, { props: { finding: REVIEW_FINDING_PL, notFixedReason: 'The profile form already requires a name.' } }));
      const view = left.get('[data-implementer-view]');
      expect(view.get('p').text()).toBe('Claude, który pisał ten kod, proponuje tego nie naprawiać');
      expect(view.get('blockquote').text()).toBe('The profile form already requires a name.');
      expect(show(mount(FindingCard, { props: { finding: REVIEW_FINDING_PL } })).find('[data-implementer-view]').exists()).toBe(false);
      const english = show(mount(FindingCard, { props: { finding: finding(), notFixedReason: 'Generated code.' } }));
      expect(english.get('[data-implementer-view] p').text()).toBe('Claude, who wrote the code, proposes not to fix it');

      const dismissed = show(mount(FindingCard, { props: { finding: finding({ ...REVIEW_FINDING_PL, status: 'WONT_FIX', statusReason: 'names are required upstream' }) } }));
      expect(dismissed.get('.finding-card').classes()).toContain('opacity-70');
      expect(dismissed.text()).toContain("won't fix");
      expect(dismissed.text()).toContain('Reason: names are required upstream');
    });

    it('renders the text of a reviewer as text, never as markup', () => {
      const hostile = finding({ ...REVIEW_FINDING_EN, title: '<script>alert(1)</script>', evidence: '<img src=x onerror=alert(2)>', card: { ...REVIEW_FINDING_EN.card!, plain: '<img src=x onerror=alert(3)>', ifLeft: '<a href="javascript:alert(4)">x</a>', plainFix: '<b>bold</b>' } });
      const wrapper = show(mount(FindingCard, { props: { finding: hostile, notFixedReason: '<iframe src="https://example.com"></iframe>' } }));
      expect(wrapper.findAll('img, script, a, b, iframe')).toEqual([]);
      expect(wrapper.get('h4').text()).toContain('<img src=x onerror=alert(3)>');
      expect(wrapper.get('[data-implementer-view] blockquote').text()).toBe('<iframe src="https://example.com"></iframe>');
    });

    it('shows a severity as a word with its code, and keeps the word as the accessible text where only the code fits', () => {
      const full = show(mount(SeverityBadge, { props: { severity: 'P1', language: 'pl' } }));
      expect(full.text()).toBe(`${SEVERITY_EMOJI.P1}Bardzo poważne · P1`);
      expect(full.attributes('role')).toBeUndefined();
      const counted = show(mount(SeverityBadge, { props: { severity: 'P4', language: 'en', count: 3 } }));
      expect(counted.text()).toBe(`${SEVERITY_EMOJI.P4}3 × Minor (P4)`);
      const compact = show(mount(SeverityBadge, { props: { severity: 'P2', language: 'pl', count: 1, compact: true } }));
      expect(compact.text()).toBe(`${SEVERITY_EMOJI.P2}1 P2`);
      expect(compact.attributes()).toMatchObject({ role: 'img', title: '1 × Poważne (P2)', 'aria-label': '1 × Poważne (P2)' });
      // Each severity has an emoji of its own: the colour is never the only difference.
      expect(new Set(Object.values(SEVERITY_EMOJI)).size).toBe(4);

      // The tile keeps its compact codes; the task page has room for the words.
      useSettings(SETTINGS_PL);
      const counts: TaskSummary = task({ findings: { open: 3, bySeverity: { P1: 0, P2: 1, P3: 2, P4: 0 }, fixed: 0, dismissed: 0 } });
      const tile = show(mount(() => findingsSummary(counts)));
      expect(tile.findAll('[data-slot="badge"]').map((badge) => [badge.text(), badge.attributes('aria-label')])).toEqual([
        [`${SEVERITY_EMOJI.P2}1 P2`, '1 × Poważne (P2)'],
        [`${SEVERITY_EMOJI.P3}2 P3`, '2 × Umiarkowane (P3)'],
      ]);
      const page = show(mount(() => findingsSummary(counts, false)));
      expect(page.findAll('[data-slot="badge"]').map((badge) => badge.text())).toEqual([`${SEVERITY_EMOJI.P2}1 × Poważne (P2)`, `${SEVERITY_EMOJI.P3}2 × Umiarkowane (P3)`]);
    });
  });

  describe('the findings of a task', () => {
    const LIST = [finding(), REVIEW_FINDING_PL, finding({ findingId: 'FND-3', severity: 'P4', status: 'FIXED', statusReason: 'no longer found', title: 'Vague name', ruleId: 'naming.vague-name', lineStart: 30, lineEnd: 30 })];
    const withFindings = (overrides: Partial<TaskSummary> = {}) => task({ taskId: 'JRY-0001', state: 'IMPLEMENTATION', findings: { open: 2, bySeverity: { P1: 0, P2: 1, P3: 1, P4: 0 }, fixed: 1, dismissed: 0 }, ...overrides });
    const mountPanel = async (subject = withFindings()) => {
      answers['/api/v1/findings?taskId=JRY-0001&limit=500'] = LIST;
      const wrapper = show(mount(FindingsPanel, { attachTo: document.body, props: { task: subject } }));
      await flushPromises();
      return wrapper.get('.findings');
    };
    const shownCards = (panel: Pick<DOMWrapper<Element>, 'findAll'>) => panel.findAll('.finding-card').map((card) => card.attributes('data-finding'));

    it('counts by severity in words, and filters by severity and by status', async () => {
      useSettings(SETTINGS_PL);
      const panel = await mountPanel();
      // Serious findings open the panel by themselves.
      const trigger = panel.get('[data-slot="collapsible-trigger"]');
      expect(trigger.attributes('aria-expanded')).toBe('true');
      expect(trigger.text()).toContain('2 open');
      expect(panel.get('.findings__counts').text()).toBe('1 × Poważne (P2) · 1 × Umiarkowane (P3) · 1 fixed');

      // Open findings, most severe first; the fixed one shows only on request.
      expect(shownCards(panel)).toEqual(['FND-1', 'FND-2']);
      const tabs = panel.findAll('.findings__filters [role="tab"]');
      expect(tabs.map((tab) => tab.text())).toEqual(['all', 'Bardzo poważne · P1', 'Poważne · P2', 'Umiarkowane · P3', 'Drobne · P4']);
      await panel.get('[data-severity-filter="P3"]').trigger('mousedown');
      await flushPromises();
      expect(shownCards(panel)).toEqual(['FND-2']);
      await panel.get('[data-severity-filter="P1"]').trigger('mousedown');
      await flushPromises();
      expect(shownCards(panel)).toEqual([]);
      expect(panel.text()).toContain('Nothing to show with these filters.');
      await tabs[0]!.trigger('mousedown');
      await panel.get('.findings__filters [role="switch"]').trigger('click');
      await flushPromises();
      expect(shownCards(panel)).toEqual(['FND-1', 'FND-2', 'FND-3']);
      expect(panel.findAll('li[data-status]').map((item) => item.attributes('data-status'))).toEqual(['OPEN', 'OPEN', 'FIXED']);

      // The user's decisions stay on each card; JERRY alone marks a finding fixed.
      const buttons = (id: string) => panel.get(`.finding-card[data-finding="${id}"]`).findAll('.finding-card__actions button').map((button) => button.text());
      expect(buttons('FND-1')).toEqual(['Accept', "Won't fix", 'False positive']);
      expect(buttons('FND-2')).toEqual(['Accept', "Won't fix", 'False positive']);
      expect(panel.get('.finding-card[data-finding="FND-3"]').find('.finding-card__actions').exists()).toBe(false);
    });

    it('counts in English when Core has no settings', async () => {
      const panel = await mountPanel();
      expect(panel.get('.findings__counts').text()).toBe('1 × Serious (P2) · 1 × Moderate (P3) · 1 fixed');
      expect(panel.findAll('.findings__filters [role="tab"]').map((tab) => tab.text())).toEqual(['all', 'Severe · P1', 'Serious · P2', 'Moderate · P3', 'Minor · P4']);
    });

    it('dismisses a finding in a dialog that says it in plain words, with its severity, category and place', async () => {
      useSettings(SETTINGS_PL);
      const panel = await mountPanel();
      await buttonIn(panel.get('.finding-card[data-finding="FND-2"]'), 'False positive')!.trigger('click');
      await flushPromises();
      const dialog = body().get('form.dialog');
      expect(dialog.get('h2').text()).toBe('False positive: FND-2');
      expect(dialog.get('[data-finding-sentence]').text()).toBe('Powitanie psuje się, gdy ktoś nie podał imienia.');
      // A finding with a card is not recognised by its code.
      expect(dialog.get('[data-finding-facts]').text()).toBe('Umiarkowane · P3 · correctness · src/auth/login.ts:20');
      expect(dialog.text()).toContain('False positives calibrate the rule: after three, JERRY stops applying it.');
      // The reason stays required.
      const submit = dialog.get('button[type="submit"]');
      expect(submit.attributes('disabled')).toBeDefined();
      await dialog.get('textarea').setValue('names are required by the profile form');
      expect(submit.attributes('disabled')).toBeUndefined();
      await dialog.trigger('submit');
      await flushPromises();
      expect(posted('/api/v1/findings/FND-2/status')).toEqual([{ status: 'FALSE_POSITIVE', reason: 'names are required by the profile form' }]);
      expect(body().find('form.dialog').exists()).toBe(false);

      // Without a card: the title and the evidence, as before, with the severity and the category.
      await buttonIn(panel.get('.finding-card[data-finding="FND-1"]'), "Won't fix")!.trigger('click');
      await flushPromises();
      const second = body().get('form.dialog');
      expect(second.get('[data-finding-sentence]').text()).toBe('Exception swallowed silently');
      expect(second.get('[data-finding-facts]').text()).toBe('Serious · P2 · error-handling · src/auth/login.ts:10 · run().then(done, ignore);');
      expect(second.text()).not.toContain('False positives calibrate the rule');
    });

    it('shows Claude’s reason on a finding the current fix plan leaves', async () => {
      const review = { taskId: 'JRY-0001', state: 'WAIT_REVIEW_FIX_APPROVAL', outcome: null, maxRounds: 3, openFindings: [REVIEW_FINDING_PL], rounds: [reviewRound({ notFixed: [{ finding: 'FND-2', reason: 'The profile form already requires a name.' }] })] };
      answers['/api/v1/tasks/JRY-0001/review'] = review;
      const panel = await mountPanel(withFindings({ state: 'WAIT_REVIEW_FIX_APPROVAL' }));
      expect(panel.get('.finding-card[data-finding="FND-2"] [data-implementer-view] blockquote').text()).toBe('The profile form already requires a name.');
      expect(panel.get('.finding-card[data-finding="FND-1"]').find('[data-implementer-view]').exists()).toBe(false);
    });
  });

  /** One review round with a fix plan for FND-4 that may leave other findings. */
  function reviewRound(plan: { notFixed?: Array<{ finding: string; reason: string }> } = {}): ReviewState['rounds'][number] {
    return {
      round: 1,
      startedAt: NOW,
      completedAt: NOW,
      changedFiles: ['src/auth/login.ts'],
      reviewers: ['jerry-correctness-reviewer', 'jerry-security-reviewer', 'jerry-design-reviewer'],
      submissions: [{ role: 'jerry-security-reviewer', agentId: 'r1', filesReviewed: ['src/auth/login.ts'], summary: 's', findings: 2, gaps: [], independent: true, independenceNote: 'ok', at: NOW }],
      uncovered: [],
      fixPlan: { summary: 'Constant-time comparison', items: [{ findings: ['FND-4'], change: 'use timingSafeEqual', files: ['src/auth/login.ts'] }], tests: [], notFixed: plan.notFixed ?? [] },
      fixPlanHash: `sha256:${'c'.repeat(64)}`,
      fixesSummary: null,
      passedAt: null,
      skippedAt: null,
      skipReason: null,
    };
  }

  describe('the review of a task', () => {
    const TIMING = finding({
      findingId: 'FND-4',
      taskId: 'JRY-0007',
      ruleId: 'review',
      source: 'review',
      category: 'security',
      severity: 'P1',
      lineStart: 12,
      lineEnd: 12,
      title: 'Timing attack on login',
      evidence: 'a === b',
      card: { plain: 'Czas sprawdzania hasła zdradza, ile znaków się zgadza.', ifLeft: 'Ktoś cierpliwy odgadnie hasło, mierząc czas odpowiedzi.', plainFix: 'Sprawdzanie hasła będzie trwało zawsze tyle samo.', effort: 'small', language: 'pl', author: 'reviewer', reviewer: { role: 'jerry-security-reviewer', independent: true } },
    });
    /** A review finding from a reviewer that wrote no card. */
    const NAMING = finding({ findingId: 'FND-5', taskId: 'JRY-0007', ruleId: 'review', source: 'review', category: 'design', severity: 'P3', lineStart: 40, lineEnd: 40, title: 'Token helper duplicates the session helper', evidence: 'function token()' });
    const reviewTask = task({ taskId: 'JRY-0007', title: 'Reviewed change', state: 'WAIT_REVIEW_FIX_APPROVAL', reviewRequested: true });
    const review = (): ReviewState => ({ taskId: 'JRY-0007', state: 'WAIT_REVIEW_FIX_APPROVAL', outcome: null, maxRounds: 3, openFindings: [TIMING, NAMING], rounds: [reviewRound({ notFixed: [{ finding: 'FND-5', reason: 'Merging the helpers is a separate refactoring.' }] })] });

    /** The fix-plan summary of the open decision dialog: per finding its ID, kind, severity, sentence and the plan's note. */
    const summary = () => {
      const block = body().get('form.dialog .fix-plan-summary');
      const entries = block.findAll('[data-plan-finding]').map((entry) => ({
        finding: entry.attributes('data-plan-finding'),
        kind: entry.attributes('data-plan-kind'),
        severity: entry.get('[data-slot="badge"]').text(),
        sentence: entry.get('[data-plan-sentence]').text(),
        note: entry.get('[data-plan-note]').text(),
      }));
      return { block, entries };
    };

    it('shows the open findings as cards, with Claude’s reason on the one the fix plan leaves', async () => {
      useSettings(SETTINGS_PL);
      answers['/api/v1/tasks/JRY-0007/review'] = review();
      const wrapper = show(mount(ReviewPanel, { attachTo: document.body, props: { task: reviewTask } }));
      await flushPromises();
      const panel = wrapper.get('.review');
      expect(panel.text()).toContain('2 open finding(s)');
      const cards = panel.findAll('.review__findings .finding-card');
      expect(cards.map((card) => card.attributes('data-finding'))).toEqual(['FND-4', 'FND-5']);
      expect(cards[0]!.get('h4').text()).toContain('Czas sprawdzania hasła zdradza, ile znaków się zgadza.');
      expect(cards[0]!.get('[data-severity="P1"][data-slot="badge"]').text()).toBe(`${SEVERITY_EMOJI.P1}Bardzo poważne · P1`);
      expect(cards[0]!.get('[data-card-part="recommendation"]').text()).toBe('naprawić teraz · blokuje zaliczenie przeglądu');
      expect(cards[0]!.find('[data-implementer-view]').exists()).toBe(false);
      // No card: the title, in the same frame; the fix plan leaves it, and Claude says why.
      expect(cards[1]!.get('h4').text()).toBe('Token helper duplicates the session helper');
      expect(cards[1]!.get('[data-severity="P3"][data-slot="badge"]').text()).toBe(`${SEVERITY_EMOJI.P3}Moderate · P3`);
      expect(cards[1]!.get('[data-implementer-view] blockquote').text()).toBe('Merging the helpers is a separate refactoring.');
      // The review panel decides on the fix plan, not on single findings.
      expect(panel.find('.finding-card__actions').exists()).toBe(false);
      expect(panel.text()).toContain('FND-4: use timingSafeEqual');
    });

    it('lists in the approve and reject dialogs what the plan fixes and what it leaves, in plain words', async () => {
      useSettings(SETTINGS_PL);
      answers['/api/v1/tasks/JRY-0007/review'] = review();
      const wrapper = show(mount(ReviewPanel, { attachTo: document.body, props: { task: reviewTask } }));
      await flushPromises();

      await buttonIn(wrapper.get('.review'), 'Approve fix plan')!.trigger('click');
      await flushPromises();
      expect(body().get('form.dialog h2').text()).toBe('Approve the fix plan of JRY-0007');
      const approve = summary();
      expect(approve.block.findAll('p').map((heading) => heading.text())).toEqual(['Plan naprawia (1)', 'Plan zostawia bez poprawki (1)']);
      expect(approve.entries).toEqual([
        // A finding with a card: its plain sentence, and the change that answers it.
        { finding: 'FND-4', kind: 'fixed', severity: `${SEVERITY_EMOJI.P1}Bardzo poważne · P1`, sentence: 'Czas sprawdzania hasła zdradza, ile znaków się zgadza.', note: 'Zmiana: use timingSafeEqual' },
        // A finding without a card: its title; the plan leaves it, with Claude's reason.
        { finding: 'FND-5', kind: 'not-fixed', severity: `${SEVERITY_EMOJI.P3}Moderate · P3`, sentence: 'Token helper duplicates the session helper', note: 'Powód Claude’a: Merging the helpers is a separate refactoring.' },
      ]);
      expect(body().get('form.dialog').text()).toContain('The fixes may only change: src/auth/login.ts');
      // A long plan scrolls inside the dialog, and the keyboard reaches it.
      expect(approve.block.classes()).toEqual(expect.arrayContaining(['max-h-72', 'overflow-y-auto']));
      expect(approve.block.attributes('tabindex')).toBe('0');
      await body().get('form.dialog button[type="submit"]').trigger('click');
      await flushPromises();
      expect(posted('/api/v1/tasks/JRY-0007/approvals')).toEqual([{ stage: 'REVIEW_FIX', version: 1, decision: 'APPROVED', comment: '', confirmTaskId: 'JRY-0007' }]);

      await buttonIn(wrapper.get('.review'), 'Reject fix plan')!.trigger('click');
      await flushPromises();
      expect(body().get('form.dialog h2').text()).toBe('Reject the fix plan of JRY-0007');
      expect(summary().entries.map((entry) => [entry.finding, entry.kind])).toEqual([
        ['FND-4', 'fixed'],
        ['FND-5', 'not-fixed'],
      ]);
      await body().get('form.dialog textarea').setValue('Merge the helpers now.');
      await body().get('form.dialog button[type="submit"]').trigger('click');
      await flushPromises();
      expect(posted('/api/v1/tasks/JRY-0007/approvals').at(-1)).toEqual({ stage: 'REVIEW_FIX', version: 1, decision: 'REJECTED', comment: 'Merge the helpers now.', confirmTaskId: 'JRY-0007' });

      // Waiving the review is about no fix plan: no summary there.
      await buttonIn(wrapper.get('.review'), 'Waive review')!.trigger('click');
      await flushPromises();
      expect(body().find('form.dialog .fix-plan-summary').exists()).toBe(false);
    });

    it('shows the same summary when the fix plan is decided from the task’s own buttons', async () => {
      answers['/api/v1/tasks/JRY-0007/review'] = review();
      const wrapper = show(mount(TaskActions, { attachTo: document.body, props: { task: reviewTask } }));
      await buttonIn(wrapper, 'Approve fix plan')!.trigger('click');
      await flushPromises();
      expect(body().get('form.dialog h2').text()).toBe('Approve the fix plan of JRY-0007 (round 1)');
      // No setting from this Core: the two headings are English, each finding keeps its own language.
      const shown = summary();
      expect(shown.block.findAll('p').map((heading) => heading.text())).toEqual(['The plan fixes (1)', 'The plan leaves unfixed (1)']);
      expect(shown.entries.map((entry) => [entry.sentence, entry.note])).toEqual([
        ['Czas sprawdzania hasła zdradza, ile znaków się zgadza.', 'Change: use timingSafeEqual'],
        ['Token helper duplicates the session helper', "Claude's reason: Merging the helpers is a separate refactoring."],
      ]);
    });
  });

  describe('accepting a report', () => {
    const reported = (report: ImplementationReportRecord) => task({ lastReport: report });
    const openAccept = async (subject: TaskSummary) => {
      const wrapper = show(mount(TaskActions, { attachTo: document.body, props: { task: subject } }));
      await buttonIn(wrapper, 'Accept implementation')!.trigger('click');
      await flushPromises();
      return body().get('form.dialog');
    };

    it('offers what changed as a folded section: the story’s titles and the number of unexplained files', async () => {
      useSettings(SETTINGS_PL);
      const dialog = await openAccept(reported(reportRecord({ story: STORY_PL, qaLanguage: 'pl', storyCoverage: COVERAGE })));
      expect(dialog.findAll('.decision-details [data-details]').map((section) => section.attributes('data-details'))).toEqual(['story', 'scope', 'definition-of-done']);
      const trigger = dialog.get('[data-details="story"] button');
      expect(trigger.text()).toBe('Co się zmieniło (2)');
      expect(trigger.attributes('aria-expanded')).toBe('false');
      expect(dialog.text()).not.toContain('Powitanie po imieniu');

      await trigger.trigger('click');
      await flushPromises();
      expect(dialog.findAll('[data-details="story"] li').map((item) => item.text())).toEqual(['Powitanie po imieniu', 'Porządki w testach']);
      const unexplained = dialog.get('[data-details="story"] [data-story-unexplained]');
      expect(unexplained.text()).toBe('Zmienione pliki bez wyjaśnienia w opisie: 1');
      expect(unexplained.attributes('data-story-unexplained')).toBe('1');
      // Opening a section decides nothing; the decision still goes through its own button.
      expect(posted('/api/v1/tasks/JRY-0004/approvals')).toEqual([]);
      await dialog.get('button[type="submit"]').trigger('click');
      await flushPromises();
      expect(posted('/api/v1/tasks/JRY-0004/approvals')).toEqual([{ stage: 'IMPLEMENTATION', version: 2, decision: 'APPROVED', comment: '', confirmTaskId: 'JRY-0004', review: false }]);
    });

    it('labels the section in the report’s language and has none for a report without a story', async () => {
      const english = await openAccept(reported(reportRecord({ story: STORY_EN, qaLanguage: 'en', storyCoverage: { unexplained: [], cleanUpWithFindings: [] } })));
      const trigger = english.get('[data-details="story"] button');
      expect(trigger.text()).toBe('What changed (1)');
      await trigger.trigger('click');
      await flushPromises();
      expect(english.get('[data-story-unexplained]').text()).toBe('Changed files the story does not explain: 0');
      for (const wrapper of mounted.splice(0)) wrapper.unmount();

      const older = await openAccept(reported(reportRecord()));
      expect(older.findAll('.decision-details [data-details]').map((section) => section.attributes('data-details'))).toEqual(['scope', 'definition-of-done']);
    });

    it('does not offer the story when the user asks for changes instead', async () => {
      const wrapper = show(mount(TaskActions, { attachTo: document.body, props: { task: reported(reportRecord({ story: STORY_PL, qaLanguage: 'pl' })) } }));
      await buttonIn(wrapper, 'Request changes')!.trigger('click');
      await flushPromises();
      expect(body().get('form.dialog').findAll('.decision-details [data-details]').map((section) => section.attributes('data-details'))).toEqual(['scope']);
    });
  });
});
