import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { collectorUrl } from '../shared/local-client.js';
import { durationLabel } from '../shared/tracking.js';

const offline = 'HackTrail · offline';

export function formatStatusLine(editorMs: number, agentMs: number) {
  if (![editorMs, agentMs].every((value) => Number.isFinite(value) && value >= 0)) return offline;
  return `HackTrail · ${durationLabel(editorMs)} today · agent ${durationLabel(agentMs)}`;
}

export async function claudeStatusLine(input: Readable = process.stdin): Promise<string> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // One deadline covers stdin, the connection file, authentication, and the report body.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Status line timed out.'));
    }, 800);
  });
  try {
    return await Promise.race([readStatusLine(input, controller.signal), deadline]);
  } catch {
    return offline;
  } finally {
    clearTimeout(timer);
    controller.abort();
    input.destroy();
  }
}

async function readStatusLine(input: Readable, signal: AbortSignal) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of input) {
    const buffer = Buffer.from(chunk);
    length += buffer.length;
    if (length > 1024 * 1024) return offline;
    chunks.push(buffer);
  }
  signal.throwIfAborted();
  const session = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
    workspace?: { current_dir?: string };
  };
  const workspace = session.workspace?.current_dir || process.cwd();
  const connection = JSON.parse(
    await readFile(join(workspace, '.hacktrail', 'connection.json'), { encoding: 'utf8', signal }),
  ) as { projectId: string; url: string };
  if (typeof connection.projectId !== 'string' || !connection.projectId) return offline;
  const base = new URL(collectorUrl(connection.url));
  // Use a loopback address even when the saved URL uses localhost; never follow redirects.
  base.hostname = '127.0.0.1';
  const request = async (path: string, token?: string) => {
    const response = await fetch(base.origin + '/api' + path, {
      signal,
      redirect: 'error',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
    if (!response.ok) throw new Error('Collector unavailable.');
    return response.json();
  };
  const { token } = (await request('/session')) as { token: string };
  if (typeof token !== 'string' || !token) return offline;
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const range = new URLSearchParams({ from: midnight.toISOString(), to: now.toISOString() });
  const report = (await request(
    '/projects/' + encodeURIComponent(connection.projectId) + '/work?' + range,
    token,
  )) as { review: { editorMs: number; agentMs: number } };
  return formatStatusLine(report.review.editorMs, report.review.agentMs);
}

if (import.meta.main) {
  process.stdout.on('error', () => process.exit(0));
  process.stdout.write((await claudeStatusLine()) + '\n', () => process.exit(0));
}
