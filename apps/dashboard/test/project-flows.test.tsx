// @vitest-environment happy-dom
import type { FlowRecord, MapResponse, ProjectSummary, Workspace } from '@jerry/contracts';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { buildModel, flowGraph } from '../src/components/map/data';
import { flowNodeIds, isAccepted, readFlowList, readFlowRecord } from '../src/components/map/flows';
import { nodeHref } from '../src/components/map/parts';
import { mapHref, parseRoute, route, type MapView } from '../src/router';
import type { WorkflowSettings } from '../src/settings';
import { startDashboard, state } from '../src/state';
import { upFrom } from '../src/views/ProjectMap';
import {
  ADMIN,
  ADMIN_PAGE,
  API,
  CART,
  CUSTOMER_ROUTE,
  FLOW_ADMIN,
  FLOW_CART,
  FLOW_ORDER,
  flowListResponse,
  GONE_NODE,
  mapResponse,
  ORDER,
  ORDER_SERVICE,
  sampleFlows,
  sampleMap,
  SHOP,
  SHOP_PAGE,
  summaryResponse,
} from './map-fixture';

const CSRF = 'c'.repeat(64);
const NOW = new Date().toISOString();
const WORKSPACE = { kind: 'workspace', name: 'Pobudka' } as const;

type Call = { url: string; method: string; body: Record<string, unknown> | null; csrf: string | undefined };

const project = (repoRoot: string): ProjectSummary => ({ repoRoot, addedAt: NOW, addedBy: 'dashboard', note: null, reviewMode: null, effectiveReviewMode: 'optional', tasks: 0, openTasks: 0, lastActivityAt: null, exists: true });
const workspace: Workspace = { id: 1, name: 'Pobudka', createdAt: NOW, repos: [API, SHOP, ADMIN].map((repoRoot) => ({ repoRoot, project: true, present: true, openTasks: 0, waiting: 0, openTaskIds: [], waitingTaskIds: [] })) };

describe('Business flows on the project map', () => {
  let calls: Call[];
  let flows: FlowRecord[];
  let mapStale: boolean;
  /** null: an older Core without the flows routes (404). */
  let flowsServed: boolean;
  let answer: MapResponse;
  let language: 'pl' | 'en';
  let confirmation: 'click' | 'typed';

  beforeEach(() => {
    calls = [];
    flows = sampleFlows();
    mapStale = false;
    flowsServed = true;
    answer = mapResponse();
    language = 'pl';
    confirmation = 'click';
    Object.assign(state, { phase: 'loading', error: null, notice: null, status: null, tasks: [], events: [], projects: [], repositories: [], graph: { nodes: [], edges: [] }, settings: null, refreshedAt: null });
    window.location.hash = '';
    route.value = { section: 'overview' };
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body === undefined ? null : (JSON.parse(String(init.body)) as Record<string, unknown>);
      calls.push({ url, method, body, csrf: (init?.headers as Record<string, string> | undefined)?.['x-jerry-csrf'] });
      const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
      if (url === '/api/v1/ui/session') return json({ csrfToken: CSRF, expiresAt: NOW });
      if (url === '/api/v1/status') return json({ status: 'ok', version: '0.1.0', pid: 1, startedAt: NOW, jerryHome: 'C:/J', taskCount: 0, sessionCount: 0, database: { file: 'db', migration: '0033' } });
      if (url === '/api/v1/tasks' || url.startsWith('/api/v1/events') || url === '/api/v1/artifacts' || url === '/api/v1/repositories') return json([]);
      if (url === '/api/v1/workspace/graph') return json({ nodes: [], edges: [] });
      if (url === '/api/v1/projects') return json([project(API), project(SHOP), project(ADMIN)]);
      if (url === '/api/v1/settings') return json({ reviewMode: 'optional', qaLanguage: language, usageShowBar: false, decisionConfirmation: confirmation } satisfies WorkflowSettings);
      if (url === '/api/v1/workspaces/1') return json(workspace);
      if ((url.startsWith('/api/v1/map?repo=') || url.startsWith('/api/v1/workspaces/Pobudka/map')) && method === 'GET') return json(url.includes('summary=1') ? summaryResponse() : answer);
      if (url.startsWith('/api/v1/flows')) {
        if (!flowsServed) return json({ error: 'Not Found' }, 404);
        if (url.startsWith('/api/v1/flows?') && method === 'GET') return json(flowListResponse(flows, mapStale));
        const address = new URL(url, 'http://core');
        const match = /^\/api\/v1\/flows\/([^/]+)(\/accept|\/delete)?$/.exec(address.pathname);
        const flow = flows.find((candidate) => candidate.id === decodeURIComponent(match?.[1] ?? ''));
        if (match === null || flow === undefined) return json({ error: 'No such flow.' }, 404);
        if (match[2] === undefined && method === 'GET') {
          // As Core does: a flow is read within its scope only.
          const scope = flow.scope.kind === 'workspace' ? `workspace=${encodeURIComponent(flow.scope.workspace)}` : `repo=${encodeURIComponent(flow.scope.repo)}`;
          return address.search === `?${scope}` ? json(flow) : json({ error: `There is no flow ${flow.id} in that scope.` }, 404);
        }
        if (match[2] === '/accept' && method === 'POST') {
          if (body?.['contentHash'] !== flow.contentHash) return json({ error: 'The flow changed since you saw it.' }, 409);
          flows = flows.map((candidate) => (candidate.id === flow.id ? { ...candidate, accepted: { at: NOW, contentHash: flow.contentHash, channel: 'dashboard' } } : candidate));
          return json(flows.find((candidate) => candidate.id === flow.id));
        }
        if (match[2] === '/delete' && method === 'POST') {
          flows = flows.filter((candidate) => candidate.id !== flow.id);
          return json({ deleted: flow.id });
        }
      }
      return json({ error: `unexpected ${method} ${url}` }, 404);
    });
  });
  const mounted: Array<{ unmount: () => void }> = [];
  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount();
    vi.unstubAllGlobals();
  });

  async function mountAt(hash: string) {
    window.location.hash = hash;
    const wrapper = mount(App, { attachTo: document.body });
    const unmount = wrapper.unmount.bind(wrapper);
    let done = false;
    wrapper.unmount = () => {
      if (done) return;
      done = true;
      unmount();
    };
    mounted.push(wrapper);
    await startDashboard();
    await flushPromises();
    await flushPromises();
    return wrapper;
  }
  type Wrapper = Awaited<ReturnType<typeof mountAt>>;
  const go = async (hash: string) => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await flushPromises();
  };
  const click = async (wrapper: Wrapper, selector: string) => {
    await wrapper.get(selector).trigger('click');
    await flushPromises();
  };
  const body = () => new DOMWrapper(document.body);
  const heading = (wrapper: Wrapper) => wrapper.get('[data-map-heading]');
  const workspaceMap = (view?: MapView) => mapHref(WORKSPACE, view);
  const flowPage = (id: string) => workspaceMap({ level: 'flow', flow: id });
  const sel = (id: string) => id.replaceAll('\\', '\\\\');
  const flowCalls = () => calls.filter((call) => call.url.startsWith('/api/v1/flows'));

  it('keeps the flows and one flow in the address, and goes up from a flow to the flows to the parts', () => {
    const href = workspaceMap({ level: 'flow', flow: FLOW_ADMIN });
    expect(href).toBe('#/map/workspace/Pobudka?level=flow&flow=FLW-3');
    expect(parseRoute(href)).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'flow', flow: FLOW_ADMIN } });
    expect(parseRoute(workspaceMap({ level: 'flows' }))).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'flows' } });
    // A flow page without a flow id, or with one Core could not have issued, is the list.
    expect(parseRoute('#/map/workspace/Pobudka?level=flow')).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'flows' } });
    expect(parseRoute('#/map/workspace/Pobudka?level=flow&flow=..%2Fetc')).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'flows' } });
    // The flow id belongs to the flow level only.
    expect(parseRoute('#/map/workspace/Pobudka?level=node&node=x&flow=FLW-1')).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'node', node: 'x' } });
    expect(workspaceMap({ level: 'node', node: ORDER, flow: FLOW_ORDER })).not.toContain('flow=');
    expect(upFrom({ level: 'flow', flow: FLOW_ADMIN })).toEqual({ level: 'flows' });
    expect(upFrom({ level: 'flows' })).toEqual({ level: 'contexts' });
  });

  it('loads the flows from their own route in the map view only, and links them from the header and the first level', async () => {
    const wrapper = await mountAt(workspaceMap());
    expect(flowCalls().map((call) => [call.method, call.url])).toEqual([['GET', '/api/v1/flows?workspace=Pobudka']]);
    const link = wrapper.get('[data-map-header] [data-map-open-flows]');
    expect(link.text()).toBe('Przepływy: 3');
    expect(link.attributes('href')).toBe(workspaceMap({ level: 'flows' }));

    // The first level's card lists the flows by title with their state in words.
    const card = wrapper.get('[data-map-flows-card]');
    expect(card.get('h2').text()).toBe('Przepływy biznesowe');
    expect(card.findAll('[data-flow-card-item]').map((item) => item.attributes('data-flow-card-item'))).toEqual([FLOW_ORDER, FLOW_CART, FLOW_ADMIN]);
    expect(card.get(`[data-flow-card-item="${FLOW_ORDER}"] [data-flow-state]`).text()).toBe('zaakceptowany przez Ciebie');
    expect(card.get(`[data-flow-card-item="${FLOW_CART}"] [data-flow-state]`).text()).toBe('szkic: relacja Claude’a');
    expect(card.get(`[data-flow-card-item="${FLOW_CART}"] [data-flow-freshness]`).text()).toBe('zmienił się cytowany kod');
    expect(card.get(`[data-flow-card-item="${FLOW_ADMIN}"] a`).attributes('lang')).toBe('pl');
    expect(card.get('[data-map-flows-all]').text()).toBe('Wszystkie przepływy (3)');
    // The level's heading is still the parts of the system, focused first.
    expect(heading(wrapper).text()).toBe('Części systemu');

    // Elsewhere in the dashboard the flows are never read.
    const before = flowCalls().length;
    await go('#/overview');
    await startDashboard();
    await flushPromises();
    expect(flowCalls()).toHaveLength(before);
    wrapper.unmount();
  });

  it('lists every flow with its state, why it is out of date, who takes part, its steps and its author', async () => {
    const wrapper = await mountAt(workspaceMap());
    await click(wrapper, '[data-map-open-flows]');
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'flows' } });
    expect(heading(wrapper).text()).toBe('Przepływy');
    expect(document.activeElement).toBe(heading(wrapper).element);
    expect(wrapper.get('[data-map-breadcrumb]').text()).toContain('Przepływy');

    const entries = wrapper.findAll('[data-flow-list] [data-flow]');
    expect(entries.map((entry) => entry.attributes('data-flow'))).toEqual([FLOW_ORDER, FLOW_CART, FLOW_ADMIN]);
    const order = wrapper.get(`[data-flow="${FLOW_ORDER}"]`);
    expect(order.get('h3').text()).toBe('Złożenie zamówienia');
    expect(order.get('[data-flow-state]').attributes('data-flow-state')).toBe('accepted');
    expect(order.get('[data-flow-state]').text()).toBe('zaakceptowany przez Ciebie');
    expect(order.get('[data-flow-freshness]').text()).toBe('aktualny');
    // State is in words with an icon, never by colour alone.
    expect(order.get('[data-flow-state] svg').attributes('aria-hidden')).toBe('true');
    expect(order.findAll('[data-flow-actor]').map((actor) => actor.text())).toEqual(['klient', 'system: API sklepu']);
    expect(order.get('[data-flow-steps]').text()).toBe('kroki: 6');
    expect(order.get('[data-flow-author]').text()).toBe('analityk przepływów, niezależny');

    const cart = wrapper.get(`[data-flow="${FLOW_CART}"]`);
    expect(cart.get('[data-flow-state]').text()).toBe('szkic: relacja Claude’a');
    expect(cart.get('[data-flow-freshness]').text()).toBe('zmienił się cytowany kod');
    expect(cart.findAll('[data-flow-stale-reasons] li').map((reason) => reason.text())).toEqual(['app/Models/Cart.php changed', 'src/api/carts.ts changed']);

    const admin = wrapper.get(`[data-flow="${FLOW_ADMIN}"]`);
    expect(admin.get('[data-flow-author]').text()).toBe('główna sesja, nie niezależna');
    expect(admin.findAll('[data-flow-actor]').map((actor) => actor.attributes('data-flow-actor'))).toEqual(['admin', 'system', 'external']);
    expect(admin.get('[data-flow-actor="external"]').text()).toBe('usługa zewnętrzna: Fakturownia');
    expect(admin.get('[data-flow-actor="external"] [lang]').attributes('lang')).toBe('pl');
    expect(wrapper.find('[data-flows-map-stale]').exists()).toBe(false);

    // The title is the link to the flow's page.
    await click(wrapper, `[data-flow-link="${FLOW_ADMIN}"]`);
    expect(parseRoute(window.location.hash)).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'flow', flow: FLOW_ADMIN } });
    wrapper.unmount();
  });

  it('says the map is out of date and a flow is being checked while the map is rescanned', async () => {
    mapStale = true;
    flows = flows.map((flow) => (flow.id === FLOW_ORDER ? { ...flow, freshness: 'checking' } : flow));
    const wrapper = await mountAt(workspaceMap({ level: 'flows' }));
    expect(wrapper.get('[data-flows-map-stale]').text()).toContain('Mapa jest nieaktualna');
    expect(wrapper.get(`[data-flow="${FLOW_ORDER}"] [data-flow-freshness]`).text()).toBe('sprawdzanie: trwa ponowny skan mapy');
    await go(flowPage(FLOW_ORDER));
    expect(wrapper.get('[data-flow-checking]').text()).toContain('po zakończeniu skanu');
    wrapper.unmount();
  });

  it('shows a flow page: Claude’s account, ordered steps with actors, item links, folded evidence, a jump in words and what it leaves out', async () => {
    const wrapper = await mountAt(flowPage(FLOW_ADMIN));
    expect(flowCalls().map((call) => call.url)).toEqual(expect.arrayContaining(['/api/v1/flows?workspace=Pobudka', '/api/v1/flows/FLW-3?workspace=Pobudka']));
    const page = wrapper.get(`[data-flow-page="${FLOW_ADMIN}"]`);
    // One heading for the page: the flow's title, in its own language, labelled as Claude's account.
    expect(page.findAll('h2')).toHaveLength(1);
    expect(heading(wrapper).text()).toBe('Podgląd zamówienia i faktura');
    expect(heading(wrapper).attributes('lang')).toBe('pl');
    expect(page.get('[data-flow-state]').text()).toBe('Relacja Claude’a');
    expect(page.get('[data-flow-summary] p').text()).toBe('Administrator otwiera zamówienie w panelu; fakturę wystawia Fakturownia.');
    expect(page.get('[data-flow-summary] p').attributes('lang')).toBe('pl');
    expect(page.findAll('[data-flow-actors] [data-flow-actor]')).toHaveLength(3);
    expect(page.get('[data-flow-author]').text()).toBe('główna sesja, nie niezależna');
    expect(wrapper.get('[data-map-breadcrumb]').text()).toContain('Przepływy');

    // The steps: one heading, an ordered list, each with its number, who acts and the text as written.
    const steps = page.get('[data-flow-steps]');
    expect(steps.findAll('h3').map((h) => h.text())).toEqual(['Kroki']);
    const items = steps.findAll('ol > li');
    expect(items.map((item) => item.attributes('data-flow-step'))).toEqual(['1', '2', '3']);
    expect(items.map((item) => item.get('[data-flow-step-number]').text())).toEqual(['Krok 1', 'Krok 2', 'Krok 3']);
    expect(items.map((item) => item.get('[data-flow-actor]').attributes('data-flow-actor'))).toEqual(['admin', 'system', 'external']);
    expect(items[1]!.get('[data-flow-step-text]').text()).toBe('API zwraca zamówienie z bazy.');
    expect(items[1]!.get('[data-flow-step-text]').attributes('lang')).toBe('pl');

    // Every item the step cites links to its page in the map.
    const chips = items[1]!.findAll('[data-flow-node]');
    expect(chips.map((chip) => chip.text())).toEqual(['GET /admin/orders/{id}, adres API', 'Orders\\Controller@show, akcja kontrolera', 'Order, model danych']);
    expect(items[1]!.get(`[data-flow-node="${sel(ORDER)}"]`).attributes('href')).toBe(nodeHref(WORKSPACE, { level: 'contexts' }, ORDER));
    expect(items[1]!.get(`[data-flow-node="${sel(ORDER)}"]`).attributes('title')).toBe('model danych · app/Models/Order.php:9');

    // The evidence is folded under "show evidence", file:line with the repository in a workspace.
    const evidence = items[0]!.get('[data-flow-evidence]');
    expect(evidence.get('button').text()).toBe('pokaż dowody (1)');
    expect(evidence.attributes('data-state')).toBe('closed');
    expect(evidence.text()).toContain('pobudka-admin/app/zamowienia/[id]/page.tsx:2');

    // A jump is said in words on the arrow that makes it, not only by its look; a plain arrow to the next step says nothing.
    expect(items[0]!.find('[data-flow-jump]').exists()).toBe(false);
    expect(items[0]!.find('[data-flow-branches]').exists()).toBe(false);
    expect(items[1]!.get('[data-flow-branch-text]').text()).toBe('Dalej: krok 3.');
    expect(items[1]!.get('[data-flow-jump]').text()).toBe('przeskok: fakturę tworzy zadanie w tle uruchamiane przez harmonogram');
    expect(items[1]!.get('[data-flow-jump] [lang]').attributes('lang')).toBe('pl');
    expect(items[2]!.find('[data-flow-branches]').exists()).toBe(false);
    // Stored as a list of steps: a note says so, every block is an action and the chart is a straight chain.
    expect(page.get('[data-flow-format-note]').text()).toContain('Zapisany jako lista kroków');
    expect(items.map((item) => item.get('[data-flow-step-kind]').text())).toEqual(['czynność', 'czynność', 'czynność']);
    const chain = page.get('[data-flow-chart]');
    expect(chain.findAll('[data-flow-block]').map((block) => block.attributes('data-kind'))).toEqual(['action', 'action', 'action']);
    expect(chain.findAll('[data-flow-arrow="forward"]')).toHaveLength(2);
    expect(chain.find('[data-flow-arrow="back"]').exists()).toBe(false);
    // An item gone from the map is a note, not a broken link or an error.
    expect(items[2]!.find('[data-flow-node]').exists()).toBe(false);
    expect(items[2]!.get(`[data-flow-node-missing="${sel(GONE_NODE)}"]`).text()).toBe(`ten element zniknął z mapy:${GONE_NODE}`);

    expect(page.findAll('[data-flow-not-covered] li').map((item) => item.text())).toEqual(['Korekty faktur', 'Błąd połączenia z Fakturownią']);
    expect(page.get('[data-flow-not-covered] h3').text()).toBe('Czego ten opis nie obejmuje');
    expect(page.find('[data-flow-stale]').exists()).toBe(false);

    // The diagram: the flow's items still on the map, with the map's links between them.
    const diagram = page.get('[data-flow-diagram-section] [data-map-diagram]');
    expect(diagram.get('[data-zoom-area] > svg').attributes('aria-label')).toBe('Diagram elementów, przez które przechodzi przepływ, kolumny od stron do tabel');
    expect(diagram.findAll('[data-map-node]').map((node) => node.attributes('data-map-node')).sort()).toEqual([ADMIN_PAGE, 'request:admin:src/api/orders.ts#get', 'route:api:GET /admin/orders/{}', 'action:api:App\\Http\\Modules\\AdminApi\\Orders\\Controller@show', ORDER].sort());
    expect(diagram.findAll('[data-map-link]')).toHaveLength(4);
    expect(diagram.findAll('[data-map-node]').filter((node) => node.attributes('tabindex') === '0')).toHaveLength(1);

    // An item link opens the item's page, whose heading takes the focus.
    await click(wrapper, `[data-flow-node="${sel(ORDER)}"]`);
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'node', node: ORDER } });
    expect(heading(wrapper).text()).toBe('Order');
    expect(document.activeElement).toBe(heading(wrapper).element);
    wrapper.unmount();
  });

  it('unfolds why a flow is out of date, and shows an accepted flow with its diagram and no Accept', async () => {
    const wrapper = await mountAt(flowPage(FLOW_CART));
    const stale = wrapper.get('[data-flow-stale]');
    expect(stale.text()).toContain('Od napisania tego opisu zmienił się kod, na który wskazuje');
    expect(stale.findAll('[data-flow-stale-reasons] li').map((reason) => reason.text())).toEqual(['app/Models/Cart.php changed', 'src/api/carts.ts changed']);
    expect(wrapper.get(`[data-flow-page="${FLOW_CART}"] [data-flow-freshness]`).text()).toBe('zmienił się cytowany kod');
    expect(wrapper.get('[data-flow-not-covered]').text()).toContain('Claude nie wskazał niczego');
    expect(wrapper.get('[data-flow-author]').text()).toBe('analityk przepływów, niezależny');

    await go(flowPage(FLOW_ORDER));
    expect(heading(wrapper).text()).toBe('Złożenie zamówienia');
    expect(document.activeElement).toBe(heading(wrapper).element);
    const page = wrapper.get(`[data-flow-page="${FLOW_ORDER}"]`);
    expect(page.get('[data-flow-state]').text()).toBe('Zaakceptowany przez Ciebie');
    expect(page.text()).toContain('zaakceptowano 1 godz. temu');
    expect(page.find('[data-flow-accept]').exists()).toBe(false);
    expect(page.find('[data-flow-delete]').exists()).toBe(true);
    // Shop page > module > request > route > action > service > model > table: 8 items, 7 links.
    const diagram = page.get('[data-map-diagram]');
    expect(diagram.findAll('[data-map-node]')).toHaveLength(8);
    expect(diagram.findAll('[data-map-link]')).toHaveLength(7);
    expect(diagram.findAll('[data-map-link="uncertain"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('draws a flow as a flowchart: a shape and a word per kind, Tak and Nie on the arrows, a loop-back dashed and in words', async () => {
    const wrapper = await mountAt(flowPage(FLOW_ORDER));
    const page = wrapper.get(`[data-flow-page="${FLOW_ORDER}"]`);
    // Both diagrams above the steps: the flowchart, the map items' diagram, then the story and what it leaves out.
    const sections = page.findAll('[data-flow-chart-section], [data-flow-steps], [data-flow-not-covered], [data-flow-diagram-section]');
    expect(sections.map((section) => ['data-flow-chart-section', 'data-flow-steps', 'data-flow-not-covered', 'data-flow-diagram-section'].find((name) => section.element.hasAttribute(name)))).toEqual([
      'data-flow-chart-section',
      'data-flow-diagram-section',
      'data-flow-steps',
      'data-flow-not-covered',
    ]);
    expect(page.get('[data-flow-chart-section] h3').text()).toBe('Schemat przepływu');
    expect(page.find('[data-flow-format-note]').exists()).toBe(false);

    const chart = page.get('[data-flow-chart]');
    expect(chart.get('[data-zoom-area]').classes()).toEqual(expect.arrayContaining(['overflow-auto', 'rounded-lg', 'border']));
    const svg = chart.get('[data-zoom-area] > svg');
    expect(svg.attributes('role')).toBe('group');
    expect(svg.attributes('aria-label')).toBe('Schemat przepływu, od początku u góry');
    const blocks = chart.findAll('[data-flow-block]');
    expect(blocks.map((block) => [block.attributes('data-flow-block'), block.attributes('data-kind')])).toEqual([
      ['B1', 'start'],
      ['B2', 'input'],
      ['B3', 'action'],
      ['B4', 'decision'],
      ['B5', 'action'],
      ['B6', 'end'],
    ]);
    // The kind is in the shape and in words, never in colour alone; the dashboard's tokens colour it.
    expect(blocks.map((block) => block.get('[data-flow-block-kind]').text())).toEqual(['początek', 'ekran lub dane', 'czynność', 'decyzja', 'czynność', 'koniec']);
    expect(blocks[0]!.get('rect').attributes('rx')).toBe('30');
    expect(blocks[0]!.get('rect').classes()).toEqual(expect.arrayContaining(['fill-muted', 'stroke-border']));
    expect(blocks[1]!.get('polygon').classes()).toEqual(expect.arrayContaining(['fill-card', 'stroke-border']));
    expect(blocks[2]!.get('rect').attributes('rx')).toBe('8');
    expect(blocks[3]!.get('polygon').classes()).toEqual(expect.arrayContaining(['fill-accent', 'stroke-primary', 'group-focus-visible:stroke-ring']));
    expect(blocks[3]!.get('title').text()).toBe('Czy dane zamówienia są poprawne?');
    expect(blocks[3]!.attributes('aria-label')).toBe('Krok 4, decyzja: Czy dane zamówienia są poprawne? Tak → krok 5, Nie → wraca do kroku 2.');
    expect(blocks[0]!.attributes('aria-label')).toBe('Krok 1, początek: Klient chce złożyć zamówienie. → krok 2.');
    expect(blocks[5]!.attributes('aria-label')).toBe('Krok 6, koniec: Zamówienie jest zapisane.');

    // Arrows: forward ones solid, the loop-back dashed, with an arrowhead of this chart's own.
    expect(chart.findAll('[data-flow-arrow="forward"]')).toHaveLength(5);
    const back = chart.get('[data-flow-arrow="back"]');
    expect([back.attributes('data-flow-arrow-from'), back.attributes('data-flow-arrow-to')]).toEqual(['B4', 'B2']);
    expect(back.get('path').attributes('stroke-dasharray')).toBe('6 4');
    expect(chart.get('[data-flow-arrow="forward"] path').attributes('stroke-dasharray')).toBeUndefined();
    const marker = back.get('path').attributes('marker-end')!;
    expect(chart.find(`marker[id="${/^url\(#(.+)\)$/.exec(marker)![1]}"]`).exists()).toBe(true);
    expect(back.get('path title').text()).toBe('Z kroku 4 do kroku 2');
    const labels = chart.findAll('[data-flow-arrow-label]');
    expect(labels.map((label) => label.text())).toEqual(['Tak', 'Nie: wraca do kroku 2']);
    expect(labels.map((label) => label.attributes('data-flow-arrow-label'))).toEqual(['forward', 'back']);
    expect(labels[0]!.get('rect').classes()).toContain('fill-card');
    expect(labels[0]!.get('tspan').attributes('lang')).toBe('pl');
    // Attributes only, no inline styles, no animation.
    for (const element of chart.findAll('*')) expect(element.attributes('style'), element.element.tagName).toBeUndefined();

    // The story: each step with its kind in words and where it leads in sentences.
    const items = page.findAll('[data-flow-steps] ol > li');
    expect(items.map((item) => item.attributes('data-flow-step'))).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(items.map((item) => item.attributes('id'))).toEqual(['B1', 'B2', 'B3', 'B4', 'B5', 'B6'].map((id) => `flow-step-${FLOW_ORDER}-${id}`));
    expect(items.map((item) => item.get('[data-flow-step-kind]').text())).toEqual(['początek', 'ekran lub dane', 'czynność', 'decyzja', 'czynność', 'koniec']);
    const decision = items[3]!;
    expect(decision.findAll('[data-flow-branch]').map((branch) => [branch.attributes('data-flow-branch'), branch.get('[data-flow-branch-text]').text()])).toEqual([
      ['forward', 'Jeśli tak: krok 5.'],
      ['back', 'Jeśli nie: wraca do kroku 2.'],
    ]);
    expect(decision.get('[data-flow-branch="back"] [data-flow-jump]').text()).toBe('przeskok: formularz pokazuje błędy walidacji i klient poprawia dane');
    expect(decision.get('[data-flow-branch-text] [lang]').attributes('lang')).toBe('pl');
    // A start or an end with no map items shows none; a plain arrow to the next step says nothing.
    expect(items[0]!.find('[data-flow-step-nodes]').exists()).toBe(false);
    expect(items[0]!.find('[data-flow-evidence]').exists()).toBe(false);
    for (const index of [0, 1, 2, 4, 5]) expect(items[index]!.find('[data-flow-branches]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('moves through the flowchart with one tab stop: arrows follow the arrows, Enter shows the step in the story', async () => {
    const wrapper = await mountAt(flowPage(FLOW_ORDER));
    const chart = wrapper.get('[data-flow-chart]');
    const block = (id: string) => chart.get(`[data-flow-block="${id}"]`);
    const focused = () => (document.activeElement as SVGElement | null)?.dataset['flowBlock'];
    const press = async (id: string, key: string) => {
      await block(id).trigger('keydown', { key });
      await flushPromises();
    };
    expect(chart.findAll('[data-flow-block]').filter((element) => element.attributes('tabindex') === '0').map((element) => element.attributes('data-flow-block'))).toEqual(['B1']);
    await press('B1', 'ArrowDown');
    expect(focused()).toBe('B2');
    // The tab stop moves with the focus.
    expect(block('B2').attributes('tabindex')).toBe('0');
    expect(block('B1').attributes('tabindex')).toBe('-1');
    await press('B2', 'ArrowDown');
    await press('B3', 'ArrowDown');
    expect(focused()).toBe('B4');
    await press('B4', 'ArrowUp');
    expect(focused()).toBe('B3');
    // On a decision → goes to its first answer, ← to its last; between its answers ← and → go round.
    await press('B4', 'ArrowRight');
    expect(focused()).toBe('B5');
    await press('B5', 'ArrowRight');
    expect(focused()).toBe('B2');
    await press('B2', 'ArrowRight');
    expect(focused()).toBe('B5');
    await press('B5', 'ArrowLeft');
    expect(focused()).toBe('B2');
    await press('B4', 'ArrowLeft');
    expect(focused()).toBe('B2');
    // Elsewhere → follows the arrow and ← goes back along it.
    await press('B3', 'ArrowRight');
    expect(focused()).toBe('B4');
    await press('B3', 'ArrowLeft');
    expect(focused()).toBe('B2');
    await press('B5', 'End');
    expect(focused()).toBe('B6');
    await press('B6', 'ArrowDown');
    expect(focused()).toBe('B6');
    await press('B6', 'Home');
    expect(focused()).toBe('B1');

    // Enter on a block moves the focus to its step in the story.
    await press('B4', 'Enter');
    expect(document.activeElement?.id).toBe(`flow-step-${FLOW_ORDER}-B4`);
    expect(document.activeElement?.getAttribute('data-flow-step')).toBe('4');
    await block('B6').trigger('click');
    expect(document.activeElement?.id).toBe(`flow-step-${FLOW_ORDER}-B6`);
    wrapper.unmount();
  });

  it('shows a note instead of the flowchart when a flow is over the limits, and keeps the story', async () => {
    const many = Array.from({ length: 21 }, (_, index) => ({ id: `B${index + 1}`, kind: 'action' as const, text: `Krok ${index + 1}`, actor: 0, nodeIds: [], evidence: [] }));
    flows = flows.map((flow) => (flow.id === FLOW_CART ? { ...flow, blocks: many, arrows: many.slice(1).map((block, index) => ({ from: `B${index + 1}`, to: block.id })) } : flow));
    const wrapper = await mountAt(flowPage(FLOW_CART));
    expect(wrapper.find('[data-flow-chart]').exists()).toBe(false);
    expect(wrapper.get('[data-flow-chart-too-big]').text()).toBe('Ten przepływ ma bloki: 21 i strzałki: 20, a schemat rysuje najwyżej 20 bloków i 30 strzałek. Kroki poniżej opisują go w całości.');
    expect(wrapper.findAll('[data-flow-steps] ol > li')).toHaveLength(21);
    wrapper.unmount();

    // Too many arrows alone is too big as well.
    const loops = Array.from({ length: 31 }, () => ({ from: 'B2', to: 'B1' }));
    flows = sampleFlows().map((flow) => (flow.id === FLOW_CART ? { ...flow, arrows: [...flow.arrows, ...loops] } : flow));
    const again = await mountAt(flowPage(FLOW_CART));
    expect(again.get('[data-flow-chart-too-big]').text()).toContain('strzałki: 32');
    again.unmount();
  });

  it('accepts a flow with one click, sending the content hash shown, and asks for the flow id in typed mode', async () => {
    const wrapper = await mountAt(flowPage(FLOW_ADMIN));
    await click(wrapper, '[data-flow-accept]');
    const dialog = body().get('[role="alertdialog"]');
    expect(dialog.get('h2').text()).toBe('Zaakceptować przepływ FLW-3?');
    expect(dialog.text()).toContain('nie to, czy opis jest prawdziwy');
    expect(dialog.get('[data-confirm-flow-title]').text()).toBe('Podgląd zamówienia i faktura');
    expect(dialog.find('#confirm-typed').exists()).toBe(false);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    const accept = calls.filter((call) => call.url === `/api/v1/flows/${FLOW_ADMIN}/accept`);
    expect(accept.map((call) => [call.method, call.body, call.csrf])).toEqual([['POST', { contentHash: `sha256:${'3'.repeat(64)}`, confirmFlowId: FLOW_ADMIN }, CSRF]]);
    expect(state.notice).toBe('Zaakceptowano przepływ FLW-3.');
    expect(body().find('[role="alertdialog"]').exists()).toBe(false);
    // The page and the list show the decision.
    expect(wrapper.get(`[data-flow-page="${FLOW_ADMIN}"] [data-flow-state]`).text()).toBe('Zaakceptowany przez Ciebie');
    expect(wrapper.find('[data-flow-accept]').exists()).toBe(false);
    expect(flowCalls().filter((call) => call.url === '/api/v1/flows?workspace=Pobudka')).toHaveLength(2);
    wrapper.unmount();

    // Typed mode: Accept stays disabled until the flow id is typed.
    confirmation = 'typed';
    calls = [];
    const typed = await mountAt(flowPage(FLOW_CART));
    await click(typed, '[data-flow-accept]');
    const form = body().get('form.dialog');
    expect(form.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    await form.get('#confirm-typed').setValue('FLW-9');
    expect(form.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    await form.get('#confirm-typed').setValue(FLOW_CART);
    expect(form.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
    await form.trigger('submit');
    await flushPromises();
    expect(calls.filter((call) => call.url === `/api/v1/flows/${FLOW_CART}/accept`).map((call) => call.body)).toEqual([{ contentHash: `sha256:${'2'.repeat(64)}`, confirmFlowId: FLOW_CART }]);
    typed.unmount();
  });

  it('shows Core’s refusal when the flow changed since it was shown, and reads it again', async () => {
    const wrapper = await mountAt(flowPage(FLOW_ADMIN));
    // Core has other content now than the page shows.
    flows = flows.map((flow) => (flow.id === FLOW_ADMIN ? { ...flow, contentHash: `sha256:${'4'.repeat(64)}`, title: 'Podgląd zamówienia (nowy)' } : flow));
    await click(wrapper, '[data-flow-accept]');
    await body().get('form.dialog').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-flow-action-error]').text()).toContain('The flow changed since you saw it.');
    expect(heading(wrapper).text()).toBe('Podgląd zamówienia (nowy)');
    expect(state.notice).toBeNull();
    wrapper.unmount();
  });

  it('deletes a flow through the dialog and returns to the list without it', async () => {
    const wrapper = await mountAt(flowPage(FLOW_CART));
    await click(wrapper, '[data-flow-delete]');
    const dialog = body().get('[role="alertdialog"]');
    expect(dialog.get('h2').text()).toBe('Usunąć przepływ FLW-2?');
    expect(dialog.text()).toContain('Kod i mapa się nie zmienią.');
    expect(dialog.get('button[type="submit"]').text()).toBe('Usuń przepływ');
    // Cancel changes nothing.
    await dialog.findAll('button').find((button) => button.text() === 'Cancel')!.trigger('click');
    await flushPromises();
    expect(calls.filter((call) => call.url.endsWith('/delete'))).toHaveLength(0);

    await click(wrapper, '[data-flow-delete]');
    await body().get('form.dialog').trigger('submit');
    await flushPromises();
    expect(calls.filter((call) => call.url === `/api/v1/flows/${FLOW_CART}/delete`).map((call) => [call.method, call.body, call.csrf])).toEqual([['POST', { confirmFlowId: FLOW_CART }, CSRF]]);
    expect(state.notice).toBe('Usunięto przepływ FLW-2.');
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'flows' } });
    expect(wrapper.findAll('[data-flow-list] [data-flow]').map((entry) => entry.attributes('data-flow'))).toEqual([FLOW_ORDER, FLOW_ADMIN]);
    expect(wrapper.get('[data-map-open-flows]').text()).toBe('Przepływy: 2');
    wrapper.unmount();
  });

  it('lists the flows through an item on its page', async () => {
    const wrapper = await mountAt(workspaceMap({ level: 'node', node: ORDER }));
    const section = wrapper.get('[data-map-node-flows]');
    expect(section.get('h3').text()).toBe('Przepływy przez ten element');
    expect(section.findAll('[data-node-flow]').map((item) => item.attributes('data-node-flow'))).toEqual([FLOW_ORDER, FLOW_ADMIN]);
    expect(section.get(`[data-node-flow="${FLOW_ORDER}"] a`).attributes('href')).toBe(flowPage(FLOW_ORDER));
    expect(section.get(`[data-node-flow="${FLOW_ADMIN}"]`).text()).toContain('szkic: relacja Claude’a');

    await go(workspaceMap({ level: 'node', node: CART }));
    expect(wrapper.get('[data-map-node-flows]').findAll('[data-node-flow]').map((item) => item.attributes('data-node-flow'))).toEqual([FLOW_CART]);
    expect(wrapper.get(`[data-node-flow="${FLOW_CART}"] [data-flow-freshness]`).text()).toBe('zmienił się cytowany kod');
    await go(workspaceMap({ level: 'node', node: 'model:api:App\\Models\\Setting' }));
    expect(wrapper.get('[data-map-node-flows]').text()).toContain('Żaden opisany przepływ nie przechodzi przez ten element.');
    wrapper.unmount();
  });

  it('says what describes flows when there are none: the command to copy, nothing that starts Claude', async () => {
    flows = [];
    const wrapper = await mountAt(workspaceMap());
    expect(wrapper.get('[data-map-open-flows]').text()).toBe('Przepływy: 0');
    const card = wrapper.get('[data-map-flows-card] [data-flows-empty]');
    expect(card.text()).toContain('Nie ma jeszcze opisanych przepływów.');
    expect(card.get('[data-flows-command]').text()).toBe('/jerry:flows');
    expect(card.text()).toContain('pyta Cię, które opisać');
    expect(card.findAll('button').map((button) => button.text())).toEqual(['Kopiuj']);

    // The browser refuses the clipboard: the command is shown to copy by hand.
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
    await card.get('[data-flows-copy]').trigger('click');
    await flushPromises();
    expect(card.get('[data-flows-copy-status]').text()).toBe('Skopiuj ręcznie: /jerry:flows');
    expect(card.get('[data-flows-copy-status]').attributes('role')).toBe('status');
    const written: string[] = [];
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: (text: string) => Promise.resolve(void written.push(text)) } });
    await card.get('[data-flows-copy]').trigger('click');
    await flushPromises();
    expect(written).toEqual(['/jerry:flows']);
    expect(card.get('[data-flows-copy]').text()).toBe('Skopiowano');

    await go(workspaceMap({ level: 'flows' }));
    expect(wrapper.get('[data-map-level="flows"] [data-flows-command]').text()).toBe('/jerry:flows');
    // Copying and looking never asked Core to do anything.
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
    wrapper.unmount();
  });

  it('works on with an older Core that serves no flows', async () => {
    flowsServed = false;
    const wrapper = await mountAt(workspaceMap());
    expect(wrapper.find('[data-map-header]').exists()).toBe(true);
    expect(wrapper.find('[data-map-open-flows]').exists()).toBe(false);
    expect(wrapper.find('[data-map-flows-card]').exists()).toBe(false);
    expect(state.notice).toBeNull();
    await go(workspaceMap({ level: 'node', node: ORDER }));
    expect(wrapper.find('[data-map-node-flows]').exists()).toBe(false);
    await go(workspaceMap({ level: 'flows' }));
    expect(wrapper.get('[data-flows-not-served]').text()).toContain('nie udostępnia jeszcze przepływów');
    await go(flowPage(FLOW_ORDER));
    expect(wrapper.get('[data-flow-missing]').text()).toContain('nie udostępnia jeszcze przepływów');
    wrapper.unmount();
  });

  it('says when a flow does not exist', async () => {
    const wrapper = await mountAt(flowPage('FLW-99'));
    expect(heading(wrapper).text()).toBe('Przepływy');
    expect(wrapper.get('[data-flow-missing]').text()).toBe('Tego przepływu nie ma (już).');
    expect(wrapper.find('[data-flow-accept]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('reads a flow within the map’s scope only: a flow id from another scope is not found', async () => {
    flows = [{ ...flows[0]!, id: 'FLW-40', scope: { kind: 'repository', repo: API } }, ...flows];
    const wrapper = await mountAt(flowPage('FLW-40'));
    expect(calls.filter((call) => call.url.startsWith('/api/v1/flows/')).map((call) => call.url)).toEqual(['/api/v1/flows/FLW-40?workspace=Pobudka']);
    expect(wrapper.get('[data-flow-missing]').text()).toBe('Tego przepływu nie ma (już).');
    expect(wrapper.find('[data-flow-steps]').exists()).toBe(false);
    expect(wrapper.find('[data-flow-accept]').exists()).toBe(false);

    // In its own repository's map it opens.
    await go(mapHref({ kind: 'repo', root: API }, { level: 'flow', flow: 'FLW-40' }));
    await flushPromises();
    expect(calls.some((call) => call.url === `/api/v1/flows/FLW-40?repo=${encodeURIComponent(API)}`)).toBe(true);
    expect(heading(wrapper).text()).toBe('Złożenie zamówienia');
    wrapper.unmount();
  });

  it('reads the author from Core’s list, and shows none when Core leaves it out', async () => {
    const wrapper = await mountAt(workspaceMap({ level: 'flows' }));
    expect(wrapper.findAll('[data-flow-list] [data-flow-author]')).toHaveLength(3);
    wrapper.unmount();
    const list = readFlowList({ flows: [{ id: 'FLW-1', title: 'T', author: { role: 'jerry-flow-analyst', independent: true } }, { id: 'FLW-2', title: 'U' }] });
    expect(list.flows.map((flow) => flow.independent)).toEqual([true, null]);
  });

  it('moves with the keyboard: Escape goes from a flow to the flows to the parts, the heading takes the focus', async () => {
    const wrapper = await mountAt(flowPage(FLOW_ADMIN));
    await heading(wrapper).trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'flows' } });
    expect(heading(wrapper).text()).toBe('Przepływy');
    expect(document.activeElement).toBe(heading(wrapper).element);
    await heading(wrapper).trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'contexts' } });
    expect(document.activeElement).toBe(heading(wrapper).element);

    // Enter on an item of the flow's diagram opens it.
    await go(flowPage(FLOW_ORDER));
    await wrapper.get(`[data-map-diagram] [data-map-node="${sel(ORDER_SERVICE)}"]`).trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'node', node: ORDER_SERVICE } });
    // Searching from a flow's page searches the whole map.
    await go(flowPage(FLOW_ORDER));
    await wrapper.get('#map-search').setValue('order');
    await flushPromises();
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'contexts', search: 'order' } });
    wrapper.unmount();
  });

  it('follows the user’s language: English labels, the flow’s own text as written', async () => {
    language = 'en';
    const wrapper = await mountAt(flowPage(FLOW_ADMIN));
    const page = wrapper.get(`[data-flow-page="${FLOW_ADMIN}"]`);
    expect(page.get('[data-flow-state]').text()).toBe('Claude’s account');
    expect(heading(wrapper).text()).toBe('Podgląd zamówienia i faktura');
    expect(heading(wrapper).attributes('lang')).toBe('pl');
    expect(page.get('[data-flow-step="2"] [data-flow-jump]').text()).toBe('jump: fakturę tworzy zadanie w tle uruchamiane przez harmonogram');
    expect(page.get('[data-flow-step="3"] [data-flow-node-missing]').text()).toContain('this item is gone from the map');
    expect(page.get('[data-flow-step="1"] [data-flow-evidence] button').text()).toBe('show evidence (1)');
    expect(page.get('[data-flow-not-covered] h3').text()).toBe('What this description does not cover');
    expect(page.get('[data-flow-actor="external"]').text()).toBe('external service: Fakturownia');
    expect(page.get('[data-flow-author]').text()).toBe('main session, not independent');
    expect(page.get('[data-flow-accept]').text()).toBe('Accept');
    expect(wrapper.get('[data-map-open-flows]').text()).toBe('Flows: 3');
    expect(page.get('[data-flow-format-note]').text()).toBe('Written as a list of steps before flowcharts: drawn as a straight chain, without branches.');
    expect(page.get('[data-flow-step="2"] [data-flow-branch-text]').text()).toBe('Next: step 3.');

    // The flowchart's words follow the user's language; the flow's own labels stay as written.
    await go(flowPage(FLOW_ORDER));
    const order = wrapper.get(`[data-flow-page="${FLOW_ORDER}"]`);
    expect(order.get('[data-flow-chart-section] h3').text()).toBe('Flowchart');
    expect(order.get('[data-flow-chart] [data-zoom-area] > svg').attributes('aria-label')).toBe('Flowchart of the flow, from the start at the top');
    expect(order.get('[data-flow-block="B4"]').attributes('aria-label')).toBe('Step 4, decision: Czy dane zamówienia są poprawne? Tak → step 5, Nie → back to step 2.');
    expect(order.findAll('[data-flow-arrow-label]').map((label) => label.text())).toEqual(['Tak', 'Nie: back to step 2']);
    expect(order.findAll('[data-flow-step="4"] [data-flow-branch-text]').map((branch) => branch.text())).toEqual(['If tak: step 5.', 'If nie: back to step 2.']);
    expect(order.findAll('[data-flow-block-kind]').map((kind) => kind.text())).toEqual(['start', 'screen or input', 'action', 'decision', 'action', 'end']);
    await go(workspaceMap({ level: 'flows' }));
    expect(wrapper.get(`[data-flow="${FLOW_CART}"] [data-flow-state]`).text()).toBe('draft: Claude’s account');
    expect(wrapper.get(`[data-flow="${FLOW_ORDER}"] [data-flow-state]`).text()).toBe('accepted by you');
    wrapper.unmount();
  });

  it('reads Core’s flow answers defensively and never puts a bad id in an address', () => {
    expect(readFlowList(null)).toEqual({ flows: [], mapStale: false });
    const list = readFlowList({
      mapStale: 'yes',
      flows: [
        { id: 'FLW-7', title: '  ', actors: [{ kind: 'alien', name: 'X' }, 'junk'], freshness: 'great', steps: 4, nodeIds: ['a', 5] },
        { id: 'javascript:alert(1)', title: 'Bad' },
        'junk',
      ],
    });
    expect(list.mapStale).toBe(false);
    expect(list.flows).toEqual([
      { independent: null, id: 'FLW-7', title: 'FLW-7', language: 'en', actors: [{ kind: 'system', name: 'X' }, { kind: 'system' }], accepted: null, freshness: 'stale', staleReasons: [], createdAt: '', steps: 4, nodeIds: ['a'] },
    ]);

    expect(readFlowRecord({ id: 'nope' })).toBeNull();
    // An older Core sends the steps of a list: read as a chain of action blocks, a jump becomes the arrow's reason.
    const record = readFlowRecord({
      id: 'FLW-8',
      title: 'T',
      contentHash: 'md5:x',
      steps: [{ text: 'Step', actor: -1, nodeIds: ['n'], evidence: [{ path: 'a.php', line: 3 }, { line: 1 }], jump: { reason: '' } }, { text: '', jump: { reason: ' cron ' } }, 'junk'],
      author: { independent: 'yes' },
    });
    expect(record).not.toBeNull();
    expect(record!.contentHash).toBe('');
    expect(record!.format).toBe(1);
    expect(record!.blocks).toEqual([
      { id: 'B1', kind: 'action', text: 'Step', actor: 0, nodeIds: ['n'], evidence: [{ repoRoot: '', path: 'a.php', line: 3 }] },
      { id: 'B2', kind: 'action', text: '', actor: 0, nodeIds: [], evidence: [] },
    ]);
    expect(record!.arrows).toEqual([{ from: 'B1', to: 'B2', reason: 'cron' }]);
    expect(record!.author.independent).toBe(false);
    expect(record!.scope).toEqual({ kind: 'repository', repo: '' });

    // A flowchart: an unknown kind is an action, no block is dropped or renumbered, arrows to missing blocks are left out.
    const chart = readFlowRecord({
      id: 'FLW-9',
      format: 2,
      blocks: [
        { id: 'B1', kind: 'start', text: 'Start', actor: 0, nodeIds: [], evidence: [] },
        { id: 'B3', kind: 'loop', text: '', actor: 1, nodeIds: ['n', 4], evidence: 'x' },
        { id: 'B3', kind: 'end', text: 'Duplicate' },
        { id: 'nope', kind: 'end', text: 'Koniec' },
        'junk',
      ],
      arrows: [{ from: 'B1', to: 'B3', label: ' Tak ', reason: '' }, { from: 'B3', to: 'B9' }, { from: 'B3', to: 'B4' }, { from: 'B3' }, null],
    });
    expect(chart!.format).toBe(2);
    expect(chart!.blocks.map((block) => [block.id, block.kind, block.text])).toEqual([
      ['B1', 'start', 'Start'],
      ['B3', 'action', ''],
      ['B4', 'end', 'Koniec'],
    ]);
    expect(chart!.blocks[1]!.nodeIds).toEqual(['n']);
    expect(chart!.arrows).toEqual([
      { from: 'B1', to: 'B3', label: 'Tak' },
      { from: 'B3', to: 'B4' },
    ]);
    expect(flowNodeIds(chart!)).toEqual(['n']);
    // No blocks and no steps at all: an empty flowchart, not an error.
    expect(readFlowRecord({ id: 'FLW-10' })).toMatchObject({ blocks: [], arrows: [], format: 2 });

    // A list entry counts blocks; a very old answer sent the steps themselves; arrows and format when Core sends them.
    const counts = readFlowList({ flows: [{ id: 'FLW-1', steps: [{}, {}] }, { id: 'FLW-2', steps: 6, arrows: 7, format: 2 }, { id: 'FLW-3', steps: 'x', arrows: 'y', format: 3 }] }).flows;
    expect(counts.map((flow) => [flow.steps, flow.arrows, flow.format])).toEqual([
      [2, undefined, undefined],
      [6, 7, 2],
      [0, undefined, undefined],
    ]);

    // A record accepted with other content than it has now is not accepted; a list entry carries no hash.
    expect(isAccepted({ accepted: { at: NOW, contentHash: 'sha256:a', channel: 'dashboard' }, contentHash: 'sha256:b' })).toBe(false);
    expect(isAccepted({ accepted: { at: NOW, contentHash: 'sha256:a', channel: 'dashboard' } })).toBe(true);
    expect(isAccepted({ accepted: null })).toBe(false);
  });

  it('builds a flow’s diagram from the items the map still has and the map’s links between them', () => {
    const model = buildModel(sampleMap());
    const admin = sampleFlows().find((flow) => flow.id === FLOW_ADMIN)!;
    const ids = flowNodeIds(admin);
    expect(ids).toContain(GONE_NODE);
    const graph = flowGraph(model, ids);
    expect(graph.nodes.map((node) => node.id)).not.toContain(GONE_NODE);
    expect(graph.nodes[0]!.id).toBe(ADMIN_PAGE);
    expect(graph.edges.map((edge) => edge.kind)).toEqual(['imports', 'calls-api', 'handled-by', 'uses']);
    // A link to itself (Cart's relation) is left out; nothing for an empty flow.
    expect(flowGraph(model, [CART]).edges).toEqual([]);
    expect(flowGraph(model, [])).toEqual({ nodes: [], edges: [] });
    expect(flowGraph(model, [SHOP_PAGE, CUSTOMER_ROUTE]).edges).toEqual([]);
  });
});
