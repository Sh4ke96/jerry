import type { MapCertainty, MapNode, MapNodeKind } from '@jerry/contracts';
import { Box, CircleCheck, CircleDot, CircleQuestionMark, FileCode, FileText, Layers, Plug, Send, Shapes, Signpost, Table2, Zap } from '@lucide/vue';
import { defineComponent, type PropType } from 'vue';
import type { HumanLanguage } from '../../lib/human-text';
import { contextLabel, type MapText } from '../../lib/map-text';
import { classProp, cn } from '../../lib/utils';
import { linkTo, mapHref, type MapScope, type MapView } from '../../router';
import { settingsLanguage } from '../../settings';
import { state } from '../../state';
import { where } from './data';

/** The language of the map's labels: the user's setting, English until it is known. */
export function mapLanguage(): HumanLanguage {
  return settingsLanguage(state.settings) ?? 'en';
}

export const KIND_ICON: Record<MapNodeKind, typeof Box> = {
  route: Signpost,
  action: Zap,
  controller: Layers,
  class: Box,
  model: Shapes,
  table: Table2,
  page: FileText,
  module: FileCode,
  request: Send,
  endpoint: Plug,
};

export const CERTAINTY_ICON: Record<MapCertainty, typeof Box> = { exact: CircleCheck, inferred: CircleDot, uncertain: CircleQuestionMark };

/**
 * Each known part of the system has its own tint, always next to its name in words; the tint comes
 * from classes (the CSP forbids inline styles), unknown parts stay neutral.
 */
const CONTEXT_CLASS: Record<string, string> = {
  admin: 'border-violet-500/40 bg-violet-500/10 text-violet-900 dark:text-violet-200',
  seller: 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200',
  customer: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200',
  public: 'border-sky-500/40 bg-sky-500/10 text-sky-900 dark:text-sky-200',
  auth: 'border-rose-500/40 bg-rose-500/10 text-rose-900 dark:text-rose-200',
};

export function contextClass(id: string): string {
  return CONTEXT_CLASS[id] ?? 'border-border bg-muted text-foreground';
}

const BADGE = 'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium [overflow-wrap:anywhere]';

/** A kind of item: its icon and its plain name. */
export const KindBadge = defineComponent({
  name: 'KindBadge',
  props: {
    kind: { type: String as PropType<MapNodeKind>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    many: { type: Boolean, default: false },
    class: classProp,
  },
  setup(props) {
    return () => {
      const Icon = KIND_ICON[props.kind];
      return (
        <span class={cn(BADGE, 'border-border text-muted-foreground', props.class)} data-kind={props.kind}>
          <Icon class="size-3 shrink-0" aria-hidden="true" />
          {props.many ? props.text.kind[props.kind].many : props.text.kind[props.kind].one}
        </span>
      );
    };
  },
});

/** How sure the scanner is, in words with an icon; the hint says what it means. */
export const CertaintyBadge = defineComponent({
  name: 'CertaintyBadge',
  props: {
    certainty: { type: String as PropType<MapCertainty>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    class: classProp,
  },
  setup(props) {
    return () => {
      const Icon = CERTAINTY_ICON[props.certainty];
      const words = props.text.certainty[props.certainty];
      return (
        <span
          class={cn(BADGE, props.certainty === 'uncertain' ? 'border-amber-500/50 text-amber-800 dark:text-amber-300' : props.certainty === 'inferred' ? 'border-border text-muted-foreground' : 'border-border text-foreground', props.class)}
          title={words.hint}
          data-certainty={props.certainty}
        >
          <Icon class="size-3 shrink-0" aria-hidden="true" />
          {words.label}
        </span>
      );
    };
  },
});

/** A part of the system by its label; the tint only supports the words. */
export const ContextBadge = defineComponent({
  name: 'ContextBadge',
  props: {
    id: { type: String, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    name: { type: String, default: undefined },
  },
  setup(props) {
    return () => (
      <span class={cn(BADGE, contextClass(props.id))} data-context={props.id}>
        {contextLabel(props.id, props.text, props.name)}
      </span>
    );
  },
});

/** The address of an item's page in the map, keeping the search and the filter. */
export function nodeHref(scope: MapScope, view: MapView, id: string): string {
  return mapHref(scope, { ...view, level: 'node', node: id, table: undefined });
}

/** A link to an item's page; the file and line are its title and are said in text by the callers that need them. */
export const NodeLink = defineComponent({
  name: 'NodeLink',
  props: {
    node: { type: Object as PropType<MapNode>, required: true },
    scope: { type: Object as PropType<MapScope>, required: true },
    view: { type: Object as PropType<MapView>, required: true },
    class: classProp,
  },
  setup(props) {
    return () => (
      <a class={cn('font-medium [overflow-wrap:anywhere] hover:underline', props.class)} title={where(props.node.file, props.node.line)} data-node-link={props.node.id} {...linkTo(nodeHref(props.scope, props.view, props.node.id))}>
        {props.node.name}
      </a>
    );
  },
});

/** The level's heading: focused after every move in the map, so a screen reader says where the user is. */
export const LevelHeading = defineComponent({
  name: 'LevelHeading',
  props: {
    class: classProp,
    /** The heading's language when it is text written in another one (a flow's title). */
    lang: { type: String, default: undefined },
  },
  setup(props, { slots }) {
    return () => (
      <h2 tabindex={-1} data-map-heading lang={props.lang} class={cn('text-lg font-semibold [overflow-wrap:anywhere] outline-none focus-visible:underline', props.class)}>
        {slots.default?.()}
      </h2>
    );
  },
});

/** "12 results", announced politely when it changes. */
export const ResultCount = defineComponent({
  name: 'ResultCount',
  props: { class: classProp },
  setup(props, { slots }) {
    return () => (
      <p class={cn('text-muted-foreground text-sm', props.class)} aria-live="polite" data-map-count>
        {slots.default?.()}
      </p>
    );
  },
});
