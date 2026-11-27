import type { FlowActor, FlowActorKind, FlowArrow, FlowBlock, FlowBlockKind, FlowEvidence, FlowRecord, FlowSummary } from '@jerry/contracts';
import { BadgeCheck, Bot, Check, CircleCheck, Cog, Copy, Diamond, Flag, Globe, Keyboard, Play, RefreshCw, Server, Shuffle, Store, Trash2, TriangleAlert, Undo2, Unlink, User, UserCog, Waypoints } from '@lucide/vue';
import { computed, defineComponent, ref, watch, type PropType, type VNodeChild } from 'vue';
import { api, HttpError, SignedOutError } from '../../api';
import { CHIP } from '../../lib/classes';
import { flowArrowsBack } from '../../lib/flow-layout';
import { fill } from '../../lib/human-text';
import { agoText, type MapText } from '../../lib/map-text';
import { cn } from '../../lib/utils';
import { linkTo, mapHref, navigate, type MapScope, type MapView } from '../../router';
import { renderTime, state } from '../../state';
import { ConfirmDialog } from '../ConfirmDialog';
import { Fact, Facts } from '../Facts';
import { Section } from '../Section';
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';
import { Button } from '../ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '../ui/card';
import { Loading } from '../ui/spinner';
import { DIAGRAM_MAX_NODES, flowGraph, repoName, scopeRequest, where, type MapModel } from './data';
import { FlowChart } from './FlowChart';
import { flowNodeIds, isAccepted, readFlowRecord, type FlowListEntry, type FlowsState } from './flows';
import { MapDiagram } from './MapDiagram';
import { KIND_ICON, LevelHeading, nodeHref } from './parts';

/**
 * Business flows on the map: the list of a scope's flows, one flow's page with its steps, and the
 * flows through one item. A flow is Claude's account and says so; its title, summary and steps are
 * shown as written (in their own language), as text only, never as markup or links. Only the user
 * accepts or deletes a flow, each through the confirmation dialog.
 */

/** The command that describes flows; the dashboard never starts Claude. */
export const FLOWS_COMMAND = '/jerry:flows';

/** How many flows the first level's card lists before "All flows". */
const CARD_FLOWS = 5;

const BADGE = 'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium [overflow-wrap:anywhere]';

const ACTOR_ICON: Record<FlowActorKind, typeof User> = { customer: User, admin: UserCog, seller: Store, system: Server, external: Globe };

const BLOCK_ICON: Record<FlowBlockKind, typeof User> = { start: Play, input: Keyboard, action: Cog, decision: Diamond, end: Flag };

/** The element id of a block's step in a flow's story, which the flowchart moves the focus to. */
export function flowStepId(flowId: string, blockId: string): string {
  return `flow-step-${flowId}-${blockId}`;
}

/**
 * A decision's answer inside a sentence ("Jeśli tak: krok 5."): one capitalised word ("Tak", "Nie",
 * "Yes") is lower-cased; anything else (several words, an acronym) is kept as written.
 */
export function answerWord(label: string): string {
  return /^\p{Lu}\p{Ll}+$/u.test(label) ? label.charAt(0).toLocaleLowerCase() + label.slice(1) : label;
}

/** The address of a flow's page in the map. */
export function flowHref(scope: MapScope, id: string): string {
  return mapHref(scope, { level: 'flow', flow: id });
}

/** A label with one placeholder filled by a node, so text in another language keeps its own lang attribute. */
function fillWith(template: string, key: string, value: VNodeChild): VNodeChild[] {
  const [before = '', ...rest] = template.split(`{${key}}`);
  return rest.length === 0 ? [template] : [before, value, rest.join('')];
}

/** Who acts: an icon and the kind in words, with the flow's own name for them ("external service: Fakturownia"). */
export const ActorBadge = defineComponent({
  name: 'ActorBadge',
  props: {
    actor: { type: Object as PropType<FlowActor>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    language: { type: String, default: undefined },
  },
  setup(props) {
    return () => {
      const Icon = ACTOR_ICON[props.actor.kind];
      return (
        <span class={cn(BADGE, 'border-border text-foreground')} data-flow-actor={props.actor.kind}>
          <Icon class="size-3 shrink-0" aria-hidden="true" />
          <span>
            {props.text.flows.actor[props.actor.kind]}
            {props.actor.name !== undefined && ': '}
          </span>
          {props.actor.name !== undefined && <span lang={props.language}>{props.actor.name}</span>}
        </span>
      );
    };
  },
});

/** Draft or accepted, in words with an icon; the tint only supports the words. */
export const FlowStateBadge = defineComponent({
  name: 'FlowStateBadge',
  props: {
    accepted: { type: Boolean, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    /** The flow page's wording ("Claude's account") instead of the list's ("draft: Claude's account"). */
    page: { type: Boolean, default: false },
  },
  setup(props) {
    return () => {
      const words = props.page ? (props.accepted ? props.text.flows.acceptedLabel : props.text.flows.claudesAccount) : props.accepted ? props.text.flows.accepted : props.text.flows.draft;
      const Icon = props.accepted ? BadgeCheck : Bot;
      return (
        <span class={cn(BADGE, props.accepted ? 'border-emerald-500/40 text-emerald-900 dark:text-emerald-200' : 'border-border text-muted-foreground')} data-flow-state={props.accepted ? 'accepted' : 'draft'}>
          <Icon class="size-3 shrink-0" aria-hidden="true" />
          {words}
        </span>
      );
    };
  },
});

/** Whether what the flow cites is as it was, in words with an icon; the hint says what it means. */
export const FlowFreshnessBadge = defineComponent({
  name: 'FlowFreshnessBadge',
  props: {
    freshness: { type: String as PropType<FlowSummary['freshness']>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
  },
  setup(props) {
    return () => {
      const { freshness, text } = props;
      const Icon = freshness === 'fresh' ? CircleCheck : freshness === 'stale' ? TriangleAlert : RefreshCw;
      const words = freshness === 'fresh' ? text.flows.fresh : freshness === 'stale' ? text.flows.stale : text.flows.checking;
      const hint = freshness === 'fresh' ? text.flows.freshHint : freshness === 'stale' ? text.flows.staleHint : text.flows.checkingHint;
      return (
        <span class={cn(BADGE, freshness === 'stale' ? 'border-amber-500/50 text-amber-800 dark:text-amber-300' : 'border-border text-muted-foreground')} title={hint} data-flow-freshness={freshness}>
          <Icon class="size-3 shrink-0" aria-hidden="true" />
          {words}
        </span>
      );
    };
  },
});

/** No flows yet: what describes them and the command to copy. Nothing here starts Claude. */
export const FlowsEmpty = defineComponent({
  name: 'FlowsEmpty',
  props: { text: { type: Object as PropType<MapText>, required: true } },
  setup(props) {
    const copied = ref(false);
    const byHand = ref(false);
    const copy = async (): Promise<void> => {
      try {
        await navigator.clipboard.writeText(FLOWS_COMMAND);
        copied.value = true;
        byHand.value = false;
      } catch {
        byHand.value = true;
      }
    };
    return () => {
      const text = props.text.flows;
      return (
        <div class="grid gap-2" data-flows-empty>
          <p class="text-sm font-medium">{text.empty}</p>
          <p class="text-muted-foreground text-sm">{text.emptyHint}</p>
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-muted-foreground text-sm">{text.command}:</span>
            <code class={CHIP} data-flows-command>
              {FLOWS_COMMAND}
            </code>
            <Button variant="outline" size="sm" data-flows-copy onClick={() => void copy()}>
              {copied.value ? <Check /> : <Copy />}
              {copied.value ? text.copied : text.copy}
            </Button>
          </div>
          <p class="text-sm empty:hidden" role="status" data-flows-copy-status>
            {byHand.value ? fill(text.copyByHand, { command: FLOWS_COMMAND }) : ''}
          </p>
        </div>
      );
    };
  },
});

/** The list's state in words: loading, not served, failed; null when the flows are there. */
function flowsStatus(flows: FlowsState, text: MapText) {
  if (flows.status === 'loading') return <Loading text={text.flows.loading} />;
  if (flows.status === 'unavailable')
    return (
      <p class="text-muted-foreground text-sm" data-flows-not-served>
        {text.flows.notServed}
      </p>
    );
  if (flows.status === 'error')
    return (
      <Alert variant="destructive" data-flows-error>
        <AlertTitle>{text.flows.loadFailed}</AlertTitle>
        <AlertDescription>
          <p class="[overflow-wrap:anywhere]">{flows.error}</p>
        </AlertDescription>
      </Alert>
    );
  return null;
}

function mapStaleNote(flows: FlowsState, text: MapText) {
  return flows.mapStale ? (
    <p class="flex items-start gap-1.5 text-sm text-amber-800 dark:text-amber-300" data-flows-map-stale>
      <TriangleAlert class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      {text.flows.mapStale}
    </p>
  ) : null;
}

/** One flow in the list: its title as the link, its state, why it is out of date, who takes part, its steps and author. */
const FlowEntry = defineComponent({
  name: 'FlowEntry',
  props: {
    flow: { type: Object as PropType<FlowListEntry>, required: true },
    scope: { type: Object as PropType<MapScope>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
  },
  setup(props) {
    return () => {
      const { flow, text } = props;
      return (
        <article class="bg-card grid min-w-0 gap-2 rounded-xl border p-4 text-sm shadow-sm" data-flow={flow.id}>
          <h3 class="font-semibold">
            <a lang={flow.language} class="focus-visible:ring-ring/50 rounded-sm [overflow-wrap:anywhere] underline-offset-4 outline-none hover:underline focus-visible:ring-3" data-flow-link={flow.id} {...linkTo(flowHref(props.scope, flow.id))}>
              {flow.title}
            </a>
          </h3>
          <span class="flex flex-wrap items-center gap-1.5">
            <FlowStateBadge accepted={isAccepted(flow)} text={text} />
            <FlowFreshnessBadge freshness={flow.freshness} text={text} />
          </span>
          {flow.freshness === 'stale' && flow.staleReasons.length > 0 && (
            <ul class="grid list-disc gap-0.5 pl-5 text-amber-800 dark:text-amber-300" data-flow-stale-reasons>
              {flow.staleReasons.map((reason, index) => (
                <li key={index} class="[overflow-wrap:anywhere]">
                  {reason}
                </li>
              ))}
            </ul>
          )}
          {flow.actors.length > 0 && (
            <ul class="flex flex-wrap gap-1.5" aria-label={text.flows.actors}>
              {flow.actors.map((actor, index) => (
                <li key={index}>
                  <ActorBadge actor={actor} text={text} language={flow.language} />
                </li>
              ))}
            </ul>
          )}
          <span class="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1">
            <span data-flow-steps>{fill(text.flows.steps, { count: flow.steps })}</span>
            {flow.independent !== null && <span data-flow-author>{flow.independent ? text.flows.authorIndependent : text.flows.authorMain}</span>}
            {flow.createdAt !== '' && <span>{fill(text.flows.createdAgo, { ago: agoText(flow.createdAt, text, renderTime().getTime()) })}</span>}
          </span>
        </article>
      );
    };
  },
});

const flowsProps = {
  scope: { type: Object as PropType<MapScope>, required: true },
  text: { type: Object as PropType<MapText>, required: true },
  flows: { type: Object as PropType<FlowsState>, required: true },
} as const;

/** The level of flows: every flow of the scope, or what describes them when there are none. */
export const MapFlowList = defineComponent({
  name: 'MapFlowList',
  props: flowsProps,
  setup(props) {
    return () => {
      const { text, flows } = props;
      return (
        <section class="grid gap-3" data-map-level="flows">
          <div class="grid gap-1">
            <LevelHeading>{text.flows.heading}</LevelHeading>
            <p class="text-muted-foreground text-sm">{text.flows.hint}</p>
          </div>
          {flowsStatus(flows, text) ??
            (flows.flows.length === 0 ? (
              <FlowsEmpty text={text} />
            ) : (
              <>
                {mapStaleNote(flows, text)}
                <ul class="grid grid-cols-1 gap-3 lg:grid-cols-2" data-flow-list>
                  {flows.flows.map((flow) => (
                    <li key={flow.id} class="min-w-0">
                      <FlowEntry flow={flow} scope={props.scope} text={text} />
                    </li>
                  ))}
                </ul>
              </>
            ))}
        </section>
      );
    };
  },
});

/** The first level's card: the flows by title with their state, or what describes them. Hidden while unknown or not served. */
export const FlowsCard = defineComponent({
  name: 'FlowsCard',
  props: flowsProps,
  setup(props) {
    return () => {
      const { text, flows } = props;
      if (flows.status === 'loading' || flows.status === 'unavailable') return null;
      const shown = flows.flows.slice(0, CARD_FLOWS);
      return (
        <Card class="gap-4" data-map-flows-card>
          <CardHeader>
            <h2 class="flex items-center gap-2 leading-none font-semibold">
              <Waypoints class="size-4 shrink-0" aria-hidden="true" />
              {text.flows.cardTitle}
            </h2>
            <CardDescription>{text.flows.cardHint}</CardDescription>
          </CardHeader>
          <CardContent class="grid gap-3">
            {flowsStatus(flows, text) ??
              (flows.flows.length === 0 ? (
                <FlowsEmpty text={text} />
              ) : (
                <>
                  <ul class="grid gap-1.5 text-sm">
                    {shown.map((flow) => (
                      <li key={flow.id} class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-flow-card-item={flow.id}>
                        <a lang={flow.language} class="font-medium [overflow-wrap:anywhere] underline-offset-4 hover:underline" {...linkTo(flowHref(props.scope, flow.id))}>
                          {flow.title}
                        </a>
                        <FlowStateBadge accepted={isAccepted(flow)} text={text} />
                        {flow.freshness !== 'fresh' && <FlowFreshnessBadge freshness={flow.freshness} text={text} />}
                      </li>
                    ))}
                  </ul>
                  <div>
                    <Button variant="outline" size="sm" as="a" data-map-flows-all {...linkTo(mapHref(props.scope, { level: 'flows' }))}>
                      <Waypoints />
                      {fill(text.flows.showAll, { count: flows.flows.length })}
                    </Button>
                  </div>
                </>
              ))}
          </CardContent>
        </Card>
      );
    };
  },
});

/** On an item's page: the flows that go through it, by title with their state. Nothing while the flows are unknown. */
export const NodeFlows = defineComponent({
  name: 'NodeFlows',
  props: { ...flowsProps, nodeId: { type: String, required: true } },
  setup(props) {
    const through = computed(() => props.flows.flows.filter((flow) => flow.nodeIds.includes(props.nodeId)));
    return () => {
      const { text } = props;
      if (props.flows.status !== 'ready') return null;
      return (
        <section class="grid gap-2" data-map-node-flows>
          <h3 class="font-semibold">{text.flows.throughNode}</h3>
          {through.value.length === 0 ? (
            <p class="text-muted-foreground text-sm">{text.flows.throughNodeNone}</p>
          ) : (
            <ul class="grid gap-1.5">
              {through.value.map((flow) => (
                <li key={flow.id} class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-node-flow={flow.id}>
                  <a lang={flow.language} class="font-medium [overflow-wrap:anywhere] underline-offset-4 hover:underline" {...linkTo(flowHref(props.scope, flow.id))}>
                    {flow.title}
                  </a>
                  <FlowStateBadge accepted={isAccepted(flow)} text={text} />
                  {flow.freshness !== 'fresh' && <FlowFreshnessBadge freshness={flow.freshness} text={text} />}
                </li>
              ))}
            </ul>
          )}
        </section>
      );
    };
  },
});

type RecordStatus = 'loading' | 'ready' | 'missing' | 'error';

/**
 * One flow's page: its title and summary as written, who takes part, the flowchart, the blocks as an
 * ordered list of steps, the primary reading (each with its kind, who acts, what happens, where it
 * leads in sentences, a jump's reason in words, the map items as links and the evidence folded
 * away), what it leaves out, why it may be out of date, and the flow's map items as a diagram.
 * Accept (bound to the content shown) and Delete are the user's, through the confirmation dialog.
 */
export const MapFlowPage = defineComponent({
  name: 'MapFlowPage',
  props: {
    ...flowsProps,
    model: { type: Object as PropType<MapModel>, required: true },
    view: { type: Object as PropType<MapView>, required: true },
  },
  emits: { changed: () => true },
  setup(props, { emit }) {
    const record = ref<FlowRecord | null>(null);
    const status = ref<RecordStatus>('loading');
    const loadError = ref<string | null>(null);
    const dialog = ref<'accept' | 'delete' | null>(null);
    const busy = ref(false);
    const actionError = ref<string | null>(null);

    const failure = (error: unknown): string | null => {
      if (error instanceof SignedOutError) {
        state.phase = 'signed-out';
        return null;
      }
      return error instanceof Error ? error.message : String(error);
    };

    async function load(id: string): Promise<void> {
      try {
        // Always within the map's scope: Core answers 404 for a flow of another repository or workspace.
        const read = readFlowRecord(await api.flow(id, scopeRequest(props.scope)));
        if (props.view.flow !== id) return;
        record.value = read !== null && read.id === id ? read : null;
        status.value = record.value === null ? 'missing' : 'ready';
      } catch (error) {
        if (props.view.flow !== id) return;
        record.value = null;
        if (error instanceof HttpError && error.status === 404) {
          status.value = 'missing';
          return;
        }
        loadError.value = failure(error);
        status.value = 'error';
      }
    }

    watch(
      () => props.view.flow,
      (id) => {
        record.value = null;
        loadError.value = null;
        actionError.value = null;
        dialog.value = null;
        status.value = 'loading';
        if (id === undefined) status.value = 'missing';
        else void load(id);
      },
      { immediate: true },
    );

    const graph = computed(() => (record.value === null ? null : flowGraph(props.model, flowNodeIds(record.value))));
    const degree = (id: string) => ({ incoming: props.model.incoming.get(id)?.length ?? 0, outgoing: props.model.outgoing.get(id)?.length ?? 0 });
    const openNode = (id: string): string => nodeHref(props.scope, { level: 'contexts' }, id);

    const accept = async (flow: FlowRecord, typed: string): Promise<void> => {
      busy.value = true;
      actionError.value = null;
      try {
        await api.acceptFlow(flow.id, flow.contentHash, typed);
        dialog.value = null;
        state.notice = fill(props.text.flows.acceptedNotice, { id: flow.id });
        emit('changed');
        await load(flow.id);
      } catch (error) {
        dialog.value = null;
        actionError.value = failure(error);
        // The flow changed since it was shown (Core compares the hash): show what it is now.
        if (error instanceof HttpError && error.status === 409) await load(flow.id);
      } finally {
        busy.value = false;
      }
    };

    const remove = async (flow: FlowRecord, typed: string): Promise<void> => {
      busy.value = true;
      actionError.value = null;
      try {
        await api.deleteFlow(flow.id, typed);
        dialog.value = null;
        state.notice = fill(props.text.flows.deletedNotice, { id: flow.id });
        emit('changed');
        navigate(mapHref(props.scope, { level: 'flows' }));
      } catch (error) {
        dialog.value = null;
        actionError.value = failure(error);
      } finally {
        busy.value = false;
      }
    };

    const evidenceText = (evidence: FlowEvidence): string => {
      const place = where(evidence.path, evidence.line);
      // In a workspace the repository's folder says which project the file is in.
      return props.scope.kind === 'workspace' && evidence.repoRoot !== '' ? `${repoName(evidence.repoRoot)}/${place}` : place;
    };

    const nodeChip = (id: string) => {
      const { text } = props;
      const node = props.model.byId.get(id);
      if (node === undefined) {
        return (
          <span class={cn(BADGE, 'border-dashed border-amber-500/50 text-amber-800 dark:text-amber-300')} data-flow-node-missing={id}>
            <Unlink class="size-3 shrink-0" aria-hidden="true" />
            <span>{text.flows.nodeGone}:</span>
            <code class="font-mono font-normal break-all">{id}</code>
          </span>
        );
      }
      const Icon = KIND_ICON[node.kind];
      return (
        <a
          class={cn(BADGE, 'border-border text-foreground hover:bg-accent focus-visible:ring-ring/50 transition-colors outline-none focus-visible:ring-3 motion-reduce:transition-none')}
          title={`${text.kind[node.kind].one} · ${where(node.file, node.line)}`}
          data-flow-node={id}
          {...linkTo(openNode(id))}
        >
          <Icon class="size-3 shrink-0" aria-hidden="true" />
          <span>{node.name}</span>
          <span class="sr-only">, {text.kind[node.kind].one}</span>
        </a>
      );
    };

    /** Which of the flow's arrows lead back, as the flowchart draws them. */
    const backs = computed(() => (record.value === null ? [] : flowArrowsBack(record.value.blocks, record.value.arrows)));

    /** Where a block leads, as a sentence: "Jeśli tak: krok 5.", "Dalej: krok 4.", "Wraca do kroku 2.", with the reason in words. */
    const branchItem = (flow: FlowRecord, arrow: FlowArrow, back: boolean, number: number, position: number) => {
      const { text } = props;
      const template = arrow.label === undefined ? (back ? text.flows.branchBack : text.flows.branchNext) : back ? text.flows.branchBackIf : text.flows.branchIf;
      const words = fill(template, { number });
      const Icon = back ? Undo2 : null;
      return (
        <li key={position} class="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1" data-flow-branch={back ? 'back' : 'forward'}>
          <span class="flex min-w-0 items-start gap-1.5">
            {Icon !== null && <Icon class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />}
            <span class="[overflow-wrap:anywhere]" data-flow-branch-text>
              {arrow.label === undefined ? words : fillWith(words, 'label', <span lang={flow.language}>{answerWord(arrow.label)}</span>)}
            </span>
          </span>
          {arrow.reason !== undefined && (
            <span class="flex min-w-0 items-start gap-1.5 font-medium text-amber-800 dark:text-amber-300" data-flow-jump>
              <Shuffle class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span class="min-w-0 [overflow-wrap:anywhere]">{fillWith(text.flows.jump, 'reason', <span lang={flow.language}>{arrow.reason}</span>)}</span>
            </span>
          )}
        </li>
      );
    };

    const branches = (flow: FlowRecord, block: FlowBlock, index: number) => {
      const out = flow.arrows.map((arrow, position) => ({ arrow, position, back: backs.value[position] === true })).filter(({ arrow }) => arrow.from === block.id);
      const numberOf = (id: string): number => flow.blocks.findIndex((candidate) => candidate.id === id) + 1;
      // A plain arrow to the next step says nothing the list does not; anything else is said in words.
      const said = out.filter(({ arrow, back }) => out.length > 1 || back || arrow.label !== undefined || arrow.reason !== undefined || numberOf(arrow.to) !== index + 2);
      if (said.length === 0) return null;
      return (
        <ul class="grid gap-1 text-sm" aria-label={props.text.flows.branches} data-flow-branches>
          {said.map(({ arrow, position, back }) => branchItem(flow, arrow, back, numberOf(arrow.to), position))}
        </ul>
      );
    };

    const stepItem = (flow: FlowRecord, block: FlowBlock, index: number) => {
      const { text } = props;
      const actor = flow.actors[block.actor];
      const KindIcon = BLOCK_ICON[block.kind];
      return (
        <li
          key={block.id}
          id={flowStepId(flow.id, block.id)}
          tabindex="-1"
          class="bg-card focus-visible:ring-ring/50 grid min-w-0 scroll-mt-4 gap-2 rounded-lg border p-3 outline-none focus-visible:ring-3"
          data-flow-step={index + 1}
          data-flow-block-step={block.id}
          data-kind={block.kind}
        >
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-muted-foreground text-xs font-semibold" data-flow-step-number>
              {fill(text.flows.stepNumber, { number: index + 1 })}
            </span>
            <span class={cn(BADGE, 'border-border text-muted-foreground')} data-flow-step-kind={block.kind}>
              <KindIcon class="size-3 shrink-0" aria-hidden="true" />
              {text.flows.blockKind[block.kind]}
            </span>
            {actor !== undefined && <ActorBadge actor={actor} text={text} language={flow.language} />}
          </div>
          <p lang={flow.language} class="whitespace-pre-wrap [overflow-wrap:anywhere]" data-flow-step-text>
            {block.text}
          </p>
          {branches(flow, block, index)}
          {block.nodeIds.length > 0 && (
            <ul class="flex flex-wrap gap-1.5" aria-label={text.flows.nodes} data-flow-step-nodes>
              {block.nodeIds.map((id) => (
                <li key={id} class="min-w-0">
                  {nodeChip(id)}
                </li>
              ))}
            </ul>
          )}
          {block.evidence.length > 0 && (
            <Section dense title={fill(text.flows.evidence, { count: block.evidence.length })} data-flow-evidence>
              <ul class="grid gap-1">
                {block.evidence.map((evidence, position) => (
                  <li key={position}>
                    <code class={CHIP}>{evidenceText(evidence)}</code>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </li>
      );
    };

    /** The flowchart: Enter or a click on a block moves the focus to its step in the story. */
    const chart = (flow: FlowRecord) => {
      const { text } = props;
      const showStep = (blockId: string): void => document.getElementById(flowStepId(flow.id, blockId))?.focus();
      return (
        <section class="grid gap-2" data-flow-chart-section>
          <h3 class="font-semibold">{text.flows.chart}</h3>
          {flow.format === 1 && (
            <p class="text-muted-foreground text-sm" data-flow-format-note>
              {text.flows.formatList}
            </p>
          )}
          <p class="text-muted-foreground text-xs" data-flow-chart-keys>
            {text.flows.chartKeys}
          </p>
          <FlowChart key={flow.id} blocks={flow.blocks} arrows={flow.arrows} text={text} language={flow.language} onOpen={showStep} />
        </section>
      );
    };

    const diagram = (flow: FlowRecord) => {
      const { text } = props;
      const current = graph.value ?? { nodes: [], edges: [] };
      return (
        <section class="grid gap-2" data-flow-diagram-section>
          <h3 class="font-semibold">{text.flows.diagram}</h3>
          {current.nodes.length === 0 ? (
            <p class="text-muted-foreground text-sm" data-flow-diagram-empty>
              {text.flows.diagramEmpty}
            </p>
          ) : current.nodes.length > DIAGRAM_MAX_NODES ? (
            <p class="text-muted-foreground text-sm" data-map-too-big>
              {fill(text.flows.tooBig, { count: current.nodes.length, max: DIAGRAM_MAX_NODES })}
            </p>
          ) : (
            <MapDiagram key={flow.id} nodes={current.nodes} edges={current.edges} text={text} label={text.flows.diagramLabel} degree={degree} onOpen={(id: string) => navigate(openNode(id))} />
          )}
        </section>
      );
    };

    const confirmDialog = (flow: FlowRecord) => {
      const { text } = props;
      const which = dialog.value;
      if (which === null) return null;
      return (
        <ConfirmDialog
          title={fill(which === 'accept' ? text.flows.acceptTitle : text.flows.deleteTitle, { id: flow.id })}
          expected={flow.id}
          confirmLabel={which === 'accept' ? text.flows.acceptConfirm : text.flows.deleteConfirm}
          tone={which === 'delete' ? 'danger' : 'primary'}
          busy={busy.value}
          onConfirm={(typed: string) => void (which === 'accept' ? accept(flow, typed) : remove(flow, typed))}
          onCancel={() => (dialog.value = null)}
        >
          <p>{which === 'accept' ? text.flows.acceptBody : text.flows.deleteBody}</p>
          <p class="text-foreground font-medium" lang={flow.language} data-confirm-flow-title>
            {flow.title}
          </p>
        </ConfirmDialog>
      );
    };

    const body = (flow: FlowRecord) => {
      const { text } = props;
      const accepted = isAccepted(flow);
      const now = renderTime().getTime();
      return (
        <>
          {flow.freshness === 'stale' && (
            <Alert class="border-amber-500/50" data-flow-stale>
              <TriangleAlert class="text-amber-700 dark:text-amber-400" aria-hidden="true" />
              <AlertTitle>{text.flows.staleHeading}</AlertTitle>
              <AlertDescription>
                <p>{text.flows.staleHint}</p>
                {flow.staleReasons.length > 0 && (
                  <ul class="grid list-disc gap-0.5 pl-5" data-flow-stale-reasons>
                    {flow.staleReasons.map((reason, index) => (
                      <li key={index} class="[overflow-wrap:anywhere]">
                        {reason}
                      </li>
                    ))}
                  </ul>
                )}
              </AlertDescription>
            </Alert>
          )}
          {flow.freshness === 'checking' && (
            <p class="text-muted-foreground text-sm" data-flow-checking>
              {text.flows.checkingHint}
            </p>
          )}
          <Card class="gap-4 py-4">
            <CardContent class="grid gap-4 px-4">
              <section class="grid gap-1" data-flow-summary>
                <h3 class="font-semibold">{text.flows.summary}</h3>
                <p lang={flow.language} class="whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {flow.summary}
                </p>
              </section>
              <section class="grid gap-1.5" data-flow-actors>
                <h3 class="font-semibold">{text.flows.actors}</h3>
                <ul class="flex flex-wrap gap-1.5">
                  {flow.actors.map((actor, index) => (
                    <li key={index}>
                      <ActorBadge actor={actor} text={text} language={flow.language} />
                    </li>
                  ))}
                </ul>
              </section>
              <Facts>
                <Fact label={text.flows.state}>
                  <FlowStateBadge accepted={accepted} text={text} />
                  {accepted && flow.accepted !== null && <span class="text-muted-foreground ml-2">{fill(text.flows.acceptedAgo, { ago: agoText(flow.accepted.at, text, now) })}</span>}
                </Fact>
                <Fact label={text.flows.freshness}>
                  <FlowFreshnessBadge freshness={flow.freshness} text={text} />
                </Fact>
                <Fact label={text.flows.author}>
                  <span data-flow-author>{flow.author.independent ? text.flows.authorIndependent : text.flows.authorMain}</span>
                  {flow.createdAt !== '' && <span class="text-muted-foreground ml-2">{fill(text.flows.createdAgo, { ago: agoText(flow.createdAt, text, now) })}</span>}
                </Fact>
              </Facts>
              <div class="flex flex-wrap gap-2" data-flow-actions>
                {!accepted && flow.contentHash !== '' && (
                  <Button size="sm" disabled={busy.value} data-flow-accept onClick={() => (dialog.value = 'accept')}>
                    <BadgeCheck />
                    {text.flows.accept}
                  </Button>
                )}
                <Button size="sm" variant="outline" disabled={busy.value} data-flow-delete onClick={() => (dialog.value = 'delete')}>
                  <Trash2 />
                  {text.flows.delete}
                </Button>
              </div>
              {actionError.value !== null && (
                <Alert variant="destructive" data-flow-action-error>
                  <AlertTitle>{text.flows.actionFailed}</AlertTitle>
                  <AlertDescription>
                    <p class="[overflow-wrap:anywhere]">{actionError.value}</p>
                  </AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>
          {chart(flow)}
          {diagram(flow)}
          <section class="grid gap-2" data-flow-steps>
            <h3 class="font-semibold">{text.flows.stepsHeading}</h3>
            <ol class="grid gap-3">{flow.blocks.map((block, index) => stepItem(flow, block, index))}</ol>
          </section>
          <section class="grid gap-2" data-flow-not-covered>
            <h3 class="font-semibold">{text.flows.notCovered}</h3>
            {flow.notCovered.length === 0 ? (
              <p class="text-muted-foreground text-sm">{text.flows.notCoveredNone}</p>
            ) : (
              <ul class="grid list-disc gap-1 pl-5 text-sm" lang={flow.language}>
                {flow.notCovered.map((item, index) => (
                  <li key={index} class="[overflow-wrap:anywhere]">
                    {item}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {confirmDialog(flow)}
        </>
      );
    };

    return () => {
      const { text } = props;
      const flow = record.value;
      let content: VNodeChild;
      if (flow !== null) content = body(flow);
      else if (status.value === 'loading') content = <Loading text={text.flows.loading} />;
      else if (status.value === 'error')
        content = (
          <Alert variant="destructive" data-flows-error>
            <AlertTitle>{text.flows.loadFailed}</AlertTitle>
            <AlertDescription>
              <p class="[overflow-wrap:anywhere]">{loadError.value}</p>
            </AlertDescription>
          </Alert>
        );
      else
        content = (
          <p class="text-muted-foreground text-sm" data-flow-missing>
            {props.flows.status === 'unavailable' ? text.flows.notServed : text.flows.missing}
          </p>
        );
      return (
        <section class="grid gap-4" data-map-level="flow" data-flow-page={props.view.flow}>
          <div class="flex flex-wrap items-center gap-2">
            <LevelHeading lang={flow?.language}>{flow?.title ?? text.flows.heading}</LevelHeading>
            {flow !== null && <FlowStateBadge accepted={isAccepted(flow)} text={text} page />}
            {flow !== null && <FlowFreshnessBadge freshness={flow.freshness} text={text} />}
          </div>
          {content}
        </section>
      );
    };
  },
});
