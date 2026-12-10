import type { Harness } from '../shared/harnesses.js';
import { harnesses, harnessSources } from '../shared/harnesses.js';
import type { HookInstallation } from './hooks.js';
import { connectClaude } from './claude.js';
import { connectCodex } from './codex.js';
import { connectGemini } from './gemini.js';
import { connectCursor } from './cursor.js';
import { connectCopilot } from './copilot.js';

/**
 * Each observable harness paired with the function that installs its hooks.
 *
 * Everything that used to hardcode the Claude/Codex pair reads this list or
 * src/shared/harnesses.ts instead: the VS Code setup prompt, the disable
 * commands, hook restore after a collector restart, the adapter bundles in
 * scripts/build-adapters.mjs, the sources accepted into a shared report, and
 * the dashboard tool rows.
 *
 * Adding a hook-based harness means adding an entry to harnesses, a connect
 * function here, and an event mapper under src/cli. Harnesses without
 * lifecycle hooks cannot be observed this way; see docs/adapters.md.
 */
export type AgentAdapter = Harness & {
  connect: (options: HookInstallation) => Promise<string>;
};

const connectors: Record<string, (options: HookInstallation) => Promise<string>> = {
  claude: connectClaude,
  codex: connectCodex,
  gemini: connectGemini,
  cursor: connectCursor,
  copilot: connectCopilot,
};

export const agentAdapters: AgentAdapter[] = harnesses.map((harness) => {
  const connect = connectors[harness.id];
  if (!connect) throw new Error('No HackTrail installer for harness: ' + harness.id);
  return { ...harness, connect };
});

export const agentAdapterIds = agentAdapters.map((adapter) => adapter.id);
export const agentSources = harnessSources;

export function agentAdapter(id: string) {
  const adapter = agentAdapters.find((entry) => entry.id === id);
  if (!adapter) throw new Error('Unknown HackTrail adapter: ' + id);
  return adapter;
}
