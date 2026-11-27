import type { MapResponse } from '@jerry/contracts';
import { Map as MapIcon } from '@lucide/vue';
import { computed, defineComponent, onMounted, ref, type PropType } from 'vue';
import { api, HttpError, SignedOutError } from '../../api';
import { fill } from '../../lib/human-text';
import { agoText, mapText } from '../../lib/map-text';
import { linkTo, mapHref, type MapScope } from '../../router';
import { renderTime, state } from '../../state';
import { Button } from '../ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Loading } from '../ui/spinner';
import { readMapResponse, scopeRequest } from './data';
import { MapStateBadges, scannedAt } from './MapHeader';
import { mapLanguage } from './parts';

/** The kinds the card counts: what a person recognises first. */
const CARD_KINDS = ['route', 'model', 'page', 'request'] as const;

/**
 * The "Project map" card on a project's and a workspace's page: the counts, when it was scanned,
 * and a way in. It reads the stored summary once when shown (no nodes or edges; opening the map
 * scans when needed) and renders from the summary alone; the map is never part of the
 * dashboard's regular refresh.
 */
export const MapCard = defineComponent({
  name: 'MapCard',
  props: { scope: { type: Object as PropType<MapScope>, required: true } },
  setup(props) {
    const text = computed(() => mapText(mapLanguage()));
    const answer = ref<MapResponse | null>(null);
    const problem = ref<'not-served' | string | null>(null);

    onMounted(async () => {
      try {
        // The stored summary only: looking at a project's page never starts a scan or loads the whole map.
        answer.value = readMapResponse(await api.projectMap(scopeRequest(props.scope), { cached: true, summary: true }));
      } catch (error) {
        if (error instanceof SignedOutError) state.phase = 'signed-out';
        else problem.value = error instanceof HttpError && error.status === 404 ? 'not-served' : error instanceof Error ? error.message : String(error);
      }
    });

    const body = () => {
      const current = answer.value;
      if (problem.value === 'not-served') return <p class="text-muted-foreground text-sm">{text.value.card.notServed}</p>;
      if (problem.value !== null) return <p class="text-muted-foreground text-sm [overflow-wrap:anywhere]">{problem.value}</p>;
      if (current === null) return <Loading text={text.value.state.loading} />;
      const map = current.map;
      if (map === null) return <p class="text-muted-foreground text-sm">{current.scanning ? text.value.state.firstScan : text.value.card.notScanned}</p>;
      const scanned = scannedAt(map.summary);
      return (
        <div class="grid gap-2 text-sm">
          <ul class="flex flex-wrap gap-x-4 gap-y-1">
            {CARD_KINDS.filter((kind) => (map.summary.counts.nodes[kind] ?? 0) > 0).map((kind) => (
              <li key={kind} data-map-card-count={kind}>
                <span class="font-medium tabular-nums">{map.summary.counts.nodes[kind]}</span> <span class="text-muted-foreground">{text.value.kind[kind].many}</span>
              </li>
            ))}
            {map.summary.unresolved > 0 && <li class="text-muted-foreground">{fill(text.value.card.unresolved, { count: map.summary.unresolved })}</li>}
          </ul>
          <span class="text-muted-foreground flex flex-wrap items-center gap-2">
            {scanned !== null && fill(text.value.state.scanned, { ago: agoText(scanned, text.value, renderTime().getTime()) })}
            <MapStateBadges summary={map.summary} scanning={current.scanning} text={text.value} />
          </span>
        </div>
      );
    };

    return () => (
      <Card class="project-map-card" data-map-card>
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <MapIcon class="size-4 shrink-0" aria-hidden="true" />
            {text.value.title}
          </CardTitle>
          <CardDescription>{text.value.card.description}</CardDescription>
          {problem.value !== 'not-served' && (
            <CardAction>
              <Button variant="outline" size="sm" as="a" data-map-card-open {...linkTo(mapHref(props.scope))}>
                {text.value.actions.open}
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent>{body()}</CardContent>
      </Card>
    );
  },
});
