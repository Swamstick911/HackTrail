import { installHooks, type HookInstallation } from './hooks.js';

export function connectGemini(options: HookInstallation) {
  return installHooks(options, {
    name: 'Gemini',
    settings: '.gemini/settings.json',
    runner: 'gemini-hook.mjs',
    config: 'gemini-connection.json',
    commandFile: 'gemini-hook-command.txt',
    events: ['BeforeAgent', 'BeforeTool', 'AfterTool', 'AfterAgent', 'SessionEnd'],
    // Gemini CLI hook timeouts are milliseconds; Claude Code and Codex use seconds.
    timeout: 3000,
  });
}
