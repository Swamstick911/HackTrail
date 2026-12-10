import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../web/src/icons.js';
import { durationLabel } from '../../src/shared/tracking.js';
import type { Dashboard } from '../../src/platform/analytics.js';
export { Icon, durationLabel };

export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <div className={'notice' + (error ? ' error' : '')} role={error ? 'alert' : 'status'}>
      {children}
    </div>
  );
}
export function Loading() {
  return (
    <div className="loading" role="status">
      <span className="loading-dot" /> Loading your workspace...
    </div>
  );
}
export function PageHeader({
  eyebrow,
  title,
  children,
  action,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {children && <div className="muted header-description">{children}</div>}
      </div>
      {action && <div className="header-action">{action}</div>}
    </header>
  );
}
export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name="trail" width={28} height={28} />
      </span>
      <h2>{title}</h2>
      <p className="muted">{children}</p>
      {action}
    </div>
  );
}
export function Stats({ stats }: { stats: Pick<Dashboard, 'totalMs' | 'agentMs' | 'overlapMs'> }) {
  return (
    <div className="stats-grid">
      <div className="stat-primary">
        <p>
          <Icon name="clock" />
          Editor activity
        </p>
        <strong>{durationLabel(stats.totalMs)}</strong>
        <span>Time recorded while working</span>
      </div>
      <div>
        <p>
          <Icon name="code" />
          Agent runtime
        </p>
        <strong>{durationLabel(stats.agentMs)}</strong>
        <span>Completed, observed agent runs</span>
      </div>
      <div>
        <p>
          <Icon name="overlap" />
          Time in common
        </p>
        <strong>{durationLabel(stats.overlapMs)}</strong>
        <span>Already included in both clocks</span>
      </div>
    </div>
  );
}
export function WeekChart({ daily }: { daily: Dashboard['daily'] }) {
  const groupId = useId();
  const [selectedDate, setSelectedDate] = useState('');
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const selected = daily.find((day) => day.date === selectedDate) ?? daily.at(-1);
  const activeDate = selected?.date;
  const inspected = daily.find((day) => day.date === hoveredDate) ?? selected;
  const maximum = Math.ceil(Math.max(60_000, ...daily.map((day) => day.totalMs)) / 60_000) * 60_000;
  const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) =>
    new Date(date + 'T12:00:00Z').toLocaleDateString(undefined, { ...options, timeZone: 'UTC' });
  useLayoutEffect(() => {
    const container = scrollRef.current;
    const column = container?.querySelector('input:checked')?.parentElement;
    if (!container || !column) return;
    const left = column.getBoundingClientRect().left - container.getBoundingClientRect().left;
    if (left < 0) container.scrollLeft += left;
    else if (left + column.clientWidth > container.clientWidth)
      container.scrollLeft += left + column.clientWidth - container.clientWidth;
  }, [activeDate, daily.length]);
  if (!inspected) return <p className="panel-empty muted">No days in this period.</p>;
  return (
    <div className="activity-chart">
      <div className="chart-readout">
        <div>
          <strong>{durationLabel(inspected.totalMs)}</strong>
          <time dateTime={inspected.date}>
            {dateLabel(inspected.date, { month: 'short', day: 'numeric' })}
          </time>
        </div>
        <span className="chart-hint">Select a day to explore</span>
      </div>
      <div className="chart-plot">
        <div className="chart-axis" aria-hidden="true">
          <span>{durationLabel(maximum)}</span>
          <span>{durationLabel(maximum / 2)}</span>
          <span>0</span>
        </div>
        <div className="chart-scroll" ref={scrollRef}>
          <fieldset
            className={'week-chart' + (daily.length > 7 ? ' month-chart' : '')}
            onMouseLeave={() => setHoveredDate(null)}
          >
            <legend className="sr-only">Daily editor activity</legend>
            {daily.map((day) => (
              <label
                className="day-column"
                key={day.date}
                onMouseEnter={() => setHoveredDate(day.date)}
              >
                <input
                  className="sr-only"
                  type="radio"
                  name={groupId}
                  checked={selected?.date === day.date}
                  onChange={() => {
                    setSelectedDate(day.date);
                    setHoveredDate(null);
                  }}
                  onFocus={() => setHoveredDate(null)}
                  aria-label={
                    dateLabel(day.date, { dateStyle: 'full' }) + ', ' + durationLabel(day.totalMs)
                  }
                />
                <span className="bar-track">
                  <span className="bar" style={{ height: (day.totalMs / maximum) * 100 + '%' }} />
                </span>
                <span className="day-label">
                  {dateLabel(
                    day.date,
                    daily.length > 7 ? { day: 'numeric' } : { weekday: 'short' },
                  )}
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      </div>
    </div>
  );
}
/** A stable color slot (0-5) for a project, from its whole name. */
export function projectColor(name: string) {
  // FNV-1a spreads similar names across slots better than a simple rolling hash.
  let hash = 0x811c9dc5;
  for (const character of name) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 6;
}

const languageColors: Record<string, string> = {
  typescript: '#3178c6',
  javascript: '#f1c40f',
  typescriptreact: '#3178c6',
  javascriptreact: '#f1c40f',
  python: '#3572a5',
  rust: '#dea584',
  go: '#00add8',
  java: '#b07219',
  kotlin: '#a97bff',
  swift: '#f05138',
  c: '#555555',
  'c++': '#f34b7d',
  cpp: '#f34b7d',
  'c#': '#178600',
  csharp: '#178600',
  ruby: '#cc342d',
  php: '#4f5d95',
  html: '#e34c26',
  css: '#663399',
  scss: '#c6538c',
  svelte: '#ff3e00',
  vue: '#41b883',
  dart: '#00b4ab',
  lua: '#000080',
  shell: '#89e051',
  shellscript: '#89e051',
  markdown: '#4a6fa5',
  json: '#8b8b8b',
  zig: '#ec915c',
  elixir: '#6e4a7e',
  haskell: '#5e5086',
};
const fallbackColors = ['#5b6cf0', '#ff7a59', '#12b5a6', '#f5a524', '#43b65f', '#d65db1'];
function seriesColor(name: string, index: number, kind: 'language' | 'other') {
  if (kind === 'language') {
    const known = languageColors[name.toLowerCase()];
    if (known) return known;
  }
  return fallbackColors[index % fallbackColors.length]!;
}

export function Breakdown({
  title,
  values,
}: {
  title: string;
  values: { name: string; totalMs: number }[];
}) {
  const total = values.reduce((sum, item) => sum + item.totalMs, 0);
  const kind = title === 'Languages' ? 'language' : 'other';
  return (
    <section className="panel breakdown-panel">
      <div className="section-heading">
        <h2>{title}</h2>
        <Icon name={title === 'Languages' ? 'code' : 'connect'} />
      </div>
      {values.length ? (
        <ul className="breakdown">
          {values.slice(0, 8).map((item, index) => {
            const color = seriesColor(item.name, index, kind);
            const share = total ? (item.totalMs / total) * 100 : 0;
            return (
              <li key={item.name}>
                <div>
                  <span>
                    <i className="lang-dot" style={{ background: color }} aria-hidden="true" />
                    {item.name}
                  </span>
                  <span className="muted">
                    {durationLabel(item.totalMs)} · {Math.round(share)}%
                  </span>
                </div>
                <div
                  className="color-bar"
                  role="img"
                  aria-label={item.name + ': ' + Math.round(share) + '% of the time'}
                >
                  <i style={{ width: share + '%', background: color }} />
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted panel-empty">Details appear when your editor sends activity.</p>
      )}
    </section>
  );
}
export function ProjectRows({
  projects,
  onOpen,
}: {
  projects: Dashboard['projects'];
  onOpen?: (id: string) => void;
}) {
  return (
    <div className="project-rows">
      {projects.map((project) => (
        <div className="project-row" key={project.id}>
          <span
            className={'project-symbol project-color-' + projectColor(project.name)}
            aria-hidden="true"
          >
            {project.name.slice(0, 1).toUpperCase()}
          </span>
          <div className="project-info">
            {onOpen ? (
              <button className="text-button project-title" onClick={() => onOpen(project.id)}>
                {project.name}
              </button>
            ) : (
              <strong>{project.name}</strong>
            )}
            <span className="muted small">
              {project.description ||
                (project.repositoryUrl
                  ? new URL(project.repositoryUrl).hostname
                  : 'A work in progress')}
              {project.archived ? ' · Archived' : ''}
            </span>
          </div>
          <span className="pill">{project.visibility}</span>
          <strong className="time-label">{durationLabel(project.totalMs)}</strong>
        </div>
      ))}
    </div>
  );
}

export function CopyField({
  label,
  value,
  multiline = false,
}: {
  label: string;
  value: string;
  multiline?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-field">
      <span className="small muted">{label}</span>
      <div>
        {multiline ? (
          <textarea
            readOnly
            value={value}
            rows={Math.min(10, value.split('\n').length + 1)}
            aria-label={label}
          />
        ) : (
          <input
            readOnly
            value={value}
            aria-label={label}
            onFocus={(event) => event.currentTarget.select()}
          />
        )}
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            });
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

export interface StreakInfo {
  current: number;
  longest: number;
  thresholdMs: number;
  todayCounts: boolean;
}
export function StreakCard({
  streak,
  days = [],
  compact = false,
}: {
  streak: StreakInfo;
  days?: { date: string; totalMs: number }[];
  compact?: boolean;
}) {
  const minutes = Math.round(streak.thresholdMs / 60_000);
  const week = days.slice(-7);
  return (
    <section className={'panel streak-card' + (streak.current ? ' on-fire' : '')}>
      <div className="streak-flame" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="28" height="28">
          <path
            fill="currentColor"
            d="M12 2c.6 3.2-1 5-2.6 6.7C7.8 10.4 6 12.2 6 15a6 6 0 0 0 12 0c0-2.6-1.3-4.4-2.6-5.7-.3 1.6-1.1 2.7-2.4 3.2.6-3.7-.2-7.4-1-10.5Z"
          />
        </svg>
      </div>
      <div>
        <strong className="streak-number">
          {streak.current} day{streak.current === 1 ? '' : 's'}
        </strong>
        <span className="small muted block">
          {streak.current
            ? streak.todayCounts
              ? 'Streak alive. Today already counts.'
              : `Code ${minutes} minutes today to keep it going.`
            : `Code ${minutes} minutes a day to start a streak.`}
        </span>
        {!compact && <span className="small muted block">Longest: {streak.longest} days</span>}
      </div>
      {week.length > 0 && (
        <div className="streak-week" aria-label="The last seven days">
          {week.map((day) => (
            <span key={day.date} title={durationLabel(day.totalMs)}>
              <i className={day.totalMs >= streak.thresholdMs ? 'lit' : ''} />
              {new Date(day.date + 'T12:00:00Z').toLocaleDateString(undefined, {
                weekday: 'narrow',
                timeZone: 'UTC',
              })}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

export function Heatmap({ days }: { days: { date: string; totalMs: number }[] }) {
  if (!days.length) return null;
  const first = new Date(days[0]!.date + 'T12:00:00Z').getUTCDay();
  const padded: ({ date: string; totalMs: number } | null)[] = [
    ...Array.from({ length: first }, () => null),
    ...days,
  ];
  const level = (ms: number) =>
    ms <= 0 ? 0 : ms < 15 * 60_000 ? 1 : ms < 60 * 60_000 ? 2 : ms < 3 * 3_600_000 ? 3 : 4;
  const total = days.reduce((sum, day) => sum + day.totalMs, 0);
  const active = days.filter((day) => day.totalMs > 0).length;
  return (
    <div className="heatmap-wrap">
      <div
        className="heatmap"
        role="img"
        aria-label={`${active} active days, ${durationLabel(total)} in the last ${days.length} days`}
      >
        {padded.map((day, index) =>
          day ? (
            <span
              key={day.date}
              className={'heat heat-' + level(day.totalMs)}
              title={
                new Date(day.date + 'T12:00:00Z').toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  timeZone: 'UTC',
                }) +
                ' · ' +
                durationLabel(day.totalMs)
              }
            />
          ) : (
            <span key={'pad' + index} className="heat heat-pad" />
          ),
        )}
      </div>
      <div className="heatmap-legend small muted">
        <span>
          {active} active day{active === 1 ? '' : 's'} · {durationLabel(total)}
        </span>
        <span className="heatmap-scale" aria-hidden="true">
          Less <i className="heat heat-0" />
          <i className="heat heat-1" />
          <i className="heat heat-2" />
          <i className="heat heat-3" />
          <i className="heat heat-4" /> More
        </span>
      </div>
    </div>
  );
}
