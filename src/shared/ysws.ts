import { durationLabel } from './tracking.js';

/** The subset of a shared evidence report needed to fill a YSWS submission form. */
export interface YswsReportInput {
  project: { name: string; repositoryUrl?: string; demoUrl?: string };
  range: { from: string; to: string };
  policy: { version: number };
  tracking: { totalMs: number };
  review: {
    agentMs: number;
    overlapMs: number;
    closedRuns: number;
    incompleteRuns: number;
    interruptedRuns: number;
    userMessages: number;
    failedTools: number;
    sources: string[];
    checkpoints: unknown[];
  };
}

const harnessNames: Record<string, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  'gemini-cli': 'Gemini CLI',
  cursor: 'Cursor',
  'copilot-cli': 'GitHub Copilot CLI',
};

/**
 * Text a builder can paste into a program's "Override Hours Spent" and "Justification"
 * fields. The suggested hours are editor activity only. Agent runtime is described, never
 * added, and the program still decides what it approves.
 */
export function yswsSubmission(report: YswsReportInput, reportUrl?: string) {
  const hours = Math.floor((report.tracking.totalMs / 3_600_000) * 100) / 100;
  const day = (value: string) => value.slice(0, 10);
  const harnesses = report.review.sources
    .filter((source) => source in harnessNames)
    .map((source) => harnessNames[source]);
  const lines = [
    `Tracked with HackTrail (counting policy v${report.policy.version}) from ${day(report.range.from)} to ${day(report.range.to)}.`,
    `Editor activity: ${durationLabel(report.tracking.totalMs)} (${hours} h). This is the suggested figure; it only counts time with keyboard or mouse input in the editor.`,
    report.review.agentMs
      ? `AI agent runtime: ${durationLabel(report.review.agentMs)} across ${report.review.closedRuns} observed run(s)${harnesses.length ? ' in ' + harnesses.join(', ') : ''}. It is not added to the hours above; ${durationLabel(report.review.overlapMs)} of it overlapped with editor activity.`
      : 'No AI agent runs were observed in this period.',
    report.review.userMessages
      ? `${report.review.userMessages} prompt(s) were sent; ${report.review.failedTools} tool call(s) failed and were worked through.`
      : '',
    report.review.incompleteRuns || report.review.interruptedRuns
      ? `${report.review.incompleteRuns} agent run(s) had a missing boundary and ${report.review.interruptedRuns} were interrupted; neither adds time.`
      : '',
    report.review.checkpoints.length
      ? `${report.review.checkpoints.length} Git checkpoint(s) are included in the evidence.`
      : '',
    report.project.repositoryUrl ? `Code: ${report.project.repositoryUrl}` : '',
    report.project.demoUrl ? `Demo: ${report.project.demoUrl}` : '',
    reportUrl ? `Full evidence: ${reportUrl}` : '',
  ].filter(Boolean);
  return { hours, justification: lines.join('\n') };
}
