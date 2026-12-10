import { randomUUID } from 'node:crypto';
import type { ActivityEvent } from '../shared/events.js';

export function geminiEvents(
  input: Record<string, unknown>,
  projectId: string,
  now = new Date(),
): ActivityEvent[] {
  if (typeof input.session_id !== 'string' || !input.session_id) return [];
  if (typeof input.hook_event_name !== 'string') return [];
  const hook = input.hook_event_name;
  const metadata: ActivityEvent['metadata'] = { sessionId: input.session_id.slice(0, 160), hook };
  if (typeof input.tool_name === 'string') metadata.toolName = input.tool_name.slice(0, 160);
  const make = (kind: ActivityEvent['kind'], actor: ActivityEvent['actor']): ActivityEvent => ({
    schemaVersion: 1,
    id: randomUUID(),
    projectId,
    occurredAt: now.toISOString(),
    source: 'gemini-cli',
    kind,
    actor,
    metadata: { ...metadata },
  });
  if (hook === 'BeforeAgent') return [make('user_prompt', 'user'), make('agent_started', 'agent')];
  if (hook === 'BeforeTool') return [make('tool_call', 'agent')];
  if (hook === 'AfterTool') {
    const response = input.tool_response;
    if (response && typeof response === 'object') {
      if ('exit_code' in response && Number.isInteger(response.exit_code))
        metadata.success = response.exit_code === 0;
      else if ('isError' in response && typeof response.isError === 'boolean')
        metadata.success = !response.isError;
      else if ('error' in response && response.error !== null && response.error !== undefined)
        metadata.success = false;
    }
    return [make('tool_result', 'tool')];
  }
  if (hook === 'AfterAgent' || hook === 'SessionEnd') return [make('agent_stopped', 'agent')];
  return [];
}
