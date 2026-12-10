/**
 * Contract: https://cursor.com/docs/agent/hooks (checked 2026-12-09).
 * Built from docs, not yet exercised against an installed Cursor.
 * conversation_id/generation_id identify the session/turn. Shell and Write
 * are fixed labels for hooks without tool_name, never derived from commands or
 * paths. These after-tool hooks document no success flag; leave it unknown.
 * beforeSubmitPrompt approximates run start; another hook may block submission.
 */
import { randomUUID } from 'node:crypto';
import type { ActivityEvent } from '../shared/events.js';

export function cursorEvents(
  input: Record<string, unknown>,
  projectId: string,
  now = new Date(),
): ActivityEvent[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return [];
  if (typeof input.conversation_id !== 'string' || !input.conversation_id.trim()) return [];
  if (typeof input.hook_event_name !== 'string') return [];
  const hook = input.hook_event_name;
  const metadata: ActivityEvent['metadata'] = {
    sessionId: input.conversation_id.slice(0, 160),
    hook,
  };
  if (typeof input.generation_id === 'string' && input.generation_id)
    metadata.turnId = input.generation_id.slice(0, 160);
  const make = (kind: ActivityEvent['kind'], actor: ActivityEvent['actor']): ActivityEvent => ({
    schemaVersion: 1,
    id: randomUUID(),
    projectId,
    occurredAt: now.toISOString(),
    source: 'cursor',
    kind,
    actor,
    metadata: { ...metadata },
  });
  if (hook === 'beforeSubmitPrompt')
    return [make('user_prompt', 'user'), make('agent_started', 'agent')];
  if (hook === 'beforeShellExecution' || hook === 'afterShellExecution') {
    metadata.toolName = 'Shell';
    return [
      hook === 'beforeShellExecution' ? make('tool_call', 'agent') : make('tool_result', 'tool'),
    ];
  }
  if (hook === 'beforeMCPExecution' || hook === 'afterMCPExecution') {
    if (typeof input.tool_name === 'string') metadata.toolName = input.tool_name.slice(0, 160);
    return [
      hook === 'beforeMCPExecution' ? make('tool_call', 'agent') : make('tool_result', 'tool'),
    ];
  }
  if (hook === 'afterFileEdit') {
    metadata.toolName = 'Write';
    return [make('tool_result', 'tool')];
  }
  if (hook === 'stop') {
    if (input.status === 'completed') metadata.success = true;
    if (input.status === 'error' || input.status === 'aborted') metadata.success = false;
    if (input.status === 'aborted') metadata.interrupted = true;
    return [make('agent_stopped', 'agent')];
  }
  return [];
}
