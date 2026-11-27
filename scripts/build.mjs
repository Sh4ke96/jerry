// Bundles each app into a single self-contained ESM file and assembles the plugin payload.
// Output layout (dist/) mirrors what `jerry install` copies into JERRY_HOME:
//   dist/plugin/          Claude Code plugin (manifest, hooks.json, bundled bridge, MCP server)
//   dist/core/            JERRY Core service
//   dist/core/dashboard/  dashboard web app, served by Core
//   dist/cli/             jerry CLI
import vueJsx from '@vitejs/plugin-vue-jsx';
import { build } from 'esbuild';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build as viteBuild } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

// Tailwind CSS is a build dependency of the dashboard package, so it is resolved from there.
const dashboardRequire = createRequire(path.join(root, 'apps/dashboard/package.json'));
const { default: tailwindcss } = await import(pathToFileURL(dashboardRequire.resolve('@tailwindcss/vite')).href);

/** The Jerry desktop app icons (the "J" logo) double as the dashboard's web app icons. */
const DESKTOP_ICONS = { '32x32.png': 'icon-32.png', '128x128@2x.png': 'icon-256.png', 'icon.png': 'icon-512.png' };

function writeIcons(directory) {
  fs.mkdirSync(directory, { recursive: true });
  for (const [source, target] of Object.entries(DESKTOP_ICONS)) {
    fs.copyFileSync(path.join(root, 'apps/desktop/src-tauri/icons', source), path.join(directory, target));
  }
}

fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, 'claude-plugin'), path.join(dist, 'plugin'), { recursive: true });
// The golden eval cases ship with the CLI: `jerry eval run` works from an install too.
if (fs.existsSync(path.join(root, 'evals', 'cases'))) fs.cpSync(path.join(root, 'evals', 'cases'), path.join(dist, 'evals', 'cases'), { recursive: true });

const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
};

const [bridgeBuild, statuslineBuild, , , , mapWorkerBuild] = await Promise.all([
  build({ ...common, entryPoints: [path.join(root, 'apps/hook-bridge/src/main.ts')], outfile: path.join(dist, 'plugin/hooks/bridge.mjs'), minify: true, metafile: true }),
  // The status-line script `jerry install` copies to JERRY_HOME/runtime/statusline (Claude Code's
  // "statusLine" setting cannot come from a plugin).
  build({ ...common, entryPoints: [path.join(root, 'apps/statusline/src/main.ts')], outfile: path.join(dist, 'plugin/statusline/statusline.mjs'), minify: true, metafile: true }),
  build({ ...common, entryPoints: [path.join(root, 'apps/mcp-server/src/main.ts')], outfile: path.join(dist, 'plugin/mcp/server.mjs'), minify: true }),
  // Fastify and its dependencies are CommonJS and require Node built-ins; an ESM bundle needs a real `require`.
  build({
    ...common,
    entryPoints: [path.join(root, 'apps/core/src/main.ts')],
    outfile: path.join(dist, 'core/core.mjs'),
    banner: { js: "import { createRequire as __jerryCreateRequire } from 'node:module'; const require = __jerryCreateRequire(import.meta.url);" },
  }),
  build({ ...common, entryPoints: [path.join(root, 'apps/cli/src/main.ts')], outfile: path.join(dist, 'cli/jerry.mjs'), banner: { js: '#!/usr/bin/env node' } }),
  // The project map's worker thread: Core starts it from the file next to core.mjs (map-service.ts),
  // and `jerry install` copies the whole dist/core folder into the runtime, so it ships with Core.
  build({
    ...common,
    entryPoints: [path.join(root, 'apps/core/src/map-worker.ts')],
    outfile: path.join(dist, 'core/map-worker.mjs'),
    metafile: true,
    banner: { js: "import { createRequire as __jerryCreateRequire } from 'node:module'; const require = __jerryCreateRequire(import.meta.url);" },
  }),
]);

// The bridge starts on every guarded tool call and the status line on every refresh; both must stay
// free of heavy dependencies.
const BRIDGE_FORBIDDEN = [/[\\/]zod@/, /[\\/]kysely@/, /[\\/]fastify@/];
for (const [name, result] of [
  ['hook bridge', bridgeBuild],
  ['status line', statuslineBuild],
]) {
  const forbidden = Object.keys(result.metafile.inputs).filter((input) => BRIDGE_FORBIDDEN.some((pattern) => pattern.test(input)));
  if (forbidden.length > 0) {
    throw new Error(`The ${name} bundle must not include heavy dependencies; found:\n  ${forbidden.slice(0, 5).join('\n  ')}`);
  }
}
// The map worker only reads files: Core's server and database stay out of it.
const WORKER_FORBIDDEN = [/[\\/]kysely@/, /[\\/]fastify@/];
const workerForbidden = Object.keys(mapWorkerBuild.metafile.inputs).filter((input) => WORKER_FORBIDDEN.some((pattern) => pattern.test(input)));
if (workerForbidden.length > 0) throw new Error(`The map worker bundle must not include Core's server or database; found:\n  ${workerForbidden.slice(0, 5).join('\n  ')}`);

// Dashboard: Vue components compiled ahead of time (no runtime template compiler, so the page
// runs under a CSP without 'unsafe-eval'); no inlined assets, so the CSP needs no data: scripts or
// fonts. Tailwind CSS compiles the styles; the Geist fonts are bundled as files.
const dashboardDir = path.join(dist, 'core', 'dashboard');
await viteBuild({
  configFile: false,
  root: path.join(root, 'apps/dashboard'),
  base: '/',
  logLevel: 'warn',
  plugins: [vueJsx(), tailwindcss()],
  build: { outDir: dashboardDir, emptyOutDir: true, sourcemap: false, assetsInlineLimit: 0, reportCompressedSize: false },
});
writeIcons(path.join(dashboardDir, 'icons'));

for (const file of ['plugin/hooks/bridge.mjs', 'plugin/statusline/statusline.mjs', 'plugin/mcp/server.mjs', 'core/core.mjs', 'core/map-worker.mjs', 'cli/jerry.mjs']) {
  const size = fs.statSync(path.join(dist, file)).size;
  console.log(`dist/${file}  ${(size / 1024).toFixed(1)} KiB`);
}
const dashboardBytes = fs
  .readdirSync(path.join(dashboardDir, 'assets'))
  .reduce((sum, name) => sum + fs.statSync(path.join(dashboardDir, 'assets', name)).size, 0);
console.log(`dist/core/dashboard/assets  ${(dashboardBytes / 1024).toFixed(1)} KiB`);
