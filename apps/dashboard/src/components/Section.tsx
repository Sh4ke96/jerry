import { ChevronDown } from '@lucide/vue';
import { defineComponent } from 'vue';
import { classProp, cn } from '../lib/utils';
import { Emoji } from './Emoji';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible';

/**
 * A part of a plan, report or task that folds away, styled like shadcn's accordion item. Folded
 * content stays in the page (hidden until found), so the browser's search still finds it. The
 * trigger is a real button: Enter and Space fold and unfold it.
 */
export const Section = defineComponent({
  name: 'Section',
  props: {
    title: { type: String, default: undefined },
    emoji: { type: String, default: undefined },
    defaultOpen: { type: Boolean, default: false },
    /** A smaller trigger, for a fold inside a card (a finding's "show code"). */
    dense: { type: Boolean, default: false },
    class: classProp,
  },
  emits: { toggle: (open: boolean) => typeof open === 'boolean' },
  setup(props, { slots, emit }) {
    return () => (
      <Collapsible defaultOpen={props.defaultOpen} unmountOnHide={false} class={cn('border-b last:border-b-0', props.class)} onUpdate:open={(open: boolean) => emit('toggle', open)}>
        <CollapsibleTrigger
          class={cn(
            'focus-visible:border-ring focus-visible:ring-ring/50 flex w-full flex-1 items-center justify-between gap-4 rounded-md text-left font-medium transition-all outline-none hover:underline focus-visible:ring-3 disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none [&[data-state=open]>svg]:rotate-180',
            props.dense ? 'py-1.5 text-xs' : 'py-3 text-sm',
          )}
        >
          <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
            {props.emoji !== undefined && <Emoji symbol={props.emoji} class="mr-0" />}
            {slots.title?.() ?? props.title}
          </span>
          <ChevronDown class="text-muted-foreground pointer-events-none size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none" />
        </CollapsibleTrigger>
        <CollapsibleContent class={cn('text-sm', props.dense ? 'pb-2' : 'pb-4')}>{slots.default?.()}</CollapsibleContent>
      </Collapsible>
    );
  },
});
