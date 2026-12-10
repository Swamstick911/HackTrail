import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runHook } from './hook-runner.js';
import { cursorEvents } from './cursor-events.js';

await runHook(
  dirname(fileURLToPath(import.meta.url)),
  'cursor-connection.json',
  'cursor-hook-queue',
  cursorEvents,
);

// The installer passes the hook name so the required response still works if
// the connection file or stdin is invalid. Only JSON goes to stdout.
const hook = process.argv[2];
const response =
  hook === 'beforeSubmitPrompt'
    ? { continue: true }
    : hook === 'beforeShellExecution' || hook === 'beforeMCPExecution'
      ? { permission: 'allow' }
      : {};
process.stdout.write(JSON.stringify(response) + '\n');
