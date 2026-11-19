import type { ArtifactDecision } from '@jerry/contracts';
import { EMOJI } from '@jerry/contracts/emoji';
import { ExternalLink, Search } from '@lucide/vue';
import { computed, defineComponent, onMounted, reactive, ref, type PropType } from 'vue';
import { api } from '../api';
import { Emoji } from '../components/Emoji';
import { FilterTabs } from '../components/FilterTabs';
import { safeArtifactLink } from '../components/FinalReport';
import { StatusBadge } from '../components/StatusBadge';
import { ARTIFACT_KIND_LABEL } from '../components/TaskActions';
import { Card, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Loading } from '../components/ui/spinner';
import { formatTime } from '../format';
import { CHIP } from '../lib/classes';
import { linkTo, taskHref } from '../router';
import { handleError } from '../state';

type ArtifactFilter = 'all' | 'created' | 'declined';

const FILTERS: ReadonlyArray<{ id: ArtifactFilter; label: string; matches: (decision: ArtifactDecision) => boolean }> = [
  { id: 'all', label: 'All', matches: () => true },
  { id: 'created', label: 'Created', matches: (decision) => decision.decision === 'created' },
  { id: 'declined', label: 'Declined', matches: (decision) => decision.decision === 'declined' },
];

/** The filters outlive the view: back from a task page, the list looks as it was left. */
export const artifactFilters = reactive<{ filter: ArtifactFilter; search: string }>({ filter: 'all', search: '' });

/** One Artifact decision as a full-width bar: the Artifact (or why there is none), its kind, task and time. */
const ArtifactBar = defineComponent({
  name: 'ArtifactBar',
  props: { decision: { type: Object as PropType<ArtifactDecision>, required: true } },
  setup(props) {
    return () => {
      const decision = props.decision;
      const link = safeArtifactLink(decision.url);
      const declined = decision.decision === 'declined';
      return (
        <Card class="artifact gap-0 py-0 transition-[border-color,box-shadow] hover:shadow-md" data-artifact-task={decision.taskId} data-decision={decision.decision}>
          <div class="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-3 md:grid-cols-[auto_minmax(0,1fr)_auto]">
            <div class="flex min-w-0 flex-wrap items-center gap-1.5">
              <a class="font-mono text-sm font-medium hover:underline" title="Open the task" {...linkTo(taskHref(decision.taskId))}>
                {decision.taskId}
              </a>
              {declined ? (
                <StatusBadge tone="neutral">declined</StatusBadge>
              ) : (
                decision.kind !== null && <StatusBadge tone="accent">{ARTIFACT_KIND_LABEL[decision.kind] ?? decision.kind}</StatusBadge>
              )}
            </div>
            <div class="col-span-2 row-start-2 min-w-0 md:col-span-1 md:col-start-2 md:row-start-1">
              {declined ? (
                <span class="text-muted-foreground line-clamp-2 text-sm">{decision.reason === '' ? 'No Artifact for this task.' : decision.reason}</span>
              ) : link === null ? (
                <span class="line-clamp-2 leading-snug font-semibold md:truncate" title={decision.title ?? undefined}>
                  <Emoji symbol={EMOJI.artifact} />
                  {decision.title ?? 'Untitled Artifact'}
                </span>
              ) : (
                <a href={link} target="_blank" rel="noopener noreferrer" class="inline-flex max-w-full items-center gap-1.5 leading-snug font-semibold hover:underline" title={`${decision.title ?? 'Artifact'} (opens claude.ai in a new tab)`}>
                  <Emoji symbol={EMOJI.artifact} class="mr-0" />
                  <span class="truncate">{decision.title ?? 'Untitled Artifact'}</span>
                  <ExternalLink class="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
                  <span class="sr-only">(opens in a new tab)</span>
                </a>
              )}
            </div>
            <time class="text-muted-foreground col-start-2 row-start-1 text-xs whitespace-nowrap md:col-start-3" datetime={decision.at}>
              {formatTime(decision.at)}
            </time>
          </div>
        </Card>
      );
    };
  },
});

/** Every Artifact decision of every task, newest first, each as its own bar like a task. */
export const Artifacts = defineComponent({
  name: 'Artifacts',
  setup() {
    const decisions = ref<ArtifactDecision[] | null>(null);
    onMounted(async () => {
      try {
        decisions.value = await api.artifacts();
      } catch (error) {
        decisions.value = [];
        handleError(error);
      }
    });

    const searched = computed(() => {
      const query = artifactFilters.search.trim().toLowerCase();
      const list = decisions.value ?? [];
      return query === '' ? list : list.filter((decision) => decision.taskId.toLowerCase().includes(query) || (decision.title ?? '').toLowerCase().includes(query));
    });
    const matcher = (filter: ArtifactFilter) => FILTERS.find((entry) => entry.id === filter)!.matches;
    const shown = computed(() => searched.value.filter(matcher(artifactFilters.filter)));

    const empty = () =>
      decisions.value?.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle class="flex items-center">
              <Emoji symbol={EMOJI.artifact} />
              No Artifacts yet
            </CardTitle>
            <CardDescription>
              When a task is done, Claude offers an Artifact (a stakeholder presentation, the architecture before and after, UI flows or an endpoint map) with <code class={CHIP}>/jerry:artifact</code>. Each one you create or decline is listed here.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <p class="artifacts-empty text-muted-foreground rounded-xl border border-dashed p-8 text-center text-sm">No Artifact matches these filters.</p>
      );

    return () => (
      <div class="flex flex-col gap-4 md:gap-6">
        <div class="flex flex-col gap-3">
          <FilterTabs
            class="artifact-filters"
            label="Filter Artifacts"
            marker="artifact-filter"
            modelValue={artifactFilters.filter}
            tabs={FILTERS.map((option) => ({ value: option.id, label: option.label, count: searched.value.filter(option.matches).length }))}
            onUpdate:modelValue={(value: string) => (artifactFilters.filter = value as ArtifactFilter)}
          />
          <div class="relative w-full max-w-xs">
            <Search class="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
            <Input type="search" class="artifact-search h-8 pl-8" placeholder="Search task ID or title" aria-label="Search Artifacts by task ID or title" modelValue={artifactFilters.search} onUpdate:modelValue={(value: string) => (artifactFilters.search = value)} />
          </div>
        </div>
        {decisions.value === null ? (
          <Loading text="Loading Artifacts…" />
        ) : shown.value.length === 0 ? (
          empty()
        ) : (
          <div class="artifact-list grid grid-cols-1 gap-3">
            {shown.value.map((decision) => (
              <ArtifactBar key={`${decision.taskId}-${decision.at}`} decision={decision} />
            ))}
          </div>
        )}
      </div>
    );
  },
});
