import type { Finding, FixPlan } from '@jerry/contracts';
import { defineComponent, type PropType } from 'vue';
import { fill, humanText, type HumanLanguage } from '../lib/human-text';
import { cardOf, findingLanguage, findingSentence } from './FindingCard';
import { SeverityBadge } from './StatusBadge';

/** One finding a fix plan names: by a change that answers it, or as not fixed with Claude's reason. */
interface PlanEntry {
  findingId: string;
  /** The finding itself, when it is among the ones the dialog knows (the open review findings). */
  finding: Finding | undefined;
  /** The fix-plan item's change, or Claude's reason for leaving the finding. */
  note: string;
}

/**
 * What a fix plan does about each review finding, for the dialogs in which the user approves or
 * rejects the plan: the finding's plain sentence (its title when it has no card) with the change
 * that answers it, and for a finding the plan leaves, Claude's reason. The list scrolls inside the
 * dialog, so a long plan never pushes the decision buttons off the screen.
 */
export const FixPlanSummary = defineComponent({
  name: 'FixPlanSummary',
  props: {
    plan: { type: Object as PropType<FixPlan>, required: true },
    findings: { type: Array as PropType<Finding[]>, required: true },
    /** The language of the two headings: the user's setting, as no single finding owns them. */
    language: { type: String as PropType<HumanLanguage>, required: true },
  },
  setup(props) {
    const known = (findingId: string): Finding | undefined => props.findings.find((finding) => finding.findingId === findingId);

    const entry = (item: PlanEntry, kind: 'fixed' | 'not-fixed', noteLabel: string) => (
      <li key={`${kind}:${item.findingId}`} class="grid gap-0.5" data-plan-finding={item.findingId} data-plan-kind={kind}>
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          {item.finding !== undefined && <SeverityBadge severity={item.finding.severity} language={findingLanguage(item.finding)} />} <span class="text-muted-foreground font-mono text-xs">{item.findingId}</span>
        </div>
        {item.finding !== undefined && (
          <div class="text-foreground" data-plan-sentence lang={cardOf(item.finding) === null ? undefined : findingLanguage(item.finding)}>
            {findingSentence(item.finding)}
          </div>
        )}
        <div data-plan-note>
          <span lang={props.language}>{noteLabel}</span>: {item.note}
        </div>
      </li>
    );

    return () => {
      const text = humanText(props.language).fixPlan;
      const fixed: PlanEntry[] = props.plan.items.flatMap((item) => item.findings.map((findingId) => ({ findingId, finding: known(findingId), note: item.change })));
      // An answer from before fix plans listed what they leave has no such list.
      const left: PlanEntry[] = (props.plan.notFixed ?? []).map((item) => ({ findingId: item.finding, finding: known(item.finding), note: item.reason }));
      return (
        // Focusable, so the keyboard can scroll it.
        <div class="fix-plan-summary grid max-h-72 gap-2 overflow-y-auto rounded-md border p-3" tabindex={0} role="group" aria-label="What the fix plan does about each finding">
          <p class="text-foreground font-medium" lang={props.language}>
            {fill(text.fixes, { count: fixed.length })}
          </p>
          <ul class="grid gap-2">{fixed.map((item) => entry(item, 'fixed', text.change))}</ul>
          {left.length > 0 && (
            <p class="text-foreground font-medium" lang={props.language}>
              {fill(text.leaves, { count: left.length })}
            </p>
          )}
          {left.length > 0 && <ul class="grid gap-2">{left.map((item) => entry(item, 'not-fixed', text.claudeReason))}</ul>}
        </div>
      );
    };
  },
});
