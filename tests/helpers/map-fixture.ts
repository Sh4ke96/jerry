import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { jerryPaths } from '@jerry/platform';

/**
 * Synthetic repositories for the project map and its business flows: a tiny Laravel API (public and
 * admin carts, a service, two models and a migration) and a tiny Next.js shop whose cart page calls
 * the API. No project command runs; nothing here is real code of anyone.
 */

/** Writes the files under `root` with a .git folder: Core takes it for a Git working tree root, no Git command needed. */
export function writeTree(root: string, files: Record<string, string>): string {
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  return root;
}

const routeServiceProvider = `<?php

namespace App\\Providers;

use Illuminate\\Foundation\\Support\\Providers\\RouteServiceProvider as ServiceProvider;
use Illuminate\\Support\\Facades\\Route;

class RouteServiceProvider extends ServiceProvider
{
    public function boot(): void
    {
        $this->routes(function () {
            Route::prefix('/')
                ->namespace('App\\\\Http\\\\Modules\\\\PublicApi')
                ->group(base_path('app/Http/Modules/PublicApi/routes.php'));

            Route::prefix('/admin')
                ->namespace('App\\\\Http\\\\Modules\\\\AdminApi')
                ->group(base_path('app/Http/Modules/AdminApi/routes.php'));
        });
    }
}
`;

export const ADMIN_ROUTES = "<?php\nRoute::get('/carts', [App\\Http\\Modules\\AdminApi\\Carts\\Controller::class, 'list']);\n";

/** The API's files: POST /carts/items -> PublicApi Carts\Controller@add -> CartService -> Cart -> carts. */
export function apiFiles(): Record<string, string> {
  return {
    artisan: '',
    'composer.json': '{}',
    'app/Providers/RouteServiceProvider.php': routeServiceProvider,
    'app/Http/Modules/PublicApi/routes.php': "<?php\nRoute::post('/carts/items', [App\\Http\\Modules\\PublicApi\\Carts\\Controller::class, 'add']);\nRoute::get('/carts', [App\\Http\\Modules\\PublicApi\\Carts\\Controller::class, 'show']);\n",
    'app/Http/Modules/AdminApi/routes.php': ADMIN_ROUTES,
    'app/Http/Modules/PublicApi/Carts/Controller.php': "<?php\nnamespace App\\Http\\Modules\\PublicApi\\Carts;\n\nuse App\\Models\\Cart;\nuse App\\Services\\CartService;\n\nclass Controller\n{\n    public function add() { return app(CartService::class)->add(); }\n    public function show() { return Cart::query(); }\n}\n",
    'app/Http/Modules/AdminApi/Carts/Controller.php': "<?php\nnamespace App\\Http\\Modules\\AdminApi\\Carts;\n\nuse App\\Models\\Cart;\n\nclass Controller\n{\n    public function list() { return Cart::query(); }\n}\n",
    'app/Services/CartService.php': "<?php\nnamespace App\\Services;\n\nuse App\\Models\\Cart;\n\nclass CartService\n{\n    public function add() { return new Cart(); }\n}\n",
    'app/Models/Cart.php': "<?php\nnamespace App\\Models;\n\nclass Cart extends Model\n{\n    public function items() { return $this->hasMany(CartItem::class); }\n}\n",
    'app/Models/CartItem.php': "<?php\nnamespace App\\Models;\n\nclass CartItem extends Model\n{\n}\n",
    'database/migrations/2024_01_01_000000_carts.php': "<?php\nuse Illuminate\\Support\\Facades\\Schema;\nreturn new class extends Migration {\n    public function up() { Schema::create('carts', fn ($t) => null); }\n};\n",
    // Never opened by the scanner.
    '.env': 'APP_KEY=not-read-by-jerry\n',
  };
}

/** The shop's files: the /koszyk page -> AddToCart -> setItem request -> POST /carts/items of the API. */
export function shopFiles(): Record<string, string> {
  return {
    'package.json': '{}',
    'next.config.js': '',
    'tsconfig.json': '{ "compilerOptions": { "baseUrl": "src" } }',
    'src/types/endpoints.ts': "export enum Endpoints {\n  PublicCartItems = '/carts/items',\n}\n",
    'src/requests/carts.ts': "import { Endpoints } from 'types/endpoints';\nexport const setItem = () => request({ method: 'POST', path: Endpoints.PublicCartItems });\n",
    'src/components/AddToCart.tsx': "import { setItem } from 'requests/carts';\nexport default function AddToCart() { return <button onClick={() => setItem()} />; }\n",
    'src/app/koszyk/page.tsx': "import AddToCart from 'components/AddToCart';\nexport default function Page() { return <AddToCart />; }\n",
  };
}

/** Every file of a repository with its hash: two equal snapshots mean nothing was written there. */
export function snapshotTree(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files[path.relative(root, full).replaceAll('\\', '/')] = createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    }
  };
  walk(root);
  return files;
}

/** Rows of JERRY's database of a test home, read-only. */
export function queryDatabase<T>(home: string, statement: string, ...params: Array<string | number>): T[] {
  const db = new DatabaseSync(jerryPaths(home).databaseFile, { readOnly: true });
  try {
    return db.prepare(statement).all(...params) as T[];
  } finally {
    db.close();
  }
}
