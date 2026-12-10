import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LocalClient } from '../shared/local-client.js';
import type { Project } from '../shared/events.js';
import type { HookInstallation } from './hooks.js';

export function connectCursor(options: HookInstallation) {
  return installFlatHooks(options, {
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
  });
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

async function readOptional(path: string) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (!(isObject(error) && error.code === 'ENOENT')) throw error;
    return undefined;
  }
}

/**
 * Cursor and Copilot require flat, versioned event arrays. installHooks only
 * supports nested matcher groups; keep its installation guarantees here without
 * changing that shared installer or serializing an invalid harness config.
 * Both formats use seconds (timeout for Cursor, timeoutSec for Copilot).
 */
export async function installFlatHooks(
  options: HookInstallation,
  adapter: { id: 'cursor' | 'copilot'; settings: string; events: string[] },
) {
  const workspace = resolve(options.workspace);
  const runtime = options.runtimePath ?? 'node';
  if (/["`$%\r\n]/.test(workspace + runtime))
    throw new Error(
      'This workspace path contains characters that cannot be safely used in a hook command.',
    );
  const directory = join(workspace, '.hacktrail');
  const settingsPath = join(workspace, adapter.settings);
  const runner = adapter.id + '-hook.mjs';
  const commandFile = join(directory, adapter.id + '-hook-command.txt');
  const original = await readOptional(settingsPath);
  const settings: unknown = original === undefined ? {} : JSON.parse(original);
  if (!isObject(settings))
    throw new Error('Existing agent settings are not a valid object. Settings were not changed.');
  if (settings.version !== undefined && settings.version !== 1)
    throw new Error('Unsupported hook config version. Settings were not changed.');
  if (settings.hooks !== undefined && !isObject(settings.hooks))
    throw new Error('Existing agent hooks are not a valid settings object.');
  const hooks = { ...(settings.hooks as Record<string, unknown> | undefined) };
  const script = '"' + join(directory, runner).replaceAll('\\', '/') + '"';
  const command =
    (runtime === 'node' ? 'node' : '"' + runtime.replaceAll('\\', '/') + '"') + ' ' + script;
  const previousCommand = (await readOptional(commandFile)) ?? 'node ' + script;
  const knownCommands = [command, previousCommand, 'node ' + script];
  let hadHooks = false;
  for (const name of adapter.events) {
    const entries = hooks[name] === undefined ? [] : hooks[name];
    if (!Array.isArray(entries) || entries.some((entry) => !isObject(entry)))
      throw new Error('An existing hook entry is invalid. Settings were not changed.');
    const otherHooks = entries.filter((entry: Record<string, unknown>) => {
      const owned = knownCommands.some((base) => {
        const invocation = base + ' ' + name;
        return adapter.id === 'cursor'
          ? entry.command === invocation || entry.command === '& ' + invocation
          : entry.bash === invocation && entry.powershell === '& ' + invocation;
      });
      if (owned) hadHooks = true;
      return !owned;
    });
    if (!options.remove) {
      const invocation = command + ' ' + name;
      otherHooks.push(
        adapter.id === 'cursor'
          ? { command: (process.platform === 'win32' ? '& ' : '') + invocation, timeout: 3 }
          : { type: 'command', bash: invocation, powershell: '& ' + invocation, timeoutSec: 3 },
      );
    }
    if (otherHooks.length) hooks[name] = otherHooks;
    else delete hooks[name];
  }
  if (options.remove && !hadHooks) return settingsPath;
  if (!options.remove) {
    if (!options.projectId)
      throw new Error('Provide --project with the project ID shown in HackTrail.');
    const projects = await new LocalClient(options.url).request<Project[]>('/projects');
    if (!projects.some((project) => project.id === options.projectId && !project.isExample))
      throw new Error('Create a real project in HackTrail before connecting the agent.');
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await mkdir(dirname(settingsPath), { recursive: true });
  const nextSettings =
    JSON.stringify({ ...settings, version: settings.version ?? 1, hooks }, null, 2) + '\n';
  if (original !== undefined && original !== nextSettings)
    await writeFile(
      join(directory, adapter.id + '-settings-backup-' + Date.now() + '-' + randomUUID() + '.json'),
      original,
      { mode: 0o600, flag: 'wx' },
    );
  await writeFile(commandFile, command, { mode: 0o600 });
  if (!options.remove) {
    await copyFile(options.bundlePath, join(directory, runner));
    await writeFile(
      join(directory, adapter.id + '-connection.json'),
      JSON.stringify({ projectId: options.projectId, url: new LocalClient(options.url).baseUrl }),
      { mode: 0o600 },
    );
  }
  let ignore = (await readOptional(join(workspace, '.gitignore'))) ?? '';
  for (const pattern of ['.hacktrail/', adapter.settings])
    if (!ignore.split(/\r?\n/).includes(pattern))
      ignore += (ignore.endsWith('\n') || !ignore ? '' : '\n') + pattern + '\n';
  await writeFile(join(workspace, '.gitignore'), ignore);
  if (original !== nextSettings) await writeFile(settingsPath, nextSettings, { mode: 0o600 });
  return settingsPath;
}
