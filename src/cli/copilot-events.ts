/**
 * Contract: https://docs.github.com/en/copilot/reference/hooks-reference
 * (checked 2026-12-09). Built from docs, not yet exercised against an installed
 * GitHub Copilot CLI. We configure camelCase events and read sessionId/toolName.
 * Their documented payloads have no hook discriminator or generation/turn ID:
 * hook_event_name is supplied by our command-line wrapper, NOT by Copilot.
 * Never synthesize a session/turn ID from cwd, prompt, timestamp or transcript.
 * sessionEnd uses its documented SessionEnd alias in metadata so the shared
 * reviewer recognizes a redundant session closure after an agentStop.
 * Unknown outcomes stay unknown. A user_exit is treated as an interruption of
 * any open run; it does not establish whether the CLI was busy when it exited.
 */
import { randomUUID } from 'node:crypto';
import type { ActivityEvent } from '../shared/events.js';

export function copilotEvents(
  input: Record<string, unknown>,
  projectId: string,
  now = new Date(),
): ActivityEvent[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return [];
  if (typeof input.sessionId !== 'string' || !input.sessionId.trim()) return [];
  if (typeof input.hook_event_name !== 'string') return [];
  const hook = input.hook_event_name;
  const metadata: ActivityEvent['metadata'] = { sessionId: input.sessionId.slice(0, 160), hook };
  const make = (kind: ActivityEvent['kind'], actor: ActivityEvent['actor']): ActivityEvent => ({
    schemaVersion: 1,
    id: randomUUID(),
    projectId,
    occurredAt: now.toISOString(),
    source: 'copilot-cli',
    kind,
    actor,
    metadata: { ...metadata },
  });
  if (hook === 'userPromptSubmitted')
    return [make('user_prompt', 'user'), make('agent_started', 'agent')];
  if (hook === 'preToolUse' || hook === 'postToolUse' || hook === 'postToolUseFailure') {
    if (typeof input.toolName === 'string') metadata.toolName = input.toolName.slice(0, 160);
    if (hook === 'preToolUse') return [make('tool_call', 'agent')];
    if (hook === 'postToolUseFailure') metadata.success = false;
    else {
      const result = input.toolResult;
      if (
        result &&
        typeof result === 'object' &&
        'resultType' in result &&
        result.resultType === 'success'
      )
        metadata.success = true;
    }
    return [make('tool_result', 'tool')];
  }
  if (hook === 'agentStop') return [make('agent_stopped', 'agent')];
  if (hook === 'sessionEnd') {
    metadata.hook = 'SessionEnd';
    if (input.reason === 'complete') metadata.success = true;
    if (input.reason === 'error' || input.reason === 'timeout' || input.reason === 'abort')
      metadata.success = false;
    if (input.reason === 'abort' || input.reason === 'user_exit') metadata.interrupted = true;
    return [make('agent_stopped', 'agent')];
  }
  return [];
}
