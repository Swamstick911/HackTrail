# Harness adapters

HackTrail observes an AI harness through an adapter. This page states what an adapter may record, what the supported harnesses expose, how to add one, and what an adapter cannot establish.

Bounty requirement 7 asks for broad harness support, starting with popular tools and an extensible approach. Five adapters ship today. The gaps below are listed rather than hidden, because an absent adapter has to read as unobserved work, never as unassisted work.

## What an adapter records

An adapter turns harness lifecycle callbacks into normalized events under the schema in [the API contract](api.md). It records that something happened and when:

- `user_prompt` when a person submits a prompt. The prompt text is not recorded.
- `agent_started` and `agent_stopped` to bound one agent run.
- `tool_call` and `tool_result` with the tool name and, where the harness reports it, whether the call succeeded.

An adapter must not record source code, prompt text, tool arguments, tool output, file paths, or model reasoning. The current adapters keep `sessionId`, `turnId`, the hook name, the tool name, a success flag, and an interrupt flag. `tests/adapters.test.ts` asserts that prompt text and tool arguments do not reach the event.

Agent runtime is elapsed time between a paired start and stop, so it can include waiting. It is never added to editor time, and overlapping runs count once. Neither the overlap nor its absence proves attention, learning, or unassisted work.

## Supported harnesses

Claude Code installs a [status line](https://code.claude.com/docs/en/statusline) for today's project editor and agent time from the loopback collector (800 ms deadline, `HackTrail · offline` fallback), preserves existing status lines, and removes only its own on disconnect.

| Harness                           | How it is observed                                                         | Status                                                                     |
| --------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Claude Code                       | Lifecycle hooks in `.claude/settings.local.json`                           | Shipped                                                                    |
| Codex                             | Lifecycle hooks in `.codex/hooks.json`, trusted through `/hooks`           | Shipped                                                                    |
| Gemini CLI                        | Lifecycle hooks in `.gemini/settings.json`, trusted through `/hooks panel` | Shipped, not yet exercised against an installed Gemini CLI                 |
| Cursor                            | Agent lifecycle hooks in `.cursor/hooks.json`                              | Built from docs, not yet exercised against an installed Cursor             |
| GitHub Copilot CLI                | Lifecycle hooks in `.github/hooks/hacktrail.json`                          | Built from docs, not yet exercised against an installed GitHub Copilot CLI |
| Any editor with a WakaTime plugin | WakaTime-compatible heartbeat ingestion on the platform                    | Shipped; covers editor activity, not agent runs                            |

Harnesses without a documented lifecycle hook interface cannot be observed by this mechanism. Reading a harness's own session transcript as it is written is a different ingestion mode with its own problems — durable read offsets, file rotation, rewritten history, and no reliable run boundaries — and is not implemented. Do not claim support for a harness by tailing a log format that its authors have not documented as stable.

Work in a browser chat window is not observable from an adapter at all. That case is handled by policy, not detection: missing agent telemetry means unobserved.

Gemini CLI differences worth knowing when extending it: hook timeouts are milliseconds rather than seconds, there is no tool call identifier on the hook input, `BeforeAgent` opens a run where Claude Code opens one on `UserPromptSubmit`, and a hook must write only JSON to standard output.

Cursor and Copilot need flat event arrays inside `{ "version": 1, "hooks": { ... } }`. The existing `installHooks` writes nested groups, so these adapters share `installFlatHooks` in `src/integrations/cursor.ts`, preserving the same backups, project validation, ignore rules, and removal behavior. Both use `runHook` for private queues and delivery. The build script discovers their entry points automatically.

Cursor details verified against the [official hook reference](https://cursor.com/docs/agent/hooks) on 2026-12-09:

- Each entry uses `command` and `timeout` in seconds; HackTrail sets 3 seconds.
- `conversation_id`, `generation_id`, and `hook_event_name` identify the session, turn, and callback. `beforeSubmitPrompt` opens a run; `stop` closes it, with `status` values `completed`, `aborted`, or `error`.
- Shell and MCP before/after callbacks and `afterFileEdit` record tool activity. Only MCP provides `tool_name`; HackTrail labels shell/file callbacks `Shell`/`Write`. These callbacks document no outcome flag, so success stays unknown.
- Stdout is JSON: `{"continue":true}` for prompt submission, `{"permission":"allow"}` for shell/MCP permission callbacks, and `{}` otherwise. The command supplies the event name so these responses survive missing collector configuration.

Cursor run start is an approximation: another hook may block the prompt. Generation IDs may be absent; no replacement is invented. Use a trusted workspace; Cursor CLI additionally requires `/hooks-trust`. No transcript, reasoning, or Tab hooks are installed.

Copilot details verified against [GitHub's hook reference](https://docs.github.com/en/copilot/reference/hooks-reference) and [CLI setup guide](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/use-hooks) on 2026-12-09:

- Repository configuration lives in `.github/hooks/*.json`. Entries use `type: "command"`, `bash`, `powershell`, and `timeoutSec` in seconds; HackTrail sets 3 seconds. Restart the CLI in a trusted repository after changes.
- `userPromptSubmitted` opens a run, `agentStop` closes a turn, and `sessionEnd` provides a fallback. `preToolUse`, `postToolUse`, and `postToolUseFailure` record tool activity. Inputs use `sessionId`, `toolName`, and `toolResult.resultType: "success"`; the failure callback explicitly marks failure.
- No generation/turn ID or hook discriminator is documented for these camelCase payloads. The installer passes the hook name as an argument. Empty stdout preserves normal permissions and stop behavior.
- Session end reasons are `complete`, `error`, `abort`, `timeout`, and `user_exit`. HackTrail treats `abort`/`user_exit` as interruptions and normalizes `sessionEnd` to its documented `SessionEnd` alias for duplicate-stop handling.

Copilot assumes sequential turns within a session; no turn ID is synthesized. `user_exit` does not prove a run was active. Older versions lacking `sessionId` produce no events. The GitHub coding/cloud agent shares the configuration format, but this local collector installation does not establish cloud-agent support.

## Adding a hook adapter

Hook-based harnesses share `installHooks` and `runHook`, so a new one is four files and a registry entry.

1. **Map the events.** Add `src/cli/<id>-events.ts` exporting a function from the harness's hook input to an array of events. Copy the shape of `src/cli/gemini-events.ts`. Return an empty array for input you do not understand, including input without a session identifier. Never pass through a field you have not deliberately chosen.
2. **Add the entry point.** Add `src/cli/<id>-hook.ts` calling `runHook` with the data directory, the connection file name, a queue directory name unique to this adapter, and the mapper. Write `{}` to standard output only if the harness requires a JSON response.
3. **Describe the installation.** Add `src/integrations/<id>.ts` calling `installHooks` with the settings file path, the runner file name, the connection and command file names, the hook event names to register, and a `timeout` in the unit that harness expects.
4. **Register it.** Add a descriptor to `agentAdapters` in `src/integrations/registry.ts` and the matching event source to `sources` in `src/shared/events.ts`. The registry drives the VS Code setup prompt, the disable command, hook reinstallation after a collector restart, the adapter bundles built by `scripts/build-adapters.mjs`, and the sources a shared report may carry. Declare the disable command in `extensions/vscode/package.json` with the same title; `tests/adapters.test.ts` fails if those drift apart.
5. **Test it.** Cover the event mapping, including the failure shapes the harness reports, and assert that prompt text and tool arguments stay out. Extend `tests/setup.test.ts` so the adapter installs, is idempotent, and removes cleanly.

Hook installation preserves existing settings and other hooks, writes a timestamped backup when it changes a settings file, and adds `.hacktrail/` and the settings file to `.gitignore`. A settings file already tracked in Git stays tracked, so check `git status` after enabling an adapter whose settings file your project commits.

## Out-of-tree adapters

The local collector accepts `POST /events` with a bearer token read from `.hacktrail/collector.token`. Any program can post normalized events to it, so an adapter does not have to live in this repository or be written in TypeScript.

Be clear about what that means. The collector validates the event schema; it cannot tell whether the events describe real work. An out-of-tree adapter asserting events is asserting hours. Treat a third-party adapter as the same kind of claim as a participant's own statement about their work, not as independent evidence. A submitted report should name which adapters produced its events so a reviewer can weigh them.

Local records are editable by whoever controls the computer. No adapter verifies authorship.

## When an adapter is missing or stops

A gap in agent events means HackTrail did not see what happened. It does not mean the person worked unassisted, and it must never be presented as such. The review summary reports the last hook seen per source so a gap is visible rather than silently filled. Hook events are queued locally when the collector is offline and retry on the next hook, up to 5,000 entries per adapter.
