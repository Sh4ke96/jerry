import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';
import { afterAll, describe, expect, it } from 'vitest';
import { listBackups, MIGRATIONS, openJerryDatabase, restoreDatabase } from '../src/index.js';

const LATEST = Object.keys(MIGRATIONS).sort().at(-1);
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'jerry-db-'));
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

let counter = 0;
function location(): { file: string; backupsDir: string } {
  counter += 1;
  return { file: path.join(base, `case-${counter}`, 'jerry.sqlite'), backupsDir: path.join(base, `case-${counter}`, 'backups') };
}

const addNotesTable: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.createTable('notes').addColumn('id', 'integer', (column) => column.primaryKey()).addColumn('text', 'text').execute();
  },
};
const failing: Migration = {
  async up(db: Kysely<unknown>) {
    await db.schema.createTable('half_done').addColumn('id', 'integer').execute();
    throw new Error('simulated migration failure');
  },
};

describe('openJerryDatabase', () => {
  it('creates and migrates a new database without taking a backup', async () => {
    const where = location();
    const database = await openJerryDatabase(where);
    expect(database.migration).toBe(LATEST);
    const tables = await sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`.execute(database.db);
    expect(tables.rows.map((row) => row.name)).toEqual(
      expect.arrayContaining(['approvals', 'audit_log', 'hook_events', 'implementation_reports', 'plans', 'repositories', 'schema_migrations', 'session_tasks', 'sessions', 'settings', 'task_checkpoints', 'task_completion_checks', 'tasks', 'workflow_transitions', 'git_snapshots', 'project_profiles', 'agent_runs', 'analysis_reports']),
    );
    await database.close();
    expect(listBackups(where.backupsDir)).toHaveLength(0);
  });

  it('reopens without migrating or backing up when the schema is current', async () => {
    const where = location();
    await (await openJerryDatabase(where)).close();
    const reopened = await openJerryDatabase(where);
    expect(reopened.migration).toBe(LATEST);
    await reopened.close();
    expect(listBackups(where.backupsDir)).toHaveLength(0);
  });

  it('backs up an existing database before applying pending migrations', async () => {
    const where = location();
    await (await openJerryDatabase(where)).close();
    const upgraded = await openJerryDatabase({ ...where, migrations: { ...MIGRATIONS, '9999_notes': addNotesTable } });
    expect(upgraded.migration).toBe('9999_notes');
    await upgraded.close();
    expect(listBackups(where.backupsDir).map((backup) => path.basename(backup.file))).toEqual([expect.stringMatching(/-pre-migration\.sqlite$/)]);
  });

  it('restores the backup when a migration fails, so Core never runs on a half-migrated database', async () => {
    const where = location();
    const first = await openJerryDatabase(where);
    await first.db.insertInto('settings').values({ key: 'marker', value_json: '"before"', created_at: 'x', updated_at: 'x' }).execute();
    await first.close();

    await expect(openJerryDatabase({ ...where, migrations: { ...MIGRATIONS, '9999_broken': failing } })).rejects.toThrow(/simulated migration failure.*Restored/s);

    const again = await openJerryDatabase(where);
    expect(again.migration).toBe(LATEST);
    const marker = await again.db.selectFrom('settings').select('value_json').where('key', '=', 'marker').executeTakeFirst();
    expect(marker?.value_json).toBe('"before"');
    const leftovers = await sql<{ name: string }>`SELECT name FROM sqlite_master WHERE name = 'half_done'`.execute(again.db);
    expect(leftovers.rows).toHaveLength(0);
    await again.close();
  });

  it('derives the workflow state of existing tasks from their latest plan decision (0004)', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0004'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    const at = '2026-01-01T00:00:00.000Z';
    await sql`INSERT INTO repositories (repo_id, root_path, created_at, updated_at) VALUES ('repo_1', 'D:/repo', ${at}, ${at})`.execute(old.db);
    const tasks: Array<[string, number]> = [['JRY-0001', 1], ['JRY-0002', 1], ['JRY-0003', 2], ['JRY-0004', 1]];
    for (const [taskId, version] of tasks) {
      await sql`INSERT INTO tasks (task_id, title, repo_id, current_plan_version, created_at, updated_at) VALUES (${taskId}, 't', 'repo_1', ${version}, ${at}, ${at})`.execute(old.db);
      for (let v = 1; v <= version; v += 1) {
        await sql`INSERT INTO plans (task_id, version, content_hash, scope_json, created_at) VALUES (${taskId}, ${v}, ${`sha256:${taskId}-${v}`}, '[]', ${at})`.execute(old.db);
      }
    }
    const decide = (id: string, taskId: string, version: number, decision: string, when: string) =>
      sql`INSERT INTO approvals (approval_id, task_id, stage, version, content_hash, decision, approved_by, approved_at, comment, created_at) VALUES (${id}, ${taskId}, 'PLAN', ${version}, ${`sha256:${taskId}-${version}`}, ${decision}, 'local-user', ${when}, '', ${when})`.execute(old.db);
    await decide('a1', 'JRY-0001', 1, 'APPROVED', '2026-01-02T00:00:00.000Z'); // approved
    await decide('a2', 'JRY-0002', 1, 'APPROVED', '2026-01-02T00:00:00.000Z');
    await decide('a3', 'JRY-0002', 1, 'REJECTED', '2026-01-03T00:00:00.000Z'); // approval withdrawn
    await decide('a4', 'JRY-0003', 1, 'APPROVED', '2026-01-02T00:00:00.000Z'); // approved v1, revised to v2
    await old.close();

    const upgraded = await openJerryDatabase(where);
    const states = await upgraded.db.selectFrom('tasks').select(['task_id', 'state']).orderBy('task_id').execute();
    expect(states).toEqual([
      { task_id: 'JRY-0001', state: 'IMPLEMENTATION' },
      { task_id: 'JRY-0002', state: 'PLAN_DRAFT' },
      { task_id: 'JRY-0003', state: 'WAIT_PLAN_APPROVAL' },
      { task_id: 'JRY-0004', state: 'WAIT_PLAN_APPROVAL' },
    ]);
    await upgraded.close();
  });

  it('makes every repository with an open task a project (0018); finished-only and excluded ones are not', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0018'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    const at = '2026-01-01T00:00:00.000Z';
    const repos: Array<[string, string, string | null]> = [
      ['repo_open', 'D:/Work/open', null],
      ['repo_done', 'D:/Work/done', null],
      ['repo_excluded', 'D:/Work/excluded', at],
      ['repo_empty', 'D:/Work/empty', null],
    ];
    for (const [repoId, root, excludedAt] of repos) {
      await sql`INSERT INTO repositories (repo_id, root_path, excluded_at, created_at, updated_at) VALUES (${repoId}, ${root}, ${excludedAt}, ${at}, ${at})`.execute(old.db);
    }
    const tasks: Array<[string, string, string]> = [
      ['JRY-0001', 'repo_open', 'IMPLEMENTATION'],
      ['JRY-0002', 'repo_open', 'DONE'],
      ['JRY-0003', 'repo_open', 'PAUSED'],
      ['JRY-0004', 'repo_done', 'DONE'],
      ['JRY-0005', 'repo_done', 'CANCELLED'],
      ['JRY-0006', 'repo_excluded', 'WAIT_PLAN_APPROVAL'],
    ];
    for (const [taskId, repoId, state] of tasks) {
      await sql`INSERT INTO tasks (task_id, title, repo_id, current_plan_version, state, created_at, updated_at) VALUES (${taskId}, 't', ${repoId}, 1, ${state}, ${at}, ${at})`.execute(old.db);
    }
    await old.close();

    const upgraded = await openJerryDatabase(where);
    expect(upgraded.migration).toBe(LATEST);
    const projects = await upgraded.db.selectFrom('projects').selectAll().execute();
    expect(projects).toEqual([{ repo_root: 'D:/Work/open', added_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/), added_by: 'migration', note: expect.any(String), review_mode: null }]);
    // The upgrade itself was backed up first.
    expect(listBackups(where.backupsDir)).toHaveLength(1);
    await upgraded.close();
  });

  it('keeps projects and earlier acceptances without a review choice (0019)', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0019'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    const at = '2026-01-01T00:00:00.000Z';
    await sql`INSERT INTO projects (repo_root, added_at, added_by, note) VALUES ('D:/Work/open', ${at}, 'cli', NULL)`.execute(old.db);
    await sql`INSERT INTO repositories (repo_id, root_path, created_at, updated_at) VALUES ('repo_open', 'D:/Work/open', ${at}, ${at})`.execute(old.db);
    await sql`INSERT INTO tasks (task_id, title, repo_id, current_plan_version, state, created_at, updated_at) VALUES ('JRY-0001', 't', 'repo_open', 1, 'CODE_REVIEW', ${at}, ${at})`.execute(old.db);
    await sql`INSERT INTO plans (task_id, version, content_hash, scope_json, created_at) VALUES ('JRY-0001', 1, 'sha256:x', '[]', ${at})`.execute(old.db);
    await sql`INSERT INTO approvals (approval_id, task_id, stage, version, content_hash, decision, approved_by, approved_at, comment, created_at) VALUES ('apr_1', 'JRY-0001', 'IMPLEMENTATION', 1, 'sha256:y', 'APPROVED', 'local-user', ${at}, '', ${at})`.execute(old.db);
    await old.close();

    const upgraded = await openJerryDatabase(where);
    expect(upgraded.migration).toBe(LATEST);
    expect(await upgraded.db.selectFrom('projects').select(['repo_root', 'review_mode']).execute()).toEqual([{ repo_root: 'D:/Work/open', review_mode: null }]);
    expect(await upgraded.db.selectFrom('approvals').select(['approval_id', 'review']).execute()).toEqual([{ approval_id: 'apr_1', review: null }]);
    // A task already in review keeps its state.
    expect(await upgraded.db.selectFrom('tasks').select('state').execute()).toEqual([{ state: 'CODE_REVIEW' }]);
    await upgraded.close();
  });

  it('adds the Claude usage tables (0020): one row per key, limits without session or path', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0020'));
    await (await openJerryDatabase({ ...where, migrations: before })).close();
    const upgraded = await openJerryDatabase(where);
    expect(upgraded.migration).toBe(LATEST);
    const row = { bucket_minute: '2026-11-07T10:37:00.000Z', session_id: 's', repo_root: 'D:/Work/open', model: 'm', token_type: 'input', query_source: '', tokens: 5, cost_usd: 0, entrypoint: 'cli', updated_at: 'a' };
    await upgraded.db.insertInto('usage_tokens').values(row).execute();
    await expect(upgraded.db.insertInto('usage_tokens').values(row).execute()).rejects.toThrow(/UNIQUE/);
    await upgraded.db.insertInto('usage_tokens').values({ ...row, token_type: 'output' }).execute();
    const snapshot = { bucket_minute: row.bucket_minute, at: '2026-11-07T10:37:10.000Z', session_id: 's', repo_root: 'D:/Work/open', model: null, cost_usd: 1, input_tokens: null, output_tokens: null, context_used_pct: null, entrypoint: null, version: null };
    await upgraded.db.insertInto('usage_snapshots').values(snapshot).execute();
    await expect(upgraded.db.insertInto('usage_snapshots').values(snapshot).execute()).rejects.toThrow(/UNIQUE/);
    await upgraded.db.insertInto('usage_jerry_share').values({ bucket_minute: row.bucket_minute, session_id: 's', repo_root: 'D:/Work/open', kind: 'mcp', chars: 10, count: 1 }).execute();
    const limits = await sql<{ name: string }>`SELECT name FROM pragma_table_info('usage_limits')`.execute(upgraded.db);
    expect(limits.rows.map((column) => column.name)).toEqual(['id', 'at', 'five_hour_pct', 'five_hour_resets_at', 'seven_day_pct', 'seven_day_resets_at', 'entrypoint']);
    await upgraded.close();
  });

  it('adds the session entrypoint (0021); sessions registered before keep null', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0021'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    const at = '2026-01-01T00:00:00.000Z';
    await sql`INSERT INTO sessions (session_id, cwd, source, first_seen_at, last_seen_at, created_at, updated_at) VALUES ('s-old', 'D:/Work/open', 'startup', ${at}, ${at}, ${at}, ${at})`.execute(old.db);
    await old.close();

    const upgraded = await openJerryDatabase(where);
    expect(upgraded.migration).toBe(LATEST);
    expect(await upgraded.db.selectFrom('sessions').select(['session_id', 'entrypoint']).execute()).toEqual([{ session_id: 's-old', entrypoint: null }]);
    await upgraded.db.insertInto('sessions').values({ session_id: 's-new', cwd: 'D:/Work/open', source: null, first_seen_at: at, last_seen_at: at, ended_at: null, end_reason: null, entrypoint: 'claude-vscode', created_at: at, updated_at: at }).execute();
    expect((await upgraded.db.selectFrom('sessions').select('entrypoint').where('session_id', '=', 's-new').executeTakeFirst())?.entrypoint).toBe('claude-vscode');
    await upgraded.close();
  });

  it('adds the skills JERRY installs and their history (0022) to an existing database', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0022'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    await old.close();

    const upgraded = await openJerryDatabase(where);
    const at = '2026-01-01T00:00:00.000Z';
    await upgraded.db
      .insertInto('skills')
      .values({ name: 'pdf', description: 'Reads PDFs', source_kind: 'folder', source: 'D:/skills/pdf', ref: null, commit_sha: null, content_hash: 'h', files_json: '[]', scan_json: '[]', enabled: 1, installed_at: at, updated_at: at })
      .execute();
    await upgraded.db.insertInto('skill_events').values({ name: 'pdf', action: 'installed', channel: 'cli', details_json: '{}', at }).execute();
    expect(await upgraded.db.selectFrom('skills').select(['name', 'enabled', 'ref']).execute()).toEqual([{ name: 'pdf', enabled: 1, ref: null }]);
    expect(await upgraded.db.selectFrom('skill_events').select(['id', 'action']).execute()).toEqual([{ id: 1, action: 'installed' }]);
    await upgraded.close();
  });

  it('adds workspaces (0024): unique names and a repository in at most one workspace; deleting one ungroups it', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0024'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    await old.close();

    const upgraded = await openJerryDatabase(where);
    const at = '2026-01-01T00:00:00.000Z';
    const { id } = await upgraded.db.insertInto('workspaces').values({ name: 'Shop', name_key: 'shop', created_at: at, created_by: 'cli' }).returning('id').executeTakeFirstOrThrow();
    await expect(upgraded.db.insertInto('workspaces').values({ name: 'SHOP', name_key: 'shop', created_at: at, created_by: 'cli' }).execute()).rejects.toThrow(/UNIQUE/);
    await upgraded.db.insertInto('workspace_repos').values({ workspace_id: id, repo_root: 'D:/Work/api', repo_key: 'd:/work/api', added_at: at }).execute();
    const { id: other } = await upgraded.db.insertInto('workspaces').values({ name: 'Other', name_key: 'other', created_at: at, created_by: 'cli' }).returning('id').executeTakeFirstOrThrow();
    await expect(upgraded.db.insertInto('workspace_repos').values({ workspace_id: other, repo_root: 'D:/Work/api', repo_key: 'd:/work/api', added_at: at }).execute()).rejects.toThrow(/UNIQUE/);
    await upgraded.db.deleteFrom('workspaces').where('id', '=', id).execute();
    expect(await upgraded.db.selectFrom('workspace_repos').selectAll().execute()).toEqual([]);
    await upgraded.close();
  });

  it('adds plan repositories (0025): an older plan keeps no rows, one row per other repository of a version', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0025'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    const at = '2026-01-01T00:00:00.000Z';
    await old.db.insertInto('repositories').values({ repo_id: 'r-api', root_path: 'D:/Work/api', excluded_at: null, created_at: at, updated_at: at }).execute();
    await old.db.insertInto('repositories').values({ repo_id: 'r-shop', root_path: 'D:/Work/shop', excluded_at: null, created_at: at, updated_at: at }).execute();
    await old.db.insertInto('tasks').values({ task_id: 'JRY-0001', title: 't', repo_id: 'r-api', current_plan_version: 1, state: 'IMPLEMENTATION', goal: null, created_at: at, updated_at: at }).execute();
    await old.db.insertInto('plans').values({ task_id: 'JRY-0001', version: 1, content_hash: 'h', scope_json: '["src/**"]', document_json: null, created_at: at }).execute();
    await old.close();

    const upgraded = await openJerryDatabase(where);
    expect(upgraded.migration).toBe(LATEST);
    expect(await upgraded.db.selectFrom('plan_repositories').selectAll().execute()).toEqual([]);
    const row = { task_id: 'JRY-0001', version: 1, repo_id: 'r-shop', root_path: 'D:/Work/shop', scope_json: '["web/**"]', exclude_json: '[]', created_at: at };
    await upgraded.db.insertInto('plan_repositories').values(row).execute();
    await expect(upgraded.db.insertInto('plan_repositories').values(row).execute()).rejects.toThrow(/UNIQUE|PRIMARY/);
    await upgraded.db.insertInto('plan_repositories').values({ ...row, version: 2 }).execute();
    expect(await upgraded.db.selectFrom('plan_repositories').select(['version', 'root_path']).orderBy('version').execute()).toEqual([
      { version: 1, root_path: 'D:/Work/shop' },
      { version: 2, root_path: 'D:/Work/shop' },
    ]);
    await upgraded.close();
  });

  it('adds finding cards (0031): a finding stored before keeps no card, a new one stores its card as JSON', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0031'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    const at = '2026-01-01T00:00:00.000Z';
    const finding = {
      task_id: null,
      repo_root: 'D:/Work/api',
      file: 'src/a.ts',
      rule_id: 'review',
      rule_version: '1',
      fingerprint: 'f1',
      source: 'review',
      category: 'correctness',
      severity: 'P2',
      confidence: 0.8,
      line_start: 3,
      line_end: 3,
      title: 'Totals ignore refunds',
      evidence: 'sum(orders)',
      why: 'The report shows too much revenue.',
      fix: 'Subtract refunds.',
      status: 'OPEN',
      session_id: null,
      agent_id: null,
      fed_back_at: null,
      first_seen_at: at,
      last_seen_at: at,
      created_at: at,
      updated_at: at,
    };
    await old.db.insertInto('findings').values(finding).execute();
    await old.close();

    const upgraded = await openJerryDatabase(where);
    expect(upgraded.migration).toBe(LATEST);
    expect(await upgraded.db.selectFrom('findings').select(['title', 'card_json']).execute()).toEqual([{ title: 'Totals ignore refunds', card_json: null }]);
    const card = JSON.stringify({ plain: 'The monthly total counts refunded orders.', ifLeft: 'The owner sees more revenue than there was.', plainFix: 'Refunded orders are left out of the total.', language: 'en' });
    await upgraded.db.insertInto('findings').values({ ...finding, fingerprint: 'f2', card_json: card }).execute();
    expect((await upgraded.db.selectFrom('findings').select('card_json').where('fingerprint', '=', 'f2').executeTakeFirstOrThrow()).card_json).toBe(card);
    await upgraded.close();
  });

  it('adds project maps (0032): one row per file and repository, one scan row per repository with defaults', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0032'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    await old.close();

    const upgraded = await openJerryDatabase(where);
    expect(upgraded.migration).toBe(LATEST);
    const file = { repo_root: 'D:/Work/api', path: 'app/Models/Order.php', stamp: '120:1', sha256: 'a'.repeat(64), extractor: 'laravel', extractor_version: '1', facts_json: '{"classes":[]}' };
    await upgraded.db.insertInto('project_map_files').values(file).execute();
    await expect(upgraded.db.insertInto('project_map_files').values(file).execute()).rejects.toThrow(/UNIQUE/);
    // The same path in another repository is another row.
    await upgraded.db.insertInto('project_map_files').values({ ...file, repo_root: 'D:/Work/shop' }).execute();
    expect(await upgraded.db.selectFrom('project_map_files').select('repo_root').orderBy('repo_root').execute()).toEqual([{ repo_root: 'D:/Work/api' }, { repo_root: 'D:/Work/shop' }]);

    // A first scan that failed records only its error.
    await upgraded.db.insertInto('project_maps').values({ repo_root: 'D:/Work/api', format: 1, scanned_at: null, duration_ms: null, error: 'scan timed out' }).execute();
    expect(await upgraded.db.selectFrom('project_maps').selectAll().execute()).toEqual([
      { repo_root: 'D:/Work/api', format: 1, scanned_at: null, duration_ms: null, complete: 0, truncated: 0, extractors_json: '[]', files: 0, files_read: 0, unreadable_json: '[]', directory_stamps_json: '{}', limits_json: '[]', error: 'scan timed out' },
    ]);
    await expect(upgraded.db.insertInto('project_maps').values({ repo_root: 'D:/Work/api', format: 1, scanned_at: null, duration_ms: null, error: null }).execute()).rejects.toThrow(/UNIQUE|PRIMARY/);
    await upgraded.close();
  });

  it('adds project flows (0033): one scope per flow, defaults for the JSON columns, accepted only when set', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0033'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    await old.close();

    const upgraded = await openJerryDatabase(where);
    expect(upgraded.migration).toBe(LATEST);
    const flow = {
      title: 'Placing an order',
      summary: 'The customer orders and pays.',
      language: 'en',
      actors_json: '[{"kind":"customer"}]',
      steps_json: '[]',
      content_hash: `sha256:${'b'.repeat(64)}`,
      author_role: 'jerry-flow-analyst',
      author_agent_id: 'agent-1',
      author_session_id: 'session-1',
      author_agent_type: 'jerry:jerry-flow-analyst',
      created_at: '2026-11-27T10:00:00.000Z',
      accepted_at: null,
      accepted_hash: null,
      accepted_channel: null,
    };
    const inserted = await upgraded.db.insertInto('project_flows').values({ ...flow, repo_root: 'D:/Work/api', workspace_id: null }).returning('id').executeTakeFirstOrThrow();
    await upgraded.db.insertInto('project_flows').values({ ...flow, repo_root: null, workspace_id: 3 }).execute();
    const stored = await upgraded.db.selectFrom('project_flows').selectAll().where('id', '=', inserted.id).executeTakeFirstOrThrow();
    expect(stored).toMatchObject({ not_covered_json: '[]', node_ids_json: '[]', cited_hashes_json: '{}', repo_keys_json: '{}', author_independent: 0, author_note: '', accepted_at: null });
    // A flow belongs to exactly one scope: a repository or a workspace.
    await expect(upgraded.db.insertInto('project_flows').values({ ...flow, repo_root: 'D:/Work/api', workspace_id: 3 }).execute()).rejects.toThrow(/CHECK/);
    await expect(upgraded.db.insertInto('project_flows').values({ ...flow, repo_root: null, workspace_id: null }).execute()).rejects.toThrow(/CHECK/);
    await upgraded.close();
  });

  it('adds flow graphs (0034): stored flows keep their steps and hashes as format 1, new rows store arrows as format 2', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0034'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    const steps = JSON.stringify([{ text: 'The customer pays.', actor: 0, nodeIds: ['route:api:POST /orders'], evidence: [], jump: { reason: 'The payment page posts here.' } }]);
    const flow = {
      repo_root: 'D:/Work/api',
      workspace_id: null,
      title: 'Placing an order',
      summary: 'The customer orders and pays.',
      language: 'en',
      actors_json: '[{"kind":"customer"}]',
      steps_json: steps,
      content_hash: `sha256:${'b'.repeat(64)}`,
      author_role: 'jerry-flow-analyst',
      author_agent_id: null,
      author_session_id: null,
      author_agent_type: null,
      created_at: '2026-11-27T10:00:00.000Z',
      accepted_at: '2026-11-27T11:00:00.000Z',
      accepted_hash: `sha256:${'b'.repeat(64)}`,
      accepted_channel: 'dashboard',
    };
    await (old.db as unknown as Kysely<Record<string, Record<string, unknown>>>).insertInto('project_flows').values(flow).execute();
    await old.close();

    const upgraded = await openJerryDatabase(where);
    expect(upgraded.migration).toBe(LATEST);
    const stored = await upgraded.db.selectFrom('project_flows').selectAll().executeTakeFirstOrThrow();
    // The stored flow is untouched: the same steps and hashes, read as format 1 with no arrows.
    expect(stored).toMatchObject({ steps_json: steps, content_hash: flow.content_hash, accepted_hash: flow.accepted_hash, accepted_at: flow.accepted_at, format: 1, arrows_json: '[]' });

    const arrows = JSON.stringify([{ from: 'B1', to: 'B2', label: 'Yes' }]);
    const inserted = await upgraded.db
      .insertInto('project_flows')
      .values({ ...flow, title: 'Paying', steps_json: '[]', format: 2, arrows_json: arrows, accepted_at: null, accepted_hash: null, accepted_channel: null })
      .returning('id')
      .executeTakeFirstOrThrow();
    expect(await upgraded.db.selectFrom('project_flows').select(['format', 'arrows_json']).where('id', '=', inserted.id).executeTakeFirstOrThrow()).toEqual({ format: 2, arrows_json: arrows });
    await upgraded.close();
  });

  it('gives skills installed before 0023 no states and leaves them unconverted', async () => {
    const where = location();
    const before = Object.fromEntries(Object.entries(MIGRATIONS).filter(([name]) => name < '0023'));
    const old = await openJerryDatabase({ ...where, migrations: before });
    const at = '2026-01-01T00:00:00.000Z';
    await (old.db as unknown as Kysely<Record<string, Record<string, unknown>>>)
      .insertInto('skills')
      .values({ name: 'pdf', description: 'Reads PDFs', source_kind: 'folder', source: 'D:/skills/pdf', ref: null, commit_sha: null, content_hash: 'h', files_json: '[]', scan_json: '[]', enabled: 1, installed_at: at, updated_at: at })
      .execute();
    await old.close();

    const upgraded = await openJerryDatabase(where);
    expect(await upgraded.db.selectFrom('skills').select(['name', 'states_json', 'jerry_triggered']).execute()).toEqual([{ name: 'pdf', states_json: '[]', jerry_triggered: 0 }]);
    await upgraded.close();
  });

  it('distinguishes reading and writing statements through the node:sqlite adapter', async () => {
    const database = await openJerryDatabase(location());
    const inserted = await database.db
      .insertInto('settings')
      .values({ key: 'k', value_json: '1', created_at: 'a', updated_at: 'a' })
      .returning(['key', 'value_json'])
      .executeTakeFirst();
    expect(inserted).toEqual({ key: 'k', value_json: '1' });
    const updated = await database.db.updateTable('settings').set({ value_json: '2' }).where('key', '=', 'k').executeTakeFirst();
    expect(Number(updated.numUpdatedRows)).toBe(1);
    expect(await database.db.selectFrom('settings').selectAll().execute()).toHaveLength(1);
    await database.close();
  });
});

describe('restoreDatabase', () => {
  it('replaces the database with a verified backup and keeps a safety copy of the current one', async () => {
    const where = location();
    const database = await openJerryDatabase(where);
    await database.db.insertInto('settings').values({ key: 'state', value_json: '"A"', created_at: 'x', updated_at: 'x' }).execute();
    const { backupDatabase } = await import('../src/index.js');
    const backup = await backupDatabase(database.raw, where.backupsDir, 'manual');
    await database.db.updateTable('settings').set({ value_json: '"B"' }).where('key', '=', 'state').execute();
    await database.close();

    const { safetyBackup } = await restoreDatabase({ ...where, backupFile: backup });
    expect(safetyBackup).toMatch(/-pre-restore\.sqlite$/);

    const restored = await openJerryDatabase(where);
    expect((await restored.db.selectFrom('settings').select('value_json').where('key', '=', 'state').executeTakeFirst())?.value_json).toBe('"A"');
    await restored.close();
  });

  it('refuses a file that is not a JERRY database', async () => {
    const where = location();
    const notJerry = path.join(base, 'other.sqlite');
    const { loadSqlite } = await import('../src/index.js');
    const sqlite = await loadSqlite();
    const other = new sqlite.DatabaseSync(notJerry);
    other.exec('CREATE TABLE x (id INTEGER)');
    other.close();
    await expect(restoreDatabase({ ...where, backupFile: notJerry })).rejects.toThrow(/not a JERRY database/);
  });
});
