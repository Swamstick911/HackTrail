import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { connectCursor } from '../integrations/cursor.js';
export { connectCursor } from '../integrations/cursor.js';

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({
      options: {
        project: { type: 'string' },
        workspace: { type: 'string', default: process.cwd() },
        url: { type: 'string', default: 'http://127.0.0.1:47654' },
        remove: { type: 'boolean', default: false },
      },
    });
    const path = await connectCursor({
      workspace: values.workspace!,
      projectId: values.project,
      url: values.url!,
      remove: values.remove,
      bundlePath: join(dirname(fileURLToPath(import.meta.url)), 'cursor-hook.mjs'),
    });
    console.log(
      values.remove
        ? 'HackTrail hooks removed. Other hooks were preserved.'
        : 'Cursor hooks installed. Use a trusted workspace; in Cursor CLI, approve project hooks through /hooks-trust.',
    );
    console.log('Settings: ' + path);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Could not update Cursor settings.');
    process.exitCode = 1;
  }
}
