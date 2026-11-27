import type { StoryCoverage, StoryPoint } from '@jerry/contracts';
import { EMOJI } from '@jerry/contracts/emoji';
import { defineComponent, type PropType } from 'vue';
import { ATTENTION, CHIP } from '../lib/classes';
import { fill, humanText, type HumanLanguage } from '../lib/human-text';
import { classProp, cn } from '../lib/utils';
import { Emoji } from './Emoji';

const WARNING = 'grid gap-1.5 rounded-md border border-amber-500/50 bg-amber-500/5 p-3';
const WARNING_HEADING = cn('flex items-center font-medium', ATTENTION);
const ROWS = 'grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_minmax(0,1fr)]';
const VALUE = 'min-w-0 [overflow-wrap:anywhere]';

function chips(paths: readonly string[]) {
  return (
    <div class="flex flex-wrap gap-1">
      {paths.map((path) => (
        <code key={path} class={CHIP}>
          {path}
        </code>
      ))}
    </div>
  );
}

/**
 * The change story of a report: what changed, point by point, for a reader who does not read code.
 * It is Claude's account, so it says so, and what JERRY found when it held the story against the
 * recorded changes stays in sight below it: the files no point explains, and the points told as
 * clean-up whose files have open findings. Everything Claude wrote is rendered as text.
 */
export const ChangeStory = defineComponent({
  name: 'ChangeStory',
  props: {
    story: { type: Array as PropType<StoryPoint[]>, required: true },
    coverage: { type: Object as PropType<StoryCoverage | null>, default: null },
    /** The language of the story, for the labels around it. */
    language: { type: String as PropType<HumanLanguage>, required: true },
    /** The report the story was written for, where later changes may exist (the final report). */
    reportVersion: { type: Number as PropType<number | null>, default: null },
    class: classProp,
  },
  setup(props) {
    return () => {
      const text = humanText(props.language).story;
      // Core sends both lists with a coverage; an answer without one of them still renders.
      const unexplained = props.coverage?.unexplained ?? [];
      const cleanUp = props.coverage?.cleanUpWithFindings ?? [];
      return (
        <section class={cn('change-story grid gap-3 text-sm', props.class)} lang={props.language} data-story-language={props.language}>
          <h4 class="flex flex-wrap items-center gap-x-2 font-medium">
            <Emoji symbol={EMOJI.implementation} class="mr-0" />
            {text.heading}{' '}
            {props.reportVersion !== null && <span class="change-story__version text-muted-foreground text-xs font-normal">{fill(text.asOfReport, { version: props.reportVersion })}</span>}
          </h4>
          <ul class="grid gap-3">
            {props.story.map((point, index) => (
              <li key={index} class="story-point bg-card grid gap-2 rounded-lg border p-3">
                <h5 class="font-medium [overflow-wrap:anywhere]">{point.title}</h5>
                <dl class={ROWS}>
                  <dt class="text-muted-foreground">{text.before}</dt>
                  <dd class={VALUE}>{point.before}</dd>
                  <dt class="text-muted-foreground">{text.after}</dt>
                  <dd class={VALUE}>{point.after}</dd>
                  <dt class="text-muted-foreground">{text.whoNotices}</dt>
                  <dd class={VALUE} data-story-audience={point.audience}>
                    {text.audience[point.audience] ?? point.audience}
                    {point.audienceNote !== undefined && point.audienceNote !== '' && ` · ${point.audienceNote}`}
                  </dd>
                  <dt class="text-muted-foreground">{text.files}</dt>
                  <dd class="min-w-0">{chips(point.paths ?? [])}</dd>
                </dl>
              </li>
            ))}
          </ul>
          <p class="change-story__account text-muted-foreground text-xs">{text.account}</p>
          {unexplained.length > 0 && (
            <div class={cn('change-story__unexplained', WARNING)} data-story-unexplained={unexplained.length}>
              <h5 class={WARNING_HEADING}>
                <Emoji symbol={EMOJI.warning} />
                {fill(text.unexplained, { count: unexplained.length })}
              </h5>
              {chips(unexplained)}
            </div>
          )}
          {cleanUp.length > 0 && (
            <div class={cn('change-story__clean-up', WARNING)} data-story-clean-up={cleanUp.length}>
              <h5 class={WARNING_HEADING}>
                <Emoji symbol={EMOJI.warning} />
                {text.cleanUp}
              </h5>
              <ul class="grid gap-2">
                {cleanUp.map((entry, index) => (
                  <li key={index} class="grid gap-1">
                    <strong class="font-medium [overflow-wrap:anywhere]">{entry.title}</strong>
                    {chips(entry.paths)}
                    <p class="[overflow-wrap:anywhere]">
                      {text.cleanUpFindings}: {entry.findings.join('; ')}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      );
    };
  },
});
