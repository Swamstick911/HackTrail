import type { Dashboard } from '../../src/platform/analytics.js';
import { useState } from 'react';
import type { Profile } from '../../src/platform/contracts.js';
import type { Insights } from '../../src/platform/insights.js';
import { useResource } from './api.js';
import {
  Breakdown,
  CopyField,
  Empty,
  Heatmap,
  Loading,
  Notice,
  PageHeader,
  ProjectRows,
  Stats,
  StreakCard,
  WeekChart,
  durationLabel,
} from './components.js';

export function PublicProfile({ handle }: { handle: string }) {
  const resource = useResource<{
    profile: Pick<Profile, 'handle' | 'name' | 'bio' | 'timezone' | 'accent' | 'createdAt'> & {
      hackClubVerified: boolean;
    };
    stats: Dashboard;
    insights: Insights;
  }>('/public/profiles/' + encodeURIComponent(handle));
  return (
    <>
      {resource.loading && <Loading />}
      {resource.error && <Notice error>{resource.error.message}</Notice>}
      {resource.data && (
        <div data-accent={resource.data.profile.accent ?? 'indigo'}>
          <section className="profile-hero">
            <span className="hero-avatar" aria-hidden="true">
              {resource.data.profile.name.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <p className="eyebrow">@{resource.data.profile.handle}</p>
              <h1>{resource.data.profile.name}</h1>
              <p>{resource.data.profile.bio || 'Making things, one session at a time.'}</p>
              <div className="hero-chips">
                {resource.data.insights.streak.current > 0 && (
                  <span>🔥 {resource.data.insights.streak.current}-day streak</span>
                )}
                {resource.data.profile.hackClubVerified && <span>Hack Club verified</span>}
                <span>
                  Since{' '}
                  {new Date(resource.data.profile.createdAt).toLocaleDateString(undefined, {
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>
                <span>{resource.data.profile.timezone.replaceAll('_', ' ')}</span>
              </div>
            </div>
          </section>
          <p className="muted small">Published projects · Last 7 days</p>
          <Stats stats={resource.data.stats} />
          <div className="insight-row">
            <StreakCard
              streak={resource.data.insights.streak}
              days={resource.data.insights.heatmap}
            />
            <section className="panel">
              <h2>Last 26 weeks</h2>
              <Heatmap days={resource.data.insights.heatmap} />
            </section>
          </div>
          <section className="panel">
            <h2>This week</h2>
            <WeekChart daily={resource.data.stats.daily} />
          </section>
          <div className="two-columns">
            <Breakdown title="Languages" values={resource.data.stats.languages} />
            <Breakdown title="Editors" values={resource.data.stats.editors} />
          </div>
          <section className="panel">
            <h2>Published projects</h2>
            {resource.data.stats.projects.length ? (
              <>
                <ProjectRows projects={resource.data.stats.projects} />
                {resource.data.stats.projects
                  .filter((project) => project.repositoryUrl || project.demoUrl)
                  .map((project) => (
                    <div className="public-project-links" key={project.id}>
                      <strong>{project.name}</strong>
                      {project.repositoryUrl && (
                        <a href={project.repositoryUrl} rel="noreferrer" target="_blank">
                          Repository
                        </a>
                      )}
                      {project.demoUrl && (
                        <a href={project.demoUrl} rel="noreferrer" target="_blank">
                          Live project
                        </a>
                      )}
                    </div>
                  ))}
              </>
            ) : (
              <Empty title="Still behind the scenes">
                This builder has not published a project yet.
              </Empty>
            )}
          </section>
          <BadgeSnippet handle={resource.data.profile.handle} />
          <p className="footnote">
            Only deliberately published projects appear here. Activity totals do not verify
            authorship or represent approved program hours.
          </p>
        </div>
      )}
    </>
  );
}
function BadgeSnippet({ handle }: { handle: string }) {
  const [range, setRange] = useState<'all' | 'week'>('all');
  const url =
    location.origin +
    '/u/' +
    encodeURIComponent(handle) +
    '/badge.svg' +
    (range === 'all' ? '' : '?range=' + range);
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2>Show it off</h2>
          <p className="small muted">
            Add this live badge to a README. It counts published projects only.
          </p>
        </div>
        <div className="period-tabs" role="group" aria-label="Badge range">
          {(['all', 'week'] as const).map((value) => (
            <button key={value} aria-pressed={range === value} onClick={() => setRange(value)}>
              {value === 'all' ? 'All time' : 'This week'}
            </button>
          ))}
        </div>
      </div>
      <p>
        <img src={url} alt="HackTrail badge preview" height={20} />
      </p>
      <CopyField
        label="Markdown"
        value={`[![HackTrail](${url})](${location.origin}/u/${encodeURIComponent(handle)})`}
      />
    </section>
  );
}

export function Community() {
  const [period, setPeriod] = useState<'today' | 'week' | 'month'>('week');
  const resource = useResource<
    {
      handle: string;
      name: string;
      bio: string;
      totalMs: number;
      projects: number;
      streak: number;
      hackClubVerified: boolean;
    }[]
  >('/public/community?period=' + period, 60_000);
  return (
    <>
      <PageHeader
        eyebrow="A little shared momentum"
        title={
          period === 'today'
            ? 'Builders today'
            : period === 'week'
              ? 'Builders this week'
              : 'Builders this month'
        }
        action={
          <div className="period-tabs" role="group" aria-label="Leaderboard period">
            {(['today', 'week', 'month'] as const).map((value) => (
              <button key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>
                {value === 'today' ? 'Today' : value === 'week' ? '7 days' : '30 days'}
              </button>
            ))}
          </div>
        }
      >
        An opt-in board of public project activity. Everyone’s pace is different.
      </PageHeader>
      <p className="small muted">
        {period === 'today' ? 'Today' : period === 'week' ? 'Last 7 days' : 'Last 30 days'} in UTC ·
        Up to 100 builders · Recorded editor activity
      </p>
      {resource.loading && <Loading />}
      {resource.error && <Notice error>{resource.error.message}</Notice>}
      <section className="panel">
        {resource.data?.length ? (
          <ol className="community-list">
            {resource.data.map((person, index) => (
              <li key={person.handle}>
                <span className="muted rank">{String(index + 1).padStart(2, '0')}</span>
                <span className="avatar">{person.name.slice(0, 1).toUpperCase()}</span>
                <div>
                  <a href={'/u/' + person.handle}>{person.name}</a>
                  {person.hackClubVerified && <span className="verified-mark">Hack Club</span>}
                  <span className="muted small block">
                    @{person.handle} · {person.projects} published project(s)
                    {person.streak > 1 && (
                      <span className="streak-chip"> · {person.streak}-day streak</span>
                    )}
                  </span>
                </div>
                <strong>{durationLabel(person.totalMs)}</strong>
              </li>
            ))}
          </ol>
        ) : (
          <Empty title="A community starts with a few builders.">
            Publish a project and enable the community board in Settings to take part.
          </Empty>
        )}
      </section>
      <p className="footnote">
        This board is for encouragement. More recorded time does not mean better work, greater
        effort, or more approved hours.
      </p>
    </>
  );
}
