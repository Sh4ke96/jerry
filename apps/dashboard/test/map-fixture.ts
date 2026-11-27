import type { FlowRecord, FlowSummary, MapEdge, MapNode, MapResponse, ProjectMap } from '@jerry/contracts';

/**
 * A small project map shaped like the Pobudka workspace, as the engine builds it: a Laravel API
 * with admin, seller, customer, public and sign-in parts, and two Next.js front ends.
 * - The cart path is the real one: the basket page imports a cart component module, which calls
 *   the request function for setting an item; that function reaches the cart items route directly
 *   (no endpoint entry in between), whose controller action uses the Cart model and its table.
 * - Order is reached from a shop page (through a module, with an uncertain link to the route) and
 *   from an admin page (an inferred link).
 * - Cart has a relation to itself (belongsTo(self::class)).
 * - An endpoint entry no request function uses links to a route on its own (inferred); another one
 *   and an admin request match no route (unlinked), and the sign-in route is called by no front end.
 * - Classes with generic names carry their parent namespace ("Carts\Controller").
 */

export const API = 'D:\\Work\\pobudka-api';
export const SHOP = 'D:\\Work\\pobudka-shop';
export const ADMIN = 'D:\\Work\\pobudka-admin';

export const ORDER = 'model:api:App\\Models\\Order';
export const ORDER_SERVICE = 'class:api:App\\Services\\OrderService';
export const ADMIN_SHOW = 'action:api:App\\Http\\Modules\\AdminApi\\Orders\\Controller@show';
export const ADMIN_ROUTE = 'route:api:GET /admin/orders/{}';
export const CUSTOMER_ROUTE = 'route:api:POST /customer/orders';
export const SHOP_PAGE = 'page:shop:/zamowienie/{}';
export const ADMIN_PAGE = 'page:admin:/zamowienia/{}';
export const UNLINKED_REQUEST = 'request:admin:src/api/reports.ts#getReport';
export const UNLINKED_ENDPOINT = 'endpoint:admin:REPORTS_EXPORT';
export const CART = 'model:api:App\\Models\\Cart';
export const CART_PAGE = 'page:shop:/koszyk';
export const CART_MODULE = 'module:shop:src/components/cart/CartItems.tsx';
export const CART_REQUEST = 'request:shop:src/api/carts.ts#setItem';
export const CART_ROUTE = 'route:api:POST /carts/items';
export const CART_ACTION = 'action:api:App\\Http\\Modules\\CustomerApi\\Carts\\Controller@setItem';

const node = (id: string, kind: MapNode['kind'], name: string, repo: string, file: string, line: number, contexts: string[], extra: Partial<MapNode> = {}): MapNode => ({ id, kind, name, repo, file, line, contexts, certainty: 'exact', attrs: {}, ...extra });
const edge = (from: string, to: string, kind: MapEdge['kind'], repo: string, file: string, line: number, extra: Partial<MapEdge> = {}): MapEdge => ({ from, to, kind, repo, file, line, certainty: 'exact', ...extra });

export const CUSTOMER_STORE = 'action:api:App\\Http\\Modules\\CustomerApi\\Orders\\Controller@store';
export const ORDER_MODULE = 'module:shop:src/components/order/OrderForm.tsx';
export const ORDER_REQUEST = 'request:shop:src/api/orders.ts#create';
export const ADMIN_REQUEST = 'request:admin:src/api/orders.ts#get';
const RECIPES_ENDPOINT = 'endpoint:shop:RECIPES_LIST';

export function sampleNodes(): MapNode[] {
  return [
    node(ADMIN_ROUTE, 'route', 'GET /admin/orders/{id}', API, 'routes/admin.php', 12, ['admin'], { attrs: { method: 'GET', path: '/admin/orders/{id}', middleware: ['auth:sanctum', 'role:admin'] } }),
    node(CUSTOMER_ROUTE, 'route', 'POST /customer/orders', API, 'routes/customer.php', 8, ['customer'], { attrs: { method: 'POST', path: '/customer/orders' } }),
    node(CART_ROUTE, 'route', 'POST /carts/items', API, 'routes/customer.php', 15, ['customer'], { attrs: { method: 'POST', path: '/carts/items' } }),
    node('route:api:GET /seller/products', 'route', 'GET /seller/products', API, 'routes/seller.php', 5, ['seller'], { attrs: { method: 'GET', path: '/seller/products' } }),
    node('route:api:POST /auth/login', 'route', 'POST /auth/login', API, 'routes/auth.php', 4, ['auth'], { attrs: { method: 'POST', path: '/auth/login' } }),
    node('route:api:GET /public/recipes', 'route', 'GET /public/recipes', API, 'routes/public.php', 6, ['public'], { attrs: { method: 'GET', path: '/public/recipes' } }),
    node(ADMIN_SHOW, 'action', 'Orders\\Controller@show', API, 'app/Http/Modules/AdminApi/Orders/Controller.php', 20, ['admin']),
    node(CUSTOMER_STORE, 'action', 'Orders\\Controller@store', API, 'app/Http/Modules/CustomerApi/Orders/Controller.php', 31, ['customer']),
    node(CART_ACTION, 'action', 'Carts\\Controller@setItem', API, 'app/Http/Modules/CustomerApi/Carts/Controller.php', 18, ['customer']),
    node('action:api:App\\Http\\Modules\\SellerApi\\Products\\Controller@index', 'action', 'Products\\Controller@index', API, 'app/Http/Modules/SellerApi/Products/Controller.php', 14, ['seller']),
    node('controller:api:App\\Http\\Modules\\AdminApi\\Orders\\Controller', 'controller', 'Orders\\Controller', API, 'app/Http/Modules/AdminApi/Orders/Controller.php', 9, ['admin']),
    node('controller:api:App\\Http\\Modules\\CustomerApi\\Orders\\Controller', 'controller', 'Orders\\Controller', API, 'app/Http/Modules/CustomerApi/Orders/Controller.php', 10, ['customer']),
    node('controller:api:App\\Http\\Modules\\CustomerApi\\Carts\\Controller', 'controller', 'Carts\\Controller', API, 'app/Http/Modules/CustomerApi/Carts/Controller.php', 9, ['customer']),
    node(ORDER_SERVICE, 'class', 'OrderService', API, 'app/Services/OrderService.php', 11, ['admin', 'customer'], { attrs: { role: 'service' } }),
    node('class:api:App\\Jobs\\SendOrderMail', 'class', 'SendOrderMail', API, 'app/Jobs/SendOrderMail.php', 8, ['customer'], { attrs: { role: 'job' } }),
    node(ORDER, 'model', 'Order', API, 'app/Models/Order.php', 9, ['admin', 'customer'], { attrs: { table: 'orders' } }),
    node('model:api:App\\Models\\OrderItem', 'model', 'OrderItem', API, 'app/Models/OrderItem.php', 7, ['customer']),
    node(CART, 'model', 'Cart', API, 'app/Models/Cart.php', 10, ['customer'], { attrs: { table: 'carts' } }),
    node('model:api:App\\Models\\Product', 'model', 'Product', API, 'app/Models/Product.php', 10, ['seller']),
    node('model:api:App\\Models\\Setting', 'model', 'Setting', API, 'app/Models/Setting.php', 6, []),
    node('table:api:orders', 'table', 'orders', API, 'app/Models/Order.php', 9, ['admin', 'customer'], { certainty: 'inferred', reason: 'table name from the model name' }),
    node('table:api:carts', 'table', 'carts', API, 'app/Models/Cart.php', 10, ['customer'], { certainty: 'inferred', reason: 'table name from the model name' }),
    node(SHOP_PAGE, 'page', '/zamowienie/[id]', SHOP, 'app/zamowienie/[id]/page.tsx', 1, []),
    node(ORDER_MODULE, 'module', 'order/OrderForm', SHOP, 'src/components/order/OrderForm.tsx', 1, []),
    node(ORDER_REQUEST, 'request', 'orders.create', SHOP, 'src/api/orders.ts', 14, []),
    node(CART_PAGE, 'page', '/koszyk', SHOP, 'app/koszyk/page.tsx', 1, []),
    node(CART_MODULE, 'module', 'cart/CartItems', SHOP, 'src/components/cart/CartItems.tsx', 1, []),
    node(CART_REQUEST, 'request', 'carts.setItem', SHOP, 'src/api/carts.ts', 9, []),
    node(RECIPES_ENDPOINT, 'endpoint', 'RECIPES_LIST', SHOP, 'src/api/endpoints.ts', 22, []),
    node(ADMIN_PAGE, 'page', '/zamowienia/[id]', ADMIN, 'app/zamowienia/[id]/page.tsx', 1, []),
    node(ADMIN_REQUEST, 'request', 'orders.get', ADMIN, 'src/api/orders.ts', 5, []),
    node(UNLINKED_REQUEST, 'request', 'reports.get', ADMIN, 'src/api/reports.ts', 3, [], { certainty: 'uncertain', reason: 'URL partly built at runtime' }),
    node(UNLINKED_ENDPOINT, 'endpoint', 'REPORTS_EXPORT', ADMIN, 'src/api/endpoints.ts', 40, []),
  ];
}

export function sampleEdges(): MapEdge[] {
  return [
    // The real cart path: page > module > request > route > action > model > table.
    edge(CART_PAGE, CART_MODULE, 'imports', SHOP, 'app/koszyk/page.tsx', 2),
    edge(CART_MODULE, CART_REQUEST, 'calls', SHOP, 'src/components/cart/CartItems.tsx', 12),
    edge(CART_REQUEST, CART_ROUTE, 'calls-api', SHOP, 'src/api/carts.ts', 10),
    edge(CART_ROUTE, CART_ACTION, 'handled-by', API, 'routes/customer.php', 15),
    edge(CART_ACTION, 'controller:api:App\\Http\\Modules\\CustomerApi\\Carts\\Controller', 'member-of', API, 'app/Http/Modules/CustomerApi/Carts/Controller.php', 18),
    edge(CART_ACTION, CART, 'uses', API, 'app/Http/Modules/CustomerApi/Carts/Controller.php', 20, { label: 'static' }),
    edge(CART, 'table:api:carts', 'stored-in', API, 'app/Models/Cart.php', 10, { certainty: 'inferred', reason: 'table name from the model name' }),
    // belongsTo(self::class): a relation to itself.
    edge(CART, CART, 'relation', API, 'app/Models/Cart.php', 25, { label: 'belongsTo mergedInto' }),
    // Order from the shop, through a module and an uncertain link to the route.
    edge(SHOP_PAGE, ORDER_MODULE, 'imports', SHOP, 'app/zamowienie/[id]/page.tsx', 3),
    edge(ORDER_MODULE, ORDER_REQUEST, 'calls', SHOP, 'src/components/order/OrderForm.tsx', 30),
    edge(ORDER_REQUEST, CUSTOMER_ROUTE, 'calls-api', SHOP, 'src/api/orders.ts', 15, { certainty: 'uncertain', reason: 'matched by the path pattern only' }),
    edge(CUSTOMER_ROUTE, CUSTOMER_STORE, 'handled-by', API, 'routes/customer.php', 8),
    edge(CUSTOMER_STORE, 'controller:api:App\\Http\\Modules\\CustomerApi\\Orders\\Controller', 'member-of', API, 'app/Http/Modules/CustomerApi/Orders/Controller.php', 31),
    edge(CUSTOMER_STORE, ORDER_SERVICE, 'uses', API, 'app/Http/Modules/CustomerApi/Orders/Controller.php', 31, { label: 'injection' }),
    edge(CUSTOMER_STORE, 'class:api:App\\Jobs\\SendOrderMail', 'uses', API, 'app/Http/Modules/CustomerApi/Orders/Controller.php', 35, { label: 'dispatch' }),
    edge(ORDER_SERVICE, ORDER, 'uses', API, 'app/Services/OrderService.php', 20, { label: 'static' }),
    edge(ORDER, 'table:api:orders', 'stored-in', API, 'app/Models/Order.php', 9, { certainty: 'inferred', reason: 'table name from the model name' }),
    edge(ORDER, 'model:api:App\\Models\\OrderItem', 'relation', API, 'app/Models/Order.php', 30, { label: 'hasMany items' }),
    // An endpoint entry no request function uses links to its route on its own.
    edge(RECIPES_ENDPOINT, 'route:api:GET /public/recipes', 'calls-api', SHOP, 'src/api/endpoints.ts', 22, { certainty: 'inferred', reason: 'no request function uses this entry' }),
    // Order from the admin panel: the request links straight to the route.
    edge(ADMIN_PAGE, ADMIN_REQUEST, 'imports', ADMIN, 'app/zamowienia/[id]/page.tsx', 2),
    edge(ADMIN_REQUEST, ADMIN_ROUTE, 'calls-api', ADMIN, 'src/api/orders.ts', 6, { certainty: 'inferred', reason: 'base URL from the environment name' }),
    edge(ADMIN_ROUTE, ADMIN_SHOW, 'handled-by', API, 'routes/admin.php', 12),
    edge(ADMIN_SHOW, 'controller:api:App\\Http\\Modules\\AdminApi\\Orders\\Controller', 'member-of', API, 'app/Http/Modules/AdminApi/Orders/Controller.php', 20),
    edge(ADMIN_SHOW, ORDER, 'uses', API, 'app/Http/Modules/AdminApi/Orders/Controller.php', 22, { label: 'static' }),
    edge('route:api:GET /seller/products', 'action:api:App\\Http\\Modules\\SellerApi\\Products\\Controller@index', 'handled-by', API, 'routes/seller.php', 5),
    edge('action:api:App\\Http\\Modules\\SellerApi\\Products\\Controller@index', 'model:api:App\\Models\\Product', 'uses', API, 'app/Http/Modules/SellerApi/Products/Controller.php', 16),
  ];
}

const minutesAgo = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

/** The joined map of the workspace; `patch` changes the summary (stale, complete, repositories...). */
export function sampleMap(patch: Partial<ProjectMap['summary']> = {}): ProjectMap {
  const nodes = sampleNodes();
  const counts: Record<string, number> = {};
  for (const item of nodes) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return {
    summary: {
      format: 1,
      scope: { kind: 'workspace', name: 'Pobudka' },
      repositories: [
        { repoRoot: API, key: 'api', scannedAt: minutesAgo(3), extractors: ['laravel'], files: 900, complete: true, truncated: false, unreadable: [], stale: false, durationMs: 4200 },
        { repoRoot: SHOP, key: 'shop', scannedAt: minutesAgo(3), extractors: ['nextjs'], files: 300, complete: true, truncated: false, unreadable: [], stale: false, durationMs: 1200 },
        { repoRoot: ADMIN, key: 'admin', scannedAt: minutesAgo(3), extractors: ['nextjs'], files: 250, complete: true, truncated: false, unreadable: [], stale: false, durationMs: 900 },
      ],
      counts: { nodes: counts, edges: {} },
      contexts: [
        { id: 'admin', name: 'AdminApi', prefix: '/admin', routes: 1 },
        { id: 'seller', name: 'SellerApi', prefix: '/seller', routes: 1 },
        { id: 'customer', name: 'CustomerApi', prefix: '/customer', routes: 2 },
        { id: 'public', name: 'PublicApi', prefix: '/public', routes: 1 },
        { id: 'auth', name: 'AuthApi', prefix: '/auth', routes: 1 },
      ],
      unresolved: 2,
      unlinked: { requests: 2, routes: 1 },
      complete: true,
      stale: false,
      scanning: false,
      ...patch,
    },
    nodes,
    edges: sampleEdges(),
    unresolved: [
      { repo: API, file: 'routes/admin.php', line: 40, kind: 'route', text: 'Route::get($prefix)', reason: 'the path is built at runtime' },
      { repo: SHOP, file: 'src/api/dynamic.ts', line: 3, kind: 'request', text: '`/api/${kind}`', reason: 'the URL is built at runtime' },
    ],
    // Unlinked requests may be request functions or endpoint entries.
    unlinked: { requests: [UNLINKED_REQUEST, UNLINKED_ENDPOINT], routes: ['route:api:POST /auth/login'] },
  };
}

/** The summary-only answer the cards ask for (summary=1): the same shape with empty lists. */
export function summaryResponse(patch: Partial<MapResponse> = {}): MapResponse {
  const map = sampleMap();
  return { map: { ...map, nodes: [], edges: [], unresolved: [], unlinked: { requests: [], routes: [] } }, scanning: false, error: null, ...patch };
}

export function mapResponse(patch: Partial<MapResponse> = {}): MapResponse {
  return { map: sampleMap(), scanning: false, error: null, ...patch };
}

// ---------------------------------------------------------------------------------------------
// Business flows of the Pobudka workspace, as Core serves them (GET /api/v1/flows, /api/v1/flows/:id).

/** Accepted and fresh: placing an order from the shop, down to the orders table. */
export const FLOW_ORDER = 'FLW-1';
/** A draft, stale: the cart's files changed since it was written. */
export const FLOW_CART = 'FLW-2';
/** A draft by the main session, with a jump and a step whose item is no longer on the map. */
export const FLOW_ADMIN = 'FLW-3';
/** An item the third flow cites that the map no longer has. */
export const GONE_NODE = 'class:api:App\\Services\\InvoiceService';

const hash = (digit: string): string => `sha256:${digit.repeat(64)}`;
const WORKSPACE_SCOPE = { kind: 'workspace', workspace: 'Pobudka' } as const;
const analyst = { role: 'jerry-flow-analyst', agentId: 'agent-1', sessionId: 'session-1', agentType: 'jerry:jerry-flow-analyst', independent: true, note: 'a jerry-flow-analyst that edited nothing' };

export function sampleFlows(): FlowRecord[] {
  return [
    {
      id: FLOW_ORDER,
      scope: WORKSPACE_SCOPE,
      title: 'Złożenie zamówienia',
      summary: 'Klient składa zamówienie w sklepie, a API zapisuje je w bazie przez serwis zamówień.',
      language: 'pl',
      actors: [{ kind: 'customer' }, { kind: 'system', name: 'API sklepu' }],
      // A flowchart: start, a form, a decision whose "Nie" leads back to the form, the save and the end.
      blocks: [
        { id: 'B1', kind: 'start', text: 'Klient chce złożyć zamówienie.', actor: 0, nodeIds: [], evidence: [] },
        { id: 'B2', kind: 'input', text: 'Klient wypełnia formularz zamówienia na stronie zamówienia.', actor: 0, nodeIds: [SHOP_PAGE, ORDER_MODULE], evidence: [{ repoRoot: SHOP, path: 'app/zamowienie/[id]/page.tsx', line: 3 }] },
        { id: 'B3', kind: 'action', text: 'Formularz wysyła zamówienie do API.', actor: 1, nodeIds: [ORDER_REQUEST, CUSTOMER_ROUTE], evidence: [{ repoRoot: SHOP, path: 'src/api/orders.ts', line: 15 }] },
        { id: 'B4', kind: 'decision', text: 'Czy dane zamówienia są poprawne?', actor: 1, nodeIds: [CUSTOMER_STORE], evidence: [{ repoRoot: API, path: 'app/Http/Modules/CustomerApi/Orders/Controller.php', line: 28 }] },
        { id: 'B5', kind: 'action', text: 'Kontroler zapisuje zamówienie przez OrderService w tabeli orders.', actor: 1, nodeIds: [CUSTOMER_STORE, ORDER_SERVICE, ORDER, 'table:api:orders'], evidence: [{ repoRoot: API, path: 'app/Http/Modules/CustomerApi/Orders/Controller.php', line: 31 }, { repoRoot: API, path: 'app/Services/OrderService.php', line: 20 }] },
        { id: 'B6', kind: 'end', text: 'Zamówienie jest zapisane.', actor: 1, nodeIds: [], evidence: [] },
      ],
      arrows: [
        { from: 'B1', to: 'B2' },
        { from: 'B2', to: 'B3' },
        { from: 'B3', to: 'B4' },
        { from: 'B4', to: 'B5', label: 'Tak' },
        { from: 'B4', to: 'B2', label: 'Nie', reason: 'formularz pokazuje błędy walidacji i klient poprawia dane' },
        { from: 'B5', to: 'B6' },
      ],
      format: 2,
      notCovered: ['Płatność odrzucona przez bank'],
      contentHash: hash('1'),
      author: analyst,
      createdAt: minutesAgo(120),
      accepted: { at: minutesAgo(60), contentHash: hash('1'), channel: 'dashboard' },
      freshness: 'fresh',
      staleReasons: [],
    },
    {
      id: FLOW_CART,
      scope: WORKSPACE_SCOPE,
      title: 'Dodanie produktu do koszyka',
      summary: 'Klient dodaje produkt do koszyka, a API zapisuje pozycję koszyka.',
      language: 'pl',
      actors: [{ kind: 'customer' }, { kind: 'system' }],
      blocks: [
        { id: 'B1', kind: 'input', text: 'Klient klika „Dodaj do koszyka” na stronie koszyka.', actor: 0, nodeIds: [CART_PAGE, CART_MODULE], evidence: [{ repoRoot: SHOP, path: 'src/components/cart/CartItems.tsx', line: 12 }] },
        { id: 'B2', kind: 'action', text: 'API zapisuje pozycję w koszyku.', actor: 1, nodeIds: [CART_REQUEST, CART_ROUTE, CART_ACTION, CART], evidence: [{ repoRoot: API, path: 'app/Models/Cart.php', line: 10 }] },
      ],
      arrows: [{ from: 'B1', to: 'B2' }],
      format: 2,
      notCovered: [],
      contentHash: hash('2'),
      author: analyst,
      createdAt: minutesAgo(30),
      accepted: null,
      freshness: 'stale',
      staleReasons: ['app/Models/Cart.php changed', 'src/api/carts.ts changed'],
    },
    {
      id: FLOW_ADMIN,
      scope: WORKSPACE_SCOPE,
      title: 'Podgląd zamówienia i faktura',
      summary: 'Administrator otwiera zamówienie w panelu; fakturę wystawia Fakturownia.',
      language: 'pl',
      actors: [{ kind: 'admin' }, { kind: 'system' }, { kind: 'external', name: 'Fakturownia' }],
      // Stored as a list of steps before flowcharts (format 1): Core serves it as a chain of action blocks.
      blocks: [
        { id: 'B1', kind: 'action', text: 'Administrator otwiera zamówienie w panelu.', actor: 0, nodeIds: [ADMIN_PAGE, ADMIN_REQUEST], evidence: [{ repoRoot: ADMIN, path: 'app/zamowienia/[id]/page.tsx', line: 2 }] },
        { id: 'B2', kind: 'action', text: 'API zwraca zamówienie z bazy.', actor: 1, nodeIds: [ADMIN_ROUTE, ADMIN_SHOW, ORDER], evidence: [{ repoRoot: API, path: 'routes/admin.php', line: 12 }] },
        { id: 'B3', kind: 'action', text: 'Fakturownia wystawia fakturę do zamówienia.', actor: 2, nodeIds: [GONE_NODE], evidence: [{ repoRoot: API, path: 'app/Services/InvoiceService.php', line: 40 }] },
      ],
      arrows: [
        { from: 'B1', to: 'B2' },
        { from: 'B2', to: 'B3', reason: 'fakturę tworzy zadanie w tle uruchamiane przez harmonogram' },
      ],
      format: 1,
      notCovered: ['Korekty faktur', 'Błąd połączenia z Fakturownią'],
      contentHash: hash('3'),
      author: { role: 'main', agentId: null, sessionId: 'session-1', agentType: null, independent: false, note: 'written in the main session' },
      createdAt: minutesAgo(10),
      accepted: null,
      freshness: 'fresh',
      staleReasons: [],
    },
  ];
}

/** A flow as GET /api/v1/flows lists it: no blocks, their count, the items it cites, and who wrote it. */
export function flowSummary(record: FlowRecord): FlowSummary {
  return {
    id: record.id,
    title: record.title,
    language: record.language,
    actors: record.actors,
    accepted: record.accepted,
    freshness: record.freshness,
    staleReasons: record.staleReasons,
    createdAt: record.createdAt,
    steps: record.blocks.length,
    arrows: record.arrows.length,
    format: record.format,
    nodeIds: [...new Set(record.blocks.flatMap((block) => block.nodeIds))],
    author: { role: record.author.role, independent: record.author.independent },
  };
}

export function flowListResponse(records: readonly FlowRecord[] = sampleFlows(), mapStale = false) {
  return { flows: records.map(flowSummary), mapStale };
}
