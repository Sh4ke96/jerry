// @vitest-environment happy-dom
import type { MapResponse, ProjectSummary, Workspace } from '@jerry/contracts';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { buildModel, MAP_POLL_MS, pathsThrough, readMapResponse } from '../src/components/map/data';
import { hrefOf, mapHref, parseRoute, route, type MapView } from '../src/router';
import type { WorkflowSettings } from '../src/settings';
import { startDashboard, state } from '../src/state';
import { upFrom } from '../src/views/ProjectMap';
import { ADMIN, ADMIN_PAGE, ADMIN_ROUTE, ADMIN_SHOW, API, CART, CART_PAGE, CUSTOMER_ROUTE, mapResponse, ORDER, ORDER_SERVICE, sampleMap, SHOP, SHOP_PAGE, summaryResponse, UNLINKED_ENDPOINT, UNLINKED_REQUEST } from './map-fixture';
import { pickOption } from './select-helper';

const CSRF = 'c'.repeat(64);
const NOW = new Date().toISOString();
const WORKSPACE = { kind: 'workspace', name: 'Pobudka' } as const;

type Call = { url: string; method: string; body: Record<string, unknown> | null; csrf: string | undefined };

const project = (repoRoot: string): ProjectSummary => ({ repoRoot, addedAt: NOW, addedBy: 'dashboard', note: null, reviewMode: null, effectiveReviewMode: 'optional', tasks: 0, openTasks: 0, lastActivityAt: null, exists: true });
const workspace: Workspace = { id: 1, name: 'Pobudka', createdAt: NOW, repos: [API, SHOP, ADMIN].map((repoRoot) => ({ repoRoot, project: true, present: true, openTasks: 0, waiting: 0, openTaskIds: [], waitingTaskIds: [] })) };

describe('Project map', () => {
  let calls: Call[];
  /** What GET answers for the map, in order; the last one repeats. */
  let answers: Array<MapResponse | { status: number; error: string }>;
  let scanAnswer: MapResponse;
  let language: 'pl' | 'en';

  beforeEach(() => {
    calls = [];
    answers = [mapResponse()];
    scanAnswer = mapResponse({ scanning: true });
    language = 'pl';
    Object.assign(state, { phase: 'loading', error: null, notice: null, status: null, tasks: [], events: [], projects: [], repositories: [], graph: { nodes: [], edges: [] }, settings: null, refreshedAt: null });
    window.location.hash = '';
    route.value = { section: 'overview' };
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body === undefined ? null : (JSON.parse(String(init.body)) as Record<string, unknown>);
      calls.push({ url, method, body, csrf: (init?.headers as Record<string, string> | undefined)?.['x-jerry-csrf'] });
      const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
      if (url === '/api/v1/ui/session') return json({ csrfToken: CSRF, expiresAt: NOW });
      if (url === '/api/v1/status') return json({ status: 'ok', version: '0.1.0', pid: 1, startedAt: NOW, jerryHome: 'C:/J', taskCount: 0, sessionCount: 0, database: { file: 'db', migration: '0032' } });
      if (url === '/api/v1/tasks' || url.startsWith('/api/v1/events') || url === '/api/v1/artifacts' || url === '/api/v1/repositories') return json([]);
      if (url === '/api/v1/workspace/graph') return json({ nodes: [], edges: [] });
      if (url === '/api/v1/projects') return json([project(API), project(SHOP), project(ADMIN)]);
      if (url === '/api/v1/settings') return json({ reviewMode: 'optional', qaLanguage: language, usageShowBar: false, decisionConfirmation: 'click' } satisfies WorkflowSettings);
      if (url === '/api/v1/workspaces/1') return json(workspace);
      if (url === '/api/v1/map/scan' && method === 'POST') return json(scanAnswer);
      if ((url.startsWith('/api/v1/map?repo=') || url.startsWith('/api/v1/workspaces/Pobudka/map')) && method === 'GET') {
        // The cards ask for the summary alone, as Core answers it: empty lists, counts in the summary.
        if (url.includes('summary=1')) return json(summaryResponse());
        const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
        return 'status' in answer ? json({ error: answer.error }, answer.status) : json(answer);
      }
      return json({ error: `unexpected ${method} ${url}` }, 404);
    });
  });
  /** Every app a test mounted: a failed test must not leave one listening to the address. */
  const mounted: Array<{ unmount: () => void }> = [];
  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount();
    vi.useRealTimers();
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
  const mapGets = () => calls.filter((call) => call.method === 'GET' && (call.url.startsWith('/api/v1/map') || call.url.startsWith('/api/v1/workspaces/Pobudka/map')));
  const heading = (wrapper: Wrapper) => wrapper.get('[data-map-heading]');
  const workspaceMap = (view?: MapView) => mapHref(WORKSPACE, view);
  const sel = (id: string) => id.replaceAll('\\', '\\\\');

  it('keeps the place in the map in the address, apart from the projects route', () => {
    const view: MapView = { level: 'node', group: 'ctx:admin', node: ORDER, search: 'order', context: 'admin', table: true };
    const href = mapHref({ kind: 'repo', root: 'D:\\Work\\pobudka-api' }, view);
    expect(href.startsWith('#/map/repo/D%3A%5CWork%5Cpobudka-api?')).toBe(true);
    expect(parseRoute(href)).toEqual({ section: 'map', scope: { kind: 'repo', root: 'D:\\Work\\pobudka-api' }, view });
    expect(parseRoute(workspaceMap())).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'contexts' } });
    expect(hrefOf({ section: 'map', scope: WORKSPACE, view: { level: 'contexts' } })).toBe('#/map/workspace/Pobudka');
    // A level without what it needs falls back; nonsense is no map.
    expect(parseRoute('#/map/workspace/Pobudka?level=node')).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'contexts' } });
    expect(parseRoute('#/map/workspace/Pobudka?level=paths&group=ctx%3Aadmin')).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'group', group: 'ctx:admin' } });
    expect(parseRoute('#/map/workspace/Pobudka?level=bogus')).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'contexts' } });
    expect(parseRoute('#/map/elsewhere/x')).toBeNull();
    expect(parseRoute('#/map')).toEqual({ section: 'projects' });
    // The projects route still reads its whole rest as the root.
    expect(parseRoute('#/projects/D%3A%5CWork%5Cshop')).toEqual({ section: 'projects', repoRoot: 'D:\\Work\\shop' });
    expect(upFrom({ level: 'paths', group: 'ctx:admin', node: ORDER })).toEqual({ level: 'node', group: 'ctx:admin', node: ORDER });
    expect(upFrom({ level: 'node', node: ORDER, search: 'or' })).toEqual({ level: 'contexts', search: 'or' });
    expect(upFrom({ level: 'contexts' })).toBeNull();
  });

  it('shows the parts of the system with counts, and the header with scan age and loose ends', async () => {
    const wrapper = await mountAt(workspaceMap());
    expect(mapGets().map((call) => call.url)).toEqual(['/api/v1/workspaces/Pobudka/map']);
    const header = wrapper.get('[data-map-header]');
    expect(header.text()).toContain('Mapa projektu: Pobudka');
    expect(header.get('[data-map-scanned]').text()).toBe('przeskanowano 3 min temu');
    expect(header.get('[data-map-count-kind="model"]').text()).toContain('5');
    expect(header.get('[data-map-count-kind="model"]').text()).toContain('modele danych');
    expect(header.get('[data-map-open-unresolved]').text()).toBe('Nierozpoznane: 2');
    expect(header.get('[data-map-open-unlinked]').text()).toBe('Wywołania bez adresu: 2');
    expect(header.find('[data-map-state]').exists()).toBe(false);
    expect(wrapper.get('header h1').text()).toBe('Pobudka · Mapa projektu');

    const groups = wrapper.findAll('[data-map-group]').map((card) => card.attributes('data-map-group'));
    expect(groups).toEqual(['ctx:admin', 'ctx:seller', 'ctx:customer', 'ctx:public', 'ctx:auth', `repo:${ADMIN}`, `repo:${SHOP}`, 'shared', 'none']);
    const customer = wrapper.get('[data-map-group="ctx:customer"]');
    expect(customer.text()).toContain('Klient sklepu');
    expect(customer.text()).toContain('/customer');
    expect(customer.get('[data-map-routes]').text()).toBe('adresy API: 2');
    // Order, OrderItem and Cart are reached from the customer part.
    expect(customer.get('[data-map-models]').text()).toBe('modele danych, do których dociera: 3');
    expect(customer.get('[data-context="customer"]').text()).toBe('Klient sklepu');
    expect(wrapper.get('[data-map-group="shared"]').text()).toContain('Wspólne');
    expect(wrapper.get(`[data-map-group="${sel(`repo:${SHOP}`)}"]`).text()).toContain('Front-end: pobudka-shop');
    // The legend names every kind and certainty in words.
    expect(wrapper.findAll('[data-legend-kind]')).toHaveLength(10);
    expect(wrapper.get('[data-legend-certainty="uncertain"]').text()).toContain('niepewne');
    wrapper.unmount();
  });

  it('opens a part, an item and the paths through it; Back returns level by level and focus follows', async () => {
    const wrapper = await mountAt(workspaceMap());
    await click(wrapper, '[data-map-group="ctx:admin"]');
    expect(window.location.hash).toBe(workspaceMap({ level: 'group', group: 'ctx:admin' }));
    expect(heading(wrapper).text()).toBe('Admin');
    expect(document.activeElement).toBe(heading(wrapper).element);
    const sections = wrapper.findAll('[data-map-section]').map((section) => section.attributes('data-map-section'));
    expect(sections).toEqual(['route:/admin/orders', 'controller', 'class:service', 'model', 'table']);
    expect(wrapper.get('[data-map-section="class:service"]').text()).toContain('serwisy');
    expect(wrapper.get('[data-map-count]').text()).toBe('wyniki: 5');
    expect(wrapper.get('[data-map-breadcrumb]').text()).toContain('Części systemu');

    await click(wrapper, `[data-map-section="model"] [data-node-link="${sel(ORDER)}"]`);
    expect(parseRoute(window.location.hash)).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'node', group: 'ctx:admin', node: ORDER } });
    expect(heading(wrapper).text()).toBe('Order');
    expect(document.activeElement).toBe(heading(wrapper).element);

    await click(wrapper, '[data-map-show-paths]');
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'paths', node: ORDER } });
    expect(heading(wrapper).text()).toBe('Wszystkie ścieżki przez Order');

    // The browser's Back: the address changes and the view follows.
    await go(workspaceMap({ level: 'node', group: 'ctx:admin', node: ORDER }));
    expect(heading(wrapper).text()).toBe('Order');
    await go(workspaceMap({ level: 'group', group: 'ctx:admin' }));
    expect(heading(wrapper).text()).toBe('Admin');
    await go(workspaceMap());
    expect(heading(wrapper).text()).toBe('Części systemu');
    // Moving between levels does not load the map again.
    expect(mapGets()).toHaveLength(1);
    wrapper.unmount();
  });

  it('shows an item from a shared link: kind in words, parts, file and line, certainty and links in words', async () => {
    const wrapper = await mountAt(workspaceMap({ level: 'node', node: ORDER }));
    const page = wrapper.get(`[data-map-node-page="${sel(ORDER)}"]`);
    expect(page.get('[data-map-heading]').text()).toBe('Order');
    expect(page.get('[data-kind="model"]').text()).toBe('model danych');
    expect(page.findAll('[data-context]').map((badge) => badge.text())).toEqual(['Admin', 'Klient sklepu']);
    expect(page.get('[data-map-where]').text()).toBe('app/Models/Order.php:9');
    expect(page.get('[data-map-attr="table"]').text()).toBe('orders');
    const relations = page.findAll('[data-map-relation]').map((group) => [group.attributes('data-map-relation'), group.text()] as const);
    expect(relations.map(([key]) => key)).toEqual(['out:relation', 'out:stored-in', 'in:uses']);
    expect(relations[0]![1]).toContain('relacje');
    expect(relations[0]![1]).toContain('hasMany items');
    expect(relations[0]![1]).toContain('OrderItem');
    expect(relations[1]![1]).toContain('zapisywany w tabeli');
    expect(relations[1]![1]).toContain('wywnioskowane');
    expect(relations[2]![1]).toContain('używany przez');
    expect(relations[2]![1]).toContain('OrderService');
    expect(relations[2]![1]).toContain('app/Services/OrderService.php:20');

    // A route shows its method, address and middleware names.
    await go(workspaceMap({ level: 'node', node: ADMIN_ROUTE }));
    expect(wrapper.get('[data-map-attr="method"]').text()).toBe('GET');
    expect(wrapper.get('[data-map-attr="middleware"]').text()).toBe('auth:sanctum, role:admin');
    // An item the map does not have says so.
    await go(workspaceMap({ level: 'node', node: 'model:api:Nope' }));
    expect(wrapper.text()).toContain('Tego elementu nie ma (już) na mapie.');
    wrapper.unmount();
  });

  it('follows the real cart path, and lists a relation to itself once without looping', async () => {
    const model = buildModel(sampleMap());
    const cart = pathsThrough(model, CART);
    expect(cart.capped).toBe(false);
    expect(cart.paths.map((path) => path.nodes.map((node) => `${node.kind} ${node.name}`))).toEqual([
      ['page /koszyk', 'module cart/CartItems', 'request carts.setItem', 'route POST /carts/items', 'action Carts\\Controller@setItem', 'model Cart', 'table carts'],
    ]);
    expect(cart.paths[0]!.edges.map((edge) => edge.kind)).toEqual(['imports', 'calls', 'calls-api', 'handled-by', 'uses', 'stored-in']);
    expect(pathsThrough(model, CART_PAGE).paths).toHaveLength(1);
    // An endpoint entry no request uses reaches its route on its own.
    expect(pathsThrough(model, 'endpoint:shop:RECIPES_LIST').paths.map((path) => path.nodes.map((node) => node.kind))).toEqual([['endpoint', 'route']]);

    const wrapper = await mountAt(workspaceMap({ level: 'node', node: CART }));
    const relations = wrapper.findAll('[data-map-relation]').map((group) => group.attributes('data-map-relation'));
    expect(relations).toEqual(['out:relation', 'out:stored-in', 'in:uses']);
    const self = wrapper.get('[data-map-relation="out:relation"]');
    expect(self.findAll('li')).toHaveLength(1);
    expect(self.text()).toContain('belongsTo mergedInto');
    expect(self.get('[data-map-self]').text()).toBe('do samego siebie');
    await click(wrapper, '[data-map-show-paths]');
    expect(wrapper.findAll('[data-map-chain]')).toHaveLength(1);
    expect(wrapper.findAll('[data-map-diagram] [data-map-node]')).toHaveLength(7);
    wrapper.unmount();
  });

  it('shows every path through Order as chains from the shop and admin pages to the table, and as a diagram', async () => {
    const model = buildModel(sampleMap());
    const found = pathsThrough(model, ORDER);
    expect(found.paths.map((path) => path.nodes.map((node) => node.kind))).toEqual([
      ['page', 'request', 'route', 'action', 'model', 'table'],
      ['page', 'module', 'request', 'route', 'action', 'class', 'model', 'table'],
    ]);
    expect(found.paths.map((path) => path.nodes[0]!.id)).toEqual([ADMIN_PAGE, SHOP_PAGE]);
    // A controller's paths are its actions' paths; a table is reached only from above.
    expect(pathsThrough(model, 'controller:api:App\\Http\\Modules\\AdminApi\\Orders\\Controller').paths).toHaveLength(1);
    expect(pathsThrough(model, 'table:api:orders').paths).toHaveLength(2);
    expect(pathsThrough(model, 'model:api:App\\Models\\Setting').paths).toHaveLength(0);

    const wrapper = await mountAt(workspaceMap({ level: 'paths', node: ORDER }));
    expect(wrapper.get('[data-map-count]').text()).toBe('ścieżki: 2');
    const chains = wrapper.findAll('[data-map-chain]');
    expect(chains).toHaveLength(2);
    expect(chains[1]!.findAll('[data-map-step]').map((step) => step.attributes('data-map-step'))).toEqual(['page', 'module', 'request', 'route', 'action', 'class', 'model', 'table']);
    // Every step is a link to its page, with file and line in text and as its title.
    const step = chains[1]!.get(`[data-node-link="${sel(ORDER_SERVICE)}"]`);
    expect(step.attributes('title')).toBe('app/Services/OrderService.php:11');
    expect(chains[1]!.text()).toContain('app/Services/OrderService.php:11');
    // The uncertain link is marked in words, not only by a dashed line.
    expect(chains[1]!.get('[data-map-step-link="uncertain"]').text()).toContain('(niepewne)');
    expect(chains[0]!.get('[data-map-step-link="inferred"]').text()).toContain('(wywnioskowane)');

    const diagram = wrapper.get('[data-map-diagram]');
    const nodes = diagram.findAll('[data-map-node]');
    expect(nodes).toHaveLength(12);
    // The paths' diagram zooms and moves like every diagram on the map.
    expect(diagram.find('[role="toolbar"] [data-zoom-in]').exists()).toBe(true);
    const width = Number(diagram.get('[data-zoom-area] > svg').attributes('width'));
    await diagram.get('[data-zoom-in]').trigger('click');
    expect(Number(diagram.get('[data-zoom-area] > svg').attributes('width'))).toBe(Math.round(width * 1.25));
    await diagram.get('[data-zoom-reset]').trigger('click');
    expect(diagram.findAll('[data-map-column]').map((column) => column.attributes('data-map-column'))).toEqual(['page', 'module', 'request', 'route', 'action', 'class', 'model', 'table']);
    const order = diagram.get(`[data-map-node="${sel(ORDER)}"]`);
    expect(order.attributes('aria-label')).toBe('Order, model danych, powiązania przychodzące: 2, wychodzące: 2');
    expect(order.attributes('aria-current')).toBe('true');
    expect(order.attributes('role')).toBe('link');
    expect(order.attributes('transform')).toMatch(/^translate\([\d.]+ [\d.]+\)$/);
    // One tab stop: the current item; the others are reached with the arrow keys.
    expect(nodes.filter((item) => item.attributes('tabindex') === '0')).toHaveLength(1);
    expect(nodes.every((item) => item.attributes('tabindex') !== undefined)).toBe(true);
    const uncertain = diagram.findAll('[data-map-link="uncertain"]');
    expect(uncertain).toHaveLength(1);
    expect(uncertain[0]!.get('path').attributes('stroke-dasharray')).toBe('6 4');
    expect(uncertain[0]!.text()).toContain('niepewne');
    wrapper.unmount();
  });

  it('moves through the diagram with the keyboard: arrows, Enter opens, Escape goes up', async () => {
    const wrapper = await mountAt(workspaceMap({ level: 'paths', node: ORDER }));
    const node = (id: string) => wrapper.get(`[data-map-node="${sel(id)}"]`);
    (node(ORDER).element as SVGGElement).focus();
    await node(ORDER).trigger('keydown', { key: 'ArrowRight' });
    expect((document.activeElement as SVGElement).dataset['mapNode']).toBe('table:api:orders');
    await wrapper.get('[data-map-node="table:api:orders"]').trigger('keydown', { key: 'ArrowLeft' });
    expect((document.activeElement as SVGElement).dataset['mapNode']).toBe(ORDER);
    await node(ORDER).trigger('keydown', { key: 'ArrowLeft' });
    const left = (document.activeElement as SVGElement).dataset['mapNode'];
    expect([ADMIN_SHOW, ORDER_SERVICE]).toContain(left);
    await node(left!).trigger('keydown', { key: 'ArrowDown' });
    await node(left!).trigger('keydown', { key: 'ArrowUp' });
    await node(ADMIN_SHOW).trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'node', node: ADMIN_SHOW } });
    expect(document.activeElement).toBe(heading(wrapper).element);

    // Escape goes one level up: from the item to the parts (it was opened without a part).
    await heading(wrapper).trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'contexts' } });
    expect(document.activeElement).toBe(heading(wrapper).element);
    wrapper.unmount();
  });

  it('searches and filters by part, announces the count and keeps both in the address', async () => {
    const wrapper = await mountAt(workspaceMap());
    await wrapper.get('#map-search').setValue('order');
    await flushPromises();
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'contexts', search: 'order' } });
    const count = wrapper.get('[data-map-count]');
    expect(count.attributes('aria-live')).toBe('polite');
    // Matched in names, ids, files and addresses; the announced count is the number listed.
    const shown = wrapper.findAll('[data-map-item]').map((item) => item.attributes('data-map-item'));
    expect(count.text()).toBe(`wyniki: ${shown.length}`);
    expect(shown).toContain(ORDER);
    expect(shown).toContain(CUSTOMER_ROUTE);
    expect(shown).not.toContain('model:api:App\\Models\\Product');

    await pickOption(wrapper.get('[data-map-context-filter]'), 'Admin');
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'contexts', search: 'order', context: 'admin' } });
    const admin = wrapper.findAll('[data-map-item]').map((item) => item.attributes('data-map-item'));
    expect(admin).toEqual(expect.arrayContaining([ORDER, ADMIN_ROUTE, ADMIN_SHOW]));
    expect(admin).not.toContain(CUSTOMER_ROUTE);
    expect(wrapper.get('[data-map-count]').text()).toBe(`wyniki: ${admin.length}`);

    // Nothing found says so; Escape in the search box clears it.
    await wrapper.get('#map-search').setValue('zzz');
    await flushPromises();
    expect(wrapper.get('[data-map-count]').text()).toBe('wyniki: 0');
    expect(wrapper.text()).toContain('Nic nie pasuje.');
    await wrapper.get('#map-search').trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(parseRoute(window.location.hash)).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'contexts', context: 'admin' } });
    wrapper.unmount();
  });

  it('searches from an item’s page in its part, keeping the focus in the search box', async () => {
    const wrapper = await mountAt(workspaceMap({ level: 'node', group: 'ctx:customer', node: ORDER }));
    const search = wrapper.get('#map-search');
    (search.element as HTMLInputElement).focus();
    await search.setValue('orderitem');
    await flushPromises();
    expect(parseRoute(window.location.hash)).toEqual({ section: 'map', scope: WORKSPACE, view: { level: 'group', group: 'ctx:customer', search: 'orderitem' } });
    expect(wrapper.findAll('[data-map-item]').map((item) => item.attributes('data-map-item'))).toEqual(['model:api:App\\Models\\OrderItem']);
    expect(document.activeElement).toBe(wrapper.get('#map-search').element);
  });

  it('shows the same items as a table, one click away', async () => {
    const wrapper = await mountAt(workspaceMap({ level: 'group', group: 'ctx:customer' }));
    const listed = wrapper.findAll('[data-map-item]').map((item) => item.attributes('data-map-item'));
    await click(wrapper, '[data-map-table-toggle]');
    expect(parseRoute(window.location.hash)).toMatchObject({ view: { level: 'group', group: 'ctx:customer', table: true } });
    const rows = wrapper.findAll('[data-map-row]').map((row) => row.attributes('data-map-row'));
    expect(rows.sort()).toEqual([...listed].sort());
    expect(wrapper.get('[data-map-count]').text()).toBe(`wyniki: ${rows.length}`);
    expect(wrapper.get(`[data-map-row="${sel(ORDER)}"]`).text()).toContain('Admin, Klient sklepu');
    // The paths' table has every item of the diagram.
    await go(workspaceMap({ level: 'paths', node: ORDER, table: true }));
    expect(wrapper.findAll('[data-map-row]')).toHaveLength(12);
    expect(wrapper.find('[data-map-diagram]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('lists the unresolved items and the unlinked requests and routes by file', async () => {
    const wrapper = await mountAt(workspaceMap());
    await click(wrapper, '[data-map-open-unresolved]');
    expect(heading(wrapper).text()).toBe('Czego skaner nie rozpoznał');
    const files = wrapper.findAll('[data-map-level="unresolved"] [data-map-file]');
    expect(files.map((file) => file.get('h3').text())).toEqual(['pobudka-api/routes/admin.php', 'pobudka-shop/src/api/dynamic.ts']);
    expect(files[0]!.text()).toContain('wiersz 40');
    expect(files[0]!.text()).toContain('the path is built at runtime');

    await click(wrapper, '[data-map-breadcrumb] a');
    await click(wrapper, '[data-map-open-unlinked]');
    expect(heading(wrapper).text()).toBe('Niepowiązane wywołania i adresy');
    const requests = wrapper.get('[data-map-unlinked="requests"]');
    expect(requests.find(`[data-node-link="${sel(UNLINKED_REQUEST)}"]`).exists()).toBe(true);
    expect(requests.text()).toContain('pobudka-admin/src/api/reports.ts');
    expect(requests.text()).toContain('URL partly built at runtime');
    // Unlinked requests may be endpoint entries too, each grouped under its own file.
    expect(requests.find(`[data-node-link="${sel(UNLINKED_ENDPOINT)}"]`).exists()).toBe(true);
    expect(requests.findAll('[data-map-file]').map((file) => file.attributes('data-map-file'))).toEqual(['src/api/endpoints.ts', 'src/api/reports.ts']);
    expect(wrapper.get('[data-map-unlinked="routes"]').findAll('[data-node-link]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('scans a map that was never scanned and polls while the first scan runs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    answers = [{ map: null, scanning: false, error: 'the last scan failed: disk read error' }, { map: null, scanning: true, error: null }, mapResponse()];
    scanAnswer = { map: null, scanning: true, error: null };
    const wrapper = await mountAt(workspaceMap());
    expect(wrapper.get('[data-map-empty="never"]').text()).toContain('Jeszcze nie przeskanowano');
    expect(wrapper.get('[data-map-error]').text()).toContain('disk read error');
    await click(wrapper, '[data-map-scan]');
    const posts = calls.filter((call) => call.url === '/api/v1/map/scan');
    expect(posts.map((call) => [call.method, call.body, call.csrf])).toEqual([['POST', { workspace: 'Pobudka' }, CSRF]]);
    expect(wrapper.get('[data-map-empty="scanning"]').text()).toContain('Skanowanie…');
    await vi.advanceTimersByTimeAsync(MAP_POLL_MS);
    await flushPromises();
    expect(wrapper.find('[data-map-empty="scanning"]').exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(MAP_POLL_MS);
    await flushPromises();
    expect(wrapper.find('[data-map-header]').exists()).toBe(true);
    // No more polling once the scan is done.
    const gets = mapGets().length;
    await vi.advanceTimersByTimeAsync(MAP_POLL_MS * 3);
    expect(mapGets()).toHaveLength(gets);
    wrapper.unmount();
  });

  it('rescans from the header and shows stale, scanning, incomplete and truncated in words', async () => {
    const summary = sampleMap({ stale: true, complete: false }).summary;
    summary.repositories[1] = { ...summary.repositories[1]!, truncated: true, unreadable: ['app/huge.tsx'] };
    answers = [{ ...mapResponse(), map: { ...sampleMap(), summary }, error: 'the worker stopped' }];
    scanAnswer = { ...mapResponse(), map: { ...sampleMap(), summary }, scanning: true };
    const wrapper = await mountAt(mapHref({ kind: 'repo', root: API }));
    expect(mapGets().map((call) => call.url)).toEqual([`/api/v1/map?repo=${encodeURIComponent(API)}`]);
    const header = wrapper.get('[data-map-header]');
    expect(header.findAll('[data-map-state]').map((badge) => [badge.attributes('data-map-state'), badge.text()])).toEqual([
      ['stale', '⚠️nieaktualna'],
      ['incomplete', '⚠️niepełna'],
      ['truncated', '⚠️przycięta'],
    ]);
    expect(header.text()).toContain('nie udało się przeczytać plików: 1');
    expect(header.get('[data-map-error]').text()).toContain('the worker stopped');
    await click(wrapper, '[data-map-rescan]');
    expect(calls.filter((call) => call.url === '/api/v1/map/scan').map((call) => [call.body, call.csrf])).toEqual([[{ repo: API }, CSRF]]);
    expect(wrapper.get('[data-map-state="scanning"]').text()).toContain('skanowanie');
    expect(wrapper.get('[data-map-rescan]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('says when there is nothing to map and when Core serves no map', async () => {
    const summary = { ...sampleMap().summary, repositories: [{ ...sampleMap().summary.repositories[0]!, extractors: [] }], counts: { nodes: {}, edges: {} }, contexts: [], unresolved: 0, unlinked: { requests: 0, routes: 0 } };
    answers = [{ map: { summary, nodes: [], edges: [], unresolved: [], unlinked: { requests: [], routes: [] } }, scanning: false, error: null }];
    const wrapper = await mountAt(mapHref({ kind: 'repo', root: 'D:\\Work\\docs' }));
    expect(wrapper.get('[data-map-empty="nothing"]').text()).toContain('Nie znaleziono kodu Laravel ani Next.js.');
    wrapper.unmount();

    answers = [{ status: 404, error: 'Not Found' }];
    const older = await mountAt(workspaceMap());
    expect(older.get('[data-map-empty="not-served"]').text()).toContain('nie udostępnia jeszcze mapy');
    expect(state.notice).toBeNull();
    older.unmount();
  });

  it('reads Core’s answer defensively', () => {
    expect(readMapResponse(null)).toEqual({ map: null, scanning: false, error: null });
    const read = readMapResponse({
      scanning: 'yes',
      map: { summary: {}, nodes: [{ id: 'model:x:A', kind: 'model', name: 'A' }, { id: '', kind: 'model' }, { id: 'x', kind: 'spaceship' }, 'junk'], edges: [{ from: 'a', to: 'b', kind: 'teleports' }] },
    });
    expect(read.scanning).toBe(false);
    expect(read.map!.nodes).toEqual([{ id: 'model:x:A', kind: 'model', name: 'A', repo: '', file: '', line: 0, contexts: [], certainty: 'uncertain', attrs: {} }]);
    expect(read.map!.edges).toEqual([]);
    expect(read.map!.summary.counts.nodes).toEqual({ model: 1 });
    expect(read.map!.unlinked).toEqual({ requests: [], routes: [] });
  });

  it('shows a Project map card on the project and the workspace page, from the summary alone', async () => {
    const wrapper = await mountAt(`#/projects/${encodeURIComponent(API)}`);
    const card = wrapper.get('[data-map-card]');
    expect(card.text()).toContain('Mapa projektu');
    // The answer has no nodes: the counts come from the summary.
    expect(card.get('[data-map-card-count="route"]').text()).toBe('6 adresy API');
    expect(card.get('[data-map-card-count="model"]').text()).toBe('5 modele danych');
    expect(card.text()).toContain('nierozpoznane: 2');
    expect(card.text()).toContain('przeskanowano 3 min temu');
    expect(card.get('[data-map-card-open]').attributes('href')).toBe(mapHref({ kind: 'repo', root: API }));
    await click(wrapper, '[data-map-card-open]');
    expect(wrapper.find('[data-project-map]').exists()).toBe(true);
    // The sidebar keeps Projects highlighted.
    expect(wrapper.get('[data-slot="sidebar-content"] [aria-current="page"]').text()).toBe('Projects');

    await go('#/workspaces/1');
    await flushPromises();
    const workspaceCard = wrapper.get('[data-workspace-page] [data-map-card]');
    expect(workspaceCard.get('[data-map-card-open]').attributes('href')).toBe('#/map/workspace/Pobudka');
    // The cards read the stored summary only: looking at a page never starts a scan or loads the whole map.
    expect(calls.filter((call) => call.url.includes('refresh=cached')).map((call) => call.url)).toEqual([
      `/api/v1/map?repo=${encodeURIComponent(API)}&summary=1&refresh=cached`,
      '/api/v1/workspaces/Pobudka/map?summary=1&refresh=cached',
    ]);
    // Opening the map itself reads the whole map.
    expect(mapGets().filter((call) => !call.url.includes('summary=1')).map((call) => call.url)).toEqual([`/api/v1/map?repo=${encodeURIComponent(API)}`]);
    wrapper.unmount();
  });

  it('never loads the map in the dashboard’s regular refresh', async () => {
    const wrapper = await mountAt('#/overview');
    await startDashboard();
    await flushPromises();
    expect(mapGets()).toHaveLength(0);
    wrapper.unmount();
  });

  it('follows the user’s language: English labels', async () => {
    language = 'en';
    const wrapper = await mountAt(workspaceMap({ level: 'node', node: ORDER }));
    expect(wrapper.get('[data-kind="model"]').text()).toBe('data model');
    expect(wrapper.get('[data-map-relation="in:uses"]').text()).toContain('used by');
    expect(wrapper.get('[data-map-show-paths]').text()).toBe('Show all paths through this');
    expect(wrapper.findAll('[data-context]').map((badge) => badge.text())).toEqual(['Admin', 'Shop customer']);
    expect(wrapper.get('header h1').text()).toBe('Pobudka · Project map');
    wrapper.unmount();
  });
});
