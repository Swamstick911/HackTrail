import type { ActivityEvent } from './events.js';

export const maxAgentRunMs = 12 * 60 * 60 * 1000;

/** Reconstruct runs and retain the boundaries needed to reproduce a period's totals and warnings. */
export function reconstructAgentRuns(
  events: ActivityEvent[],
  options: { from?: number; to?: number } = {},
) {
  const from = options.from ?? -Infinity;
  const to = options.to ?? Infinity;
  const inRange = (time: number) => time >= from && time < to;
  const ordered = [...events].sort(
    (a, b) =>
      a.occurredAt.localeCompare(b.occurredAt) ||
      Number(b.kind === 'agent_started') - Number(a.kind === 'agent_started') ||
      a.id.localeCompare(b.id),
  );
  const openRuns = new Map<string, ActivityEvent>();
  const finishedSessions = new Set<string>();
  const boundaryIds = new Set<string>();
  const ignoredBoundaryIds = new Set<string>();
  const ranges: { start: number; end: number }[] = [];
  let incompleteRuns = 0;
  let closedRuns = 0;
  let interruptedRuns = 0;

  for (const event of ordered) {
    if (!event.metadata.sessionId) continue;
    const key = JSON.stringify([
      event.projectId,
      event.source,
      event.metadata.sessionId,
      event.metadata.turnId ?? '',
    ]);
    const time = Date.parse(event.occurredAt);
    if (event.kind === 'agent_started') {
      const previous = openRuns.get(key);
      if (previous && inRange(Date.parse(previous.occurredAt))) {
        incompleteRuns++;
        boundaryIds.add(previous.id);
        // Preserve the replacement start even if it falls after the selected period.
        // Otherwise the exported previous start would incorrectly remain open.
        boundaryIds.add(event.id);
      }
      openRuns.set(key, event);
      finishedSessions.delete(key);
    }
    if (event.kind !== 'agent_stopped') continue;
    const startEvent = openRuns.get(key);
    if (!startEvent && event.metadata.hook === 'SessionEnd' && finishedSessions.has(key)) {
      ignoredBoundaryIds.add(event.id);
      continue;
    }
    const start = startEvent ? Date.parse(startEvent.occurredAt) : undefined;
    if (start !== undefined && time >= start && time - start <= maxAgentRunMs) {
      // A stop exactly at `from` is visible but contributes no runtime. Retain
      // its start so exporting it does not turn a closed run into an orphan.
      if (inRange(time)) boundaryIds.add(startEvent!.id);
      if (time > from && start < to) {
        ranges.push({ start: Math.max(from, start), end: Math.min(to, time) });
        closedRuns++;
        if (event.metadata.interrupted) interruptedRuns++;
        boundaryIds.add(startEvent!.id);
        boundaryIds.add(event.id);
      }
    } else if (inRange(time) || (start !== undefined && inRange(start))) {
      incompleteRuns++;
      if (startEvent) boundaryIds.add(startEvent.id);
      boundaryIds.add(event.id);
    }
    if (startEvent) finishedSessions.add(key);
    openRuns.delete(key);
  }
  for (const event of openRuns.values()) {
    const start = Date.parse(event.occurredAt);
    if (start >= to) continue;
    // Keep the existing 12-hour counting policy, including open-ended reviews.
    if (inRange(start) || to - start <= maxAgentRunMs) {
      incompleteRuns++;
      boundaryIds.add(event.id);
    }
  }
  return {
    ordered,
    ranges,
    boundaryIds,
    ignoredBoundaryIds,
    incompleteRuns,
    closedRuns,
    interruptedRuns,
  };
}
