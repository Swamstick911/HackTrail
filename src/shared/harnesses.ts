import type { Source } from './events.js';

/**
 * The AI harnesses HackTrail can observe, as plain data.
 *
 * This module has no Node imports so the dashboard, the platform workspace, and
 * the extension can all read the same list. Installation behavior lives in
 * src/integrations/registry.ts, which adds a connect function to each entry.
 *
 * See docs/adapters.md for the adapter contract and its limits.
 */
export interface Harness {
  /** Short id. Names src/cli/<id>-hook.ts and the <id>Enabled workspace flag. */
  id: string;
  /** Event source recorded for this harness. */
  source: Source;
  /** Harness name used in prose, such as a setup warning. */
  name: string;
  /** Name shown to the person choosing what HackTrail collects. */
  label: string;
  /** What this adapter records, shown beside the label. */
  description: string;
  /** VS Code command that removes this adapter's hooks. */
  disableCommand: string;
  /** Title of that command, which must match extensions/vscode/package.json. */
  disableTitle: string;
  /** Shown after setup when the harness needs a manual trust step. */
  trustNote?: string;
}

export const harnesses: Harness[] = [
  {
    id: 'claude',
    source: 'claude-code',
    name: 'Claude',
    label: 'Claude Code activity',
    description: 'Tool names, outcomes, and agent runtime',
    disableCommand: 'hacktrail.disableClaude',
    disableTitle: 'HackTrail: Disable Claude Tracking',
  },
  {
    id: 'codex',
    source: 'codex',
    name: 'Codex',
    label: 'Codex activity',
    description: 'Tool names, outcomes, and agent runtime; requires /hooks trust',
    disableCommand: 'hacktrail.disableCodex',
    disableTitle: 'HackTrail: Disable Codex Tracking',
    trustNote: 'In Codex, open /hooks to review and trust the new hooks.',
  },
  {
    id: 'gemini',
    source: 'gemini-cli',
    name: 'Gemini CLI',
    label: 'Gemini CLI activity',
    description: 'Tool names, outcomes, and agent runtime; requires /hooks trust',
    disableCommand: 'hacktrail.disableGemini',
    disableTitle: 'HackTrail: Disable Gemini Tracking',
    trustNote:
      'In Gemini CLI, open /hooks panel to review and trust the new hooks. It treats a changed hook command as untrusted until you approve it.',
  },
  {
    id: 'cursor',
    source: 'cursor',
    name: 'Cursor',
    label: 'Cursor activity',
    description: 'Shell, MCP, file edit events, and agent runtime',
    disableCommand: 'hacktrail.disableCursor',
    disableTitle: 'HackTrail: Disable Cursor Tracking',
    trustNote:
      'Use a trusted Cursor workspace. In Cursor CLI, approve project hooks through /hooks-trust.',
  },
  {
    id: 'copilot',
    source: 'copilot-cli',
    name: 'GitHub Copilot CLI',
    label: 'GitHub Copilot CLI activity',
    description: 'Tool names, outcomes, and agent runtime',
    disableCommand: 'hacktrail.disableCopilot',
    disableTitle: 'HackTrail: Disable Copilot Tracking',
    trustNote: 'Restart GitHub Copilot CLI in this trusted repository to load the hooks.',
  },
];

export const harnessSources: Source[] = harnesses.map((harness) => harness.source);

/** The harness name for an event source, or a neutral fallback for other sources. */
export function harnessName(source: Source) {
  return harnesses.find((harness) => harness.source === source)?.name ?? 'The agent';
}

/** Harness names joined for prose, such as "Claude, Codex, and Gemini CLI". */
export function harnessList() {
  const names = harnesses.map((harness) => harness.name);
  if (names.length < 2) return names.join('');
  return names.slice(0, -1).join(', ') + ', and ' + names.at(-1);
}
