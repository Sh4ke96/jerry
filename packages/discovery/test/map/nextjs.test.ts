import { describe, expect, it } from 'vitest';
import { extractScript, extractTsconfig, pageOf } from '../../src/index.js';
import { edgeList, ids, mapOf, node, unresolvedList } from './helpers.js';

const SHOP = 'D:/work/shop';
const ADMIN = 'D:/work/admin';
const NEXT = { 'package.json': '{}', 'next.config.js': 'module.exports = {};', 'tsconfig.json': '{ "compilerOptions": { "baseUrl": "src", "paths": { "@/*": ["./*"] } }, }' };
const shop = (contents: Record<string, string>) => mapOf({ [SHOP]: { ...NEXT, ...contents } }, { kind: 'repository', name: 'shop' });

const ENDPOINTS = `export enum Endpoints {
    // Cart endpoints, grouped the way the shop's enum groups them
    PublicCarts = '/carts',
    PublicCartItems = '/carts/items',
    PublicMe = '/customer/me',
    CustomerOrder = '/customer/orders/:id',
    Remote = 'https://cdn.example.com/x',
}
export interface ListParamsDefault { page?: number }
`;

const REQUESTS = `import { Endpoints } from 'types/endpoints';
import { withVariables } from 'utils/string';
import { request } from 'services/Api';

export const get = async (params?: GetParams): Promise<Cart> => {
    const response = await request({
        method: 'GET',
        path: withVariables(Endpoints.PublicCarts, params),
        requestParams: params,
    });
    return response;
};

export async function setItem(params: SetItemParams) {
    return request<Cart>({ method: 'POST', path: Endpoints.PublicCartItems });
}

export const order = (id: string) => request({ method: 'GET', path: \`/customer/orders/\${id}\` });
export const ping = () => request({ method: 'GET', path: '/ping?x=1' });
export interface GetParams { id?: string }
`;

describe('Next.js pages', () => {
  it('1. maps app router pages: groups dropped, dynamic segments as {}, slots and private folders handled', () => {
    expect(
      [
        'src/app/(public)/page.tsx',
        'src/app/(public)/koszyk/page.tsx',
        'src/app/(public)/zamówienie/[id]/page.tsx',
        'src/app/(public)/blog/[...slug]/page.tsx',
        'src/app/docs/[[...path]]/page.jsx',
        'src/app/@modal/(.)photo/[id]/page.tsx',
        'src/app/menu/(redirect)/page.tsx',
        'src/app/_internal/page.tsx',
        'src/app/(public)/layout.tsx',
        'app/route.ts',
      ].map((file) => {
        const page = pageOf(file);
        return page === null ? null : `${page.url} ${page.display} ${page.certainty}`;
      }),
    ).toEqual(['/ / exact', '/koszyk /koszyk exact', '/zamówienie/{} /zamówienie/{id} exact', '/blog/{} /blog/{...slug} exact', '/docs/{} /docs/{...path} exact', '/photo/{} /photo/{id} uncertain', '/menu /menu exact', null, null, null]);
  });

  it('2. maps pages router files, leaving out _app, _document, _error and api routes', () => {
    expect(['src/pages/index.tsx', 'src/pages/panel/admin/admins/index.tsx', 'src/pages/panel/admin/admins/single.tsx', 'pages/orders/[id].tsx', 'src/pages/_app.tsx', 'src/pages/_document.tsx', 'src/pages/_error.tsx', 'src/pages/api/auth/[...nextauth].ts', 'src/pages/404.tsx'].map((file) => pageOf(file)?.url ?? null)).toEqual([
      '/',
      '/panel/admin/admins',
      '/panel/admin/admins/single',
      '/orders/{}',
      null,
      null,
      null,
      null,
      '/404',
    ]);
    const map = shop({
      'src/pages/panel/admin/admins/index.tsx': "import Page from 'components/pages/AdminAdminUsers';\nexport default Page;\n",
      'src/pages/panel/orders.tsx': "export { default } from 'components/pages/Orders';\n",
      'src/components/pages/AdminAdminUsers/index.tsx': 'export default function Page() { return null; }\n',
      'src/components/pages/Orders/index.tsx': 'export default function Page() { return null; }\n',
    });
    expect(edgeList(map, 'imports')).toEqual([
      `page:shop:/panel/admin/admins -imports-> module:shop:src/components/pages/AdminAdminUsers/index.tsx`,
      `page:shop:/panel/orders -imports(re-export)-> module:shop:src/components/pages/Orders/index.tsx`,
    ]);
    expect(node(map, 'page:shop:/panel/orders')).toMatchObject({ kind: 'page', name: '/panel/orders', attrs: { router: 'pages' } });
  });
});

describe('Next.js modules and requests', () => {
  it('3. resolves imports relative, through baseUrl and paths, index files and dynamic imports; lists what it cannot resolve', () => {
    const map = shop({
      'src/app/page.tsx': "import Hero from './Hero';\nimport { a } from '@/lib/a';\nimport b from 'lib/b';\nimport React from 'react';\nimport styles from './page.module.css';\nimport Missing from './Missing';\nconst Lazy = dynamic(() => import('components/Lazy'));\n",
      'src/app/Hero.tsx': "import '../lib/side-effect';\nexport default function Hero() {}\n",
      'src/lib/a.ts': 'export const a = 1;\n',
      'src/lib/b/index.ts': 'export default 2;\n',
      'src/lib/side-effect.js': '',
      'src/components/Lazy.tsx': 'export default 1;\n',
      'src/lib/a.test.ts': 'test',
      'src/types/global.d.ts': 'declare const x: number;',
    });
    expect(ids(map, 'module')).toEqual([
      'module:shop:src/app/Hero.tsx',
      'module:shop:src/components/Lazy.tsx',
      'module:shop:src/lib/a.ts',
      'module:shop:src/lib/b/index.ts',
      'module:shop:src/lib/side-effect.js',
    ]);
    expect(edgeList(map, 'imports')).toEqual([
      'module:shop:src/app/Hero.tsx -imports-> module:shop:src/lib/side-effect.js',
      'page:shop:/ -imports-> module:shop:src/app/Hero.tsx',
      'page:shop:/ -imports(dynamic)-> module:shop:src/components/Lazy.tsx',
      'page:shop:/ -imports-> module:shop:src/lib/a.ts',
      'page:shop:/ -imports-> module:shop:src/lib/b/index.ts',
    ]);
    expect(unresolvedList(map)).toEqual(['import src/app/page.tsx:6 ./Missing']);
  });

  it('3b. does not follow tsconfig extends to a package or an unlisted file', () => {
    const map = mapOf({ [SHOP]: { ...NEXT, 'tsconfig.json': '{ "extends": "@tsconfig/next/tsconfig.json", "compilerOptions": { "baseUrl": "." } }', 'src/app/page.tsx': "import x from 'src/x';\n", 'src/x.ts': 'export default 1;' } });
    expect(unresolvedList(map)).toEqual(['file tsconfig.json:0 extends @tsconfig/next/tsconfig.json']);
    expect(edgeList(map, 'imports')).toEqual(['page:shop:/ -imports-> module:shop:src/x.ts']);
    expect(extractTsconfig('// comment\n{ "compilerOptions": { /* c */ "baseUrl": "src", "paths": { "~/*": ["./*"], }, }, }', { maxDepth: 50 })).toEqual({ kind: 'tsconfig', baseUrl: 'src', paths: { '~/*': ['./*'] }, extends: null });
  });

  it('4. reads the Endpoints enum: member names and path values only; a value with a host is not kept', () => {
    const facts = extractScript(ENDPOINTS, { maxDepth: 50 });
    expect(facts.enums).toEqual([
      {
        name: 'Endpoints',
        line: 1,
        members: [
          { name: 'PublicCarts', path: '/carts', line: 3 },
          { name: 'PublicCartItems', path: '/carts/items', line: 4 },
          { name: 'PublicMe', path: '/customer/me', line: 5 },
          { name: 'CustomerOrder', path: '/customer/orders/:id', line: 6 },
          { name: 'Remote', path: null, line: 7 },
        ],
      },
    ]);
    expect(JSON.stringify(facts)).not.toContain('cdn.example.com');
    expect(facts.unresolved).toEqual([{ kind: 'link', line: 7, text: 'Endpoints.Remote', reason: 'the endpoint value is not a URL path (a host, or computed)' }]);
  });

  it('5. reads request functions: the method and the path from Endpoints.X, withVariables(...), a string or a template', () => {
    const facts = extractScript(REQUESTS, { maxDepth: 50 });
    expect(facts.requests.map((request) => `${request.name}:${request.line} ${request.calls.map((call) => `${call.method} ${call.endpoint?.member ?? call.path}`).join(', ')}`)).toEqual([
      'get:5 GET PublicCarts',
      'setItem:14 POST PublicCartItems',
      'order:18 GET /customer/orders/${}',
      'ping:19 GET /ping',
    ]);
    expect(facts.exports).toEqual(['get', 'setItem', 'order', 'ping', 'GetParams']);
  });

  it('6. links modules to the request functions they call, and requests to their endpoints', () => {
    const map = shop({
      'src/types/endpoints.ts': ENDPOINTS,
      'src/requests/carts.ts': REQUESTS,
      'src/services/Api.ts': 'export async function request(options) { return fetch(options.url); }\n',
      'src/utils/string.ts': 'export function withVariables(path, vars) { return path; }\n',
      'src/components/Cart.tsx': "import { get as getCart, setItem, GetParams } from 'requests/carts';\nimport * as Carts from 'requests/carts';\nimport { Endpoints } from 'types/endpoints';\n\nexport function Cart() {\n  getCart();\n  Carts.ping();\n  return <Upload path={Endpoints.PublicMe} />;\n}\n",
      'src/app/koszyk/page.tsx': "import { Cart } from 'components/Cart';\nexport default function Page() { return <Cart />; }\n",
    });
    expect(ids(map, 'request')).toEqual(['request:shop:src/requests/carts.ts#get', 'request:shop:src/requests/carts.ts#order', 'request:shop:src/requests/carts.ts#ping', 'request:shop:src/requests/carts.ts#setItem']);
    expect(node(map, 'request:shop:src/requests/carts.ts#get')).toMatchObject({ name: 'carts.get', attrs: { method: 'GET', endpoint: 'PublicCarts', export: 'get' } });
    expect(ids(map, 'endpoint')).toEqual(['endpoint:shop:CustomerOrder', 'endpoint:shop:PublicCartItems', 'endpoint:shop:PublicCarts', 'endpoint:shop:PublicMe', 'endpoint:shop:Remote']);
    expect(edgeList(map).filter((edge) => !edge.includes('-imports'))).toEqual([
      'module:shop:src/components/Cart.tsx -requests-> endpoint:shop:PublicMe',
      'module:shop:src/components/Cart.tsx -calls-> request:shop:src/requests/carts.ts#get',
      'module:shop:src/components/Cart.tsx -calls-> request:shop:src/requests/carts.ts#ping',
      'request:shop:src/requests/carts.ts#get -requests-> endpoint:shop:PublicCarts',
      'request:shop:src/requests/carts.ts#setItem -requests-> endpoint:shop:PublicCartItems',
    ]);
    expect(map.edges.find((edge) => edge.to === 'endpoint:shop:PublicMe')).toMatchObject({ certainty: 'inferred', reason: 'the module names the endpoint directly, not through a request function' });
    expect(edgeList(map, 'imports')).toEqual([
      'module:shop:src/components/Cart.tsx -imports-> request:shop:src/requests/carts.ts#setItem',
      'page:shop:/koszyk -imports-> module:shop:src/components/Cart.tsx',
    ]);
    // Neither the requests file nor the endpoints file is a module of its own.
    expect(ids(map, 'module')).toEqual(['module:shop:src/components/Cart.tsx', 'module:shop:src/services/Api.ts', 'module:shop:src/utils/string.ts']);
    // Without an API in the scope there is nothing to call: no unlinked lists.
    expect(map.unlinked).toEqual({ requests: [], routes: [] });
  });
});

describe('front end to API across a workspace', () => {
  const API = 'D:/work/api';
  const apiRepo = {
    artisan: '',
    'composer.json': '{}',
    'routes/web.php': `<?php
Route::get('/carts', [App\\Http\\Controllers\\CartController::class, 'show']);
Route::post('/carts/items', [App\\Http\\Controllers\\CartController::class, 'add']);
Route::get('/customer/me', [App\\Http\\Controllers\\CartController::class, 'show']);
Route::get('/customer/orders/{order}', [App\\Http\\Controllers\\CartController::class, 'show']);
Route::get('/customer/orders/single', [App\\Http\\Controllers\\CartController::class, 'show']);
Route::get('/v1/ping', [App\\Http\\Controllers\\CartController::class, 'show']);
Route::delete('/never', [App\\Http\\Controllers\\CartController::class, 'show']);
`,
    'app/Http/Controllers/CartController.php': '<?php\nnamespace App\\Http\\Controllers;\n\nclass CartController\n{\n    public function show() {}\n    public function add() {}\n}\n',
  };

  it('links by method and path, exact when the literal segments match, and lists what is unlinked', () => {
    const map = mapOf({
      [API]: apiRepo,
      [SHOP]: {
        ...NEXT,
        'src/types/endpoints.ts': `${ENDPOINTS.replace("Remote = 'https://cdn.example.com/x',", "Unused = '/api/v1/ping',\n    Nowhere = '/nowhere',")}`,
        'src/requests/carts.ts': REQUESTS,
      },
    });
    expect(edgeList(map, 'calls-api')).toEqual([
      'endpoint:shop:CustomerOrder -calls-api-> route:api:GET /customer/orders/{}',
      'endpoint:shop:PublicMe -calls-api-> route:api:GET /customer/me',
      'endpoint:shop:Unused -calls-api-> route:api:GET /v1/ping',
      'request:shop:src/requests/carts.ts#get -calls-api-> route:api:GET /carts',
      'request:shop:src/requests/carts.ts#order -calls-api-> route:api:GET /customer/orders/{}',
      'request:shop:src/requests/carts.ts#setItem -calls-api-> route:api:POST /carts/items',
    ]);
    const certainty = (from: string) => map.edges.find((edge) => edge.kind === 'calls-api' && edge.from === from);
    expect(certainty('request:shop:src/requests/carts.ts#get')).toMatchObject({ certainty: 'exact' });
    expect(certainty('endpoint:shop:Unused')).toMatchObject({ certainty: 'inferred', reason: 'matched after removing the /api base prefix; the method is unknown: no request function uses this endpoint' });
    // PublicMe says "public" but its path is the customer's: linked by the path, never by the name.
    expect(node(map, 'endpoint:shop:PublicMe').contexts).toEqual(['web']);
    // A parameter (:id) prefers the route with a parameter over /customer/orders/single.
    expect(map.unlinked).toEqual({
      requests: ['endpoint:shop:Nowhere', 'request:shop:src/requests/carts.ts#ping'],
      routes: ['route:api:DELETE /never', 'route:api:GET /customer/orders/single'],
    });
    expect(map.summary.unlinked).toEqual({ requests: 2, routes: 2 });
    // The page-side contexts come from the routes the requests reach.
    expect(node(map, 'request:shop:src/requests/carts.ts#get').contexts).toEqual(['web']);
  });

  it('keeps repository keys unique and the output the same whatever order the scans come in', () => {
    const repos = { [API]: apiRepo, [SHOP]: { ...NEXT, 'src/types/endpoints.ts': ENDPOINTS, 'src/requests/carts.ts': REQUESTS }, [ADMIN]: { ...NEXT, 'src/app/page.tsx': '' }, 'E:/other/shop': { ...NEXT, 'src/app/page.tsx': '' } };
    const forward = mapOf(repos);
    const backward = mapOf(Object.fromEntries(Object.entries(repos).reverse()));
    expect(JSON.stringify(backward)).toBe(JSON.stringify(forward));
    expect(forward.summary.repositories.map((repository) => repository.key)).toEqual(['admin', 'api', 'shop', 'shop-2']);
  });
});
