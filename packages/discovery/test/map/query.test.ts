import { describe, expect, it } from 'vitest';
import { mapAnswerSchema, mapQuerySchema } from '@jerry/contracts';
import { queryProjectMap } from '../../src/index.js';
import { mapOf, provider } from './helpers.js';

/** A small workspace: a shop page that adds to the cart, through the API, down to the carts table. */
const map = mapOf({
  'D:/work/api': {
    artisan: '',
    'composer.json': '{}',
    'app/Providers/RouteServiceProvider.php': provider([
      { module: 'PublicApi', prefix: '/' },
      { module: 'AdminApi', prefix: '/admin' },
    ]),
    'app/Http/Modules/PublicApi/routes.php': "<?php\nRoute::post('/carts/items', [App\\Http\\Modules\\PublicApi\\Carts\\Controller::class, 'add']);\nRoute::get('/carts', [App\\Http\\Modules\\PublicApi\\Carts\\Controller::class, 'show']);\n",
    'app/Http/Modules/AdminApi/routes.php': "<?php\nRoute::get('/carts', [App\\Http\\Modules\\AdminApi\\Carts\\Controller::class, 'list']);\n",
    'app/Http/Modules/PublicApi/Carts/Controller.php': "<?php\nnamespace App\\Http\\Modules\\PublicApi\\Carts;\n\nuse App\\Models\\Cart;\nuse App\\Services\\CartService;\n\nclass Controller\n{\n    public function add() { return app(CartService::class)->add(); }\n    public function show() { return Cart::query(); }\n}\n",
    'app/Http/Modules/AdminApi/Carts/Controller.php': "<?php\nnamespace App\\Http\\Modules\\AdminApi\\Carts;\n\nuse App\\Models\\Cart;\n\nclass Controller\n{\n    public function list() { return Cart::query(); }\n}\n",
    'app/Services/CartService.php': "<?php\nnamespace App\\Services;\n\nuse App\\Models\\Cart;\n\nclass CartService\n{\n    public function add() { return new Cart(); }\n}\n",
    'app/Models/Cart.php': "<?php\nnamespace App\\Models;\n\nclass Cart extends Model\n{\n    public function items() { return $this->hasMany(CartItem::class); }\n}\n",
    'app/Models/CartItem.php': "<?php\nnamespace App\\Models;\n\nclass CartItem extends Model\n{\n}\n",
    'app/Admin/Cart.php': "<?php\nnamespace App\\Admin;\n\nclass Cart\n{\n}\n",
    'database/migrations/2024_01_01_000000_carts.php': "<?php\nuse Illuminate\\Support\\Facades\\Schema;\nreturn new class extends Migration {\n    public function up() { Schema::create('carts', fn ($t) => null); }\n};\n",
  },
  'D:/work/shop': {
    'package.json': '{}',
    'next.config.js': '',
    'tsconfig.json': '{ "compilerOptions": { "baseUrl": "src" } }',
    'src/types/endpoints.ts': "export enum Endpoints {\n  PublicCartItems = '/carts/items',\n}\n",
    'src/requests/carts.ts': "import { Endpoints } from 'types/endpoints';\nexport const setItem = () => request({ method: 'POST', path: Endpoints.PublicCartItems });\n",
    'src/components/AddToCart.tsx': "import { setItem } from 'requests/carts';\nexport default function AddToCart() { return <button onClick={() => setItem()} />; }\n",
    'src/app/koszyk/page.tsx': "import AddToCart from 'components/AddToCart';\nexport default function Page() { return <AddToCart />; }\n",
  },
});

const ask = (query: Record<string, unknown>) => {
  const answer = queryProjectMap(map, mapQuerySchema.parse(query));
  expect(() => mapAnswerSchema.parse(answer)).not.toThrow();
  return answer;
};
const names = (answer: ReturnType<typeof ask>, path: string[]) => path.map((id) => answer.nodes.find((node) => node.id === id)?.name ?? id).join(' > ');

describe('answering questions about a map', () => {
  it('searches names, ids, files and paths, case-insensitively, best matches first', () => {
    const answer = ask({ search: 'cart', kind: 'model' });
    expect(answer.nodes.map((node) => node.id)).toEqual(['model:api:App\\Models\\Cart', 'model:api:App\\Models\\CartItem']);
    // The route's name holds the words; the endpoint matches by its path attribute.
    expect(ask({ search: 'CARTS/ITEMS' }).nodes.map((node) => node.id)).toEqual(['route:api:POST /carts/items', 'endpoint:shop:PublicCartItems']);
    expect(ask({ search: 'no such thing' })).toMatchObject({ nodes: [], note: 'Nothing matched "no such thing".' });
  });

  it('answers one node with its neighbours and their edges', () => {
    const answer = ask({ node: 'model:api:App\\Models\\Cart' });
    expect(answer.nodes.map((node) => node.id)).toEqual([
      'model:api:App\\Models\\Cart',
      'action:api:App\\Http\\Modules\\AdminApi\\Carts\\Controller@list',
      'action:api:App\\Http\\Modules\\PublicApi\\Carts\\Controller@show',
      'class:api:App\\Services\\CartService',
      'model:api:App\\Models\\CartItem',
      'table:api:carts',
    ]);
    expect(answer.edges.map((edge) => `${edge.kind}:${edge.label ?? ''}`)).toEqual(['uses:static', 'uses:static', 'uses:new', 'relation:hasMany items', 'stored-in:']);
    expect(ask({ node: 'model:api:Nope' }).note).toBe('No node with the id "model:api:Nope". Search by name first.');
  });

  it('returns every path through a node, from the page to the table: whole flows first, then shortest first', () => {
    const answer = ask({ through: 'POST /carts/items', depth: 8 });
    expect(answer.paths.map((path) => names(answer, path))).toEqual([
      '/koszyk > components/AddToCart.tsx > carts.setItem > POST /carts/items > Carts\\Controller@add > CartService > Cart > carts',
    ]);
    expect(answer.truncated).toBe(false);
    const model = ask({ through: 'App\\Models\\Cart', depth: 8 });
    // A chain that starts at a page ranks before one that starts at a route nobody calls.
    expect(model.paths.map((path) => names(model, path))).toEqual([
      '/koszyk > components/AddToCart.tsx > carts.setItem > POST /carts/items > Carts\\Controller@add > CartService > Cart > carts',
      'GET /admin/carts > Carts\\Controller@list > Cart > carts',
      'GET /carts > Carts\\Controller@show > Cart > carts',
    ]);
  });

  it('says when a name is ambiguous, cuts paths at the depth, and runs a controller through its actions', () => {
    const ambiguous = ask({ through: 'Cart' });
    expect(ambiguous.paths).toEqual([]);
    expect(ambiguous.note).toBe('"Cart" names 2 nodes; ask again with one of their ids: class:api:App\\Admin\\Cart, model:api:App\\Models\\Cart');
    const shallow = ask({ through: 'model:api:App\\Models\\Cart', depth: 1 });
    expect(shallow.paths.map((path) => names(shallow, path))).toEqual(['Carts\\Controller@list > Cart > carts', 'Carts\\Controller@show > Cart > carts', 'CartService > Cart > carts']);
    expect(shallow.truncated).toBe(true);
    const controller = ask({ through: 'controller:api:App\\Http\\Modules\\PublicApi\\Carts\\Controller', depth: 8 });
    expect(controller.paths.map((path) => names(controller, path))).toEqual([
      '/koszyk > components/AddToCart.tsx > carts.setItem > POST /carts/items > Carts\\Controller@add > CartService > Cart > carts',
      'GET /carts > Carts\\Controller@show > Cart > carts',
    ]);
    expect(ask({ through: 'table:api:carts', kind: 'table' }).note).toBeNull();
    expect(ask({ through: 'class:api:App\\Admin\\Cart' })).toMatchObject({ paths: [], note: 'No path runs through "Cart": nothing reaches it and it reaches nothing.' });
  });

  it('filters by context and kind, and caps the answer with truncated set', () => {
    expect(ask({ context: 'admin', kind: 'route' }).nodes.map((node) => node.id)).toEqual(['route:api:GET /admin/carts']);
    expect(ask({ context: 'public', kind: 'page' }).nodes.map((node) => node.id)).toEqual(['page:shop:/koszyk']);
    const capped = ask({ limit: 2 });
    expect(capped.nodes).toHaveLength(2);
    expect(capped.truncated).toBe(true);
    expect(capped.nodes.map((node) => node.kind)).toEqual(['page', 'module']);
  });
});
