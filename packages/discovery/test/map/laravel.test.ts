import { describe, expect, it } from 'vitest';
import { conventionalTable, extractLaravel } from '../../src/index.js';
import { controller, edgeList, ids, mapOf, model, node, provider, unresolvedList } from './helpers.js';

const API = 'D:/work/api';
const BASE = '<?php\n\nnamespace App\\Http\\Controllers;\n\nclass Controller\n{\n}\n';
const repo = (contents: Record<string, string>) => mapOf({ [API]: { artisan: '', 'composer.json': '{}', 'app/Http/Controllers/Controller.php': BASE, ...contents } }, { kind: 'repository', name: 'api' });
const ctl = (module: string, name: string) => `App\\Http\\Modules\\${module}\\${name}\\Controller`;
const action = (module: string, name: string, method: string) => `action:api:${ctl(module, name)}@${method}`;
const useBase = 'use App\\Http\\Controllers\\Controller as BaseController;';

describe('Laravel routes', () => {
  it('1. mounts module route files under the provider prefix, with the module as context and no double slash', () => {
    const map = repo({
      'app/Providers/RouteServiceProvider.php': provider([
        { module: 'PublicApi', prefix: '/', middleware: 'Scope' },
        { module: 'AdminApi', prefix: '/admin', middleware: 'Scope' },
      ]),
      'app/Http/Modules/PublicApi/routes.php': "<?php\nuse Illuminate\\Support\\Facades\\Route;\n\nRoute::get('/', [App\\Http\\Modules\\PublicApi\\Ping\\Controller::class, 'ping']);\nRoute::get('/carts', [App\\Http\\Modules\\PublicApi\\Ping\\Controller::class, 'ping']);\n",
      'app/Http/Modules/AdminApi/routes.php': "<?php\nuse Illuminate\\Support\\Facades\\Route;\n\nRoute::prefix('/recipes')->group(function () {\n    Route::get('/', [App\\Http\\Modules\\AdminApi\\Recipes\\Controller::class, 'list']);\n    Route::get('/{model}', [App\\Http\\Modules\\AdminApi\\Recipes\\Controller::class, 'single']);\n});\n",
      'app/Http/Modules/PublicApi/Ping/Controller.php': controller('App\\Http\\Modules\\PublicApi\\Ping', { ping: '        return 1;' }, useBase),
      'app/Http/Modules/AdminApi/Recipes/Controller.php': controller('App\\Http\\Modules\\AdminApi\\Recipes', { list: '        return 1;', single: '        return 1;' }, useBase),
    });
    expect(ids(map, 'route')).toEqual(['route:api:GET /', 'route:api:GET /admin/recipes', 'route:api:GET /admin/recipes/{}', 'route:api:GET /carts']);
    expect(node(map, 'route:api:GET /admin/recipes/{}')).toMatchObject({ name: 'GET /admin/recipes/{model}', contexts: ['admin'], certainty: 'exact', file: 'app/Http/Modules/AdminApi/routes.php', line: 6, attrs: { middleware: ['Scope'], mountedBy: 'app/Providers/RouteServiceProvider.php:18' } });
    expect(node(map, 'route:api:GET /').contexts).toEqual(['public']);
    expect(map.summary.contexts).toEqual([
      { id: 'admin', name: 'AdminApi', prefix: '/admin', routes: 2 },
      { id: 'public', name: 'PublicApi', prefix: '/', routes: 2 },
    ]);
    expect(edgeList(map, 'handled-by')).toContain(`route:api:GET /admin/recipes/{} -handled-by-> ${action('AdminApi', 'Recipes', 'single')}`);
    expect(edgeList(map, 'member-of')).toContain(`${action('AdminApi', 'Recipes', 'single')} -member-of-> controller:api:${ctl('AdminApi', 'Recipes')}`);
    expect(node(map, `controller:api:${ctl('AdminApi', 'Recipes')}`).name).toBe('Recipes\\Controller');
  });

  it('2. nests Route::group arrays and prefix chains, collecting middleware and route names', () => {
    const map = repo({
      'routes/api.php': `<?php
use Illuminate\\Support\\Facades\\Route;
use App\\Http\\Middleware\\AuthScope;

Route::group(['middleware' => [AuthScope::class, 'throttle:60,1'], 'prefix' => 'v1', 'as' => 'v1.'], function () {
    Route::prefix('/orders')->middleware('verified')->name('orders.')->group(function () {
        Route::post('/{order}/pay', [App\\Http\\Controllers\\OrderController::class, 'pay'])->name('pay')->middleware('signed');
    });
});
`,
      'app/Http/Controllers/OrderController.php': '<?php\nnamespace App\\Http\\Controllers;\n\nclass OrderController extends Controller\n{\n    public function pay() {}\n}\n',
    });
    expect(node(map, 'route:api:POST /api/v1/orders/{}/pay')).toMatchObject({
      contexts: ['api'],
      certainty: 'inferred',
      reason: 'Laravel convention: routes/api.php is served under /api',
      attrs: { middleware: ['api', 'AuthScope', 'throttle:60,1', 'verified', 'signed'], routeName: 'v1.orders.pay' },
    });
  });

  it('3. keeps controllers that share the short name apart, and one action on two routes as two routes', () => {
    const map = repo({
      'app/Providers/RouteServiceProvider.php': provider([
        { module: 'AdminApi', prefix: '/admin' },
        { module: 'SellerApi', prefix: '/seller' },
      ]),
      'app/Http/Modules/AdminApi/routes.php': `<?php
Route::get('/products', [App\\Http\\Modules\\AdminApi\\Products\\Controller::class, 'list']);
Route::get('/products/all', [App\\Http\\Modules\\AdminApi\\Products\\Controller::class, 'list']);
`,
      'app/Http/Modules/SellerApi/routes.php': "<?php\nRoute::get('/products/{model}', [App\\Http\\Modules\\SellerApi\\Products\\Controller::class, 'single']);\n",
      'app/Http/Modules/AdminApi/Products/Controller.php': controller('App\\Http\\Modules\\AdminApi\\Products', { list: '' }, useBase),
      'app/Http/Modules/SellerApi/Products/Controller.php': controller('App\\Http\\Modules\\SellerApi\\Products', { single: '' }, useBase),
    });
    expect(ids(map, 'controller')).toEqual(['controller:api:App\\Http\\Controllers\\Controller', `controller:api:${ctl('AdminApi', 'Products')}`, `controller:api:${ctl('SellerApi', 'Products')}`]);
    expect(edgeList(map, 'handled-by')).toEqual([
      `route:api:GET /admin/products -handled-by-> ${action('AdminApi', 'Products', 'list')}`,
      `route:api:GET /admin/products/all -handled-by-> ${action('AdminApi', 'Products', 'list')}`,
      `route:api:GET /seller/products/{} -handled-by-> ${action('SellerApi', 'Products', 'single')}`,
    ]);
    expect(node(map, action('SellerApi', 'Products', 'single')).contexts).toEqual(['seller']);
  });

  it('4. reads every verb, match and any, and expands resource and apiResource as inferred routes', () => {
    const map = repo({
      'routes/web.php': `<?php
use App\\Http\\Controllers\\PhotoController;

Route::match(['get', 'post'], '/search', [PhotoController::class, 'search']);
Route::any('/hook', [PhotoController::class, 'hook']);
Route::options('/photos', fn () => null);
Route::resource('photos', PhotoController::class)->only(['index', 'show', 'edit']);
Route::apiResource('albums.photos', PhotoController::class)->except(['destroy']);
Route::view('/about', 'about');
Route::patch('/p', 'PhotoController@hook');
`,
      'app/Http/Controllers/PhotoController.php': '<?php\nnamespace App\\Http\\Controllers;\n\nclass PhotoController extends Controller\n{\n    public function index() {}\n    public function show() {}\n}\n',
    });
    expect(ids(map, 'route')).toEqual([
      'route:api:ANY /hook',
      'route:api:GET /about',
      'route:api:GET /albums/{}/photos',
      'route:api:GET /albums/{}/photos/{}',
      'route:api:GET /photos',
      'route:api:GET /photos/{}',
      'route:api:GET /photos/{}/edit',
      'route:api:GET /search',
      'route:api:OPTIONS /photos',
      'route:api:PATCH /albums/{}/photos/{}',
      'route:api:PATCH /p',
      'route:api:POST /albums/{}/photos',
      'route:api:POST /search',
      'route:api:PUT /albums/{}/photos/{}',
    ]);
    expect(node(map, 'route:api:GET /photos/{}')).toMatchObject({ name: 'GET /photos/{photo}', certainty: 'inferred', reason: 'expanded from Route::resource' });
    expect(node(map, 'route:api:GET /albums/{}/photos/{}').name).toBe('GET /albums/{album}/photos/{photo}');
    // edit is not declared: the action exists but is uncertain.
    expect(node(map, 'action:api:App\\Http\\Controllers\\PhotoController@edit')).toMatchObject({ certainty: 'uncertain', reason: 'the method is not declared in this class (inherited or magic)' });
    expect(node(map, 'route:api:OPTIONS /photos').attrs['handler']).toBe('closure');
    // PhotoController@hook without a group namespace is read as written: a class the scan does not know.
    expect(unresolvedList(map)).toContain('route routes/web.php:10 PhotoController@hook');
  });

  it('5. marks routes registered only in an environment, in a loop or under a computed prefix as uncertain', () => {
    const map = repo({
      'routes/web.php': `<?php
Route::get('/ok', fn () => 1);
if (app()->environment('local')) {
    Route::prefix('/mails')->group(function () {
        Route::get('/', fn () => 1);
    });
} else {
    Route::get('/prod', fn () => 1);
}
foreach (['a', 'b'] as $name) {
    Route::get('/loop', fn () => 1);
}
Route::get($dynamic, fn () => 1);
`,
    });
    expect(node(map, 'route:api:GET /ok').certainty).toBe('inferred');
    expect(node(map, 'route:api:GET /mails')).toMatchObject({ certainty: 'uncertain', reason: 'registered only in the local environment' });
    expect(node(map, 'route:api:GET /prod')).toMatchObject({ certainty: 'uncertain', reason: 'registered only when a condition does not hold' });
    expect(node(map, 'route:api:GET /loop')).toMatchObject({ certainty: 'uncertain', reason: 'registered in a loop: the paths may differ at runtime' });
    expect(unresolvedList(map)).toContain('route routes/web.php:13 Route::get($dynamic)');
  });
});

describe('Laravel classes and what they use', () => {
  it('6. resolves grouped and aliased imports, and records new, static, container, injection and dispatch uses', () => {
    const map = repo({
      'app/Providers/RouteServiceProvider.php': provider([{ module: 'AdminApi', prefix: '/admin' }]),
      'app/Http/Modules/AdminApi/routes.php': "<?php\nRoute::post('/orders', [App\\Http\\Modules\\AdminApi\\Orders\\Controller::class, 'create']);\n",
      'app/Http/Modules/AdminApi/Orders/Controller.php': `<?php

namespace App\\Http\\Modules\\AdminApi\\Orders;

use App\\Http\\Controllers\\{
    Controller as BaseController,
};
use App\\Models\\{
    Order,
    Schemes\\Base,
};
use App\\Services\\NumberService as Numbers;
use App\\Services\\{PaymentService, MailService};
use App\\Jobs\\SendInvoice;
use App\\Jobs\\Notify;
use Illuminate\\Http\\Request;

class Controller extends BaseController
{
    private MailService $mail;

    public function __construct(private readonly PaymentService $payments, MailService $mailer)
    {
        $this->mail = $mailer;
    }

    public function create(Request $request, Order $order)
    {
        $number = app(Numbers::class)->next();
        $copy = new Order();
        Order::query()->where('x', 1);
        $this->payments->charge($order);
        $this->mail->send();
        dispatch(new SendInvoice($order));
        Notify::dispatch($order);
        $class = 'X';
        new $class();
        $class::make();
        return resolve($name);
    }
}
`,
      'app/Models/Order.php': model('Order'),
      'app/Services/NumberService.php': '<?php\nnamespace App\\Services;\n\nclass NumberService\n{\n}\n',
      'app/Services/PaymentService.php': '<?php\nnamespace App\\Services;\n\nclass PaymentService\n{\n}\n',
      'app/Services/MailService.php': '<?php\nnamespace App\\Services;\n\nclass MailService\n{\n}\n',
      'app/Jobs/SendInvoice.php': '<?php\nnamespace App\\Jobs;\n\nclass SendInvoice\n{\n}\n',
      'app/Jobs/Notify.php': '<?php\nnamespace App\\Jobs;\n\nclass Notify\n{\n}\n',
    });
    const create = action('AdminApi', 'Orders', 'create');
    expect(edgeList(map, 'uses').filter((edge) => edge.startsWith(create))).toEqual([
      `${create} -uses(dispatch)-> class:api:App\\Jobs\\Notify`,
      `${create} -uses(dispatch)-> class:api:App\\Jobs\\SendInvoice`,
      `${create} -uses(injection)-> class:api:App\\Services\\MailService`,
      `${create} -uses(container)-> class:api:App\\Services\\NumberService`,
      `${create} -uses(injection)-> class:api:App\\Services\\PaymentService`,
      `${create} -uses(new)-> model:api:App\\Models\\Order`,
      `${create} -uses(parameter)-> model:api:App\\Models\\Order`,
      `${create} -uses(static)-> model:api:App\\Models\\Order`,
    ]);
    // The constructor's injections belong to the controller itself.
    expect(edgeList(map, 'uses').filter((edge) => edge.startsWith('controller:'))).toEqual([
      `controller:api:${ctl('AdminApi', 'Orders')} -uses(injection)-> class:api:App\\Services\\MailService`,
      `controller:api:${ctl('AdminApi', 'Orders')} -uses(injection)-> class:api:App\\Services\\PaymentService`,
    ]);
    expect(map.unresolved.filter((item) => item.kind === 'use').map((item) => `${item.line} ${item.text}`)).toEqual(['37 new $class', '38 $class::make()', '39 app($name)']);
    expect(node(map, 'class:api:App\\Jobs\\SendInvoice').attrs['role']).toBe('job');
  });

  it('7. finds models in app/Models or by extending Model or Authenticatable, with every relation kind', () => {
    const relations = `
    protected $table = 'shop_orders';
    public function customer() { return $this->belongsTo(Customer::class, 'customer_id'); }
    public function items() { return $this->hasMany(\\App\\Models\\Item::class); }
    public function invoice() { return $this->hasOne('App\\Models\\Invoice'); }
    public function tags() { return $this->belongsToMany(Tag::class); }
    public function shipper() { return $this->hasOneThrough(Customer::class, Item::class); }
    public function lines() { return $this->hasManyThrough(Item::class, Invoice::class); }
    public function comments() { return $this->morphMany(Comment::class, 'commentable'); }
    public function image() { return $this->morphOne(Comment::class, 'imageable'); }
    public function labels() { return $this->morphToMany(Tag::class, 'labelable'); }
    public function parent() { return $this->belongsTo(self::class); }
    public function ghost() { return $this->hasMany(Ghost::class); }
    public function dynamic() { return $this->hasMany($this->related); }`;
    const map = repo({
      'app/Models/Order.php': model('Order', relations),
      'app/Models/Item.php': model('Item'),
      'app/Models/Invoice.php': model('Invoice'),
      'app/Models/Tag.php': model('Tag', "    public function orders() { return $this->morphedByMany(Order::class, 'labelable'); }"),
      'app/Models/Comment.php': model('Comment', '    public function commentable() { return $this->morphTo(); }\n    public function subject() { return $this->morphTo(); }'),
      'app/Domain/Customer.php': model('Customer', '', { namespace: 'App\\Models', extends: 'Authenticatable', header: 'use Illuminate\\Foundation\\Auth\\User as Authenticatable;' }),
      'app/Support/Helper.php': '<?php\nnamespace App\\Support;\n\nclass Helper\n{\n}\n',
    });
    expect(ids(map, 'model')).toEqual(['model:api:App\\Models\\Comment', 'model:api:App\\Models\\Customer', 'model:api:App\\Models\\Invoice', 'model:api:App\\Models\\Item', 'model:api:App\\Models\\Order', 'model:api:App\\Models\\Tag']);
    expect(edgeList(map, 'relation')).toEqual([
      'model:api:App\\Models\\Comment -relation(morphTo commentable)-> model:api:App\\Models\\Order',
      'model:api:App\\Models\\Order -relation(morphMany comments)-> model:api:App\\Models\\Comment',
      'model:api:App\\Models\\Order -relation(morphOne image)-> model:api:App\\Models\\Comment',
      'model:api:App\\Models\\Order -relation(belongsTo customer)-> model:api:App\\Models\\Customer',
      'model:api:App\\Models\\Order -relation(hasOneThrough shipper)-> model:api:App\\Models\\Customer',
      'model:api:App\\Models\\Order -relation(hasOne invoice)-> model:api:App\\Models\\Invoice',
      'model:api:App\\Models\\Order -relation(hasMany items)-> model:api:App\\Models\\Item',
      'model:api:App\\Models\\Order -relation(hasManyThrough lines)-> model:api:App\\Models\\Item',
      'model:api:App\\Models\\Order -relation(belongsTo parent)-> model:api:App\\Models\\Order',
      'model:api:App\\Models\\Order -relation(belongsToMany tags)-> model:api:App\\Models\\Tag',
      'model:api:App\\Models\\Order -relation(morphToMany labels)-> model:api:App\\Models\\Tag',
      'model:api:App\\Models\\Tag -relation(morphedByMany orders)-> model:api:App\\Models\\Order',
    ]);
    expect(map.edges.find((edge) => edge.label === 'morphTo commentable')).toMatchObject({ certainty: 'uncertain' });
    expect(map.unresolved.filter((item) => item.kind === 'relation').map((item) => item.text)).toEqual(['morphTo subject', 'hasMany ghost -> Ghost', 'hasMany() in dynamic']);
  });

  it('8. builds tables from migrations (anonymous and named classes, down() ignored) and stores models in them', () => {
    const migration = (body: string, named = false) =>
      `<?php\nuse Illuminate\\Support\\Facades\\Schema;\nuse Illuminate\\Database\\Migrations\\Migration;\nuse App\\Models\\Order;\n\n${named ? 'class CreateThings extends Migration' : 'return new class extends Migration'}\n{\n    public function up(): void\n    {\n${body}\n    }\n\n    public function down(): void\n    {\n        Schema::dropIfExists('everything');\n    }\n}${named ? '' : ';'}\n`;
    const map = repo({
      'database/migrations/2024_01_01_000000_create_orders.php': migration("        Schema::create('orders', function ($table) {});\n        Schema::create('order_items', function ($table) {});"),
      'database/migrations/2024_01_02_000000_alter_orders.php': migration("        Schema::table(Order::TABLE, function ($table) {});\n        Schema::connection('other')->table('legacy', function ($table) {});", true),
      'database/migrations/2024_01_03_000000_rename.php': migration("        Schema::rename('order_items', 'order_lines');\n        Schema::drop('legacy');"),
      'app/Models/Order.php': model('Order', "    public const TABLE = 'orders';\n    protected $table = self::TABLE;"),
      'app/Models/OrderLine.php': model('OrderLine'),
      'app/Models/Category.php': model('Category'),
    });
    expect(ids(map, 'table')).toEqual(['table:api:categories', 'table:api:legacy', 'table:api:order_items', 'table:api:order_lines', 'table:api:orders']);
    expect(node(map, 'table:api:orders')).toMatchObject({ certainty: 'exact', file: 'database/migrations/2024_01_01_000000_create_orders.php', attrs: { migrations: ['2024_01_01_000000_create_orders.php', '2024_01_02_000000_alter_orders.php'], migrationCount: 2 } });
    expect(node(map, 'table:api:legacy')).toMatchObject({ certainty: 'inferred', attrs: { dropped: true } });
    expect(node(map, 'table:api:order_items').attrs['renamedTo']).toBe('order_lines');
    expect(node(map, 'table:api:categories')).toMatchObject({ certainty: 'uncertain', reason: 'no migration in the scan creates this table' });
    expect(map.nodes.some((entry) => entry.id === 'table:api:everything')).toBe(false);
    expect(map.edges.filter((edge) => edge.kind === 'stored-in').map((edge) => `${edge.from} ${edge.to} ${edge.certainty}`)).toEqual([
      'model:api:App\\Models\\Category table:api:categories inferred',
      'model:api:App\\Models\\Order table:api:orders exact',
      'model:api:App\\Models\\OrderLine table:api:order_lines inferred',
    ]);
    expect(['Person', 'Category', 'Status', 'OrderItem', 'Address', 'DayOff', 'Shelf', 'Equipment', 'URLAlias'].map(conventionalTable)).toEqual(['people', 'categories', 'statuses', 'order_items', 'addresses', 'day_offs', 'shelves', 'equipment', 'url_aliases']);
  });

  it('9. gives other classes a role from their folder, and keeps interfaces, traits and enums as classes', () => {
    const cls = (namespace: string, declaration: string) => `<?php\nnamespace ${namespace};\n\n${declaration}\n{\n}\n`;
    const map = repo({
      'app/Services/Payments/P24Service.php': cls('App\\Services\\Payments', 'class P24Service'),
      'app/Services/Payments/Interfaces/Gateway.php': cls('App\\Services\\Payments\\Interfaces', 'interface Gateway'),
      'app/Jobs/SendMail.php': cls('App\\Jobs', 'final class SendMail'),
      'app/Observers/OrderObserver.php': cls('App\\Observers', 'class OrderObserver'),
      'app/Notifications/Paid.php': cls('App\\Notifications', 'class Paid'),
      'app/Integrations/Fakturownia/Client.php': cls('App\\Integrations\\Fakturownia', 'abstract class Client'),
      'app/KitchenOrders/Planner.php': cls('App\\KitchenOrders', 'class Planner'),
      'app/Enums/Status.php': cls('App\\Enums', 'enum Status: string'),
      'app/Models/Traits/HasLog.php': cls('App\\Models\\Traits', 'trait HasLog'),
    });
    expect(map.nodes.filter((entry) => entry.kind === 'class').map((entry) => `${entry.name}:${entry.attrs['role']}${entry.attrs['type'] === undefined ? '' : `:${entry.attrs['type']}`}`)).toEqual([
      'Status:enum:enum',
      'Client:integration',
      'SendMail:job',
      'Planner:kitchen-orders',
      'HasLog:trait:trait',
      'Paid:notification',
      'OrderObserver:observer',
      'Gateway:interface:interface',
      'P24Service:service',
    ]);
  });

  it('10. turns missing targets into unresolved items, never dangling edges, and ignores framework classes', () => {
    const map = repo({
      'app/Providers/RouteServiceProvider.php': provider([{ module: 'AdminApi', prefix: '/admin' }]),
      'app/Http/Modules/AdminApi/routes.php': `<?php
Route::get('/a', [App\\Http\\Modules\\AdminApi\\Missing\\Controller::class, 'list']);
Route::get('/b', [Vendor\\Package\\Controller::class, 'list']);
Route::get('/c', [App\\Http\\Modules\\AdminApi\\Real\\Controller::class, 'list']);
Route::get('/c', [App\\Http\\Modules\\AdminApi\\Real\\Controller::class, 'list']);
`,
      'app/Http/Modules/AdminApi/Real/Controller.php': controller('App\\Http\\Modules\\AdminApi\\Real', { list: '        new \\App\\Services\\Gone();\n        \\Illuminate\\Support\\Facades\\DB::table("x");\n        Str::of("x");' }, `${useBase}\nuse Illuminate\\Support\\Str;`),
      'app/Http/Modules/AdminApi/Orphan.php': "<?php\nnamespace App\\Http\\Modules\\AdminApi;\n\nclass Orphan\n{\n}\n",
    });
    const known = new Set(ids(map));
    for (const edge of map.edges) {
      expect(known.has(edge.from), edge.from).toBe(true);
      expect(known.has(edge.to), edge.to).toBe(true);
    }
    expect(unresolvedList(map)).toEqual([
      'use app/Http/Modules/AdminApi/Real/Controller.php:12 App\\Services\\Gone',
      'route app/Http/Modules/AdminApi/routes.php:2 Controller@list',
      'route app/Http/Modules/AdminApi/routes.php:3 Controller@list',
      'route app/Http/Modules/AdminApi/routes.php:5 GET /admin/c',
    ]);
    expect(map.unresolved.find((item) => item.line === 3)?.reason).toBe('the controller is outside the scanned code (a package or the framework)');
    expect(map.unresolved.find((item) => item.line === 5)?.reason).toBe('the same method and path are registered at app/Http/Modules/AdminApi/routes.php:4; at runtime the later registration wins');
  });
});

describe('the Laravel extractor on its own', () => {
  it('records facts as plain JSON: names and lines, never values', () => {
    const facts = extractLaravel(
      'app/Models/User.php',
      "<?php\nnamespace App\\Models;\n\nclass User extends Model\n{\n    protected $hidden = ['password'];\n    private const SECRET = 'not-a-table';\n    public const TABLE_NAME = 'users';\n    public function posts() { return $this->hasMany(Post::class); }\n}\n",
      { maxDepth: 200 },
    );
    expect(JSON.parse(JSON.stringify(facts))).toEqual(facts);
    expect(JSON.stringify(facts)).not.toContain('password');
    expect(JSON.stringify(facts)).not.toContain('not-a-table');
    expect(facts.classes[0]).toMatchObject({ fqcn: 'App\\Models\\User', extends: 'App\\Models\\Model', tableConstants: { TABLE_NAME: 'users' } });
  });
});
