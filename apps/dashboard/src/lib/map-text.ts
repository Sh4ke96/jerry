import type { FlowActorKind, FlowBlockKind, MapCertainty, MapEdgeKind, MapNodeKind } from '@jerry/contracts';
import type { HumanLanguage } from './human-text';

/**
 * The labels of the project map, in Polish and English, chosen by the user's language setting. The
 * map is read by people who do not read code, so every kind, link and state has a plain name here;
 * names, paths and files from the scanned code are shown as they are, never translated.
 */

/** The context ids the dashboard has its own label for; others show the name the project gives them. */
export type KnownContext = 'admin' | 'seller' | 'customer' | 'public' | 'auth';

/** Every label of one language. A `{name}` in a label is filled in with `fill` from human-text. */
export interface MapText {
  title: string;
  /** `{scope}`: the repository or workspace name. */
  titleOf: string;
  kind: Record<MapNodeKind, { one: string; many: string }>;
  /** Roles of classes as the scanner names them; an unknown role is shown as written. */
  role: Record<string, string>;
  /** A link read from its start ("uses") and from its end ("used by"). */
  edge: Record<MapEdgeKind, { out: string; in: string }>;
  certainty: Record<MapCertainty, { label: string; hint: string }>;
  context: Record<KnownContext, string>;
  levels: {
    contexts: string;
    contextsHint: string;
    group: string;
    node: string;
    paths: string;
    unresolved: string;
    unlinked: string;
    up: string;
  };
  groups: {
    contextHint: string;
    /** Counts on a part's card; `{count}` is the number. */
    routes: string;
    models: string;
    nodes: string;
    shared: string;
    sharedHint: string;
    none: string;
    noneHint: string;
    repository: string;
    repositoryHint: string;
    /** Headings inside a group. */
    routeGroup: string;
    otherClasses: string;
    empty: string;
  };
  state: {
    /** `{ago}` is a phrase like "3 min ago" from agoText. */
    scanned: string;
    justNow: string;
    /** How long ago, in minutes, hours or days. */
    minutesAgo: string;
    hoursAgo: string;
    daysAgo: string;
    stale: string;
    staleHint: string;
    scanning: string;
    scanningHint: string;
    firstScan: string;
    incomplete: string;
    incompleteHint: string;
    truncated: string;
    truncatedHint: string;
    neverScanned: string;
    neverScannedHint: string;
    nothingToMap: string;
    nothingToMapHint: string;
    notServed: string;
    lastError: string;
    loading: string;
    loadFailed: string;
    /** Unreadable files: how many. */
    unreadable: string;
    duration: string;
  };
  actions: {
    rescan: string;
    scan: string;
    open: string;
    showPaths: string;
    tableView: string;
    listView: string;
    unresolved: string;
    unlinkedRequests: string;
    unlinkedRoutes: string;
  };
  search: {
    label: string;
    placeholder: string;
    context: string;
    allContexts: string;
    /** The number of matches, announced after every change of the search or filter. */
    results: string;
    resultsCapped: string;
    noResults: string;
    resultsHeading: string;
  };
  node: {
    kind: string;
    contexts: string;
    noContext: string;
    file: string;
    certainty: string;
    reason: string;
    attributes: string;
    relations: string;
    noRelations: string;
    controllerPaths: string;
    missing: string;
    /** In place of the other end of a link from an item to itself. */
    self: string;
    attr: Record<string, string>;
    /** `{name}, {kind}`, `{incoming}`, `{outgoing}`: the accessible name of a node in the diagram. */
    aria: string;
    ariaUncertain: string;
  };
  paths: {
    /** `{name}` is the item the paths run through. */
    heading: string;
    hint: string;
    /** How many paths were found. */
    count: string;
    capped: string;
    none: string;
    diagram: string;
    /** Said instead of a diagram too large to read: `{count}` items, `{max}` the limit. */
    tooBig: string;
    diagramLabel: string;
    uncertainLink: string;
    inferredLink: string;
    path: string;
  };
  /** Zooming and moving a diagram. */
  zoom: {
    toolbar: string;
    zoomIn: string;
    zoomOut: string;
    fit: string;
    actual: string;
    /** The current zoom: `{percent}`. */
    value: string;
    /** The scrollable area's name: `{name}` is the diagram's name. */
    region: string;
    hint: string;
  };
  legend: {
    heading: string;
    kinds: string;
    certainties: string;
    dashed: string;
  };
  issues: {
    unresolvedHint: string;
    unlinkedHint: string;
    requests: string;
    routes: string;
    none: string;
    line: string;
    unresolvedKind: Record<string, string>;
  };
  card: {
    description: string;
    notScanned: string;
    notServed: string;
    /** Unresolved items on the card: how many. */
    unresolved: string;
  };
  table: {
    caption: string;
    name: string;
    kind: string;
    contexts: string;
    file: string;
    certainty: string;
  };
  /**
   * Business flows (layer 2): Claude's account of how something works, in steps that point at the
   * map. The flow's own title, summary and steps are shown as written, never translated.
   */
  flows: {
    heading: string;
    hint: string;
    /** The header's link: `{count}` flows. */
    link: string;
    cardTitle: string;
    cardHint: string;
    /** `{count}`: every flow of the scope. */
    showAll: string;
    /** `{count}` steps of a flow. */
    steps: string;
    draft: string;
    accepted: string;
    /** The label next to a flow page's title. */
    claudesAccount: string;
    acceptedLabel: string;
    /** `{ago}` from agoText. */
    acceptedAgo: string;
    createdAgo: string;
    fresh: string;
    freshHint: string;
    stale: string;
    staleHint: string;
    checking: string;
    checkingHint: string;
    staleHeading: string;
    mapStale: string;
    author: string;
    authorIndependent: string;
    authorMain: string;
    state: string;
    freshness: string;
    empty: string;
    /** What /jerry:flows does, in one sentence. */
    emptyHint: string;
    command: string;
    copy: string;
    copied: string;
    /** `{command}`: shown when the browser refuses the clipboard. */
    copyByHand: string;
    notServed: string;
    loading: string;
    loadFailed: string;
    missing: string;
    summary: string;
    actors: string;
    stepsHeading: string;
    /** `{number}`: the step's position. */
    stepNumber: string;
    /** `{reason}`: why the flow continues there without a map link. */
    jump: string;
    /** The story's list of where a block leads (accessible name). */
    branches: string;
    /** `{label}`: the arrow's label as written (a decision's answer), `{number}`: the step it leads to. */
    branchIf: string;
    /** As branchIf, for an arrow that leads back to an earlier step. */
    branchBackIf: string;
    /** `{number}`: the step an unlabelled arrow leads to. */
    branchNext: string;
    branchBack: string;
    /** The flowchart section's heading. */
    chart: string;
    /** The flowchart's accessible name. */
    chartLabel: string;
    /** How to move through the flowchart with the keyboard. */
    chartKeys: string;
    chartEmpty: string;
    /** `{blocks}` and `{arrows}` of the flow, `{maxBlocks}` and `{maxArrows}` the limits. */
    chartTooBig: string;
    /** A block's accessible name: `{number}`, `{kind}` from blockKind, `{text}` as written. */
    chartBlock: string;
    /** Where a block leads, in its accessible name: `{number}`, after the arrow's label if any. */
    chartTo: string;
    chartBackTo: string;
    /** Drawn on an arrow that leads back: `{number}`. */
    chartBack: string;
    /** An arrow's title: `{from}` and `{to}` are step numbers. */
    chartArrow: string;
    /** A flow stored as a list of steps before flowcharts, drawn as a straight chain. */
    formatList: string;
    /** The kind of a block in words: the shape and this word carry it, never colour alone. */
    blockKind: Record<FlowBlockKind, string>;
    nodes: string;
    nodeGone: string;
    /** `{count}` pieces of evidence. */
    evidence: string;
    notCovered: string;
    notCoveredNone: string;
    diagram: string;
    diagramLabel: string;
    diagramEmpty: string;
    /** `{count}` items, `{max}` the limit. */
    tooBig: string;
    accept: string;
    /** `{id}`: the flow id. */
    acceptTitle: string;
    acceptBody: string;
    acceptConfirm: string;
    delete: string;
    deleteTitle: string;
    deleteBody: string;
    deleteConfirm: string;
    acceptedNotice: string;
    deletedNotice: string;
    actionFailed: string;
    throughNode: string;
    throughNodeNone: string;
    actor: Record<FlowActorKind, string>;
  };
}

const EN: MapText = {
  title: 'Project map',
  titleOf: 'Project map: {scope}',
  kind: {
    route: { one: 'API route', many: 'API routes' },
    action: { one: 'controller action', many: 'controller actions' },
    controller: { one: 'controller', many: 'controllers' },
    class: { one: 'class', many: 'classes' },
    model: { one: 'data model', many: 'data models' },
    table: { one: 'database table', many: 'database tables' },
    page: { one: 'page', many: 'pages' },
    module: { one: 'front-end file', many: 'front-end files' },
    request: { one: 'API request function', many: 'API request functions' },
    endpoint: { one: 'endpoint entry', many: 'endpoint entries' },
  },
  role: {
    service: 'services',
    job: 'background jobs',
    observer: 'observers',
    listener: 'event listeners',
    event: 'events',
    policy: 'access policies',
    command: 'console commands',
    middleware: 'middleware',
    request: 'form validation',
    resource: 'API resources',
    mail: 'e-mails',
    notification: 'notifications',
    repository: 'repositories',
    other: 'other classes',
  },
  edge: {
    'handled-by': { out: 'handled by', in: 'handles' },
    'member-of': { out: 'part of', in: 'actions' },
    uses: { out: 'uses', in: 'used by' },
    relation: { out: 'relations', in: 'related from' },
    'stored-in': { out: 'stored in table', in: 'stores' },
    imports: { out: 'imports', in: 'imported by' },
    calls: { out: 'calls', in: 'called by' },
    requests: { out: 'requests the endpoint', in: 'requested by' },
    'calls-api': { out: 'calls the API route', in: 'called from the front end by' },
  },
  certainty: {
    exact: { label: 'exact', hint: 'read as written in the code' },
    inferred: { label: 'inferred', hint: 'derived by a rule, such as a naming convention' },
    uncertain: { label: 'uncertain', hint: 'a guess: check it in the code' },
  },
  context: { admin: 'Admin', seller: 'Seller', customer: 'Shop customer', public: 'Public', auth: 'Sign-in' },
  levels: {
    contexts: 'Parts of the system',
    contextsHint: 'Who the parts serve, and what each one reaches. Open one to see its modules.',
    group: 'Modules',
    node: 'Details',
    paths: 'Paths',
    unresolved: 'What the scanner could not resolve',
    unlinked: 'Unlinked requests and routes',
    up: 'Up one level',
  },
  groups: {
    contextHint: 'API routes mounted for this part of the system',
    routes: '{count} API routes',
    models: '{count} data models reached',
    nodes: '{count} items',
    shared: 'Shared',
    sharedHint: 'Data models, classes and tables used by several parts',
    none: 'Not reached from any part',
    noneHint: 'Items no route of a known part leads to',
    repository: 'Front end',
    repositoryHint: 'Pages and the API request functions they call',
    routeGroup: 'Routes under {prefix}',
    otherClasses: 'other classes',
    empty: 'Nothing here.',
  },
  state: {
    scanned: 'scanned {ago}',
    justNow: 'just now',
    minutesAgo: '{count} min ago',
    hoursAgo: '{count} h ago',
    daysAgo: '{count} days ago',
    stale: 'out of date',
    staleHint: 'Files changed since the scan; a new scan starts by itself.',
    scanning: 'scanning',
    scanningHint: 'A scan is running; the map shown is the previous one.',
    firstScan: 'Scanning… The first map of a large project takes a while; this page updates by itself.',
    incomplete: 'incomplete',
    incompleteHint: 'A limit stopped the scan: some files are missing from the map.',
    truncated: 'truncated',
    truncatedHint: 'Too many files: the scan stopped before reading all of them.',
    neverScanned: 'Not scanned yet',
    neverScannedHint: 'JERRY reads the code without running anything and writes nothing into the repository.',
    nothingToMap: 'Nothing to map here',
    nothingToMapHint: 'No Laravel or Next.js code was found.',
    notServed: 'This JERRY Core does not serve the project map yet.',
    lastError: 'The last scan failed',
    loading: 'Loading the map…',
    loadFailed: 'The map could not be loaded',
    unreadable: '{count} file(s) could not be read',
    duration: 'scan took {seconds} s',
  },
  actions: {
    rescan: 'Rescan',
    scan: 'Scan',
    open: 'Open the map',
    showPaths: 'Show all paths through this',
    tableView: 'Table view',
    listView: 'List view',
    unresolved: 'Unresolved: {count}',
    unlinkedRequests: 'Unlinked requests: {count}',
    unlinkedRoutes: 'Routes no front end calls: {count}',
  },
  search: {
    label: 'Search the map',
    placeholder: 'Name, path or file…',
    context: 'Part of the system',
    allContexts: 'All parts',
    results: '{count} results',
    resultsCapped: 'The first {count} are shown: narrow the search.',
    noResults: 'Nothing matches.',
    resultsHeading: 'Search results',
  },
  node: {
    kind: 'What it is',
    contexts: 'Parts of the system',
    noContext: 'none',
    file: 'Where in the code',
    certainty: 'How sure',
    reason: 'Why',
    attributes: 'Details',
    relations: 'Links',
    noRelations: 'No links found.',
    controllerPaths: 'The paths through the actions of this controller.',
    missing: 'This item is not in the map (any more).',
    self: 'to itself',
    attr: { method: 'method', path: 'address', table: 'table', role: 'role', middleware: 'middleware', name: 'route name', prefix: 'prefix', export: 'function', enum: 'endpoint list' },
    aria: '{name}, {kind}, {incoming} incoming and {outgoing} outgoing links',
    ariaUncertain: 'uncertain',
  },
  paths: {
    heading: 'All paths through {name}',
    hint: 'From the page a person uses to the table the data lands in. Each step links to its details.',
    count: '{count} paths',
    capped: 'Only the first paths are shown.',
    none: 'No path runs through this item.',
    diagram: 'Diagram',
    tooBig: 'The paths touch {count} items: more than {max} do not fit a readable diagram. The list above shows them all.',
    diagramLabel: 'Diagram of the paths, columns from pages to tables',
    uncertainLink: 'uncertain link',
    inferredLink: 'inferred link',
    path: 'Path {number}',
  },
  zoom: {
    toolbar: 'Diagram zoom',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fit: 'Fit',
    actual: '100%',
    value: 'Zoom: {percent}%',
    region: '{name}: area to move and zoom',
    hint: 'Drag or scroll to move (Shift + wheel: sideways), Ctrl + wheel zooms. On the area: + and − zoom, 0 resets, F fits, arrows move.',
  },
  legend: {
    heading: 'Legend',
    kinds: 'Kinds',
    certainties: 'Certainty',
    dashed: 'A dashed line is an uncertain link; it is also marked in words.',
  },
  issues: {
    unresolvedHint: 'What the scanner saw but could not turn into an item or a link, for example a route built at runtime. Nothing is dropped silently.',
    unlinkedHint: 'Front-end requests that match no API route, and API routes no front-end request reaches.',
    requests: 'Requests without an API route',
    routes: 'API routes no front end calls',
    none: 'None.',
    line: 'line {line}',
    unresolvedKind: { route: 'route', use: 'use of a class', relation: 'relation', import: 'import', request: 'request', link: 'link', file: 'file', other: 'other' },
  },
  card: {
    description: 'How the project is built: its parts, models, routes, pages and the paths between them.',
    notScanned: 'Not scanned yet: open the map to scan.',
    notServed: 'This JERRY Core does not serve the project map yet.',
    unresolved: '{count} unresolved',
  },
  table: {
    caption: 'The same items as a table',
    name: 'Name',
    kind: 'Kind',
    contexts: 'Parts',
    file: 'File',
    certainty: 'Certainty',
  },
  flows: {
    heading: 'Flows',
    hint: 'How the project works, step by step, as Claude described it from the code. Each step points at items of the map, with the lines it is read from.',
    link: 'Flows: {count}',
    cardTitle: 'Business flows',
    cardHint: 'How things happen in the project (ordering, paying, delivery…), described in plain words with evidence from the code.',
    showAll: 'All flows ({count})',
    steps: '{count} steps',
    draft: 'draft: Claude’s account',
    accepted: 'accepted by you',
    claudesAccount: 'Claude’s account',
    acceptedLabel: 'Accepted by you',
    acceptedAgo: 'accepted {ago}',
    createdAgo: 'written {ago}',
    fresh: 'up to date',
    freshHint: 'Every cited file and map item is as it was when the flow was written.',
    stale: 'cited code changed',
    staleHint: 'Something the flow points at changed since it was written: read it again before relying on it.',
    checking: 'checking: the map is being rescanned',
    checkingHint: 'JERRY checks the flow again when the scan ends.',
    staleHeading: 'The code this flow points at changed since it was written',
    mapStale: 'The map is out of date: flows are checked again after the next scan.',
    author: 'Written by',
    authorIndependent: 'flow analyst, independent',
    authorMain: 'main session, not independent',
    state: 'State',
    freshness: 'Up to date?',
    empty: 'No flows described yet.',
    emptyHint: 'In Claude Code, /jerry:flows proposes the flows worth describing, asks you which ones, and runs read-only flow analysts that describe them with evidence; JERRY checks every cited item and line.',
    command: 'Command in Claude Code',
    copy: 'Copy',
    copied: 'Copied',
    copyByHand: 'Copy it by hand: {command}',
    notServed: 'This JERRY Core does not serve flows yet.',
    loading: 'Loading the flows…',
    loadFailed: 'The flows could not be loaded',
    missing: 'This flow does not exist (any more).',
    summary: 'In short',
    actors: 'Who takes part',
    stepsHeading: 'Steps',
    stepNumber: 'Step {number}',
    jump: 'jump: {reason}',
    branches: 'Where it leads',
    branchIf: 'If {label}: step {number}.',
    branchBackIf: 'If {label}: back to step {number}.',
    branchNext: 'Next: step {number}.',
    branchBack: 'Goes back to step {number}.',
    chart: 'Flowchart',
    chartLabel: 'Flowchart of the flow, from the start at the top',
    chartKeys: 'Keyboard: ↓ follows an arrow, ↑ goes back along one, ← and → move between a decision’s answers, Home goes to the start, Enter shows the step in the list below.',
    chartEmpty: 'This flow has no blocks to draw.',
    chartTooBig: 'This flow has {blocks} blocks and {arrows} arrows: the flowchart draws at most {maxBlocks} blocks and {maxArrows} arrows. The steps below describe all of it.',
    chartBlock: 'Step {number}, {kind}: {text}',
    chartTo: '→ step {number}',
    chartBackTo: '→ back to step {number}',
    chartBack: 'back to step {number}',
    chartArrow: 'From step {from} to step {to}',
    formatList: 'Written as a list of steps before flowcharts: drawn as a straight chain, without branches.',
    blockKind: { start: 'start', input: 'screen or input', action: 'action', decision: 'decision', end: 'end' },
    nodes: 'Map items',
    nodeGone: 'this item is gone from the map',
    evidence: 'show evidence ({count})',
    notCovered: 'What this description does not cover',
    notCoveredNone: 'Claude named nothing this description leaves out.',
    diagram: 'Diagram of the flow’s items',
    diagramLabel: 'Diagram of the items this flow goes through, columns from pages to tables',
    diagramEmpty: 'None of the flow’s items is on the map any more.',
    tooBig: 'The flow touches {count} items: more than {max} do not fit a readable diagram. The steps above list them all.',
    accept: 'Accept',
    acceptTitle: 'Accept flow {id}?',
    acceptBody: 'You confirm that this description matches how the project works. JERRY checked its structure (items, lines, links), not whether the story is true.',
    acceptConfirm: 'Accept the flow',
    delete: 'Delete',
    deleteTitle: 'Delete flow {id}?',
    deleteBody: 'The description is deleted. The code and the map do not change.',
    deleteConfirm: 'Delete the flow',
    acceptedNotice: 'Flow {id} accepted.',
    deletedNotice: 'Flow {id} deleted.',
    actionFailed: 'The change was not made',
    throughNode: 'Flows through this item',
    throughNodeNone: 'No described flow goes through this item.',
    actor: { customer: 'customer', admin: 'administrator', seller: 'seller', system: 'system', external: 'external service' },
  },
};

const PL: MapText = {
  title: 'Mapa projektu',
  titleOf: 'Mapa projektu: {scope}',
  kind: {
    route: { one: 'adres API', many: 'adresy API' },
    action: { one: 'akcja kontrolera', many: 'akcje kontrolerów' },
    controller: { one: 'kontroler', many: 'kontrolery' },
    class: { one: 'klasa', many: 'klasy' },
    model: { one: 'model danych', many: 'modele danych' },
    table: { one: 'tabela w bazie', many: 'tabele w bazie' },
    page: { one: 'strona', many: 'strony' },
    module: { one: 'plik front-endu', many: 'pliki front-endu' },
    request: { one: 'funkcja wywołująca API', many: 'funkcje wywołujące API' },
    endpoint: { one: 'wpis listy adresów', many: 'wpisy listy adresów' },
  },
  role: {
    service: 'serwisy',
    job: 'zadania w tle',
    observer: 'obserwatory',
    listener: 'nasłuchiwacze zdarzeń',
    event: 'zdarzenia',
    policy: 'reguły dostępu',
    command: 'polecenia konsoli',
    middleware: 'middleware',
    request: 'walidacja formularzy',
    resource: 'zasoby API',
    mail: 'e-maile',
    notification: 'powiadomienia',
    repository: 'repozytoria',
    other: 'inne klasy',
  },
  edge: {
    'handled-by': { out: 'obsługuje go', in: 'obsługuje' },
    'member-of': { out: 'należy do', in: 'akcje' },
    uses: { out: 'używa', in: 'używany przez' },
    relation: { out: 'relacje', in: 'powiązany z' },
    'stored-in': { out: 'zapisywany w tabeli', in: 'przechowuje' },
    imports: { out: 'importuje', in: 'importowany przez' },
    calls: { out: 'wywołuje', in: 'wywoływany przez' },
    requests: { out: 'odwołuje się do wpisu', in: 'używany przez funkcję' },
    'calls-api': { out: 'wywołuje adres API', in: 'wywoływany z front-endu przez' },
  },
  certainty: {
    exact: { label: 'pewne', hint: 'odczytane wprost z kodu' },
    inferred: { label: 'wywnioskowane', hint: 'wynika z reguły, np. konwencji nazw' },
    uncertain: { label: 'niepewne', hint: 'przypuszczenie: sprawdź w kodzie' },
  },
  context: { admin: 'Admin', seller: 'Sprzedawca', customer: 'Klient sklepu', public: 'Publiczne', auth: 'Logowanie' },
  levels: {
    contexts: 'Części systemu',
    contextsHint: 'Komu służą poszczególne części i do czego docierają. Otwórz jedną, aby zobaczyć jej moduły.',
    group: 'Moduły',
    node: 'Szczegóły',
    paths: 'Ścieżki',
    unresolved: 'Czego skaner nie rozpoznał',
    unlinked: 'Niepowiązane wywołania i adresy',
    up: 'Poziom wyżej',
  },
  groups: {
    contextHint: 'Adresy API tej części systemu',
    routes: 'adresy API: {count}',
    models: 'modele danych, do których dociera: {count}',
    nodes: 'elementy: {count}',
    shared: 'Wspólne',
    sharedHint: 'Modele danych, klasy i tabele używane przez kilka części',
    none: 'Poza częściami systemu',
    noneHint: 'Elementy, do których nie prowadzi żaden adres znanej części',
    repository: 'Front-end',
    repositoryHint: 'Strony i funkcje, którymi wywołują API',
    routeGroup: 'Adresy pod {prefix}',
    otherClasses: 'inne klasy',
    empty: 'Nic tu nie ma.',
  },
  state: {
    scanned: 'przeskanowano {ago}',
    justNow: 'przed chwilą',
    minutesAgo: '{count} min temu',
    hoursAgo: '{count} godz. temu',
    daysAgo: '{count} dni temu',
    stale: 'nieaktualna',
    staleHint: 'Od skanu zmieniły się pliki; nowy skan rusza sam.',
    scanning: 'skanowanie',
    scanningHint: 'Trwa skan; widzisz poprzednią mapę.',
    firstScan: 'Skanowanie… Pierwsza mapa dużego projektu powstaje chwilę; strona odświeży się sama.',
    incomplete: 'niepełna',
    incompleteHint: 'Skan zatrzymał limit: części plików brakuje na mapie.',
    truncated: 'przycięta',
    truncatedHint: 'Za dużo plików: skan skończył się przed przeczytaniem wszystkich.',
    neverScanned: 'Jeszcze nie przeskanowano',
    neverScannedHint: 'JERRY czyta kod bez uruchamiania czegokolwiek i niczego nie zapisuje w repozytorium.',
    nothingToMap: 'Nie ma tu czego mapować',
    nothingToMapHint: 'Nie znaleziono kodu Laravel ani Next.js.',
    notServed: 'Ten JERRY Core nie udostępnia jeszcze mapy projektu.',
    lastError: 'Ostatni skan się nie udał',
    loading: 'Wczytywanie mapy…',
    loadFailed: 'Nie udało się wczytać mapy',
    unreadable: 'nie udało się przeczytać plików: {count}',
    duration: 'skan trwał {seconds} s',
  },
  actions: {
    rescan: 'Skanuj ponownie',
    scan: 'Skanuj',
    open: 'Otwórz mapę',
    showPaths: 'Pokaż wszystkie ścieżki przez ten element',
    tableView: 'Widok tabeli',
    listView: 'Widok listy',
    unresolved: 'Nierozpoznane: {count}',
    unlinkedRequests: 'Wywołania bez adresu: {count}',
    unlinkedRoutes: 'Adresy, których nie wywołuje front-end: {count}',
  },
  search: {
    label: 'Szukaj na mapie',
    placeholder: 'Nazwa, adres lub plik…',
    context: 'Część systemu',
    allContexts: 'Wszystkie części',
    results: 'wyniki: {count}',
    resultsCapped: 'Pokazano pierwsze {count}: zawęź wyszukiwanie.',
    noResults: 'Nic nie pasuje.',
    resultsHeading: 'Wyniki wyszukiwania',
  },
  node: {
    kind: 'Co to jest',
    contexts: 'Części systemu',
    noContext: 'brak',
    file: 'Gdzie w kodzie',
    certainty: 'Pewność',
    reason: 'Dlaczego',
    attributes: 'Szczegóły',
    relations: 'Powiązania',
    noRelations: 'Nie znaleziono powiązań.',
    controllerPaths: 'Ścieżki przez akcje tego kontrolera.',
    missing: 'Tego elementu nie ma (już) na mapie.',
    self: 'do samego siebie',
    attr: { method: 'metoda', path: 'adres', table: 'tabela', role: 'rola', middleware: 'middleware', name: 'nazwa adresu', prefix: 'prefiks', export: 'funkcja', enum: 'lista adresów' },
    aria: '{name}, {kind}, powiązania przychodzące: {incoming}, wychodzące: {outgoing}',
    ariaUncertain: 'niepewne',
  },
  paths: {
    heading: 'Wszystkie ścieżki przez {name}',
    hint: 'Od strony, której używa człowiek, do tabeli, w której lądują dane. Każdy krok prowadzi do swoich szczegółów.',
    count: 'ścieżki: {count}',
    capped: 'Pokazano tylko pierwsze ścieżki.',
    none: 'Przez ten element nie biegnie żadna ścieżka.',
    diagram: 'Diagram',
    tooBig: 'Ścieżki obejmują {count} elementów: ponad {max} nie zmieści się w czytelnym diagramie. Lista powyżej pokazuje wszystkie.',
    diagramLabel: 'Diagram ścieżek, kolumny od stron do tabel',
    uncertainLink: 'niepewne powiązanie',
    inferredLink: 'wywnioskowane powiązanie',
    path: 'Ścieżka {number}',
  },
  zoom: {
    toolbar: 'Powiększenie diagramu',
    zoomIn: 'Przybliż',
    zoomOut: 'Oddal',
    fit: 'Dopasuj',
    actual: '100%',
    value: 'Powiększenie: {percent}%',
    region: '{name}: obszar do przesuwania i powiększania',
    hint: 'Przeciągnij albo przewiń, żeby przesunąć (Shift + kółko: w bok), Ctrl + kółko powiększa. Na obszarze: + i − powiększają, 0 przywraca 100%, F dopasowuje, strzałki przesuwają.',
  },
  legend: {
    heading: 'Legenda',
    kinds: 'Rodzaje',
    certainties: 'Pewność',
    dashed: 'Linia przerywana to niepewne powiązanie; jest też opisane słowami.',
  },
  issues: {
    unresolvedHint: 'To, co skaner zobaczył, ale nie umiał zamienić w element ani powiązanie, np. adres budowany w trakcie działania. Nic nie znika bez śladu.',
    unlinkedHint: 'Wywołania z front-endu, które nie pasują do żadnego adresu API, i adresy API, do których nie dociera żadne wywołanie.',
    requests: 'Wywołania bez adresu API',
    routes: 'Adresy API, których nie wywołuje front-end',
    none: 'Brak.',
    line: 'wiersz {line}',
    unresolvedKind: { route: 'adres', use: 'użycie klasy', relation: 'relacja', import: 'import', request: 'wywołanie', link: 'powiązanie', file: 'plik', other: 'inne' },
  },
  card: {
    description: 'Jak zbudowany jest projekt: jego części, modele, adresy, strony i ścieżki między nimi.',
    notScanned: 'Jeszcze nie przeskanowano: otwórz mapę, aby skanować.',
    notServed: 'Ten JERRY Core nie udostępnia jeszcze mapy projektu.',
    unresolved: 'nierozpoznane: {count}',
  },
  table: {
    caption: 'Te same elementy jako tabela',
    name: 'Nazwa',
    kind: 'Rodzaj',
    contexts: 'Części',
    file: 'Plik',
    certainty: 'Pewność',
  },
  flows: {
    heading: 'Przepływy',
    hint: 'Jak działa projekt, krok po kroku, tak jak Claude opisał to na podstawie kodu. Każdy krok wskazuje elementy mapy i wiersze, z których go odczytano.',
    link: 'Przepływy: {count}',
    cardTitle: 'Przepływy biznesowe',
    cardHint: 'Jak coś dzieje się w projekcie (zamówienie, płatność, dostawa…), opisane prostymi słowami, z dowodami z kodu.',
    showAll: 'Wszystkie przepływy ({count})',
    steps: 'kroki: {count}',
    draft: 'szkic: relacja Claude’a',
    accepted: 'zaakceptowany przez Ciebie',
    claudesAccount: 'Relacja Claude’a',
    acceptedLabel: 'Zaakceptowany przez Ciebie',
    acceptedAgo: 'zaakceptowano {ago}',
    createdAgo: 'napisano {ago}',
    fresh: 'aktualny',
    freshHint: 'Każdy cytowany plik i element mapy jest taki, jak w chwili napisania opisu.',
    stale: 'zmienił się cytowany kod',
    staleHint: 'Od napisania opisu zmieniło się coś, na co wskazuje: przeczytaj go ponownie, zanim na nim polegasz.',
    checking: 'sprawdzanie: trwa ponowny skan mapy',
    checkingHint: 'JERRY sprawdzi przepływ ponownie po zakończeniu skanu.',
    staleHeading: 'Od napisania tego opisu zmienił się kod, na który wskazuje',
    mapStale: 'Mapa jest nieaktualna: przepływy zostaną sprawdzone ponownie po następnym skanie.',
    author: 'Autor',
    authorIndependent: 'analityk przepływów, niezależny',
    authorMain: 'główna sesja, nie niezależna',
    state: 'Stan',
    freshness: 'Aktualność',
    empty: 'Nie ma jeszcze opisanych przepływów.',
    emptyHint: 'W Claude Code /jerry:flows proponuje przepływy warte opisania, pyta Cię, które opisać, i uruchamia analityków przepływów, którzy tylko czytają kod i opisują je z dowodami; JERRY sprawdza każdy cytowany element i wiersz.',
    command: 'Polecenie w Claude Code',
    copy: 'Kopiuj',
    copied: 'Skopiowano',
    copyByHand: 'Skopiuj ręcznie: {command}',
    notServed: 'Ten JERRY Core nie udostępnia jeszcze przepływów.',
    loading: 'Wczytywanie przepływów…',
    loadFailed: 'Nie udało się wczytać przepływów',
    missing: 'Tego przepływu nie ma (już).',
    summary: 'W skrócie',
    actors: 'Kto bierze udział',
    stepsHeading: 'Kroki',
    stepNumber: 'Krok {number}',
    jump: 'przeskok: {reason}',
    branches: 'Dokąd prowadzi',
    branchIf: 'Jeśli {label}: krok {number}.',
    branchBackIf: 'Jeśli {label}: wraca do kroku {number}.',
    branchNext: 'Dalej: krok {number}.',
    branchBack: 'Wraca do kroku {number}.',
    chart: 'Schemat przepływu',
    chartLabel: 'Schemat przepływu, od początku u góry',
    chartKeys: 'Klawiatura: ↓ idzie za strzałką, ↑ wraca po strzałce, ← i → przechodzą między odpowiedziami decyzji, Home wraca na początek, Enter pokazuje krok na liście poniżej.',
    chartEmpty: 'Ten przepływ nie ma bloków do narysowania.',
    chartTooBig: 'Ten przepływ ma bloki: {blocks} i strzałki: {arrows}, a schemat rysuje najwyżej {maxBlocks} bloków i {maxArrows} strzałek. Kroki poniżej opisują go w całości.',
    chartBlock: 'Krok {number}, {kind}: {text}',
    chartTo: '→ krok {number}',
    chartBackTo: '→ wraca do kroku {number}',
    chartBack: 'wraca do kroku {number}',
    chartArrow: 'Z kroku {from} do kroku {to}',
    formatList: 'Zapisany jako lista kroków, zanim powstały schematy: narysowany jako prosty ciąg, bez rozgałęzień.',
    blockKind: { start: 'początek', input: 'ekran lub dane', action: 'czynność', decision: 'decyzja', end: 'koniec' },
    nodes: 'Elementy mapy',
    nodeGone: 'ten element zniknął z mapy',
    evidence: 'pokaż dowody ({count})',
    notCovered: 'Czego ten opis nie obejmuje',
    notCoveredNone: 'Claude nie wskazał niczego, czego ten opis nie obejmuje.',
    diagram: 'Diagram elementów przepływu',
    diagramLabel: 'Diagram elementów, przez które przechodzi przepływ, kolumny od stron do tabel',
    diagramEmpty: 'Żadnego elementu tego przepływu nie ma już na mapie.',
    tooBig: 'Przepływ obejmuje {count} elementów: ponad {max} nie zmieści się w czytelnym diagramie. Kroki powyżej wymieniają wszystkie.',
    accept: 'Akceptuj',
    acceptTitle: 'Zaakceptować przepływ {id}?',
    acceptBody: 'Potwierdzasz, że ten opis zgadza się z tym, jak działa projekt. JERRY sprawdził jego strukturę (elementy, wiersze, powiązania), a nie to, czy opis jest prawdziwy.',
    acceptConfirm: 'Akceptuj przepływ',
    delete: 'Usuń',
    deleteTitle: 'Usunąć przepływ {id}?',
    deleteBody: 'Opis zostanie usunięty. Kod i mapa się nie zmienią.',
    deleteConfirm: 'Usuń przepływ',
    acceptedNotice: 'Zaakceptowano przepływ {id}.',
    deletedNotice: 'Usunięto przepływ {id}.',
    actionFailed: 'Zmiana nie została wprowadzona',
    throughNode: 'Przepływy przez ten element',
    throughNodeNone: 'Żaden opisany przepływ nie przechodzi przez ten element.',
    actor: { customer: 'klient', admin: 'administrator', seller: 'sprzedawca', system: 'system', external: 'usługa zewnętrzna' },
  },
};

export const MAP_TEXT: Readonly<Record<HumanLanguage, MapText>> = { pl: PL, en: EN };

/** The labels of a language. */
export function mapText(language: HumanLanguage): MapText {
  return MAP_TEXT[language];
}

/** The label of a context: the dashboard's own for known ids, else the name the project gives it, else the id. */
export function contextLabel(id: string, text: MapText, projectName?: string): string {
  return Object.hasOwn(text.context, id) ? text.context[id as KnownContext] : projectName !== undefined && projectName !== '' ? projectName : id;
}

/** "3 min ago" in the language of the labels; `now` for tests. */
export function agoText(iso: string, text: MapText, now: number = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - new Date(iso).getTime()) / 60_000);
  if (Number.isNaN(minutes)) return iso;
  if (minutes < 1) return text.state.justNow;
  if (minutes < 60) return text.state.minutesAgo.replace('{count}', String(minutes));
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return text.state.hoursAgo.replace('{count}', String(hours));
  return text.state.daysAgo.replace('{count}', String(Math.floor(hours / 24)));
}
