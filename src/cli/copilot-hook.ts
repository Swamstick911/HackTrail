import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runHook } from './hook-runner.js';
import { copilotEvents } from './copilot-events.js';

await runHook(
  dirname(fileURLToPath(import.meta.url)),
  'copilot-connection.json',
  'copilot-hook-queue',
  (input, projectId) => copilotEvents({ ...input, hook_event_name: process.argv[2] }, projectId),
);

// Empty stdout is documented to preserve Copilot's normal permission/stop flow.
