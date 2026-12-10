import './landing.css';
import { useEffect, useState } from 'react';
import { Icon } from './components.js';

const sourceUrl = 'https://github.com/Swamstick911/HackTrail';
const features = [
  {
    icon: 'overlap',
    title: 'Two honest clocks',
    text: 'See editor activity and agent runtime side by side. Overlapping editor intervals count once.',
  },
  {
    icon: 'activity',
    title: 'Streaks, heatmap & README badge',
    text: 'Watch small sessions add up. Put your public progress in your project’s README.',
  },
  {
    icon: 'trail',
    title: 'Leaderboard',
    text: 'Find other builders, explore their public projects and keep showing up together.',
  },
  {
    icon: 'connect',
    title: 'Works offline',
    text: 'Editor samples queue on your computer and replay when you reconnect. No need to keep a tab open.',
  },
  {
    icon: 'code',
    title: 'Git checkpoints',
    text: 'Put observed commits and branches beside your sessions. Useful context, without uploading your code.',
  },
  {
    icon: 'review',
    title: 'Shareable evidence reports',
    text: 'Pick a project and a date range. Share the counted intervals and agent context behind your hours.',
  },
] as const;

type LiveStats = { hours_total: number; hours_week: number; users: number };

function LiveStrip() {
  const [stats, setStats] = useState<LiveStats | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/.well-known/trackertracker.json', {
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data: unknown = await response.json();
        if (!data || typeof data !== 'object') return;
        const { hours_total, hours_week, users } = data as Partial<LiveStats>;
        const positive = (value: unknown): value is number =>
          typeof value === 'number' && Number.isFinite(value) && value > 0;
        if (
          positive(hours_total) &&
          positive(hours_week) &&
          positive(users) &&
          Number.isInteger(users) &&
          !controller.signal.aborted
        )
          setStats({ hours_total, hours_week, users });
      } catch {
        // This optional strip stays hidden if the public feed is unavailable.
      }
    }
    void load();
    return () => controller.abort();
  }, []);
  if (!stats) return null;
  const hours = (value: number) =>
    value < 0.1 ? '<0.1' : value.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return (
    <p className="lp-live lp-row" role="status">
      <span>
        <strong>{hours(stats.hours_total)}</strong> hours tracked ·{' '}
        <strong>{hours(stats.hours_week)}</strong> this week ·{' '}
        <strong>{stats.users.toLocaleString()}</strong> builders
      </span>
    </p>
  );
}

function SessionExample() {
  return (
    <figure className="lp-session lp-card">
      <figcaption className="lp-session-heading lp-row">
        <span className="lp-row">
          <Icon name="clock" /> Example session
        </span>
        <span>35-minute window</span>
      </figcaption>
      <p className="lp-session-title">Same session. Separate clocks.</p>
      <div
        className="lp-timeline"
        role="img"
        aria-label="Example 35-minute session. You use the editor from minute 0 to 10 and 20 to 35: 25 minutes counted. The agent runs from minute 5 to 25: 20 minutes on its separate clock. You are away from minute 10 to 20; those 10 minutes are not counted, even though the agent keeps running."
      >
        <div className="lp-time-axis" aria-hidden="true">
          {['0', '5', '10', '15', '20', '25', '30', '35 min'].map((tick) => (
            <span key={tick}>{tick}</span>
          ))}
        </div>
        <div className="lp-away-window" aria-hidden="true" />
        {[
          { label: 'You (editor)', kind: 'editor' },
          { label: 'Agent running', kind: 'agent' },
          { label: 'Counted', kind: 'counted' },
        ].map(({ label, kind }) => (
          <div className={'lp-lane lp-lane-' + kind} key={kind} aria-hidden="true">
            <span className="lp-lane-label">{label}</span>
            <div className="lp-track">
              {kind === 'agent' ? (
                <span className="lp-segment lp-agent-run" />
              ) : (
                <>
                  <span className="lp-segment lp-first-run" />
                  <span className="lp-segment lp-second-run" />
                </>
              )}
            </div>
          </div>
        ))}
        <div className="lp-away-note" aria-hidden="true">
          <span>10–20 min</span> You’re away
        </div>
      </div>
      <div className="lp-session-totals">
        <div>
          <span>Counted editor time</span>
          <strong>
            25 <small>min</small>
          </strong>
        </div>
        <div>
          <span>Separate agent time</span>
          <strong>
            20 <small>min</small>
          </strong>
        </div>
      </div>
      <p className="lp-session-note lp-row">
        <Icon name="pause" /> The agent keeps going. Your clock doesn’t.
      </p>
    </figure>
  );
}

export function Landing({
  onGetStarted,
  onSignIn,
  hackClubEnabled,
}: {
  onGetStarted: () => void;
  onSignIn: () => void;
  hackClubEnabled: boolean;
}) {
  const getStarted = (
    <button
      className={'lp-button lp-primary' + (hackClubEnabled ? ' lp-hackclub' : '')}
      type="button"
      onClick={onGetStarted}
    >
      {hackClubEnabled ? 'Continue with Hack Club' : 'Get started'}
      <Icon name="arrow" />
    </button>
  );
  return (
    <div className="lp-page">
      <a className="lp-skip" href="#lp-main">
        Skip to content
      </a>
      <header className="lp-header lp-container lp-row">
        <a className="lp-brand lp-row" href="/" aria-label="HackTrail home">
          <img src="/favicon.svg" alt="" width="32" height="32" /> HackTrail
        </a>
        <nav className="lp-nav lp-row" aria-label="Main navigation">
          <a href="#how">How it works</a>
          <a href="#programs">For programs</a>
          <a href="#privacy">Privacy</a>
          <a href="/community">Leaderboard</a>
          <a href={sourceUrl}>GitHub</a>
        </nav>
        <button className="lp-button lp-signin" type="button" onClick={onSignIn}>
          Sign in
        </button>
      </header>

      <main id="lp-main" tabIndex={-1}>
        <section className="lp-hero lp-container lp-grid" aria-labelledby="lp-title">
          <div className="lp-hero-copy">
            <p className="lp-eyebrow">For the things you make</p>
            <h1 id="lp-title">
              Your hours,
              <br />
              counted <em>honestly.</em>
            </h1>
            <p className="lp-hero-intro">Even with an AI agent in the loop.</p>
            <p className="lp-hero-description">
              Editor time and agent time stay on two separate clocks. Agent runtime is never added
              to your hours.
            </p>
            <div className="lp-actions lp-row">
              {getStarted}
              <a className="lp-text-link lp-row" href="/community">
                See the leaderboard <Icon name="arrow" />
              </a>
            </div>
            <p className="lp-hero-note lp-row">
              <Icon name="shield" /> Projects start private. You choose what to share.
            </p>
            <LiveStrip />
          </div>
          <div className="lp-hero-visual">
            <SessionExample />
            <div className="lp-story-map" aria-hidden="true">
              <svg viewBox="0 0 480 160" fill="none">
                <path className="lp-map-guide" d="M0 80H480M80 0V160M240 0V160M400 0V160" />
                <path
                  className="lp-map-branch"
                  d="M80 112H146Q164 112 164 94V44Q164 26 182 26H222Q240 26 240 44V80"
                />
                <path
                  className="lp-map-route"
                  d="M0 112H148Q176 112 176 84V80Q176 52 204 52H300Q328 52 328 80V84Q328 112 356 112H480"
                />
                <circle cx="80" cy="112" r="7" />
                <circle cx="240" cy="52" r="7" />
                <circle cx="400" cy="112" r="7" />
              </svg>
              <div className="lp-map-labels">
                <span>Make a start</span>
                <span>Find your rhythm</span>
                <span>Share your work</span>
              </div>
            </div>
          </div>
        </section>

        <section id="how" className="lp-section lp-container" aria-labelledby="lp-how-title">
          <p className="lp-eyebrow">01 / Make a start</p>
          <h2 id="lp-how-title">Keep your tools. Start your trail.</h2>
          <ol className="lp-steps lp-grid">
            <li>
              <span className="lp-step-number" aria-hidden="true">
                01
              </span>
              <h3>Install the extension</h3>
              <p>
                One line in your project folder installs it into VS Code, Cursor, VSCodium or
                Windsurf and connects your account.
              </p>
            </li>
            <li>
              <span className="lp-step-number" aria-hidden="true">
                02
              </span>
              <h3>Pick which AI tools to watch</h3>
              <p>
                Enable hooks for Claude Code, Codex, Gemini CLI, Cursor or GitHub Copilot CLI. You
                choose what to observe.
              </p>
            </li>
            <li>
              <span className="lp-step-number" aria-hidden="true">
                03
              </span>
              <h3>Code. See your progress.</h3>
              <p>
                Your dashboard, streak and heatmap update live as editor activity arrives. Small
                sessions count, too.
              </p>
            </li>
          </ol>
          <div className="lp-compatibility lp-row">
            <Icon name="connect" />
            <p>
              Already use WakaTime or Hackatime? Keep your existing plugins working with
              WakaTime-compatible heartbeat ingestion.
            </p>
          </div>
          <p className="lp-adapter-note">
            Gemini CLI, Cursor and Copilot CLI adapters still need validation with installed tools.{' '}
            <a href={sourceUrl + '/blob/main/docs/adapters.md'}>
              Read the adapter notes <span aria-hidden="true">↗</span>
            </a>
          </p>
        </section>

        <section className="lp-features-band" aria-labelledby="lp-features-title">
          <div className="lp-section lp-container">
            <p className="lp-eyebrow">02 / Find your rhythm</p>
            <h2 id="lp-features-title">A record of the work behind your project.</h2>
            <div className="lp-features lp-grid">
              {features.map(({ icon, title, text }) => (
                <article className="lp-feature lp-card" key={title}>
                  <span className="lp-feature-icon">
                    <Icon name={icon} width={23} height={23} />
                  </span>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section
          id="programs"
          className="lp-section lp-container lp-programs lp-grid"
          aria-labelledby="lp-programs-title"
        >
          <div>
            <p className="lp-eyebrow">03 / For YSWS organizers</p>
            <h2 id="lp-programs-title">
              Review the hours.
              <br />
              Follow the trail.
            </h2>
            <p className="lp-section-intro">
              A total is a starting point. See what counted, when it happened and where an agent was
              involved.
            </p>
            <ul className="lp-evidence-list">
              <li className="lp-row">
                <Icon name="shield" />
                <div>
                  <h3>A verified Slack ID</h3>
                  <p>Hack Club Auth connects a builder’s account to their verified Slack ID.</p>
                </div>
              </li>
              <li className="lp-row">
                <Icon name="review" />
                <div>
                  <h3>Ready-to-paste evidence</h3>
                  <p>
                    Reports include “Override Hours Spent” and “Justification” for your review
                    workflow.
                  </p>
                </div>
              </li>
              <li className="lp-row">
                <Icon name="download" />
                <div>
                  <h3>Reproduce every counted interval</h3>
                  <p>
                    Exports include raw samples, counted intervals and the counting policy version.
                  </p>
                </div>
              </li>
            </ul>
          </div>
          <div className="lp-api-card lp-card">
            <div className="lp-api-label lp-row">
              <Icon name="code" /> Hackatime-compatible stats API
            </div>
            <h3>Change one base URL.</h3>
            <p>Look up a builder by handle or Slack ID. Filter by date and project.</p>
            <code className="lp-endpoint">/api/v1/users/{'{handle or Slack ID}'}/stats</code>
            <pre className="lp-code">
              <code>
                GET
                /api/v1/users/U0123ABCD/stats?start_date=2026-12-01&amp;filter_by_project=my-game
              </code>
            </pre>
            <p className="lp-api-note">
              Public stats respect profile and project visibility. Reports support your review; your
              program decides which hours to accept.
            </p>
          </div>
        </section>

        <section
          id="privacy"
          className="lp-section lp-container lp-privacy"
          aria-labelledby="lp-privacy-title"
        >
          <p className="lp-eyebrow">04 / Share with intention</p>
          <h2 id="lp-privacy-title">
            Your progress has a place.
            <br />
            Your code stays with you.
          </h2>
          <p className="lp-section-intro">
            Projects start private. You choose what to sync and what to share.
          </p>
          <div className="lp-privacy-grid lp-grid">
            <div className="lp-privacy-card lp-card">
              <Icon name="upload" />
              <h3>Sent to your dashboard</h3>
              <ul>
                <li>Timestamps and durations</li>
                <li>Language, editor and project name</li>
                <li>Agent start/stop events and tool names</li>
              </ul>
              <p>Optional Git checkpoints include commit IDs and branch names.</p>
            </div>
            <div className="lp-privacy-card lp-card">
              <Icon name="shield" />
              <h3>Stays on your computer</h3>
              <ul>
                <li>Code and prompts</li>
                <li>Tool arguments and output</li>
                <li>File paths and commit messages</li>
              </ul>
              <p>Automatic tracking records activity, not the contents of your work.</p>
            </div>
          </div>
          <aside className="lp-honesty lp-row lp-card" aria-labelledby="lp-honesty-title">
            <Icon name="review" />
            <div>
              <h3 id="lp-honesty-title">What we can’t tell</h3>
              <p>
                Activity isn’t proof of learning or authorship. Reading without input can be missed.
                A gap in agent events means unobserved, not unassisted.
              </p>
            </div>
          </aside>
        </section>

        <section className="lp-final lp-container lp-grid" aria-labelledby="lp-final-title">
          <div>
            <p className="lp-eyebrow">Your next session starts here</p>
            <h2 id="lp-final-title">
              Make something.
              <br />
              Leave a trail.
            </h2>
            <p>Keep an honest record of the work along the way.</p>
          </div>
          <div className="lp-final-actions">
            {getStarted}
            <button className="lp-text-link lp-row" type="button" onClick={onSignIn}>
              Already have an account? Sign in <Icon name="arrow" />
            </button>
          </div>
        </section>
      </main>

      <footer className="lp-footer lp-container lp-row">
        <a className="lp-brand lp-row" href="/">
          <img src="/favicon.svg" alt="" width="26" height="26" /> HackTrail
        </a>
        <p>Not an official Hack Club product</p>
        <div className="lp-row">
          <a href={sourceUrl}>Open source</a>
          <span aria-hidden="true">·</span>
          <a href={sourceUrl + '/blob/main/LICENSE'}>AGPL-3.0</a>
        </div>
      </footer>
    </div>
  );
}
