import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PlatformStore } from '../src/platform/store.js';
import { createAuthentication, type Authentication } from '../src/platform/auth.js';
import { createPlatform } from '../src/platform/app.js';
import { syncSchema } from '../src/platform/contracts.js';
import { dateRange, dayStart } from '../src/platform/analytics.js';
import { badgeSvg, insights, streaks, streakThresholdMs } from '../src/platform/insights.js';
import { yswsSubmission } from '../src/shared/ysws.js';

const origin = 'http://localhost:47657';
const host = 'localhost:47657';
let store: PlatformStore;
let authentication: Authentication;
let app: ReturnType<typeof createPlatform>;

/** Syncs `minutes` of keyboard activity starting at `start`, in 30-second samples. */
function work(owner: string, localId: string, start: number, minutes: number) {
  const samples = Array.from({ length: minutes * 2 }, (_, index) => ({
    id: `${localId}-${start}-${index}`,
    projectId: localId,
    startedAt: new Date(start + index * 30_000).toISOString(),
    endedAt: new Date(start + (index + 1) * 30_000).toISOString(),
    signal: 'keyboard' as const,
    language: 'TypeScript',
    editor: 'VS Code',
  }));
  return store.sync(
    owner,
    syncSchema.parse({
      project: { localId, name: localId },
      clientId: 'collector-' + owner,
      label: 'VS Code',
      state: 'idle',
      samples,
      events: [],
    }),
  );
}
function publish(owner: string, projectId: string) {
  const project = store.project(owner, projectId);
  store.updateProject(owner, projectId, {
    name: project.name,
    description: '',
    repositoryUrl: 'https://github.com/example/' + project.name,
    demoUrl: '',
    visibility: 'public',
    archived: false,
  });
}
const get = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url, headers: { host, ...headers } });

beforeAll(async () => {
  store = new PlatformStore(':memory:');
  authentication = await createAuthentication({
    databasePath: ':memory:',
    origin,
    secret: 'test-secret-with-more-than-thirty-two-characters',
    onDeleteAccount: (id) => store.deleteAccount(id),
  });
  app = createPlatform({ store, authentication, origin, rateLimit: 1000 });
  await app.ready();
  store.ensureProfile({ id: 'ada', name: 'Ada', username: 'ada', slackId: 'U0ADA12345' });
  store.ensureProfile({ id: 'grace', name: 'Grace', username: 'grace' });
  const range = dateRange(4, 'UTC');
  // Three full days before today with 20 minutes each, in a public project.
  for (const date of range.dates.slice(0, 3)) {
    const result = work('ada', 'shipped-game', dayStart(date, 'UTC') + 12 * 3_600_000, 20);
    publish('ada', result.projectId);
  }
  // A private project that public reads must never reveal.
  work('ada', 'secret-diary', dayStart(range.dates[1]!, 'UTC') + 15 * 3_600_000, 30);
  const profile = store.profile('ada');
  store.updateProfile('ada', {
    name: profile.name,
    bio: '',
    timezone: 'UTC',
    isPublic: true,
    leaderboard: true,
    dailyGoalMinutes: 60,
  });
});
afterAll(async () => {
  await app?.close();
  authentication?.close();
  store?.close();
});

describe('streaks', () => {
  it('counts consecutive qualifying days and keeps an unfinished today alive', () => {
    const day = (totalMs: number, index: number) => ({ date: 'd' + index, totalMs });
    expect(
      streaks([streakThresholdMs, 0, streakThresholdMs, streakThresholdMs, 1000].map(day)),
    ).toMatchObject({ current: 2, longest: 2, todayCounts: false });
    expect(streaks([streakThresholdMs, streakThresholdMs].map(day))).toMatchObject({
      current: 2,
      todayCounts: true,
    });
    expect(streaks([streakThresholdMs, 0, 0].map(day)).current).toBe(0);
  });
  it('derives streak and heatmap from synced activity', () => {
    const result = insights(store, 'ada');
    expect(result.streak.current).toBe(3);
    expect(result.heatmap).toHaveLength(182);
    expect(result.activeDays).toBe(3);
    expect(result.yearMs).toBe((20 * 3 + 30) * 60_000);
    expect(insights(store, 'ada', { publicOnly: true }).yearMs).toBe(60 * 60_000);
  });
});

describe('Hackatime-compatible stats', () => {
  it('serves public projects to anonymous readers by handle or verified Slack ID', async () => {
    for (const user of ['ada', 'U0ADA12345']) {
      const response = await get('/api/v1/users/' + user + '/stats');
      expect(response.statusCode, response.body).toBe(200);
      const body = response.json();
      expect(body.data.username).toBe('ada');
      expect(body.data.total_seconds).toBe(60 * 60);
      expect(body.data.projects.map((p: { name: string }) => p.name)).toEqual(['shipped-game']);
      expect(body.data.languages[0]).toMatchObject({ name: 'TypeScript', total_seconds: 3600 });
      expect(body.hacktrail.scope).toBe('public-projects');
      expect(body.hacktrail.agent_seconds).toBe(0);
      expect(body.trust_factor.trust_level).toBe('blue');
      expect(response.body).not.toContain('secret-diary');
      expect(response.body).not.toContain('U0ADA12345');
    }
  });
  it('lets the owner read every project with a read:stats key', async () => {
    const key = store.createKey('ada', 'program test', ['read:stats']);
    const response = await get('/api/v1/users/current/stats', {
      authorization: 'Bearer ' + key.token,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.total_seconds).toBe(90 * 60);
    expect(response.json().hacktrail.scope).toBe('all-projects');
    const other = store.createKey('grace', 'not ada', ['read:stats']);
    const foreign = await get('/api/v1/users/ada/stats', {
      authorization: 'Bearer ' + other.token,
    });
    expect(foreign.json().data.total_seconds).toBe(60 * 60);
  });
  it('filters by project and date, and supports total_seconds', async () => {
    const range = dateRange(4, 'UTC');
    const response = await get(
      `/api/v1/users/ada/stats?start_date=${range.dates[0]}&end_date=${range.dates[0]}&filter_by_project=shipped-game&total_seconds=true`,
    );
    expect(response.json().total_seconds).toBe(20 * 60);
    const none = await get('/api/v1/users/ada/stats?filter_by_project=missing');
    expect(none.json().data.total_seconds).toBe(0);
  });
  it('hides private profiles and rejects anonymous current-user reads', async () => {
    const profile = store.profile('grace');
    store.updateProfile('grace', { ...profileSettings(profile), isPublic: false });
    expect((await get('/api/v1/users/grace/stats')).statusCode).toBe(404);
    expect((await get('/api/v1/users/nobody/stats')).statusCode).toBe(404);
    expect((await get('/api/v1/users/current/stats')).statusCode).toBe(401);
  });
});

describe('public sharing surfaces', () => {
  it('renders an escaped, cacheable README badge', async () => {
    const response = await get('/u/ada/badge.svg');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('image/svg+xml');
    expect(response.headers['cache-control']).toBe('public, max-age=300');
    expect(response.body).toContain('1h 0m');
    expect(badgeSvg('<x>', '&')).not.toMatch(/<x>|&(?!amp;|lt;|gt;)/);
    expect((await get('/u/grace/badge.svg')).body).toContain('not found');
  });
  it('publishes totals for TrackerTracker without names', async () => {
    const response = await get('/.well-known/trackertracker.json');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      trackertracker: 1,
      hours_total: 1.5,
      users: 1,
    });
    expect(response.json()).not.toHaveProperty('wp_approved');
    expect(response.body).not.toContain('ada');
  });
  it('ranks opted-in builders by period with streaks', async () => {
    const week = await get('/api/public/community?period=week');
    expect(week.json()).toEqual([
      expect.objectContaining({
        handle: 'ada',
        totalMs: 3_600_000,
        streak: 3,
        hackClubVerified: true,
      }),
    ]);
    const today = await get('/api/public/community?period=today');
    expect(today.json()[0].totalMs).toBe(0);
    expect((await get('/api/public/community?period=year')).statusCode).toBe(400);
  });
  it('includes streaks on public profiles without leaking the Slack ID', async () => {
    const response = await get('/api/public/profiles/ada');
    expect(response.json().insights.streak.current).toBe(3);
    expect(response.json().profile.hackClubVerified).toBe(true);
    expect(response.body).not.toContain('U0ADA12345');
  });
});

describe('Hack Club identity', () => {
  it('moves a verified Slack ID to the newest account that proves it', () => {
    store.ensureProfile({
      id: 'ada-2',
      name: 'Ada Again',
      email: 'ada@example.test',
      slackId: 'U0ADA12345',
    });
    expect(store.profileBySlackId('U0ADA12345')?.id).toBe('ada-2');
    expect(store.profile('ada').slackId).toBeUndefined();
    expect(store.profile('ada-2').handle).toBe('ada-2');
  });
});

describe('personal themes', () => {
  it('keeps the chosen color when a later save omits it, and colors the badge', async () => {
    const settings = profileSettings(store.profile('ada'));
    store.updateProfile('ada', { ...settings, accent: 'grape' });
    store.updateProfile('ada', settings);
    expect(store.profile('ada').accent).toBe('grape');
    expect(() => store.updateProfile('ada', { ...settings, accent: 'neon' as 'grape' })).toThrow();
    expect((await get('/u/ada/badge.svg')).body).toContain('#8338d6');
    const profile = (await get('/api/public/profiles/ada')).json().profile;
    expect(profile.accent).toBe('grape');
    expect(profile).not.toHaveProperty('hackClubVerification');
  });
});

describe('YSWS submission text', () => {
  it('suggests editor hours only and explains agent time', () => {
    const result = yswsSubmission(
      {
        project: { name: 'Game', repositoryUrl: 'https://github.com/example/game' },
        range: { from: '2026-12-01T00:00:00Z', to: '2026-12-08T00:00:00Z' },
        policy: { version: 1 },
        tracking: { totalMs: 5_400_000 },
        review: {
          agentMs: 7_200_000,
          overlapMs: 1_800_000,
          closedRuns: 4,
          incompleteRuns: 1,
          interruptedRuns: 0,
          userMessages: 9,
          failedTools: 2,
          sources: ['claude-code', 'git'],
          checkpoints: [{}, {}],
        },
      },
      'https://hacktrail.example/reports/abc',
    );
    expect(result.hours).toBe(1.5);
    expect(result.justification).toContain('Editor activity: 1h 30m (1.5 h)');
    expect(result.justification).toContain(
      'AI agent runtime: 2h 0m across 4 observed run(s) in Claude Code',
    );
    expect(result.justification).toContain('It is not added to the hours above');
    expect(result.justification).toContain('2 failed tool call(s) were recorded');
    expect(result.justification).not.toContain('were worked through');
    expect(result.justification).toContain(
      '1 agent run(s) had missing, repeated, or invalid boundaries',
    );
    expect(result.justification).toContain('Full evidence: https://hacktrail.example/reports/abc');
  });
  it('explains interrupted runtime and failures even without a prompt event', () => {
    const result = yswsSubmission({
      project: { name: 'Interrupted project' },
      range: { from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z' },
      policy: { version: 1 },
      tracking: { totalMs: 60_000 },
      review: {
        agentMs: 30_000,
        overlapMs: 0,
        closedRuns: 1,
        incompleteRuns: 0,
        interruptedRuns: 1,
        userMessages: 0,
        failedTools: 1,
        sources: ['codex'],
        checkpoints: [],
      },
    });
    expect(result.hours).toBe(0.01);
    expect(result.justification).toContain('1 failed tool call(s) were recorded');
    expect(result.justification).toContain('1 paired agent run(s) were interrupted');
    expect(result.justification).toContain('included only in the separate agent total');
    expect(result.justification).not.toContain('neither adds time');
  });
  it('does not describe unknown runtime as an absence of AI runs', () => {
    const result = yswsSubmission({
      project: { name: 'Missing stop' },
      range: { from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z' },
      policy: { version: 1 },
      tracking: { totalMs: 0 },
      review: {
        agentMs: 0,
        overlapMs: 0,
        closedRuns: 0,
        incompleteRuns: 1,
        interruptedRuns: 0,
        userMessages: 0,
        failedTools: 0,
        sources: [],
        checkpoints: [],
      },
    });
    expect(result.justification).toContain('No AI agent runtime could be calculated');
    expect(result.justification).toContain(
      'Missing agent activity does not establish that no AI was used',
    );
    expect(result.justification).not.toContain('No AI agent runs were observed');
  });
});

function profileSettings(profile: ReturnType<PlatformStore['profile']>) {
  return {
    name: profile.name,
    bio: profile.bio,
    timezone: profile.timezone,
    isPublic: profile.isPublic,
    leaderboard: profile.leaderboard,
    dailyGoalMinutes: profile.dailyGoalMinutes,
  };
}
