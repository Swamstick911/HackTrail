import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { agentAdapters, agentSources } from '../src/integrations/registry.js';
import { eventSchema, sources } from '../src/shared/events.js';
import { geminiEvents } from '../src/cli/gemini-events.js';
import { cursorEvents } from '../src/cli/cursor-events.js';
import { copilotEvents } from '../src/cli/copilot-events.js';
import { reviewActivity } from '../src/shared/review.js';

describe('adapter registry', () => {
  it('has a unique id, source, and hook entry point for every adapter', () => {
    expect(agentAdapters.length).toBeGreaterThan(0);
    expect(new Set(agentAdapters.map((adapter) => adapter.id)).size).toBe(agentAdapters.length);
    expect(new Set(agentSources).size).toBe(agentAdapters.length);
    const entries = readdirSync('src/cli')
      .filter((name) => name.endsWith('-hook.ts'))
      .map((name) => name.slice(0, -'-hook.ts'.length))
      .sort();
    expect(entries).toEqual([...agentAdapters.map((adapter) => adapter.id)].sort());
  });

  it('records every adapter source in the event schema', () => {
    for (const source of agentSources) expect(sources).toContain(source);
  });

  it('declares every disable command in the extension manifest', () => {
    const manifest = JSON.parse(readFileSync('extensions/vscode/package.json', 'utf8')) as {
      contributes: { commands: { command: string; title: string }[] };
    };
    for (const adapter of agentAdapters) {
      expect(manifest.contributes.commands).toContainEqual({
        command: adapter.disableCommand,
        title: adapter.disableTitle,
      });
    }
  });
});

const sensitivePayload = {
  prompt: 'PRIVATE_PROMPT',
  cwd: '/PRIVATE_WORKSPACE',
  workspace_roots: ['/PRIVATE_ROOT'],
  attachments: [{ file_path: '/PRIVATE_ATTACHMENT' }],
  file_path: '/PRIVATE_FILE',
  edits: [{ old_string: 'PRIVATE_OLD_CODE', new_string: 'PRIVATE_NEW_CODE' }],
  command: 'PRIVATE_SHELL_COMMAND',
  tool_input: { path: '/PRIVATE_ARGUMENT_PATH', content: 'PRIVATE_CODE' },
  toolArgs: { path: '/PRIVATE_ARGUMENT_PATH', content: 'PRIVATE_CODE' },
  output: 'PRIVATE_TOOL_OUTPUT',
  result_json: '{"text":"PRIVATE_MCP_RESULT"}',
  toolResult: { resultType: 'success', textResultForLlm: 'PRIVATE_LLM_RESULT' },
  transcriptPath: '/PRIVATE_TRANSCRIPT',
  transcript_path: '/PRIVATE_TRANSCRIPT',
  reasoning: 'PRIVATE_REASONING',
  text: 'PRIVATE_THOUGHT',
  model: 'PRIVATE_MODEL',
  user_email: 'PRIVATE_EMAIL',
  error: { message: 'PRIVATE_ERROR', stack: 'PRIVATE_STACK' },
};

describe('Cursor events', () => {
  const now = new Date('2026-12-09T09:00:00.000Z');
  const base = { conversation_id: 'conversation-one', generation_id: 'generation-one' };
  const map = (input: Record<string, unknown>) =>
    cursorEvents({ ...base, ...input }, 'project-one', now);

  it('opens a run with conversation and generation identifiers', () => {
    const events = map({ hook_event_name: 'beforeSubmitPrompt', ...sensitivePayload });
    expect(events.map(({ kind, actor }) => [kind, actor])).toEqual([
      ['user_prompt', 'user'],
      ['agent_started', 'agent'],
    ]);
    for (const event of events) {
      expect(event.source).toBe('cursor');
      expect(event.occurredAt).toBe(now.toISOString());
      expect(event.metadata).toEqual({
        sessionId: 'conversation-one',
        turnId: 'generation-one',
        hook: 'beforeSubmitPrompt',
      });
    }
    expect(events[0]!.id).not.toBe(events[1]!.id);
  });

  it.each([
    ['beforeShellExecution', 'tool_call', 'agent', 'Shell'],
    ['afterShellExecution', 'tool_result', 'tool', 'Shell'],
    ['beforeMCPExecution', 'tool_call', 'agent', 'search'],
    ['afterMCPExecution', 'tool_result', 'tool', 'search'],
    ['afterFileEdit', 'tool_result', 'tool', 'Write'],
  ])('maps %s without inferring undocumented success', (hook, kind, actor, toolName) => {
    const [event] = map({
      hook_event_name: hook,
      tool_name: 'search',
      exit_code: 0,
      success: true,
    });
    expect(event).toMatchObject({ kind, actor, metadata: { hook, toolName } });
    expect(event!.metadata.success).toBeUndefined();
  });

  it.each([
    ['completed', true, undefined],
    ['error', false, undefined],
    ['aborted', false, true],
    ['unknown', undefined, undefined],
    [undefined, undefined, undefined],
  ])('maps stop status %s', (status, success, interrupted) => {
    const [event] = map({ hook_event_name: 'stop', status });
    expect(event!.kind).toBe('agent_stopped');
    expect(event!.metadata.success).toBe(success);
    expect(event!.metadata.interrupted).toBe(interrupted);
  });

  it.each([
    'beforeSubmitPrompt',
    'beforeShellExecution',
    'afterShellExecution',
    'beforeMCPExecution',
    'afterMCPExecution',
    'afterFileEdit',
    'stop',
  ])('keeps only approved metadata for %s', (hook) => {
    const events = map({ ...sensitivePayload, hook_event_name: hook, tool_name: 'search' });
    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toContain('PRIVATE_');
    for (const event of events) {
      expect(eventSchema.safeParse(event).success).toBe(true);
      expect(
        Object.keys(event.metadata).every((key) =>
          ['sessionId', 'turnId', 'hook', 'toolName', 'success', 'interrupted'].includes(key),
        ),
      ).toBe(true);
    }
  });

  it.each([undefined, '', '   ', null, 12, {}])(
    'ignores missing/invalid conversation ID %s',
    (conversation_id) => {
      expect(
        map({ conversation_id, session_id: 'no-fallback', hook_event_name: 'beforeSubmitPrompt' }),
      ).toEqual([]);
    },
  );

  it('ignores unrelated events and missing hook names', () => {
    expect(map({ hook_event_name: 'afterAgentThought', ...sensitivePayload })).toEqual([]);
    expect(map({ hook_event_name: 'sessionStart' })).toEqual([]);
    expect(map({})).toEqual([]);
  });

  it('bounds identifiers and tool names and omits absent generation IDs', () => {
    const [event] = map({
      conversation_id: 's'.repeat(200),
      generation_id: 'g'.repeat(200),
      hook_event_name: 'beforeMCPExecution',
      tool_name: 't'.repeat(200),
    });
    expect(event!.metadata.sessionId).toHaveLength(160);
    expect(event!.metadata.turnId).toHaveLength(160);
    expect(event!.metadata.toolName).toHaveLength(160);
    expect(
      map({ hook_event_name: 'stop', generation_id: undefined })[0]!.metadata.turnId,
    ).toBeUndefined();
  });
});

describe('GitHub Copilot CLI events', () => {
  const map = (input: Record<string, unknown>) =>
    copilotEvents({ sessionId: 'session-one', ...input }, 'project-one');

  it('opens a run without inventing a generation or turn ID', () => {
    const events = map({
      hook_event_name: 'userPromptSubmitted',
      generation_id: 'undocumented',
      turnId: 'undocumented',
      ...sensitivePayload,
    });
    expect(events.map(({ kind, actor }) => [kind, actor])).toEqual([
      ['user_prompt', 'user'],
      ['agent_started', 'agent'],
    ]);
    for (const event of events) {
      expect(event.source).toBe('copilot-cli');
      expect(event.metadata).toEqual({ sessionId: 'session-one', hook: 'userPromptSubmitted' });
    }
  });

  it('records tool names and explicit successes and failures', () => {
    expect(map({ hook_event_name: 'preToolUse', toolName: 'bash' })[0]).toMatchObject({
      kind: 'tool_call',
      actor: 'agent',
      metadata: { toolName: 'bash' },
    });
    expect(
      map({
        hook_event_name: 'postToolUse',
        toolName: 'bash',
        toolResult: { resultType: 'success' },
      })[0],
    ).toMatchObject({ kind: 'tool_result', actor: 'tool', metadata: { success: true } });
    expect(
      map({ hook_event_name: 'postToolUseFailure', toolName: 'bash', error: 'PRIVATE_ERROR' })[0],
    ).toMatchObject({ kind: 'tool_result', actor: 'tool', metadata: { success: false } });
    for (const toolResult of [
      undefined,
      null,
      { resultType: 'unknown' },
      { exit_code: 0 },
      'success',
    ])
      expect(
        map({ hook_event_name: 'postToolUse', toolResult })[0]!.metadata.success,
      ).toBeUndefined();
  });

  it('ends a turn without claiming that task completion implies success', () => {
    expect(map({ hook_event_name: 'agentStop', stopReason: 'end_turn' })[0]).toMatchObject({
      kind: 'agent_stopped',
      metadata: { sessionId: 'session-one', hook: 'agentStop' },
    });
    expect(map({ hook_event_name: 'agentStop' })[0]!.metadata.success).toBeUndefined();
  });

  it('pairs successive turns without counting idle time or a redundant session closure', () => {
    const sequence = [
      ['userPromptSubmitted', 0],
      ['agentStop', 1],
      ['userPromptSubmitted', 5],
      ['agentStop', 6],
      ['sessionEnd', 10],
    ] as const;
    const events = sequence.flatMap(([hook_event_name, minute]) =>
      copilotEvents(
        { sessionId: 'session-one', hook_event_name },
        'project-one',
        new Date(Date.UTC(2026, 11, 9, 9, minute)),
      ),
    );
    expect(events.at(-1)!.metadata.hook).toBe('SessionEnd');
    expect(reviewActivity(events)).toMatchObject({ agentMs: 120_000, incompleteRuns: 0 });
  });

  it.each([
    ['complete', true, undefined],
    ['error', false, undefined],
    ['timeout', false, undefined],
    ['abort', false, true],
    ['user_exit', undefined, true],
    ['unknown', undefined, undefined],
  ])('maps sessionEnd reason %s', (reason, success, interrupted) => {
    const [event] = map({ hook_event_name: 'sessionEnd', reason });
    expect(event!.kind).toBe('agent_stopped');
    expect(event!.metadata.success).toBe(success);
    expect(event!.metadata.interrupted).toBe(interrupted);
  });

  it.each([
    'userPromptSubmitted',
    'preToolUse',
    'postToolUse',
    'postToolUseFailure',
    'agentStop',
    'sessionEnd',
  ])('keeps only approved metadata for %s', (hook) => {
    const events = map({ ...sensitivePayload, hook_event_name: hook, toolName: 'bash' });
    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toContain('PRIVATE_');
    for (const event of events) {
      expect(eventSchema.safeParse(event).success).toBe(true);
      expect(
        Object.keys(event.metadata).every((key) =>
          ['sessionId', 'hook', 'toolName', 'success', 'interrupted'].includes(key),
        ),
      ).toBe(true);
    }
  });

  it.each([undefined, '', '   ', null, 12, {}])(
    'ignores missing/invalid session ID %s',
    (sessionId) => {
      expect(
        map({
          sessionId,
          session_id: 'no-fallback',
          hook_event_name: 'userPromptSubmitted',
          ...sensitivePayload,
        }),
      ).toEqual([]);
    },
  );

  it('ignores unrelated events and does not guess the hook from payload shape', () => {
    expect(map({ prompt: 'PRIVATE_PROMPT' })).toEqual([]);
    expect(map({ hook_event_name: 'sessionStart' })).toEqual([]);
    expect(map({ hook_event_name: 'errorOccurred', recoverable: true })).toEqual([]);
  });

  it('bounds session IDs and tool names', () => {
    const [event] = map({
      sessionId: 's'.repeat(200),
      hook_event_name: 'preToolUse',
      toolName: 't'.repeat(200),
    });
    expect(event!.metadata.sessionId).toHaveLength(160);
    expect(event!.metadata.toolName).toHaveLength(160);
  });
});

describe('new adapter hook processes', () => {
  let bundles: string;
  let directory: string;
  beforeAll(async () => {
    bundles = mkdtempSync(join(tmpdir(), 'hacktrail-adapter-bundles-'));
    await build({
      entryPoints: ['src/cli/cursor-hook.ts', 'src/cli/copilot-hook.ts'],
      outdir: bundles,
      outExtension: { '.js': '.mjs' },
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node26',
    });
  });
  afterAll(() => rmSync(bundles, { recursive: true, force: true }));
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'hacktrail-adapter-run-'));
    for (const id of ['cursor', 'copilot'])
      copyFileSync(join(bundles, id + '-hook.mjs'), join(directory, id + '-hook.mjs'));
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));
  const run = (id: string, hook: string, input: string) =>
    execFileSync(process.execPath, [join(directory, id + '-hook.mjs'), hook], {
      input,
      encoding: 'utf8',
      timeout: 5000,
    });

  it.each([
    ['beforeSubmitPrompt', { continue: true }],
    ['beforeShellExecution', { permission: 'allow' }],
    ['beforeMCPExecution', { permission: 'allow' }],
    ['stop', {}],
  ])('returns Cursor JSON for %s even without a connection file', (hook, response) => {
    expect(run('cursor', hook, '{}')).toBe(JSON.stringify(response) + '\n');
  });

  it.each(['cursor', 'copilot'])('fails open on malformed stdin for %s', (id) => {
    writeFileSync(
      join(directory, id + '-connection.json'),
      JSON.stringify({ projectId: 'project-one', url: 'http://127.0.0.1:1' }),
    );
    for (const input of ['{broken', 'null', '[]', '{}']) {
      expect(run(id, id === 'cursor' ? 'beforeSubmitPrompt' : 'userPromptSubmitted', input)).toBe(
        id === 'cursor' ? '{"continue":true}\n' : '',
      );
      expect(existsSync(join(directory, id + '-hook-queue'))).toBe(false);
    }
  });

  it.each([
    [
      'cursor',
      'beforeSubmitPrompt',
      {
        conversation_id: 'conversation-one',
        generation_id: 'generation-one',
        hook_event_name: 'beforeSubmitPrompt',
      },
      '{"continue":true}\n',
    ],
    ['copilot', 'userPromptSubmitted', { sessionId: 'session-one' }, ''],
  ])(
    'queues only metadata offline for %s, with the required stdout',
    (id, hook, payload, stdout) => {
      writeFileSync(
        join(directory, id + '-connection.json'),
        JSON.stringify({ projectId: 'project-one', url: 'http://127.0.0.1:1' }),
      );
      expect(run(id, hook, JSON.stringify({ ...payload, ...sensitivePayload }))).toBe(stdout);
      const queue = join(directory, id + '-hook-queue');
      const files = readdirSync(queue);
      expect(files).toHaveLength(1);
      const saved = readFileSync(join(queue, files[0]!), 'utf8');
      expect(saved).not.toContain('PRIVATE_');
      const events = JSON.parse(saved);
      expect(events.map((event: { kind: string }) => event.kind)).toEqual([
        'user_prompt',
        'agent_started',
      ]);
      for (const event of events) expect(eventSchema.safeParse(event).success).toBe(true);
    },
  );
});

describe('Gemini CLI events', () => {
  const now = new Date('2026-11-26T09:00:00.000Z');
  const base = { session_id: 'session-one', cwd: '/tmp/project' };
  const map = (input: Record<string, unknown>) =>
    geminiEvents({ ...base, ...input }, 'project-one', now);

  it('opens a run on BeforeAgent without storing the prompt', () => {
    const events = map({ hook_event_name: 'BeforeAgent', prompt: 'please refactor this' });
    expect(events.map((event) => event.kind)).toEqual(['user_prompt', 'agent_started']);
    expect(events.every((event) => event.source === 'gemini-cli')).toBe(true);
    expect(JSON.stringify(events)).not.toContain('refactor');
  });

  it('records the tool name but not its arguments', () => {
    const [event] = map({
      hook_event_name: 'BeforeTool',
      tool_name: 'write_file',
      tool_input: { path: '/tmp/project/secret.ts', content: 'token' },
    });
    expect(event).toMatchObject({ kind: 'tool_call', metadata: { toolName: 'write_file' } });
    expect(JSON.stringify(event)).not.toContain('token');
  });

  it.each([
    [{ exit_code: 0 }, true],
    [{ exit_code: 2 }, false],
    [{ isError: true }, false],
    [{ error: 'failed' }, false],
    [{ output: 'done' }, undefined],
  ])('reads %o as success %s', (tool_response, success) => {
    const [event] = map({ hook_event_name: 'AfterTool', tool_name: 'run_shell', tool_response });
    expect(event!.kind).toBe('tool_result');
    expect(event!.metadata.success).toBe(success);
  });

  it('closes a run on AfterAgent and keeps the SessionEnd hook name for pairing', () => {
    expect(map({ hook_event_name: 'AfterAgent' })[0]).toMatchObject({
      kind: 'agent_stopped',
      metadata: { hook: 'AfterAgent' },
    });
    expect(map({ hook_event_name: 'SessionEnd', reason: 'exit' })[0]).toMatchObject({
      kind: 'agent_stopped',
      metadata: { hook: 'SessionEnd' },
    });
  });

  it('ignores events HackTrail does not record and input without a session', () => {
    expect(map({ hook_event_name: 'BeforeModel', llm_request: {} })).toEqual([]);
    expect(map({ hook_event_name: 'Notification', message: 'hello' })).toEqual([]);
    expect(geminiEvents({ hook_event_name: 'BeforeAgent' }, 'project-one', now)).toEqual([]);
  });
});
