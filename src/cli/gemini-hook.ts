import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runHook } from './hook-runner.js';
import { geminiEvents } from './gemini-events.js';

await runHook(
  dirname(fileURLToPath(import.meta.url)),
  'gemini-connection.json',
  'gemini-hook-queue',
  geminiEvents,
);

process.stdout.write('{}\n');
