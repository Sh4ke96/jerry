import type { ReviewState, TaskSummary } from '@jerry/contracts';
import { EMOJI, STATE_EMOJI } from '@jerry/contracts/emoji';
import { STATE_LABELS } from '@jerry/workflow';
import { ChevronDown } from '@lucide/vue';
import { defineComponent, ref, watch, type PropType } from 'vue';
import { api } from '../api';
import { formatTime, stateTone, waitsForUser } from '../format';
import { ATTENTION, CHIP } from '../lib/classes';
import { lastActivity, nextStepText, REVIEW_STATES, taskRepositories, versionsText } from '../lib/tasks';
import { cn } from '../lib/utils';
import { linkTo, navigate, taskHref } from '../router';
import { settingsLanguage, taskReviewRequested } from '../settings';
import { handleError, state } from '../state';
import { Emoji, resultEmoji } from './Emoji';
import { Fact, Facts } from './Facts';
import { SeverityBadge, StatusBadge } from './StatusBadge';
import { effectiveReviewMode, TaskActions, TaskMenu } from './TaskActions';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible';

/** The amber marker of a task whose next step is the user's. */
export const WaitingMarker = defineComponent({
  name: 'WaitingMarker',
  setup() {
    return () => (
      <Badge variant="outline" class="waiting-marker border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400" title="The next step is your decision">
        <Emoji symbol={EMOJI.waiting} class="mr-0" />
        waiting for you
      </Badge>
    );
  },
});

/** The independent review in a few words: requested or not, and the round while it runs. */
export function reviewSummary(task: TaskSummary, review: ReviewState | null): string | null {
  const requested = taskReviewRequested(task);
  if (REVIEW_STATES.has(task.state)) {
    const round = review?.rounds.at(-1)?.round;
    return round === undefined ? 'in review' : `in review · round ${round} of at most ${review?.maxRounds ?? 3}`;
  }
  if (requested === true) return 'requested';
  if (requested === false) return 'not requested';
  const mode = effectiveReviewMode(task);
  if (mode === null) return null;
  return task.lastReport === null || task.reportDecision === null ? `decided at acceptance (review is ${mode})` : `review is ${mode}`;
}

/** The latest checks: Claude's last test run and JERRY's final checks. */
export function checksSummary(task: TaskSummary) {
  const run = task.lastTestRun;
  const final = task.finalCheck;
  if (run === null && final === null) return <span class="text-muted-foreground">none yet</span>;
  return (
    <div class="grid gap-1">
      {run !== null && (
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <StatusBadge tone={run.result === 'PASS' ? 'pass' : run.result === 'FAIL' ? 'deny' : 'warn'} emoji={resultEmoji(run.result)}>
            {run.result}
          </StatusBadge>
          <code class="font-mono text-xs break-all">{run.command}</code>
          <span class="text-muted-foreground text-xs">{formatTime(run.at)}</span>
        </div>
      )}
      {final !== null && (
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          {final.waiver ? (
            // DONE by the user's decision: never shown as a pass.
            <StatusBadge tone="warn" emoji={EMOJI.warning} data-waived>
              done by your waiver · final checks failed
            </StatusBadge>
          ) : (
            <StatusBadge tone={final.passed ? 'pass' : 'deny'} emoji={final.passed ? EMOJI.done : EMOJI.fail}>
              {final.passed ? 'final checks passed' : 'final checks failed'}
            </StatusBadge>
          )}
          <span class="text-muted-foreground text-xs">
            {final.conditions.filter((condition) => !condition.passed && condition.blocking).length} blocking · {formatTime(final.at)}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Open quality findings by severity, most urgent first. A tile keeps the compact codes ("1 P2") and
 * says the severity word as the tooltip and the accessible name; where there is room (`compact`
 * false) the word stands next to the code. The word follows the user's language setting.
 */
export function findingsSummary(task: TaskSummary, compact = true) {
  const counts = task.findings;
  if (counts === null || counts.open === 0) return <span class="text-muted-foreground">none open</span>;
  const language = settingsLanguage(state.settings) ?? 'en';
  return (
    <div class="flex flex-wrap gap-1.5">
      {(['P1', 'P2', 'P3', 'P4'] as const)
        .filter((severity) => counts.bySeverity[severity] > 0)
        .map((severity) => (
          <SeverityBadge key={severity} severity={severity} count={counts.bySeverity[severity]} language={language} compact={compact} />
        ))}
    </div>
  );
}

/** Repository names shown on a task bar; the rest are counted (named for screen readers and on hover). */
const NAMED_REPOSITORIES = 3;

/**
 * Every repository of a task by name, its own first: a task across several repositories of a
 * workspace reads "admin, api" rather than one name and a count.
 */
export const TaskRepositories = defineComponent({
  name: 'TaskRepositories',
  props: { task: { type: Object as PropType<TaskSummary>, required: true } },
  setup(props) {
    return () => {
      const repositories = taskRepositories(props.task);
      const shown = repositories.slice(0, NAMED_REPOSITORIES);
      const rest = repositories.slice(NAMED_REPOSITORIES);
      const others = repositories.length - 1;
      return (
        <span class="task-tile__repos flex min-w-0 items-center md:max-w-80" title={repositories.map((repository) => repository.repoRoot).join('\n')} data-task-repos={others > 0 ? others : undefined}>
          <Emoji symbol={EMOJI.repository} class="mr-1" />
          <span class="truncate" data-task-repo-names>
            {shown.map((repository) => repository.name).join(', ')}
          </span>
          {rest.length > 0 && (
            <span class="bg-muted ml-1 rounded px-1 font-medium" role="img" aria-label={`and ${rest.map((repository) => repository.name).join(', ')}`}>
              +{rest.length}
            </span>
          )}
        </span>
      );
    };
  },
});

/** Clicks on these do their own thing; elsewhere in the tile header a click opens the task page. */
const INTERACTIVE = 'a, button, input, [role="menuitem"], [role="switch"], [data-slot="collapsible-content"]';

/**
 * A task as a full-width bar: ID and state, title, where and when, in one row on wide screens. The
 * chevron unfolds the key facts and the decisions in place; a click on the bar opens the task's page.
 */
export const TaskTile = defineComponent({
  name: 'TaskTile',
  props: {
    task: { type: Object as PropType<TaskSummary>, required: true },
    /** Hide the project name (on the project's own page). */
    hideProject: { type: Boolean, default: false },
  },
  setup(props) {
    const open = ref(false);
    const review = ref<ReviewState | null>(null);

    const loadReview = async (): Promise<void> => {
      if (!open.value || !REVIEW_STATES.has(props.task.state)) return;
      try {
        review.value = await api.review(props.task.taskId);
      } catch (error) {
        handleError(error);
      }
    };
    watch(open, () => void loadReview());
    watch(
      () => props.task.state,
      () => void loadReview(),
    );

    const openPage = (event: MouseEvent): void => {
      if ((event.target as Element | null)?.closest(INTERACTIVE)) return;
      navigate(taskHref(props.task.taskId));
    };

    return () => {
      const task = props.task;
      const waiting = waitsForUser(task);
      const summary = reviewSummary(task, review.value);
      return (
        <Card class={cn('task gap-0 py-0 transition-[border-color,box-shadow] hover:shadow-md', waiting && 'border-amber-500/50')} data-task-id={task.taskId} data-state={task.state}>
          <Collapsible open={open.value} onUpdate:open={(value: boolean) => (open.value = value)}>
            {/* A full-width bar: one row from md up (ID and state, title, where and when, actions); stacked below. */}
            <div class="task-tile__header grid cursor-pointer grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-3 md:grid-cols-[auto_minmax(0,1fr)_auto_auto]" onClick={openPage}>
              <div class="task-tile__state flex min-w-0 flex-wrap items-center gap-1.5 md:flex-nowrap">
                <a class="font-mono text-sm font-medium hover:underline" {...linkTo(taskHref(task.taskId))}>
                  {task.taskId}
                </a>
                <StatusBadge tone={stateTone(task.state)} emoji={STATE_EMOJI[task.state]}>
                  {STATE_LABELS[task.state]}
                </StatusBadge>
                {waiting && <WaitingMarker />}
              </div>
              <a class="task-tile__title col-span-2 row-start-2 line-clamp-2 leading-snug font-semibold hover:underline md:col-span-1 md:col-start-2 md:row-start-1 md:truncate" title={task.title} {...linkTo(taskHref(task.taskId))}>
                {task.title}
              </a>
              <p class="task-tile__meta text-muted-foreground col-span-2 row-start-3 flex flex-wrap gap-x-1.5 text-xs md:col-span-1 md:col-start-3 md:row-start-1 md:flex-nowrap md:whitespace-nowrap">
                {!props.hideProject && (
                  <TaskRepositories task={task} />
                )}
                {!props.hideProject && <span aria-hidden="true">·</span>}
                <span>{versionsText(task)}</span>
                <span aria-hidden="true">·</span>
                <span>{formatTime(lastActivity(task))}</span>
              </p>
              <div class="task-tile__actions -mr-2 flex shrink-0 items-center justify-self-end md:col-start-4 md:row-start-1">
                <TaskMenu task={task} />
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={open.value ? `Fold ${task.taskId}` : `Unfold ${task.taskId}`} data-expand class="[&[data-state=open]>svg]:rotate-180">
                    <ChevronDown class="transition-transform duration-200 motion-reduce:transition-none" />
                  </Button>
                </CollapsibleTrigger>
              </div>
            </div>
            <CollapsibleContent>
              <div class="task-tile__details grid gap-4 border-t p-4">
                <Facts class="gap-x-4 text-xs sm:text-sm lg:grid-cols-[max-content_minmax(0,1fr)_max-content_minmax(0,1fr)]">
                  {task.goal !== undefined && <Fact label="Goal">{task.goal}</Fact>}
                  {task.goal === undefined && task.plan.document !== undefined && <Fact label="Goal">{task.plan.document.goal}</Fact>}
                  <Fact label="Next">
                    <span class={waiting ? ATTENTION : undefined}>{nextStepText(task)}</span>
                  </Fact>
                  <Fact label="Checks">{checksSummary(task)}</Fact>
                  <Fact label="Findings">{findingsSummary(task)}</Fact>
                  {summary !== null && <Fact label="Review">{summary}</Fact>}
                  <Fact label="Scope">
                    <div class="flex flex-wrap gap-1">
                      {task.plan.scope.map((glob) => (
                        <code class={CHIP} key={glob}>
                          {glob}
                        </code>
                      ))}
                    </div>
                  </Fact>
                </Facts>
                <TaskActions task={task} />
              </div>
            </CollapsibleContent>
          </Collapsible>
        </Card>
      );
    };
  },
});
