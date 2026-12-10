import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import { claudeStatusLine, formatStatusLine } from '../src/cli/claude-statusline.js';
import { createApp } from '../src/server/app.js';
import { ActivityStore } from '../src/server/store.js';

const offline = 'HackTrail · offline';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('Claude status line', () => {
  let directory: string;
  const connection = (url = 'http://127.0.0.1:47654') =>
    writeFileSync(
      join(directory, '.hacktrail/connection.json'),
      JSON.stringify({ projectId: 'status-project', url }),
    );
  const input = (session: unknown = { workspace: { current_dir: directory } }) =>
    Readable.from([JSON.stringify(session)]);

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'hacktrail-statusline-'));
    mkdirSync(join(directory, '.hacktrail'));
    connection();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        Response.json(
          url.endsWith('/session')
            ? { token: 'local-token' }
            : { review: { editorMs: 72 * 60_000, agentMs: 34 * 60_000 } },
        ),
      ),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    rmSync(directory, { recursive: true, force: true });
  });

  it.each([
    [0, 0, 'HackTrail · 0s today · agent 0s'],
    [72 * 60_000, 34 * 60_000, 'HackTrail · 1h 12m today · agent 34m'],
    [59_999, 60_000, 'HackTrail · 59s today · agent 1m'],
    [NaN, 0, offline],
    [0, Infinity, offline],
    [-1, 0, offline],
  ])('formats editor %s ms and agent %s ms independently', (editorMs, agentMs, expected) => {
    expect(formatStatusLine(editorMs, agentMs)).toBe(expected);
  });

  it('uses the stdin workspace and requests local midnight to now with the collector token', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(join(directory, 'wrong-workspace'));
    vi.useFakeTimers({ toFake: ['Date'] });
    const now = new Date(2026, 11, 9, 12, 34, 56);
    vi.setSystemTime(now);
    const session = {
      workspace: { current_dir: directory },
      prompt: 'private prompt',
      transcript_path: '/private/transcript',
    };
    expect(await claudeStatusLine(input(session))).toBe('HackTrail · 1h 12m today · agent 34m');
    expect(fetch).toHaveBeenCalledTimes(2);
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls[0]![0]).toBe('http://127.0.0.1:47654/api/session');
    const reportUrl = new URL(String(calls[1]![0]));
    expect(reportUrl.pathname).toBe('/api/projects/status-project/work');
    expect(reportUrl.searchParams.get('from')).toBe(new Date(2026, 11, 9).toISOString());
    expect(reportUrl.searchParams.get('to')).toBe(now.toISOString());
    expect(calls[1]![1]).toMatchObject({
      headers: { Authorization: 'Bearer local-token' },
      redirect: 'error',
    });
    expect(calls[0]![1]?.redirect).toBe('error');
    expect(calls[0]![1]?.signal).toBe(calls[1]![1]?.signal);
    expect(JSON.stringify(calls)).not.toContain(directory);
    expect(JSON.stringify(calls)).not.toContain('private prompt');
  });

  it.each([{}, { workspace: {} }])(
    'falls back to cwd when the workspace is missing: %j',
    async (session) => {
      vi.spyOn(process, 'cwd').mockReturnValue(directory);
      connection('http://localhost:47654');
      expect(await claudeStatusLine(input(session))).toBe('HackTrail · 1h 12m today · agent 34m');
      expect(vi.mocked(fetch).mock.calls[0]![0]).toBe('http://127.0.0.1:47654/api/session');
    },
  );

  it.each(['', '{broken', 'null'])('returns only offline for invalid stdin %j', async (value) => {
    expect(await claudeStatusLine(Readable.from([value]))).toBe(offline);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['missing', 'malformed', 'remote'])(
    'returns offline for a %s connection',
    async (kind) => {
      const path = join(directory, '.hacktrail/connection.json');
      if (kind === 'missing') rmSync(path);
      if (kind === 'malformed') writeFileSync(path, '{broken');
      if (kind === 'remote') connection('https://example.com');
      expect(await claudeStatusLine(input())).toBe(offline);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['network', 'http', 'json', 'token', 'report', 'totals'])(
    'returns offline on %s errors',
    async (kind) => {
      const mock = vi.mocked(fetch);
      if (kind === 'network') mock.mockRejectedValue(new Error('private path and prompt'));
      if (kind === 'http') mock.mockResolvedValue(new Response('private error', { status: 503 }));
      if (kind === 'json') mock.mockResolvedValue(new Response('{broken'));
      if (kind === 'token') mock.mockResolvedValue(Response.json({}));
      if (kind === 'report')
        mock
          .mockResolvedValueOnce(Response.json({ token: 'token' }))
          .mockResolvedValue(Response.json({}));
      if (kind === 'totals')
        mock
          .mockResolvedValueOnce(Response.json({ token: 'token' }))
          .mockResolvedValue(Response.json({ review: { editorMs: 'secret', agentMs: -1 } }));
      expect(await claudeStatusLine(input())).toBe(offline);
    },
  );

  it('bounds a stalled stdin read by the same 800 ms deadline', async () => {
    vi.useFakeTimers();
    const stream = new PassThrough();
    stream.write('{"workspace":');
    const result = claudeStatusLine(stream);
    await vi.advanceTimersByTimeAsync(800);
    expect(await result).toBe(offline);
    expect(stream.destroyed).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shares the deadline across authentication and a stalled report body', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const authenticating = deferred<void>();
    const authenticated = deferred<Response>();
    const reporting = deferred<void>();
    vi.mocked(fetch)
      .mockImplementationOnce(() => {
        authenticating.resolve();
        return authenticated.promise;
      })
      .mockImplementationOnce(async () => {
        reporting.resolve();
        return new Response(new ReadableStream());
      });
    const result = claudeStatusLine(input());
    await authenticating.promise;
    await vi.advanceTimersByTimeAsync(600);
    authenticated.resolve(Response.json({ token: 'local-token' }));
    await reporting.promise;
    await vi.advanceTimersByTimeAsync(200);
    expect(await result).toBe(offline);
    expect(vi.mocked(fetch).mock.calls[1]![1]?.signal?.aborted).toBe(true);
  });

  it('reads the real collector work response and counts only the current project today', async () => {
    const now = new Date();
    now.setHours(12, 0, 0, 0);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    const store = new ActivityStore(':memory:');
    const app = createApp({ store, token: 'local-token', port: 47654 });
    try {
      store.createProject('Status project', 'status-project');
      store.createProject('Other project', 'other-project');
      const time = (offsetMs: number) => new Date(now.getTime() + offsetMs).toISOString();
      store.tracking.heartbeat({
        clientId: 'status-client',
        projectId: 'status-project',
        label: 'VS Code',
        state: 'active',
        samples: [
          {
            id: 'today-sample',
            projectId: 'status-project',
            startedAt: time(-30_000),
            endedAt: time(0),
            signal: 'keyboard',
          },
          {
            id: 'yesterday-sample',
            projectId: 'status-project',
            startedAt: time(-86_430_000),
            endedAt: time(-86_400_000),
            signal: 'keyboard',
          },
        ],
      });
      for (const [projectId, offset] of [
        ['status-project', 0],
        ['status-project', -86_400_000],
        ['other-project', 0],
      ] as const) {
        store.ingest([
          {
            schemaVersion: 1,
            id: projectId + offset + '-start',
            projectId,
            occurredAt: time(offset - 60_000),
            source: 'claude-code',
            actor: 'agent',
            kind: 'agent_started',
            metadata: { sessionId: projectId + offset },
          },
          {
            schemaVersion: 1,
            id: projectId + offset + '-stop',
            projectId,
            occurredAt: time(offset - 1_000),
            source: 'claude-code',
            actor: 'agent',
            kind: 'agent_stopped',
            metadata: { sessionId: projectId + offset },
          },
        ]);
      }
      vi.mocked(fetch).mockImplementation(async (url, options) => {
        const parsed = new URL(String(url));
        const response = await app.inject({
          url: parsed.pathname + parsed.search,
          headers: { host: parsed.host, ...Object.fromEntries(new Headers(options?.headers)) },
        });
        return new Response(response.body, { status: response.statusCode });
      });
      expect(await claudeStatusLine(input())).toBe('HackTrail · 30s today · agent 59s');
    } finally {
      await app.close();
      store.close();
    }
  });

  it('bundles as a standalone command that prints one line and exits even with stdin open', async () => {
    const bundle = join(directory, 'claude-statusline.mjs');
    await build({
      entryPoints: ['src/cli/claude-statusline.ts'],
      outfile: bundle,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node26',
    });
    const result = await new Promise<{ stdout: string; stderr: string; code: number | null }>(
      (resolve, reject) => {
        const child = spawn(process.execPath, [bundle], { cwd: directory, stdio: 'pipe' });
        let stdout = '';
        let stderr = '';
        const watchdog = setTimeout(() => {
          child.kill();
          reject(new Error('Status line did not exit.'));
        }, 2000);
        child.stdout.on('data', (chunk) => {
          stdout += chunk;
        });
        child.stderr.on('data', (chunk) => {
          stderr += chunk;
        });
        child.on('error', reject);
        child.on('close', (code) => {
          clearTimeout(watchdog);
          resolve({ stdout, stderr, code });
        });
        child.stdin.write('{"workspace":');
      },
    );
    expect(result).toEqual({ stdout: offline + '\n', stderr: '', code: 0 });
  });
});
