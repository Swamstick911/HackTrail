import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import type { ExtensionContext } from 'vscode';
import { activate } from '../extensions/vscode/src/extension.js';
import { agentAdapter, agentAdapters } from '../src/integrations/registry.js';
import { ActivityStore } from '../src/server/store.js';
import { createApp } from '../src/server/app.js';
import {
  commandsByName,
  emit,
  openEditorUri,
  resetEditor,
  window,
  workspace,
} from './vscode-stub.js';
import { verifyDownload } from '../extensions/vscode/src/runtime.js';

const { ensure, runtime } = vi.hoisted(() => ({ ensure: vi.fn(), runtime: vi.fn() }));
vi.mock('../extensions/vscode/src/collector.js', () => ({
  defaultCollectorUrl: 'http://127.0.0.1:47654',
  CollectorManager: class {
    ensure = ensure;
    runtime = runtime;
  },
}));

describe('automatic workspace setup', () => {
  let directory: string;
  let store: ActivityStore;
  let app: ReturnType<typeof createApp>;
  let state: Map<string, unknown>;
  let subscriptions: { dispose(): void }[];

  beforeEach(() => {
    resetEditor();
    vi.spyOn(window, 'showQuickPick').mockImplementation(async (items) => items);
    ensure.mockReset().mockResolvedValue(undefined);
    runtime.mockReset().mockResolvedValue(process.execPath);
    // Windows may report the temp folder with a short 8.3 name (RUNNER~1); the
    // installer writes the long path, so compare against the resolved path.
    directory = realpathSync.native(mkdtempSync(join(tmpdir(), 'hacktrail-setup-')));
    mkdirSync(join(directory, 'dist'));
    for (const adapter of agentAdapters)
      writeFileSync(join(directory, 'dist', adapter.id + '-hook.mjs'), 'export {};');
    writeFileSync(join(directory, 'dist', 'claude-statusline.mjs'), 'export {};');
    workspace.workspaceFolders = [
      {
        name: 'My project',
        uri: {
          scheme: 'file',
          fsPath: directory,
          toString: () => 'file://' + directory,
        },
      },
    ];
    store = new ActivityStore(':memory:');
    app = createApp({ store, token: 'test-token', port: 47654 });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options?: RequestInit) => {
        const response = await app.inject({
          url: new URL(url).pathname,
          method: options?.method === 'POST' ? 'POST' : 'GET',
          headers: {
            host: '127.0.0.1:47654',
            ...Object.fromEntries(new Headers(options?.headers)),
          },
          payload: options?.body as string | undefined,
        });
        return new Response(response.body, { status: response.statusCode });
      }),
    );
    state = new Map([['setupSeen', true]]);
    subscriptions = [];
    activate({
      extensionPath: directory,
      globalStorageUri: { fsPath: join(directory, 'storage') },
      subscriptions,
      workspaceState: {
        get: (key: string, fallback?: unknown) => state.get(key) ?? fallback,
        update: async (key: string, value: unknown) => {
          state.set(key, value);
        },
      },
    } as unknown as ExtensionContext);
  });

  afterEach(async () => {
    subscriptions.forEach((item) => item.dispose());
    await app.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
    workspace.workspaceFolders = [{}];
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does nothing when the setup prompt is dismissed', async () => {
    await commandsByName.get('hacktrail.connect')!();
    expect(ensure).not.toHaveBeenCalled();
    expect(store.listProjects()).toHaveLength(0);
    expect(existsSync(join(directory, '.claude'))).toBe(false);
    expect(state.get('enabled')).not.toBe(true);
  });

  it('starts the collector, creates one project, and installs hooks without a command or key', async () => {
    vi.spyOn(window, 'showInformationMessage').mockResolvedValue('Enable tracking');
    mkdirSync(join(directory, '.claude'));
    const path = join(directory, '.claude', 'settings.local.json');
    writeFileSync(
      path,
      JSON.stringify({
        env: { KEEP: 'yes' },
        hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo keep' }] }] },
      }),
    );
    await commandsByName.get('hacktrail.connect')!();
    expect(ensure).toHaveBeenCalledOnce();
    expect(state.get('enabled')).toBe(true);
    expect(state.get('claudeEnabled')).toBe(true);
    expect(state.get('codexEnabled')).toBe(true);
    expect(state.get('gitEnabled')).toBe(true);
    expect(state.get('geminiEnabled')).toBe(true);
    expect(state.get('cursorEnabled')).toBe(true);
    expect(state.get('copilotEnabled')).toBe(true);
    const codexPath = join(directory, '.codex/hooks.json');
    const codex = readFileSync(codexPath, 'utf8');
    expect(JSON.parse(codex).hooks.Interrupt).toHaveLength(1);
    const geminiPath = join(directory, '.gemini/settings.json');
    const gemini = readFileSync(geminiPath, 'utf8');
    expect(JSON.parse(gemini).hooks.BeforeAgent).toHaveLength(1);
    // Gemini CLI reads hook timeouts as milliseconds, unlike Claude Code and Codex.
    expect(JSON.parse(gemini).hooks.BeforeAgent[0].hooks[0].timeout).toBe(3000);
    const cursorPath = join(directory, '.cursor/hooks.json');
    const cursor = readFileSync(cursorPath, 'utf8');
    expect(JSON.parse(cursor).hooks.beforeSubmitPrompt).toHaveLength(1);
    expect(JSON.parse(cursor).hooks.beforeSubmitPrompt[0].timeout).toBe(3);
    const copilotPath = join(directory, '.github/hooks/hacktrail.json');
    const copilot = readFileSync(copilotPath, 'utf8');
    expect(JSON.parse(copilot).hooks.userPromptSubmitted).toHaveLength(1);
    expect(JSON.parse(copilot).hooks.userPromptSubmitted[0].timeoutSec).toBe(3);
    expect(store.listProjects()).toHaveLength(1);
    const first = readFileSync(path, 'utf8');
    const settings = JSON.parse(first);
    expect(settings.env.KEEP).toBe('yes');
    expect(settings.statusLine).toEqual({
      type: 'command',
      command:
        '"' +
        process.execPath.replaceAll('\\', '/') +
        '" "' +
        join(realpathSync(directory), '.hacktrail', 'claude-statusline.mjs').replaceAll('\\', '/') +
        '"',
      padding: 0,
    });
    expect(readFileSync(join(directory, '.hacktrail', 'claude-statusline.mjs'), 'utf8')).toBe(
      'export {};',
    );
    expect(settings.hooks.Stop).toHaveLength(2);
    expect(settings.hooks.Stop[1].hooks[0].command).toContain(
      process.execPath.replaceAll('\\', '/'),
    );
    await commandsByName.get('hacktrail.connect')!();
    expect(store.listProjects()).toHaveLength(1);
    expect(readFileSync(path, 'utf8')).toBe(first);
    expect(readFileSync(codexPath, 'utf8')).toBe(codex);
    expect(readFileSync(geminiPath, 'utf8')).toBe(gemini);
    expect(readFileSync(cursorPath, 'utf8')).toBe(cursor);
    expect(readFileSync(copilotPath, 'utf8')).toBe(copilot);
    expect(
      readdirSync(join(directory, '.hacktrail')).filter((name) =>
        name.startsWith('claude-settings-backup-'),
      ),
    ).toHaveLength(1);
    await commandsByName.get('hacktrail.disableClaude')!();
    expect(JSON.parse(readFileSync(path, 'utf8')).hooks.Stop).toHaveLength(1);
    expect(JSON.parse(readFileSync(path, 'utf8')).statusLine).toBeUndefined();
    expect(state.get('claudeEnabled')).toBe(false);
    await commandsByName.get('hacktrail.disableCodex')!();
    expect(JSON.parse(readFileSync(codexPath, 'utf8')).hooks).toEqual({});
    expect(state.get('codexEnabled')).toBe(false);
    await commandsByName.get('hacktrail.disableGemini')!();
    expect(JSON.parse(readFileSync(geminiPath, 'utf8')).hooks).toEqual({});
    expect(state.get('geminiEnabled')).toBe(false);
    await commandsByName.get('hacktrail.disableCursor')!();
    expect(JSON.parse(readFileSync(cursorPath, 'utf8')).hooks).toEqual({});
    expect(state.get('cursorEnabled')).toBe(false);
    await commandsByName.get('hacktrail.disableCopilot')!();
    expect(JSON.parse(readFileSync(copilotPath, 'utf8')).hooks).toEqual({});
    expect(state.get('copilotEnabled')).toBe(false);
  });

  it('supports editor-only consent without creating Claude settings', async () => {
    vi.spyOn(window, 'showInformationMessage').mockResolvedValue('Editor only');
    await commandsByName.get('hacktrail.connect')!();
    expect(state.get('enabled')).toBe(true);
    expect(state.get('claudeEnabled')).toBe(false);
    expect(existsSync(join(directory, '.claude'))).toBe(false);
    expect(existsSync(join(directory, '.codex'))).toBe(false);
    expect(existsSync(join(directory, '.gemini'))).toBe(false);
    expect(existsSync(join(directory, '.cursor'))).toBe(false);
    expect(existsSync(join(directory, '.github/hooks'))).toBe(false);
    expect(state.get('gitEnabled')).toBe(false);
    expect(state.get('codexEnabled')).toBe(false);
    expect(state.get('geminiEnabled')).toBe(false);
    expect(state.get('cursorEnabled')).toBe(false);
    expect(state.get('copilotEnabled')).toBe(false);
    expect(runtime).not.toHaveBeenCalled();
  });

  it('links Git context to editor samples and stops attaching it when disabled', async () => {
    const git = (...args: string[]) =>
      execFileSync('git', [
        '-C',
        directory,
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ]);
    git('init', '-b', 'main');
    writeFileSync(join(directory, 'project.txt'), 'fixture');
    git('add', 'project.txt');
    git('commit', '-m', 'fixture');
    vi.spyOn(window, 'showInformationMessage').mockResolvedValue('Enable tracking');
    vi.spyOn(workspace, 'getWorkspaceFolder').mockReturnValue(workspace.workspaceFolders[0]!);
    await commandsByName.get('hacktrail.connect')!();
    const project = store.listProjects()[0]!;
    expect(store.exportProject(project.id).events[0]).toMatchObject({
      kind: 'git_checkpoint',
      metadata: { git: { branch: 'main' } },
    });
    const started = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(started);
    try {
      emit('selection', { kind: 1, textEditor: window.activeTextEditor });
      clock.mockReturnValue(started + 15_000);
      await commandsByName.get('hacktrail.toggleTracking')!();
      expect(store.tracking.export(project.id).samples[0].git.branch).toBe('main');
      await commandsByName.get('hacktrail.disableGit')!();
      await commandsByName.get('hacktrail.toggleTracking')!();
      emit('selection', { kind: 1, textEditor: window.activeTextEditor });
      clock.mockReturnValue(started + 30_000);
      await commandsByName.get('hacktrail.toggleTracking')!();
      expect(store.tracking.export(project.id).samples.at(-1).git).toBeUndefined();
    } finally {
      clock.mockRestore();
    }
  });

  it('preserves invalid Codex settings and allows editor tracking to continue', async () => {
    mkdirSync(join(directory, '.codex'));
    writeFileSync(join(directory, '.codex/hooks.json'), '{broken');
    vi.spyOn(window, 'showInformationMessage').mockResolvedValue('Enable tracking');
    const warning = vi.spyOn(window, 'showWarningMessage');
    await commandsByName.get('hacktrail.connect')!();
    expect(state.get('enabled')).toBe(true);
    expect(readFileSync(join(directory, '.codex/hooks.json'), 'utf8')).toBe('{broken');
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('Codex setup needs attention'));
  });

  it('links a dashboard project instead of creating another during first-run setup', async () => {
    state.delete('setupSeen');
    store.createProject('Dashboard project', 'dashboard-project');
    vi.spyOn(window, 'showInformationMessage').mockResolvedValue('Editor only');
    await openEditorUri({
      path: '/enable',
      query: 'projectId=dashboard-project&collector=http%3A%2F%2F127.0.0.1%3A47654',
    });
    expect(store.listProjects()).toHaveLength(1);
    expect(state.get('connection')).toMatchObject({
      projectId: 'dashboard-project',
      projectName: 'Dashboard project',
    });
  });

  it('can retry failed startup without leaving a false connected state', async () => {
    vi.spyOn(window, 'showInformationMessage').mockResolvedValue('Editor only');
    const error = vi.spyOn(window, 'showErrorMessage');
    ensure.mockRejectedValueOnce(new Error('Download unavailable'));
    await commandsByName.get('hacktrail.connect')!();
    expect(error).toHaveBeenCalledWith('Download unavailable');
    expect(state.get('connection')).toBeUndefined();
    await commandsByName.get('hacktrail.connect')!();
    expect(state.get('enabled')).toBe(true);
  });

  it('rejects a corrupted runtime download before extraction or execution', () => {
    expect(() => verifyDownload(Buffer.from('untrusted binary'), '0'.repeat(64))).toThrow(
      'integrity check',
    );
  });

  describe('Claude status line installation', () => {
    const options = () => ({
      workspace: directory,
      projectId: 'claude-project',
      url: 'http://127.0.0.1:47654',
      bundlePath: join(directory, 'dist', 'claude-hook.mjs'),
      runtimePath: '/runtime with spaces/node',
    });
    const backups = () =>
      readdirSync(join(directory, '.hacktrail')).filter((name) =>
        name.startsWith('claude-settings-backup-'),
      );

    it.each([{ type: 'command', command: 'echo my custom status', padding: 2 }, null])(
      'preserves an existing statusLine %j through install and removal',
      async (statusLine) => {
        store.createProject('Claude project', 'claude-project');
        const path = join(directory, '.claude/settings.local.json');
        mkdirSync(dirname(path));
        const original = JSON.stringify({ env: { KEEP: 'yes' }, statusLine });
        writeFileSync(path, original);
        const adapter = agentAdapter('claude');
        await adapter.connect(options());
        const installed = readFileSync(path, 'utf8');
        expect(JSON.parse(installed).statusLine).toEqual(statusLine);
        expect(backups()).toHaveLength(1);
        expect(readFileSync(join(directory, '.hacktrail', backups()[0]!), 'utf8')).toBe(original);
        await adapter.connect(options());
        expect(readFileSync(path, 'utf8')).toBe(installed);
        expect(backups()).toHaveLength(1);

        await adapter.connect({ ...options(), remove: true });
        const removed = readFileSync(path, 'utf8');
        expect(JSON.parse(removed)).toEqual({ env: { KEEP: 'yes' }, statusLine, hooks: {} });
        expect(backups()).toHaveLength(2);
        await adapter.connect({ ...options(), remove: true });
        expect(readFileSync(path, 'utf8')).toBe(removed);
        expect(backups()).toHaveLength(2);
      },
    );

    it('removes its status line after a runtime change even if hooks were manually removed', async () => {
      store.createProject('Claude project', 'claude-project');
      const path = join(directory, '.claude/settings.local.json');
      const adapter = agentAdapter('claude');
      await adapter.connect(options());
      const first = JSON.parse(readFileSync(path, 'utf8'));
      expect(first.statusLine.command).toContain('"/runtime with spaces/node"');
      await adapter.connect({ ...options(), runtimePath: '/another/node' });
      const updated = JSON.parse(readFileSync(path, 'utf8'));
      expect(updated.statusLine).toEqual(first.statusLine);
      delete updated.hooks;
      writeFileSync(path, JSON.stringify(updated));

      vi.mocked(fetch).mockClear().mockRejectedValue(new Error('Collector offline'));
      await adapter.connect({ ...options(), runtimePath: undefined, remove: true });
      const removed = readFileSync(path, 'utf8');
      expect(JSON.parse(removed).statusLine).toBeUndefined();
      expect(fetch).not.toHaveBeenCalled();
      const count = backups().length;
      await adapter.connect({ ...options(), remove: true });
      expect(readFileSync(path, 'utf8')).toBe(removed);
      expect(backups()).toHaveLength(count);
    });

    it('preserves a user replacement that mentions the installed status line command', async () => {
      store.createProject('Claude project', 'claude-project');
      const path = join(directory, '.claude/settings.local.json');
      const adapter = agentAdapter('claude');
      await adapter.connect(options());
      const settings = JSON.parse(readFileSync(path, 'utf8'));
      const custom = { ...settings.statusLine, command: settings.statusLine.command + ' --custom' };
      settings.statusLine = custom;
      writeFileSync(path, JSON.stringify(settings));
      await adapter.connect(options());
      expect(JSON.parse(readFileSync(path, 'utf8')).statusLine).toEqual(custom);
      await adapter.connect({ ...options(), remove: true });
      expect(JSON.parse(readFileSync(path, 'utf8')).statusLine).toEqual(custom);
    });

    it('does not create files or contact the collector when removing an absent adapter', async () => {
      vi.mocked(fetch).mockClear();
      await agentAdapter('claude').connect({ ...options(), remove: true });
      expect(existsSync(join(directory, '.claude'))).toBe(false);
      expect(existsSync(join(directory, '.hacktrail'))).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe.each([
    {
      id: 'cursor',
      settings: '.cursor/hooks.json',
      events: [
        'beforeSubmitPrompt',
        'beforeShellExecution',
        'afterShellExecution',
        'beforeMCPExecution',
        'afterMCPExecution',
        'afterFileEdit',
        'stop',
      ],
      firstEvent: 'beforeSubmitPrompt',
      otherHook: { command: 'echo keep-cursor', timeout: 7 },
    },
    {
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
      firstEvent: 'userPromptSubmitted',
      otherHook: {
        type: 'command',
        bash: 'echo keep-copilot',
        powershell: 'Write-Output keep-copilot',
        timeoutSec: 7,
      },
    },
  ])('$id installation', ({ id, settings, events, firstEvent, otherHook }) => {
    const options = () => ({
      workspace: directory,
      projectId: 'adapter-project',
      url: 'http://127.0.0.1:47654',
      bundlePath: join(directory, 'dist', id + '-hook.mjs'),
      runtimePath: process.execPath,
    });
    const backups = () =>
      readdirSync(join(directory, '.hacktrail')).filter((name) =>
        name.startsWith(id + '-settings-backup-'),
      );

    it('preserves settings and other hooks through idempotent install, runtime update, and removal', async () => {
      store.createProject('Adapter project', 'adapter-project');
      const path = join(directory, settings);
      mkdirSync(dirname(path), { recursive: true });
      const original =
        JSON.stringify(
          {
            version: 1,
            customSetting: 'keep',
            hooks: { [firstEvent]: [otherHook], unrelatedEvent: [{ command: 'echo unrelated' }] },
          },
          null,
          4,
        ) + '\n';
      writeFileSync(path, original);
      const neighbor = join(dirname(path), 'other-hooks.json');
      writeFileSync(neighbor, '{"keep":"exactly"}');
      writeFileSync(join(directory, '.gitignore'), 'existing-pattern\n');
      const adapter = agentAdapter(id);
      expect(await adapter.connect(options())).toBe(path);
      const installed = readFileSync(path, 'utf8');
      const parsed = JSON.parse(installed);
      expect(parsed.version).toBe(1);
      expect(parsed.customSetting).toBe('keep');
      expect(parsed.hooks.unrelatedEvent).toEqual([{ command: 'echo unrelated' }]);
      expect(Object.keys(parsed.hooks).sort()).toEqual([...events, 'unrelatedEvent'].sort());
      expect(parsed.hooks[firstEvent][0]).toEqual(otherHook);
      for (const event of events) {
        expect(parsed.hooks[event]).toHaveLength(event === firstEvent ? 2 : 1);
        const entry = parsed.hooks[event].at(-1);
        expect(entry.hooks).toBeUndefined();
        if (id === 'cursor') {
          expect(entry).toEqual({
            command: expect.stringContaining(process.execPath.replaceAll('\\', '/')),
            timeout: 3,
          });
          expect(entry.command).toMatch(new RegExp(' ' + event + '$'));
        } else {
          expect(entry).toEqual({
            type: 'command',
            bash: expect.stringContaining(process.execPath.replaceAll('\\', '/')),
            powershell: expect.stringContaining(process.execPath.replaceAll('\\', '/')),
            timeoutSec: 3,
          });
          expect(entry.bash).toMatch(new RegExp(' ' + event + '$'));
          expect(entry.powershell).toBe('& ' + entry.bash);
        }
      }
      expect(readFileSync(join(directory, '.hacktrail', id + '-hook.mjs'), 'utf8')).toBe(
        'export {};',
      );
      expect(
        JSON.parse(readFileSync(join(directory, '.hacktrail', id + '-connection.json'), 'utf8')),
      ).toEqual({ projectId: 'adapter-project', url: 'http://127.0.0.1:47654' });
      expect(backups()).toHaveLength(1);
      expect(readFileSync(join(directory, '.hacktrail', backups()[0]!), 'utf8')).toBe(original);

      await adapter.connect(options());
      expect(readFileSync(path, 'utf8')).toBe(installed);
      expect(backups()).toHaveLength(1);
      expect(readFileSync(join(directory, '.gitignore'), 'utf8')).toBe(
        'existing-pattern\n.hacktrail/\n' + settings + '\n',
      );

      await adapter.connect({ ...options(), runtimePath: '/runtime with spaces/node' });
      const updated = JSON.parse(readFileSync(path, 'utf8'));
      expect(updated.hooks[firstEvent]).toHaveLength(2);
      expect(JSON.stringify(updated.hooks[firstEvent].at(-1))).toContain(
        '/runtime with spaces/node',
      );
      expect(backups()).toHaveLength(2);

      vi.mocked(fetch).mockRejectedValue(new Error('Collector offline'));
      await adapter.connect({ ...options(), remove: true, projectId: undefined });
      const removed = readFileSync(path, 'utf8');
      expect(JSON.parse(removed)).toEqual(JSON.parse(original));
      expect(backups()).toHaveLength(3);
      await adapter.connect({ ...options(), remove: true });
      expect(readFileSync(path, 'utf8')).toBe(removed);
      expect(backups()).toHaveLength(3);
      expect(readFileSync(neighbor, 'utf8')).toBe('{"keep":"exactly"}');
    });

    it('does not create files or contact the collector when removing an absent adapter', async () => {
      vi.mocked(fetch).mockClear();
      await agentAdapter(id).connect({ ...options(), remove: true, projectId: undefined });
      expect(existsSync(join(directory, settings))).toBe(false);
      expect(existsSync(join(directory, '.hacktrail'))).toBe(false);
      expect(existsSync(join(directory, '.gitignore'))).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    });

    it.each(['{broken', 'null', '[]', '{"version":2}', '{"hooks":[]}', '{"hooks":null}'])(
      'preserves invalid config %s',
      async (original) => {
        store.createProject('Adapter project', 'adapter-project');
        const path = join(directory, settings);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, original);
        await expect(agentAdapter(id).connect(options())).rejects.toThrow();
        expect(readFileSync(path, 'utf8')).toBe(original);
        expect(existsSync(join(directory, '.hacktrail'))).toBe(false);
      },
    );

    it.each([null, {}, [null], ['command']])(
      'preserves invalid event entries %s',
      async (entries) => {
        const path = join(directory, settings);
        mkdirSync(dirname(path), { recursive: true });
        const original = JSON.stringify({ version: 1, hooks: { [firstEvent]: entries } });
        writeFileSync(path, original);
        await expect(agentAdapter(id).connect(options())).rejects.toThrow();
        expect(readFileSync(path, 'utf8')).toBe(original);
        expect(existsSync(join(directory, '.hacktrail'))).toBe(false);
      },
    );

    it('requires a real project before writing configuration', async () => {
      await expect(agentAdapter(id).connect(options())).rejects.toThrow('Create a real project');
      expect(existsSync(join(directory, settings))).toBe(false);
      expect(existsSync(join(directory, '.hacktrail'))).toBe(false);
    });
  });
});
