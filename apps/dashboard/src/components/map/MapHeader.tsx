import type { MapSummary } from '@jerry/contracts';
import { EMOJI } from '@jerry/contracts/emoji';
import { Map as MapIcon, RefreshCw, Waypoints } from '@lucide/vue';
import { defineComponent, type PropType } from 'vue';
import { fill } from '../../lib/human-text';
import { agoText, type MapText } from '../../lib/map-text';
import { cn } from '../../lib/utils';
import { linkTo, mapHref, type MapScope, type MapView } from '../../router';
import { renderTime } from '../../state';
import { Emoji } from '../Emoji';
import { StatusBadge } from '../StatusBadge';
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';
import { Button } from '../ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader } from '../ui/card';
import { NODE_KINDS } from './data';
import { KIND_ICON } from './parts';

/** When the map was scanned: the oldest of its repositories' scans, so a workspace map never looks fresher than it is. */
export function scannedAt(summary: MapSummary): string | null {
  const times = summary.repositories.map((repository) => repository.scannedAt).filter((time) => !Number.isNaN(Date.parse(time)));
  return times.length === 0 ? null : times.reduce((oldest, time) => (Date.parse(time) < Date.parse(oldest) ? time : oldest));
}

/** The badges of a map's state, each in words with an emoji: out of date, scanning, incomplete, truncated. */
export const MapStateBadges = defineComponent({
  name: 'MapStateBadges',
  props: {
    summary: { type: Object as PropType<MapSummary>, required: true },
    scanning: { type: Boolean, required: true },
    text: { type: Object as PropType<MapText>, required: true },
  },
  setup(props) {
    return () => {
      const { summary, text } = props;
      const truncated = summary.repositories.some((repository) => repository.truncated);
      return (
        <span class="flex flex-wrap items-center gap-1.5">
          {props.scanning && (
            <StatusBadge tone="accent" emoji={EMOJI.waiting} title={text.state.scanningHint} data-map-state="scanning">
              {text.state.scanning}
            </StatusBadge>
          )}
          {summary.stale && (
            <StatusBadge tone="warn" emoji={EMOJI.warning} title={text.state.staleHint} data-map-state="stale">
              {text.state.stale}
            </StatusBadge>
          )}
          {!summary.complete && (
            <StatusBadge tone="warn" emoji={EMOJI.warning} title={text.state.incompleteHint} data-map-state="incomplete">
              {text.state.incomplete}
            </StatusBadge>
          )}
          {truncated && (
            <StatusBadge tone="warn" emoji={EMOJI.warning} title={text.state.truncatedHint} data-map-state="truncated">
              {text.state.truncated}
            </StatusBadge>
          )}
        </span>
      );
    };
  },
});

/**
 * The map's header: whose map, when it was scanned and how complete it is, the counts by kind, the
 * loose ends as links to their lists, the user's Rescan and the last scan's error.
 */
export const MapHeader = defineComponent({
  name: 'MapHeader',
  props: {
    summary: { type: Object as PropType<MapSummary>, required: true },
    scope: { type: Object as PropType<MapScope>, required: true },
    view: { type: Object as PropType<MapView>, required: true },
    text: { type: Object as PropType<MapText>, required: true },
    title: { type: String, required: true },
    scanning: { type: Boolean, required: true },
    busy: { type: Boolean, required: true },
    error: { type: String as PropType<string | null>, default: null },
    /** How many business flows the scope has; null while unknown or when Core does not serve them (no link). */
    flows: { type: Number as PropType<number | null>, default: null },
  },
  emits: { rescan: () => true },
  setup(props, { emit }) {
    return () => {
      const { summary, text } = props;
      const scanned = scannedAt(summary);
      const seconds = summary.repositories.reduce((total, repository) => total + (repository.durationMs ?? 0), 0) / 1000;
      const unreadable = summary.repositories.reduce((total, repository) => total + repository.unreadable.length, 0);
      const counts = NODE_KINDS.filter((kind) => (summary.counts.nodes[kind] ?? 0) > 0);
      return (
        <Card class="map-header gap-4" data-map-header>
          <CardHeader>
            <div class="flex flex-wrap items-center gap-2 text-xl leading-none font-semibold [overflow-wrap:anywhere]">
              <MapIcon class="size-5 shrink-0" aria-hidden="true" />
              {props.title}
              <MapStateBadges summary={summary} scanning={props.scanning} text={text} />
            </div>
            <CardDescription class="flex flex-wrap gap-x-2">
              {scanned !== null && <span data-map-scanned>{fill(text.state.scanned, { ago: agoText(scanned, text, renderTime().getTime()) })}</span>}
              {seconds > 0 && <span>· {fill(text.state.duration, { seconds: seconds < 10 ? seconds.toFixed(1) : Math.round(seconds) })}</span>}
              {unreadable > 0 && <span>· {fill(text.state.unreadable, { count: unreadable })}</span>}
            </CardDescription>
            <CardAction>
              <Button variant="outline" size="sm" disabled={props.busy || props.scanning} data-map-rescan onClick={() => emit('rescan')}>
                <RefreshCw class={cn(props.scanning && 'motion-safe:animate-spin')} />
                {text.actions.rescan}
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent class="grid gap-3">
            <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-map-counts>
              {counts.map((kind) => {
                const Icon = KIND_ICON[kind];
                return (
                  <li key={kind} class="flex items-center gap-1.5" data-map-count-kind={kind}>
                    <Icon class="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
                    <span class="font-medium tabular-nums">{summary.counts.nodes[kind]}</span>
                    <span class="text-muted-foreground">{text.kind[kind].many}</span>
                  </li>
                );
              })}
            </ul>
            <div class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {props.flows !== null && (
                <a class="flex items-center gap-1 font-medium underline-offset-4 hover:underline" data-map-open-flows {...linkTo(mapHref(props.scope, { level: 'flows' }))}>
                  <Waypoints class="size-3.5 shrink-0" aria-hidden="true" />
                  {fill(text.flows.link, { count: props.flows })}
                </a>
              )}
              <a class="underline-offset-4 hover:underline" data-map-open-unresolved {...linkTo(mapHref(props.scope, { level: 'unresolved' }))}>
                {fill(text.actions.unresolved, { count: summary.unresolved })}
              </a>
              <a class="underline-offset-4 hover:underline" data-map-open-unlinked {...linkTo(mapHref(props.scope, { level: 'unlinked' }))}>
                {fill(text.actions.unlinkedRequests, { count: summary.unlinked.requests })}
              </a>
              <a class="underline-offset-4 hover:underline" data-map-open-unlinked-routes {...linkTo(mapHref(props.scope, { level: 'unlinked' }))}>
                {fill(text.actions.unlinkedRoutes, { count: summary.unlinked.routes })}
              </a>
            </div>
            {props.error !== null && (
              <Alert variant="destructive" data-map-error>
                <AlertTitle>
                  <Emoji symbol={EMOJI.fail} />
                  {text.state.lastError}
                </AlertTitle>
                <AlertDescription>
                  <p class="[overflow-wrap:anywhere]">{props.error}</p>
                </AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>
      );
    };
  },
});
