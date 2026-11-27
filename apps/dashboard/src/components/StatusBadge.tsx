import type { FindingSeverity } from '@jerry/contracts';
import { SEVERITY_EMOJI } from '@jerry/contracts/emoji';
import { defineComponent, type PropType } from 'vue';
import { severityCount, severityLabel, type HumanLanguage } from '../lib/human-text';
import { classProp } from '../lib/utils';
import { Badge, type BadgeVariants } from './ui/badge';
import { Emoji } from './Emoji';

/** What a state, verdict or severity means for the user; each tone has one badge variant. */
export type Tone = 'pass' | 'warn' | 'deny' | 'neutral' | 'accent';

const VARIANT: Record<Tone, NonNullable<BadgeVariants['variant']>> = {
  // Waiting for the user, or a deviation: the strongest neutral emphasis.
  warn: 'default',
  deny: 'destructive',
  pass: 'secondary',
  accent: 'outline',
  neutral: 'outline',
};

const VERDICT_TONE: Record<string, Tone> = { PASS: 'pass', WARN: 'warn', DENY: 'deny' };

export function toneOf(verdict: string | null): Tone {
  return verdict === null ? 'neutral' : (VERDICT_TONE[verdict] ?? 'neutral');
}

/** A badge for a state, verdict, severity or count, with its emoji before the label. */
export const StatusBadge = defineComponent({
  name: 'StatusBadge',
  props: {
    tone: { type: String as PropType<Tone>, default: 'neutral' },
    title: { type: String, default: undefined },
    /** Shown before the label, hidden from assistive technology: the label says the same. */
    emoji: { type: String, default: undefined },
    class: classProp,
  },
  setup(props, { slots }) {
    return () => (
      <Badge variant={VARIANT[props.tone]} title={props.title} data-tone={props.tone} class={props.class}>
        {props.emoji !== undefined && props.emoji !== '' && <Emoji symbol={props.emoji} class="mr-0" />}
        {slots.default?.()}
      </Badge>
    );
  },
});

/** The tone of a finding's severity. The colour only supports the word, the code and the emoji. */
export const SEVERITY_TONE: Record<FindingSeverity, Tone> = { P1: 'deny', P2: 'deny', P3: 'warn', P4: 'neutral' };

/**
 * A finding's severity for people: the word with the code next to it ("Serious · P2"), or with a
 * count how many findings have it ("2 × Serious (P2)"). `compact` keeps only the count and the code
 * where there is no room; the full text is then the tooltip and the accessible name.
 */
export const SeverityBadge = defineComponent({
  name: 'SeverityBadge',
  props: {
    severity: { type: String as PropType<FindingSeverity>, required: true },
    language: { type: String as PropType<HumanLanguage>, required: true },
    count: { type: Number, default: undefined },
    compact: { type: Boolean, default: false },
    class: classProp,
  },
  setup(props) {
    return () => {
      const { severity, count } = props;
      const words = count === undefined ? severityLabel(severity, props.language) : severityCount(severity, count, props.language);
      if (!props.compact) {
        return (
          <StatusBadge tone={SEVERITY_TONE[severity]} emoji={SEVERITY_EMOJI[severity]} class={props.class} data-severity={severity}>
            {words}
          </StatusBadge>
        );
      }
      // An image role gives the badge one accessible name: the words, with the code in them.
      return (
        <StatusBadge tone={SEVERITY_TONE[severity]} emoji={SEVERITY_EMOJI[severity]} class={props.class} title={words} aria-label={words} data-severity={severity} {...{ role: 'img' }}>
          {count === undefined ? severity : `${count} ${severity}`}
        </StatusBadge>
      );
    };
  },
});
