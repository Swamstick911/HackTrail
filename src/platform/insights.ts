import type { PlatformStore, PlatformProject } from './store.js';
import type { ActivityEvent } from '../shared/events.js';
import type { TimeSlice } from '../shared/tracking.js';
import { reviewActivity, maxAgentRunMs } from '../shared/review.js';
import { calendarDate, dateRange, dayStart } from './analytics.js';

/** A streak day needs at least this much editor activity, matching Hackatime's rule. */
export const streakThresholdMs = 15 * 60_000;
const dayMs = 86_400_000;

function ownedProjects(store: PlatformStore, owner: string, publicOnly: boolean) {
  return store.projects(owner).filter((project) => !publicOnly || project.visibility === 'public');
}

/**
 * Editor activity per calendar day in the owner's time zone. Slices are already
 * de-duplicated across projects when they are written, so summing them is safe.
 */
export function dailyTotals(
  store: PlatformStore,
  owner: string,
  days: number,
  options: { publicOnly?: boolean; timezone?: string; now?: number } = {},
) {
  const timezone = options.timezone ?? store.profile(owner).timezone;
  const range = dateRange(days, timezone, options.now);
  const projects = ownedProjects(store, owner, Boolean(options.publicOnly));
  const totals = range.dates.map((date) => ({ date, totalMs: 0 }));
  if (!projects.length) return totals;
  const bounds = range.dates.map((date) => dayStart(date, timezone));
  bounds.push(range.to);
  const placeholders = projects.map(() => '?').join(',');
  const rows = store.database
    .prepare(
      `SELECT start, end FROM time_slices WHERE project_id IN (${placeholders}) AND start < ? AND end > ?`,
    )
    .all(...projects.map((project) => project.id), range.to, range.from) as {
    start: number;
    end: number;
  }[];
  for (const row of rows) {
    // Binary search for the first day this slice can touch.
    let low = 0;
    let high = range.dates.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (bounds[middle]! <= row.start) low = middle;
      else high = middle - 1;
    }
    for (let index = low; index < range.dates.length; index++) {
      const from = Math.max(row.start, bounds[index]!);
      const to = Math.min(row.end, bounds[index + 1]!);
      if (to <= from) {
        if (bounds[index]! >= row.end) break;
        continue;
      }
      totals[index]!.totalMs += to - from;
    }
  }
  return totals;
}

export function streaks(daily: { date: string; totalMs: number }[]) {
  let longest = 0;
  let run = 0;
  for (const day of daily) {
    run = day.totalMs >= streakThresholdMs ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  // Today still counts as "in progress": an unfinished today does not break the streak.
  let current = 0;
  let index = daily.length - 1;
  if (index >= 0 && daily[index]!.totalMs < streakThresholdMs) index--;
  while (index >= 0 && daily[index]!.totalMs >= streakThresholdMs) {
    current++;
    index--;
  }
  const today = daily.at(-1);
  return {
    current,
    longest,
    thresholdMs: streakThresholdMs,
    todayCounts: Boolean(today && today.totalMs >= streakThresholdMs),
  };
}

export function insights(
  store: PlatformStore,
  owner: string,
  options: { publicOnly?: boolean; now?: number } = {},
) {
  const daily = dailyTotals(store, owner, 365, options);
  const activeDays = daily.filter((day) => day.totalMs > 0);
  const best = activeDays.reduce<{ date: string; totalMs: number } | null>(
    (top, day) => (!top || day.totalMs > top.totalMs ? day : top),
    null,
  );
  return {
    streak: streaks(daily),
    heatmap: daily.slice(-182),
    bestDay: best,
    activeDays: activeDays.length,
    yearMs: daily.reduce((sum, day) => sum + day.totalMs, 0),
  };
}
export type Insights = ReturnType<typeof insights>;

/** Editor and agent totals for a period, grouped the way Hackatime's stats endpoint groups them. */
export function rangeStats(
  store: PlatformStore,
  owner: string,
  from: number,
  to: number,
  options: { publicOnly?: boolean; projects?: string[] } = {},
) {
  const wanted = options.projects?.map((name) => name.toLowerCase());
  const projects = ownedProjects(store, owner, Boolean(options.publicOnly)).filter(
    (project) => !wanted || wanted.includes(project.name.toLowerCase()),
  );
  const activity = store.user(owner);
  const slices: TimeSlice[] = [];
  const events: ActivityEvent[] = [];
  const rows: (PlatformProject & { totalMs: number; agentMs: number })[] = [];
  for (const project of projects) {
    const tracking = activity.tracking.report(project.id, from, to);
    slices.push(...tracking.slices);
    const records = store.database
      .prepare(
        'SELECT payload FROM events WHERE project_id = ? AND occurred_at >= ? AND occurred_at <= ? ORDER BY occurred_at, id',
      )
      .all(
        project.id,
        new Date(from - maxAgentRunMs).toISOString(),
        new Date(to + maxAgentRunMs).toISOString(),
      ) as { payload: string }[];
    const projectEvents = records.map((record) => JSON.parse(record.payload) as ActivityEvent);
    events.push(...projectEvents);
    rows.push({
      ...project,
      totalMs: tracking.totalMs,
      agentMs: reviewActivity(projectEvents, { from, to }).agentMs,
    });
  }
  const languages = new Map<string, number>();
  for (const slice of slices) {
    const key = slice.language || 'Other';
    languages.set(
      key,
      (languages.get(key) ?? 0) + Date.parse(slice.endedAt) - Date.parse(slice.startedAt),
    );
  }
  const review = reviewActivity(events, { from, to, slices });
  return {
    editorMs: review.editorMs,
    agentMs: review.agentMs,
    overlapMs: review.overlapMs,
    incompleteRuns: review.incompleteRuns,
    projects: rows.sort((a, b) => b.totalMs - a.totalMs || a.name.localeCompare(b.name)),
    languages: [...languages]
      .map(([name, totalMs]) => ({ name, totalMs }))
      .sort((a, b) => b.totalMs - a.totalMs || a.name.localeCompare(b.name)),
  };
}

function hackatimeText(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours) return hours + ' hr' + (hours === 1 ? '' : 's') + ' ' + minutes + ' min';
  return minutes + ' min' + (minutes === 1 ? '' : 's');
}
function hackatimeItem(name: string, totalMs: number, grandMs: number) {
  const seconds = Math.round(totalMs / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return {
    name,
    total_seconds: seconds,
    text: hackatimeText(seconds),
    hours,
    minutes,
    percent: grandMs ? Math.round((totalMs / grandMs) * 10_000) / 100 : 0,
    digital: hours + ':' + String(minutes).padStart(2, '0'),
  };
}

/**
 * Response shaped like Hackatime's `GET /api/v1/users/:user/stats`, so a YSWS program can
 * point its existing integration at HackTrail by changing the base URL. `total_seconds` is
 * editor activity only; agent runtime is reported separately under `hacktrail` and is never
 * added to it.
 */
export function hackatimeStats(
  store: PlatformStore,
  owner: string,
  from: number,
  to: number,
  options: { publicOnly: boolean; projects?: string[]; policyVersion: number },
) {
  const profile = store.profile(owner);
  const stats = rangeStats(store, owner, from, to, options);
  const totalSeconds = Math.round(stats.editorMs / 1000);
  const days = Math.max(1, Math.ceil((to - from) / dayMs));
  const average = Math.round(totalSeconds / days);
  return {
    data: {
      username: profile.handle,
      user_id: profile.handle,
      is_coding_activity_visible: true,
      is_other_usage_visible: !options.publicOnly,
      status: 'ok',
      start: new Date(from).toISOString(),
      end: new Date(to).toISOString(),
      range: 'custom',
      human_readable_range:
        calendarDate(from, profile.timezone) + ' to ' + calendarDate(to, profile.timezone),
      total_seconds: totalSeconds,
      daily_average: average,
      human_readable_total: hackatimeText(totalSeconds),
      human_readable_daily_average: hackatimeText(average),
      languages: stats.languages.map((item) =>
        hackatimeItem(item.name, item.totalMs, stats.editorMs),
      ),
      projects: stats.projects.map((item) =>
        hackatimeItem(item.name, item.totalMs, stats.editorMs),
      ),
    },
    // HackTrail has no reviewer trust scoring yet. Hackatime treats blue as "not yet scored".
    trust_factor: { trust_level: 'blue', trust_value: 0 },
    hacktrail: {
      editor_seconds: totalSeconds,
      agent_seconds: Math.round(stats.agentMs / 1000),
      overlap_seconds: Math.round(stats.overlapMs / 1000),
      incomplete_agent_runs: stats.incompleteRuns,
      projects: stats.projects.map((project) => ({
        name: project.name,
        editor_seconds: Math.round(project.totalMs / 1000),
        agent_seconds: Math.round(project.agentMs / 1000),
        repository_url: project.repositoryUrl || null,
        demo_url: project.demoUrl || null,
      })),
      scope: options.publicOnly ? 'public-projects' : 'all-projects',
      policy_version: options.policyVersion,
      notice:
        'total_seconds is estimated editor activity. Agent runtime is separate and never added. Neither is program-approved time.',
    },
  };
}

function escapeXml(value: string) {
  return value.replace(
    /[<>&"']/g,
    (character) =>
      ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[character]!,
  );
}
/** Approximate text width for an 11px sans-serif badge without a font metrics table. */
function textWidth(value: string) {
  let width = 0;
  for (const character of value)
    width += /[mwMW@]/.test(character) ? 9.5 : /[il1.:' ]/.test(character) ? 3.6 : 6.6;
  return Math.ceil(width);
}
export function badgeSvg(label: string, value: string, color = '#3f6fd8') {
  const left = textWidth(label) + 20;
  const right = textWidth(value) + 20;
  const width = left + right;
  const safeLabel = escapeXml(label);
  const safeValue = escapeXml(value);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${safeLabel}: ${safeValue}"><title>${safeLabel}: ${safeValue}</title><linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient><clipPath id="r"><rect width="${width}" height="20" rx="3" fill="#fff"/></clipPath><g clip-path="url(#r)"><rect width="${left}" height="20" fill="#24283b"/><rect x="${left}" width="${right}" height="20" fill="${color}"/><rect width="${width}" height="20" fill="url(#s)"/></g><g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11"><text x="${left / 2}" y="14">${safeLabel}</text><text x="${left + right / 2}" y="14">${safeValue}</text></g></svg>`;
}
