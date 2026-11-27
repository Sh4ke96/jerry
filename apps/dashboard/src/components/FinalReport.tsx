import type { FinalReport } from '@jerry/contracts';
import { EMOJI } from '@jerry/contracts/emoji';
import { defineComponent, onMounted, ref } from 'vue';
import { api } from '../api';
import { formatTime } from '../format';
import { ATTENTION, CHIP, LIST } from '../lib/classes';
import { fill, humanText, labelLanguage } from '../lib/human-text';
import { finalReportLanguage, finalReportReviewRequested, settingsLanguage } from '../settings';
import { handleError, state } from '../state';
import { ChangeStory } from './ChangeStory';
import { Emoji, resultEmoji } from './Emoji';
import { Section } from './Section';
import { StatusBadge } from './StatusBadge';
import { Skeleton } from './ui/skeleton';

/** Only links to claude.ai Artifacts are shown as links; anything else stays text. */
export function safeArtifactLink(url: string | null): string | null {
  return url !== null && /^https:\/\/claude\.ai\/(code\/)?artifact\/[\w-]+(?:[/?#][^\s"'<>]*)?$/.test(url) ? url : null;
}

const LINK = 'text-primary font-medium underline underline-offset-4';
const HEADING = 'flex items-center font-medium';

/** The final report of a task, assembled by Core from what it recorded. */
export const FinalReportView = defineComponent({
  name: 'FinalReportView',
  props: { taskId: { type: String, required: true } },
  setup(props) {
    const report = ref<FinalReport | null>(null);
    onMounted(async () => {
      try {
        report.value = await api.finalReport(props.taskId);
      } catch (error) {
        handleError(error);
      }
    });
    return () => {
      const r = report.value;
      if (r === null) {
        return (
          <div class="grid gap-2 rounded-lg border p-4">
            <p class="text-muted-foreground text-xs">Assembling the final report…</p>
            <Skeleton class="h-4 w-1/2" />
            <Skeleton class="h-4 w-2/3" />
          </div>
        );
      }
      const link = safeArtifactLink(r.artifact.url);
      // An older Core sends no completion: no waiver to show.
      const waiver = r.completion?.waiver ?? null;
      // An older Core, and a report without a change story, send no story and no review fixes: the
      // report then renders as it always did.
      const story = r.story ?? [];
      const reviewFixes = r.reviewFixes ?? [];
      const fixRounds = [...new Set(reviewFixes.map((fix) => fix.round))].sort((a, b) => a - b);
      const language = labelLanguage(finalReportLanguage(r), story.length > 0 ? settingsLanguage(state.settings) : null);
      const text = humanText(language).story;
      const changes = (
        <ul class={[LIST, 'text-xs']}>
          {r.repositories.flatMap((repository) =>
            repository.changes.map((change) => (
              <li key={`${repository.repository}|${change.path}`}>
                <code class="font-mono">{change.path}</code> <span class="text-muted-foreground">{change.kind}</span> {change.description}
              </li>
            )),
          )}
        </ul>
      );
      // The fixes the review led to, round by round. The labels are in the report's language; the
      // fix plan's own words stay as Claude wrote them.
      const fixes = reviewFixes.length > 0 && (
        <div class="final-report__review-fixes grid gap-2">
          <h4 class={HEADING} lang={language}>
            <Emoji symbol={EMOJI.review} />
            {fill(text.reviewFixes, { count: reviewFixes.length })}
          </h4>
          {story.length > 0 && (
            <p class="text-muted-foreground text-xs" lang={language}>
              {text.reviewFixesNote}
            </p>
          )}
          {fixRounds.map((round) => (
            <div key={round} class="grid gap-1.5" data-review-fix-round={round}>
              <p class="text-muted-foreground text-xs font-medium" lang={language}>
                {fill(text.reviewFixesRound, { round })}
              </p>
              <ul class={[LIST, 'list-disc pl-5']}>
                {reviewFixes
                  .filter((fix) => fix.round === round)
                  .map((fix, index) => (
                    <li key={index}>
                      <div class="grid gap-1">
                        <p class="[overflow-wrap:anywhere]">{fix.change}</p>
                        <div class="flex flex-wrap gap-1">
                          {fix.files.map((file) => (
                            <code key={file} class={CHIP}>
                              {file}
                            </code>
                          ))}
                        </div>
                        {fix.findings.length > 0 && (
                          <p class="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                            <span lang={language}>{text.reviewFixesFindings}</span>: {fix.findings.join('; ')}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
      );
      return (
        <section class="final-report grid gap-3 rounded-lg border p-4 text-sm">
          <h3 class="flex flex-wrap items-center gap-x-2 font-semibold">
            <Emoji symbol={EMOJI.report} class="mr-0" />
            Final report{' '}
            {r.status === 'draft' ? (
              <StatusBadge tone="warn" emoji={EMOJI.waiting}>
                draft
              </StatusBadge>
            ) : waiver !== null ? (
              <StatusBadge tone="warn" emoji={EMOJI.warning}>
                DONE by your waiver
              </StatusBadge>
            ) : (
              <StatusBadge tone="pass" emoji={EMOJI.done}>
                DONE
              </StatusBadge>
            )}
          </h3>
          {waiver !== null && (
            <div class="final-report__waiver grid gap-1 rounded-md border border-amber-500/40 bg-amber-500/5 p-3" data-waiver>
              <p class="font-medium">JERRY's final checks did not pass; you completed the task anyway ({formatTime(waiver.at)}).</p>
              <p class="[overflow-wrap:anywhere] whitespace-pre-line">Your reason: {waiver.reason}</p>
              <ul class={[LIST, 'text-xs']}>
                {waiver.conditions.map((condition) => (
                  <li key={condition.id}>Waived: {condition.detail}</li>
                ))}
              </ul>
            </div>
          )}
          <p>{r.goal}</p>
          {story.length > 0 && <ChangeStory story={story} coverage={r.storyCoverage ?? null} language={language} reportVersion={r.storyReportVersion ?? null} />}
          {/* The fixes came after the report the story belongs to: said right under the story. */}
          {story.length > 0 && fixes}
          {story.length === 0 && (
            <h4 class={HEADING}>
              <Emoji symbol={EMOJI.implementation} />
              Changes ({r.diffSummary.files})
            </h4>
          )}
          {/* With a story the per-file list is the detail under it: folded, still found by the browser's search. */}
          {story.length === 0 ? (
            changes
          ) : (
            <Section class="final-report__changes border-b-0" title={`Changes (${r.diffSummary.files})`} emoji={EMOJI.implementation}>
              {changes}
            </Section>
          )}
          {r.diffSummary.unreported.length > 0 && <p class={[ATTENTION, 'text-xs']}>Not in the report: {r.diffSummary.unreported.join(', ')}</p>}
          {/* Without a story the file list leads, as it always did, and the fixes follow it. */}
          {story.length === 0 && fixes}
          <h4 class={HEADING}>
            <Emoji symbol={EMOJI.tests} />
            Tests
          </h4>
          <ul class={[LIST, 'text-xs']}>
            {r.tests.checks.map((check, index) => (
              <li key={index} class="flex flex-wrap items-center gap-x-2">
                <StatusBadge tone={check.result === 'PASS' ? 'pass' : check.result === 'FAIL' ? 'deny' : 'warn'} emoji={resultEmoji(check.result)}>
                  {check.result}
                </StatusBadge>{' '}
                <code class="font-mono">{check.command}</code> {check.details}
              </li>
            ))}
          </ul>
          {r.tests.claimedVsObserved.map((line) => (
            <p key={line} class={[ATTENTION, 'text-xs']}>
              {line}
            </p>
          ))}
          {r.review !== null && finalReportReviewRequested(r) === false && r.review.rounds === 0 && (
            <p class="final-report__review">
              <Emoji symbol={EMOJI.review} />
              Review: <strong class="font-medium">not requested</strong> at acceptance
            </p>
          )}
          {r.review !== null && !(finalReportReviewRequested(r) === false && r.review.rounds === 0) && (
            <p class="final-report__review">
              <Emoji symbol={EMOJI.review} />
              Review: <strong class="font-medium">{r.review.outcome}</strong> after {r.review.rounds} round(s) · {r.review.findings.total} finding(s), {r.review.findings.fixed} fixed
              {r.review.findings.open.length > 0 && <span class={ATTENTION}> · open: {r.review.findings.open.join('; ')}</span>}
            </p>
          )}
          <h4 class={HEADING}>
            <Emoji symbol={EMOJI.next} />
            Proposed commits
          </h4>
          <ul class={[LIST, 'text-xs']}>
            {r.commitSubjects.map((subject) => (
              <li key={subject}>
                <code class="font-mono">{subject}</code>
              </li>
            ))}
          </ul>
          <p>
            <Emoji symbol={EMOJI.artifact} />
            Artifact:{' '}
            {r.artifact.decision === 'created' ? (
              link === null ? (
                <span>{r.artifact.title}</span>
              ) : (
                <a href={link} target="_blank" rel="noopener noreferrer" class={LINK}>
                  {r.artifact.title}
                </a>
              )
            ) : r.artifact.decision === 'declined' ? (
              <span class="text-muted-foreground">declined by the user</span>
            ) : (
              <span class="text-muted-foreground">not asked yet{r.artifact.planned === '' ? '' : ` (plan: ${r.artifact.planned})`}; Claude offers it with /jerry:artifact</span>
            )}
          </p>
          {r.limitations.length > 0 && (
            <div class="grid gap-2">
              <h4 class={HEADING}>
                <Emoji symbol={EMOJI.warning} />
                Limitations
              </h4>
              <ul class={[LIST, 'list-disc pl-5 text-xs']}>
                {r.limitations.map((limitation) => (
                  <li key={limitation}>{limitation}</li>
                ))}
              </ul>
            </div>
          )}
          {/* An older Core sends no later-work list. */}
          {(r.laterWork ?? []).length > 0 && (
            <div class="final-report__later-work grid gap-2">
              <h4 class={HEADING}>
                <Emoji symbol={EMOJI.info} />
                Changed later by other tasks
              </h4>
              <ul class={[LIST, 'list-disc pl-5 text-xs']}>
                {(r.laterWork ?? []).map((work) => (
                  <li key={work.taskId}>
                    <span class="font-mono">{work.taskId}</span>: {work.files.join(', ')}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p class="text-xs">
            <Emoji symbol={r.definitionOfDone.passed ? EMOJI.done : EMOJI.fail} />
            Definition of Done: <strong class="font-medium">{r.definitionOfDone.passed ? 'met' : 'not met'}</strong> · {r.definitionOfDone.items.join('; ')}
          </p>
        </section>
      );
    };
  },
});
