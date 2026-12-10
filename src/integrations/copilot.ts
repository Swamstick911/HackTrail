import type { HookInstallation } from './hooks.js';
import { installFlatHooks } from './cursor.js';

export function connectCopilot(options: HookInstallation) {
  return installFlatHooks(options, {
    id: 'copilot',
    settings: '.github/hooks/hacktrail.json',
    events: [
      'userPromptSubmitted',
      'preToolUse',
      'postToolUse',
      'postToolUseFailure',
      'agentStop',
      'sessionEnd',
    ],
  });
}
