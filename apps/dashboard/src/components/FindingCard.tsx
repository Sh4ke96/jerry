import type { Finding } from '@jerry/contracts';
import { findingBlocksReview, findingRecommendation } from '@jerry/contracts/constants';
import { defineComponent, type PropType } from 'vue';
import { formatTime } from '../format';
import { ATTENTION, CHIP } from '../lib/classes';
import { humanText, labelLanguage, type HumanLanguage, type HumanText } from '../lib/human-text';
import { classProp, cn } from '../lib/utils';
import { Section } from './Section';
import { SeverityBadge, StatusBadge } from './StatusBadge';

type Card = NonNullable<Finding['card']>;

export const FINDING_STATUS_LABEL: Record<Finding['status'], string> = { OPEN: 'open', ACCEPTED: 'accepted', FIXED: 'fixed', WONT_FIX: "won't fix", FALSE_POSITIVE: 'false positive' };

const ROWS = 'grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_minmax(0,1fr)]';
const VALUE = 'min-w-0 [overflow-wrap:anywhere]';
const EVIDENCE = 'bg-muted overflow-x-auto rounded-md px-3 py-2 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap';

/**
 * The finding's card, when it has one with its three sentences. Findings recorded before cards
 * existed, and an answer with only part of a card, count as having none.
 */
export function cardOf(finding: Finding): Card | null {
  const card = (finding as { card?: Partial<Card> | null }).card;
  if (card === undefined || card === null) return null;
  const complete = [card.plain, card.ifLeft, card.plainFix].every((sentence) => typeof sentence === 'string' && sentence !== '');
  return complete ? (card as Card) : null;
}

/** What the user reads first about a finding: its plain sentence, or its title when it has no card. */
export function findingSentence(finding: Finding): string {
  return cardOf(finding)?.plain ?? finding.title;
}

/** The language of the labels around a finding: its card's; English without a card, as before cards. */
export function findingLanguage(finding: Finding): HumanLanguage {
  return labelLanguage(cardOf(finding)?.language);
}

/** Who wrote the card, in the card's language; null when the card names an author this dashboard does not know. */
function authorOf(card: Card, text: HumanText['card']): string | null {
  if (card.author === 'rule') return text.author.rule;
  if (card.author !== 'reviewer') return null;
  if (card.reviewer === undefined) return text.author.reviewer;
  return card.reviewer.independent ? text.author.reviewerIndependent : text.author.reviewerNotIndependent;
}

/**
 * A finding as a decision card. With a card: what is wrong in one plain sentence, what happens if
 * it is left, what will change, the author's estimate of the effort and JERRY's own recommendation,
 * computed from the severity; the code evidence is folded under "show code". Without a card it shows
 * what findings always showed, in the same frame. The severity is a word with its code; the text of
 * a reviewer, a rule or Claude is rendered as text only. The `actions` slot holds the user's
 * decisions on the finding.
 */
export const FindingCard = defineComponent({
  name: 'FindingCard',
  props: {
    finding: { type: Object as PropType<Finding>, required: true },
    /** Claude's reason for leaving this finding, when the current fix plan names it as not fixed. */
    notFixedReason: { type: String as PropType<string | null>, default: null },
    class: classProp,
  },
  setup(props, { slots }) {
    const plain = (finding: Finding, card: Card, language: HumanLanguage) => {
      const text = humanText(language).card;
      const author = authorOf(card, text);
      const unresolved = finding.status === 'OPEN' || finding.status === 'ACCEPTED';
      const recommendation = findingRecommendation(finding);
      return [
        <div key="plain" class="grid gap-2" lang={language}>
          <h4 class="finding-card__plain font-medium [overflow-wrap:anywhere]">
            <span class="text-muted-foreground block text-xs font-normal">{text.plain}</span>
            {/* Read aloud, the label and the sentence are one heading: "What is wrong: …". */}
            <span class="sr-only">: </span>
            {card.plain}
          </h4>
          <dl class={ROWS}>
            <dt class="text-muted-foreground">{text.ifLeft}</dt>
            <dd class={VALUE} data-card-part="if-left">
              {card.ifLeft}
            </dd>
            <dt class="text-muted-foreground">{text.plainFix}</dt>
            <dd class={VALUE} data-card-part="plain-fix">
              {card.plainFix}
            </dd>
            {card.effort !== undefined && <dt class="text-muted-foreground">{text.effort}</dt>}
            {card.effort !== undefined && (
              <dd class={VALUE} data-card-part="effort" data-effort={card.effort}>
                {text.effortLevel[card.effort] ?? card.effort} ({text.estimate}
                {author !== null && `: ${author}`})
              </dd>
            )}
            {card.effort === undefined && author !== null && <dt class="text-muted-foreground">{text.writtenBy}</dt>}
            {card.effort === undefined && author !== null && (
              <dd class={VALUE} data-card-part="author">
                {author}
              </dd>
            )}
            {/* JERRY's own line, computed from the severity; a settled finding needs no recommendation. */}
            {unresolved && <dt class="text-muted-foreground">{text.recommends}</dt>}
            {unresolved && (
              <dd class={VALUE} data-card-part="recommendation" data-recommendation={recommendation}>
                {text.recommendation[recommendation]}
                {findingBlocksReview(finding) && (
                  <span class={ATTENTION} data-blocks-review>
                    {' '}
                    · {text.blocksReview}
                  </span>
                )}
              </dd>
            )}
          </dl>
        </div>,
        // The fold's labels are in the card's language; the technical text under them stays as it was written.
        <Section key="code" dense class="finding-card__code border-b-0">
          {{
            title: () => <span lang={language}>{text.showCode}</span>,
            default: () => (
              <div class="grid gap-1.5">
                <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <code class={CHIP}>
                    {finding.file}:{finding.lineStart}
                  </code>{' '}
                  <strong class="font-medium [overflow-wrap:anywhere]">{finding.title}</strong>
                </p>
                <pre class={EVIDENCE}>{finding.evidence}</pre>
                <p class="[overflow-wrap:anywhere]">
                  <span class="text-muted-foreground" lang={language}>
                    {text.technicalWhy}:
                  </span>{' '}
                  {finding.whyItMatters}
                </p>
                <p class="[overflow-wrap:anywhere]">
                  <span class="text-muted-foreground" lang={language}>
                    {text.technicalFix}:
                  </span>{' '}
                  {finding.suggestedFix}
                </p>
                <p class="text-muted-foreground text-xs [overflow-wrap:anywhere]" lang={language}>
                  {finding.findingId} · {text.rule} {finding.ruleId} · {text.firstSeen} {formatTime(finding.firstSeenAt)} · {text.lastSeen} {formatTime(finding.lastSeenAt)}
                </p>
              </div>
            ),
          }}
        </Section>,
      ];
    };

    /** A finding from before cards: its title, where it is, the evidence, the technical why and fix. */
    const technical = (finding: Finding) => [
      <h4 key="title" class="finding-card__title font-medium [overflow-wrap:anywhere]">
        {finding.title}
      </h4>,
      <p key="where" class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <code class="font-mono text-xs break-all">
          {finding.file}:{finding.lineStart}
        </code>{' '}
        <span class="text-muted-foreground text-xs">
          {finding.ruleId} · seen {formatTime(finding.lastSeenAt)}
        </span>
      </p>,
      <pre key="evidence" class={EVIDENCE}>
        {finding.evidence}
      </pre>,
      <p key="why" class="[overflow-wrap:anywhere]">
        {finding.whyItMatters} <span class="text-muted-foreground">Fix: {finding.suggestedFix}</span>
      </p>,
    ];

    return () => {
      const finding = props.finding;
      const card = cardOf(finding);
      const language = findingLanguage(finding);
      const settled = finding.status !== 'OPEN' && finding.status !== 'ACCEPTED';
      return (
        <article
          class={cn('finding-card bg-card grid gap-2 rounded-lg border p-3 text-sm', settled && 'opacity-70', props.class)}
          data-finding={finding.findingId}
          data-severity={finding.severity}
          data-card={card === null ? 'none' : card.author}
        >
          <p class="finding-card__meta flex flex-wrap items-center gap-x-2 gap-y-1">
            <SeverityBadge severity={finding.severity} language={language} /> <StatusBadge>{finding.category}</StatusBadge> <span class="text-muted-foreground font-mono text-xs">{finding.findingId}</span>{' '}
            <span class="text-muted-foreground text-xs">{FINDING_STATUS_LABEL[finding.status]}</span>
          </p>
          {card === null ? technical(finding) : plain(finding, card, language)}
          {props.notFixedReason !== null && (
            <div class="finding-card__implementer grid gap-1 border-l-2 pl-3" data-implementer-view>
              {/* The label is in the card's language; the reason is Claude's own text, in whatever language it wrote. */}
              <p class="text-muted-foreground text-xs" lang={language}>
                {humanText(language).card.implementerView}
              </p>
              <blockquote class="[overflow-wrap:anywhere] whitespace-pre-line">{props.notFixedReason}</blockquote>
            </div>
          )}
          {finding.statusReason !== '' && <p class="text-muted-foreground text-xs [overflow-wrap:anywhere]">Reason: {finding.statusReason}</p>}
          {slots.actions !== undefined && <div class="finding-card__actions flex flex-wrap gap-1">{slots.actions()}</div>}
        </article>
      );
    };
  },
});
