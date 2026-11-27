import type { Finding, FindingSeverity, TaskSummary } from '@jerry/contracts';
import { EMOJI } from '@jerry/contracts/emoji';
import { computed, defineComponent, onMounted, ref, watch, type PropType } from 'vue';
import { api } from '../api';
import { severityCount, severityLabel } from '../lib/human-text';
import { notFixedReasons } from '../lib/review';
import { REVIEW_STATES } from '../lib/tasks';
import { settingsLanguage } from '../settings';
import { handleError, perform, state } from '../state';
import { ConfirmDialog } from './ConfirmDialog';
import { cardOf, FindingCard, findingLanguage, findingSentence } from './FindingCard';
import { Section } from './Section';
import { StatusBadge } from './StatusBadge';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { Loading } from './ui/spinner';
import { Switch } from './ui/switch';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs';

const SEVERITY_ORDER: Record<FindingSeverity, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };
type Decision = 'OPEN' | 'ACCEPTED' | 'WONT_FIX' | 'FALSE_POSITIVE';
const DECISION_LABEL: Record<Decision, string> = { OPEN: 'Reopen', ACCEPTED: 'Accept', WONT_FIX: "Won't fix", FALSE_POSITIVE: 'False positive' };
const SEVERITIES = ['P1', 'P2', 'P3', 'P4'] as const;

/**
 * A task's quality findings: what JERRY found on the lines Claude changed, each as a decision card.
 * JERRY marks findings FIXED itself; only the user accepts or dismisses one, with a reason.
 */
export const FindingsPanel = defineComponent({
  name: 'FindingsPanel',
  props: { task: { type: Object as PropType<TaskSummary>, required: true } },
  setup(props) {
    const findings = ref<Finding[] | null>(null);
    /** Claude's reasons from the current fix plan for the findings it leaves, by finding ID. */
    const leftByClaude = ref(new Map<string, string>());
    const showAll = ref(false);
    const severity = ref<'all' | FindingSeverity>('all');
    const pending = ref<{ finding: Finding; decision: Decision } | null>(null);
    const busy = ref(false);

    const load = async (): Promise<void> => {
      try {
        findings.value = await api.findings(props.task.taskId);
        // Only a task in review has a current fix plan that may leave findings unfixed.
        leftByClaude.value = REVIEW_STATES.has(props.task.state) ? notFixedReasons(await api.review(props.task.taskId)) : new Map();
      } catch (error) {
        handleError(error);
      }
    };
    // Serious findings open the panel by themselves, so they load at once.
    onMounted(() => {
      const counts = props.task.findings;
      if (counts !== null && counts.bySeverity.P1 + counts.bySeverity.P2 > 0) void load();
    });
    // Reload when the counts change (a check ran or a decision was taken), and when the task moves
    // on: a fix plan with its "not fixed" reasons comes and goes with the review.
    watch(
      () => `${props.task.state}|${JSON.stringify(props.task.findings)}`,
      () => {
        if (findings.value !== null) void load();
      },
    );

    const shown = computed(() =>
      (findings.value ?? [])
        .filter((finding) => showAll.value || finding.status === 'OPEN' || finding.status === 'ACCEPTED')
        .filter((finding) => severity.value === 'all' || finding.severity === severity.value)
        .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.file.localeCompare(b.file) || a.lineStart - b.lineStart),
    );

    const decide = async (_typed: string, reason: string): Promise<void> => {
      const current = pending.value;
      if (current === null) return;
      busy.value = true;
      const done = await perform(() => api.setFindingStatus(current.finding.findingId, current.decision, reason), `${current.finding.findingId}: ${DECISION_LABEL[current.decision].toLowerCase()}.`);
      busy.value = false;
      if (done) {
        pending.value = null;
        await load();
      }
    };

    const actions = (finding: Finding) => {
      const decisions: Decision[] = finding.status === 'OPEN' ? ['ACCEPTED', 'WONT_FIX', 'FALSE_POSITIVE'] : finding.status === 'ACCEPTED' ? ['WONT_FIX', 'FALSE_POSITIVE'] : finding.status === 'FIXED' ? [] : ['OPEN'];
      return decisions.map((decision) => (
        <Button key={decision} type="button" variant="ghost" size="xs" onClick={() => (pending.value = { finding, decision })}>
          {DECISION_LABEL[decision]}
        </Button>
      ));
    };

    return () => {
      const counts = props.task.findings;
      if (counts === null) return null;
      const serious = counts.bySeverity.P1 + counts.bySeverity.P2;
      const switchId = `findings-all-${props.task.taskId}`;
      // The counts and the filter belong to no single finding: their severity words follow the
      // user's language setting, English from a Core without settings.
      const language = settingsLanguage(state.settings) ?? 'en';
      return (
        <Section class="findings" emoji={EMOJI.finding} defaultOpen={serious > 0} onToggle={(open: boolean) => open && findings.value === null && void load()}>
          {{
            title: () => [
              'Quality findings ',
              <StatusBadge tone={serious > 0 ? 'deny' : counts.open > 0 ? 'warn' : 'pass'}>{counts.open} open</StatusBadge>,
              <span class="findings__counts text-muted-foreground text-xs font-normal">
                {SEVERITIES.filter((level) => counts.bySeverity[level] > 0)
                  .map((level) => severityCount(level, counts.bySeverity[level], language))
                  .join(' · ')}
                {counts.fixed > 0 && ` · ${counts.fixed} fixed`}
                {counts.dismissed > 0 && ` · ${counts.dismissed} dismissed`}
              </span>,
            ],
            default: () => (
              <div class="grid gap-3">
                <div class="findings__filters flex flex-wrap items-center gap-4">
                  <div class="flex items-center gap-2">
                    <Switch id={switchId} modelValue={showAll.value} onUpdate:modelValue={(value: boolean) => (showAll.value = value)} />
                    <Label for={switchId}>Show fixed and dismissed</Label>
                  </div>
                  <Tabs class="max-w-full min-w-0" modelValue={severity.value} onUpdate:modelValue={(value: string) => (severity.value = value as 'all' | FindingSeverity)}>
                    {/* The words make the list wider than a phone: it scrolls sideways instead of overflowing. */}
                    <TabsList aria-label="Severity" class="h-8 max-w-full justify-start overflow-x-auto">
                      <TabsTrigger value="all" class="flex-none">
                        all
                      </TabsTrigger>
                      {SEVERITIES.map((level) => (
                        <TabsTrigger key={level} value={level} class="flex-none" data-severity-filter={level}>
                          {severityLabel(level, language)}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                </div>
                {findings.value === null && <Loading class="text-xs" text="Loading findings…" />}
                {findings.value !== null && shown.value.length === 0 && <p class="text-muted-foreground">Nothing to show with these filters.</p>}
                <ul class="grid gap-3">
                  {shown.value.map((finding) => {
                    const buttons = actions(finding);
                    return (
                      <li key={finding.findingId} data-status={finding.status}>
                        <FindingCard finding={finding} notFixedReason={leftByClaude.value.get(finding.findingId) ?? null}>
                          {{ actions: buttons.length > 0 ? () => buttons : undefined }}
                        </FindingCard>
                      </li>
                    );
                  })}
                </ul>
                {pending.value !== null && (
                  <ConfirmDialog
                    title={`${DECISION_LABEL[pending.value.decision]}: ${pending.value.finding.findingId}`}
                    expected={pending.value.finding.findingId}
                    confirmLabel={DECISION_LABEL[pending.value.decision]}
                    busy={busy.value}
                    commentLabel="Reason (required)"
                    commentRequired
                    onConfirm={decide}
                    onCancel={() => (pending.value = null)}
                  >
                    <p class="text-foreground" data-finding-sentence lang={cardOf(pending.value.finding) === null ? undefined : findingLanguage(pending.value.finding)}>
                      {findingSentence(pending.value.finding)}
                    </p>
                    <p data-finding-facts>
                      {severityLabel(pending.value.finding.severity, findingLanguage(pending.value.finding))} · {pending.value.finding.category} · {pending.value.finding.file}:{pending.value.finding.lineStart}
                      {/* A finding without a card has only its code to recognise it by. */}
                      {cardOf(pending.value.finding) === null && ` · ${pending.value.finding.evidence}`}
                    </p>
                    {pending.value.decision === 'FALSE_POSITIVE' && <p class="text-xs">False positives calibrate the rule: after three, JERRY stops applying it.</p>}
                  </ConfirmDialog>
                )}
              </div>
            ),
          }}
        </Section>
      );
    };
  },
});
