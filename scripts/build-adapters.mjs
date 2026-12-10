import { build } from 'esbuild';
import { copyFileSync, cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';

// Every hook adapter in src/integrations/registry.ts has one src/cli/<id>-hook.ts
// entry point, so the entry points on disk are the set to bundle. Globbing keeps
// this script independent of build order; the registry stays the source of truth
// for adapter behaviour.
const adapters = readdirSync('src/cli')
  .filter((name) => name.endsWith('-hook.ts'))
  .map((name) => name.slice(0, -'-hook.ts'.length))
  .sort();

await build({
  entryPoints: ['src/server/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  outfile: 'extensions/vscode/dist/collector.mjs',
});
rmSync('extensions/vscode/dist/web', { recursive: true, force: true });
cpSync('dist/web', 'extensions/vscode/dist/web', { recursive: true });

await build({
  entryPoints: ['extensions/vscode/src/extension.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
  outfile: 'extensions/vscode/dist/extension.cjs',
});
for (const runner of [...adapters.map((adapter) => adapter + '-hook'), 'claude-statusline']) {
  await build({
    entryPoints: ['src/cli/' + runner + '.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node26',
    outfile: 'dist/cli/' + runner + '.mjs',
  });
  copyFileSync('LICENSE', 'extensions/vscode/LICENSE');
  copyFileSync('dist/cli/' + runner + '.mjs', 'extensions/vscode/dist/' + runner + '.mjs');
}
mkdirSync('releases', { recursive: true });
