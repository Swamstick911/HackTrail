import Fastify, { type FastifyRequest } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { fromNodeHeaders } from 'better-auth/node';
import { existsSync, createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { StoreError } from '../server/store.js';
import { type Authentication } from './auth.js';
import { type PlatformStore } from './store.js';
import {
  credentialScopes,
  type CredentialScope,
  profileSchema,
  projectDetailsSchema,
  syncSchema,
  rangeSchema,
} from './contracts.js';
import { calendarDate, dashboard, dateRange, dayStart } from './analytics.js';
import { DeviceAuthorization } from './devices.js';
import { WakaTimeReceiver } from './wakatime.js';
import { extensionDigest, powerShellInstaller, shellInstaller } from './installer.js';
import { createReport, previewReport, reportOptionsSchema, sharedReport } from './reports.js';
import {
  badgeSvg,
  dailyTotals,
  hackatimeStats,
  insights,
  rangeStats,
  streaks,
} from './insights.js';
import { durationLabel, trackingPolicy } from '../shared/tracking.js';

interface PlatformOptions {
  store: PlatformStore;
  authentication: Authentication;
  origin: string;
  webRoot?: string;
  extensionPath?: string;
  emailEnabled?: boolean;
  hackClubEnabled?: boolean;
  passwordSignIn?: boolean;
  registrationOpen?: boolean;
  rateLimit?: number;
  trustedProxies?: string[];
}
const daysSchema = z
  .object({
    days: z.coerce
      .number()
      .int()
      .refine((value) => [1, 7, 30].includes(value))
      .default(7),
  })
  .strict();
const codeSchema = z.string().regex(/^[A-Fa-f0-9]{10}$/);

export function createPlatform(options: PlatformOptions) {
  const app = Fastify({
    logger: false,
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: options.trustedProxies ?? false,
  });
  const { store, authentication, origin } = options;
  const devices = new DeviceAuthorization(store);
  const wakaTime = new WakaTimeReceiver(store);
  app.register(rateLimit, { max: options.rateLimit ?? 300, timeWindow: '1 minute' });

  app.addHook('onRequest', async (request, reply) => {
    if (request.headers.host !== new URL(origin).host)
      return reply.code(403).send({ error: 'Invalid host.' });
    request.headers['x-hacktrail-client-ip'] = request.ip;
    if (
      !['GET', 'HEAD'].includes(request.method) &&
      ((request.headers.origin && request.headers.origin !== origin) ||
        request.headers['sec-fetch-site'] === 'cross-site')
    ) {
      return reply.code(403).send({ error: 'This origin is not allowed.' });
    }
  });
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    if (!reply.getHeader('cache-control')) reply.header('Cache-Control', 'no-store');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    return payload;
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof z.ZodError)
      return reply.code(400).send({
        error: error.issues
          .slice(0, 3)
          .map((issue) => issue.path.join('.') + ': ' + issue.message)
          .join('; '),
      });
    if (error instanceof StoreError)
      return reply.code(error.statusCode).send({ error: error.message });
    const status =
      typeof error === 'object' && error && 'statusCode' in error ? Number(error.statusCode) : 500;
    if (status === 429)
      return reply.code(429).send({ error: 'Too many requests. Try again in a minute.' });
    if (status >= 400 && status < 500)
      return reply
        .code(status)
        .send({ error: status === 413 ? 'The request is too large.' : 'Invalid request.' });
    console.error(
      'Platform request failed:',
      error instanceof Error ? error.message : 'Unknown error',
    );
    return reply.code(500).send({ error: 'The platform could not complete this request.' });
  });

  async function account(request: FastifyRequest, scope?: CredentialScope) {
    if (scope && request.headers.authorization?.startsWith('Bearer '))
      return store.key(request.headers.authorization.slice(7), scope);
    const session = await authentication.auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
    });
    if (!session) throw new StoreError('Sign in to continue.', 401);
    store.ensureProfile(session.user);
    return session.user.id;
  }

  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    handler: async (request, reply) => {
      const headers = fromNodeHeaders(request.headers);
      const response = await authentication.auth.handler(
        new Request(new URL(request.url, origin), {
          method: request.method,
          headers,
          ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
        }),
      );
      for (const [key, value] of response.headers)
        if (key !== 'set-cookie') reply.header(key, value);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) reply.header('set-cookie', cookies);
      return reply.code(response.status).send(await response.text());
    },
  });
  app.get('/api/health', async () => ({
    status: 'ok',
    service: 'hacktrail-platform',
    version: '0.5.0',
  }));
  app.get('/api/meta', async () => ({
    emailEnabled: Boolean(options.emailEnabled),
    hackClubEnabled: Boolean(options.hackClubEnabled),
    passwordSignIn: options.passwordSignIn !== false,
    registrationOpen: options.registrationOpen !== false,
    extensionAvailable: Boolean(options.extensionPath && existsSync(options.extensionPath)),
  }));
  app.get('/api/me', async (request) => store.profile(await account(request)));
  app.put('/api/me', async (request) =>
    store.updateProfile(await account(request), profileSchema.parse(request.body)),
  );
  app.get('/api/dashboard', async (request) =>
    dashboard(store, await account(request, 'read:stats'), daysSchema.parse(request.query).days),
  );
  app.get('/api/projects', async (request) => store.projects(await account(request, 'read:stats')));
  app.post('/api/projects', async (request, reply) =>
    reply
      .code(201)
      .send(store.createProject(await account(request), projectDetailsSchema.parse(request.body))),
  );
  app.get<{ Params: { id: string } }>('/api/projects/:id', async (request) =>
    store.project(await account(request, 'read:stats'), request.params.id),
  );
  app.put<{ Params: { id: string } }>('/api/projects/:id', async (request) =>
    store.updateProject(
      await account(request),
      request.params.id,
      projectDetailsSchema.parse(request.body),
    ),
  );
  app.delete<{ Params: { id: string } }>('/api/projects/:id', async (request, reply) => {
    store.deleteProject(await account(request), request.params.id);
    return reply.code(204).send();
  });
  app.get<{ Params: { id: string } }>('/api/projects/:id/work', async (request) => {
    const owner = await account(request);
    store.project(owner, request.params.id);
    const range = rangeSchema.parse(request.query);
    const activity = store.user(owner);
    const tracking = activity.tracking.report(
      request.params.id,
      Date.parse(range.from),
      Date.parse(range.to),
    );
    return {
      tracking,
      review: activity.review(request.params.id, range.from, range.to, tracking.slices),
    };
  });
  app.get<{ Params: { id: string } }>('/api/projects/:id/events', async (request) => {
    const owner = await account(request);
    const query = z
      .object({
        cursor: z.string().max(1000).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(60),
      })
      .strict()
      .parse(request.query);
    return store.user(owner).timeline(request.params.id, query);
  });
  app.get<{ Params: { id: string } }>('/api/projects/:id/export', async (request, reply) => {
    const owner = await account(request);
    reply.header('Content-Disposition', 'attachment; filename="hacktrail-project.json"');
    return {
      ...store.user(owner).exportProject(request.params.id),
      project: store.project(owner, request.params.id),
    };
  });
  app.post<{ Params: { id: string } }>('/api/projects/:id/notes', async (request) => {
    const owner = await account(request);
    store.project(owner, request.params.id);
    const input = z
      .object({ text: z.string().trim().min(1).max(500) })
      .strict()
      .parse(request.body);
    return store.user(owner).ingest([
      {
        schemaVersion: 1,
        id: randomUUID(),
        projectId: request.params.id,
        occurredAt: new Date().toISOString(),
        source: 'manual',
        actor: 'user',
        kind: 'work_note',
        metadata: { excerpt: input.text },
      },
    ]);
  });
  app.post('/api/tracking/pause', async (request) =>
    store
      .user(await account(request))
      .tracking.pause(z.object({ paused: z.boolean() }).strict().parse(request.body).paused),
  );
  app.post('/api/sync', async (request) =>
    store.sync(await account(request, 'write:activity'), syncSchema.parse(request.body)),
  );
  function heartbeatCredential(request: FastifyRequest) {
    const authorization = request.headers.authorization ?? '';
    if (authorization.startsWith('Bearer ')) return authorization.slice(7);
    if (authorization.startsWith('Basic '))
      return Buffer.from(authorization.slice(6), 'base64').toString('utf8').replace(/:$/, '');
    throw new StoreError('A write:activity API key is required.', 401);
  }
  for (const bulk of [false, true])
    app.post('/api/v1/users/current/heartbeats' + (bulk ? '.bulk' : ''), async (request, reply) => {
      const credential = heartbeatCredential(request);
      const owner = store.key(credential, 'write:activity');
      const input = bulk ? z.array(z.unknown()).min(1).max(25).parse(request.body) : [request.body];
      const headers = {
        machine:
          typeof request.headers['x-machine-name'] === 'string'
            ? request.headers['x-machine-name'].slice(0, 512)
            : undefined,
        userAgent: request.headers['user-agent']?.slice(0, 512),
      };
      if (!bulk)
        return reply
          .code(202)
          .send({ data: wakaTime.receive(owner, credential, input[0], headers) });
      const responses = input.map((item) => {
        try {
          return [{ data: wakaTime.receive(owner, credential, item, headers) }, 202];
        } catch (error) {
          if (error instanceof StoreError) return [{ error: error.message }, error.statusCode];
          if (error instanceof z.ZodError) return [{ error: 'Invalid heartbeat.' }, 400];
          throw error;
        }
      });
      return reply.code(201).send({ responses });
    });
  app.delete('/api/devices/current', async (request, reply) => {
    const token = request.headers.authorization?.startsWith('Bearer ')
      ? request.headers.authorization.slice(7)
      : '';
    store.revokeDevice(token);
    return reply.code(204).send();
  });
  app.get('/api/keys', async (request) => store.listKeys(await account(request)));
  app.post('/api/keys', async (request, reply) => {
    const owner = await account(request);
    const input = z
      .object({
        label: z.string().trim().min(1).max(80),
        scopes: z.array(z.enum(credentialScopes)).min(1).max(2),
      })
      .strict()
      .parse(request.body);
    return reply.code(201).send(store.createKey(owner, input.label, [...new Set(input.scopes)]));
  });
  app.delete<{ Params: { id: string } }>('/api/keys/:id', async (request, reply) => {
    store.revokeKey(await account(request), request.params.id);
    return reply.code(204).send();
  });
  app.post(
    '/api/devices/start',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request) => {
      const input = z
        .object({
          label: z.string().trim().min(1).max(80),
          challenge: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
        })
        .strict()
        .parse(request.body);
      const result = devices.start(input.label, input.challenge);
      return { ...result, verificationUrl: origin + '/connect?code=' + result.userCode };
    },
  );
  app.post('/api/devices/poll', async (request) => {
    const input = z
      .object({
        deviceCode: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
        verifier: z.string().regex(/^[a-zA-Z0-9_-]{43,128}$/),
      })
      .strict()
      .parse(request.body);
    return devices.poll(input.deviceCode, input.verifier);
  });
  app.get<{ Params: { code: string } }>('/api/devices/:code', async (request) => {
    await account(request);
    const row = devices.describe(codeSchema.parse(request.params.code));
    return {
      label: row.label,
      expiresAt: new Date(row.expires_at).toISOString(),
      approved: Boolean(row.owner_id),
    };
  });
  app.post<{ Params: { code: string } }>('/api/devices/:code/approve', async (request) =>
    devices.approve(await account(request), codeSchema.parse(request.params.code)),
  );

  app.post<{ Params: { id: string } }>('/api/projects/:id/reports/preview', async (request) =>
    previewReport(
      store,
      await account(request),
      request.params.id,
      reportOptionsSchema.parse(request.body),
    ),
  );
  app.post<{ Params: { id: string } }>('/api/projects/:id/reports', async (request, reply) => {
    const owner = await account(request);
    const input = reportOptionsSchema
      .extend({
        expiresInDays: z.number().int().min(1).max(30),
        fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .parse(request.body);
    const { expiresInDays, fingerprint, ...reportOptions } = input;
    if (previewReport(store, owner, request.params.id, reportOptions).fingerprint !== fingerprint)
      throw new StoreError(
        'Activity changed since your preview. Preview the report again before sharing.',
        409,
      );
    const result = createReport(store, owner, request.params.id, reportOptions, expiresInDays);
    return reply.code(201).send({ ...result, url: origin + '/reports/' + result.token });
  });
  app.get('/api/reports', async (request) => {
    const owner = await account(request);
    return store.database
      .prepare(
        'SELECT r.id, r.project_id AS projectId, p.name AS projectName, r.created_at AS createdAt, r.expires_at AS expiresAt FROM shared_reports r JOIN projects p ON p.id = r.project_id WHERE r.owner_id = ? ORDER BY r.created_at DESC',
      )
      .all(owner);
  });
  app.delete<{ Params: { id: string } }>('/api/reports/:id', async (request, reply) => {
    store.database
      .prepare('DELETE FROM shared_reports WHERE id = ? AND owner_id = ?')
      .run(request.params.id, await account(request));
    return reply.code(204).send();
  });
  app.get<{ Params: { token: string } }>('/api/public/reports/:token', async (request) =>
    sharedReport(
      store,
      z
        .string()
        .regex(/^[a-zA-Z0-9_-]{43}$/)
        .parse(request.params.token),
    ),
  );
  app.get<{ Params: { handle: string } }>('/api/public/profiles/:handle', async (request) => {
    const profile = store.profileByHandle(request.params.handle);
    const stats = dashboard(store, profile.id, daysSchema.parse(request.query).days, {
      publicOnly: true,
    });
    const {
      id: _id,
      dailyGoalMinutes: _goal,
      leaderboard: _leaderboard,
      slackId: _slack,
      hackClubVerification: _verification,
      ...publicProfile
    } = profile;
    return {
      profile: { ...publicProfile, hackClubVerified: Boolean(profile.slackId) },
      insights: insights(store, profile.id, { publicOnly: true }),
      stats: {
        ...stats,
        paused: undefined,
        projects: stats.projects.map(
          ({ eventCount: _events, lastEventAt: _last, active: _active, ...project }) => project,
        ),
      },
    };
  });
  const boardCache = new Map<string, { at: number; body: unknown }>();
  app.get('/api/public/community', async (request) => {
    const { period } = z
      .object({ period: z.enum(['today', 'week', 'month']).default('week') })
      .strict()
      .parse(request.query);
    const cached = boardCache.get(period);
    if (cached && Date.now() - cached.at < 60_000) return cached.body;
    const range = dateRange(period === 'today' ? 1 : period === 'week' ? 7 : 30, 'UTC');
    const rows = store.database
      .prepare(
        `
      SELECT f.id, f.payload, COUNT(DISTINCT p.id) AS projects,
        COALESCE(SUM(CASE WHEN s.id IS NULL THEN 0 ELSE MIN(s.end, ?) - MAX(s.start, ?) END), 0) AS total_ms
      FROM profiles f
      LEFT JOIN projects p ON p.scope_id = f.id AND p.id IN (SELECT project_id FROM project_details WHERE json_extract(payload, '$.visibility') = 'public')
      LEFT JOIN time_slices s ON s.project_id = p.id AND s.start < ? AND s.end > ?
      WHERE json_extract(f.payload, '$.isPublic') = 1 AND json_extract(f.payload, '$.leaderboard') = 1
      GROUP BY f.id ORDER BY total_ms DESC, f.handle LIMIT 100
    `,
      )
      .all(range.to, range.from, range.to, range.from) as {
      id: string;
      payload: string;
      projects: number;
      total_ms: number;
    }[];
    const body = rows.map((row) => {
      const profile = JSON.parse(row.payload) as ReturnType<PlatformStore['profile']>;
      return {
        handle: profile.handle,
        name: profile.name,
        bio: profile.bio,
        totalMs: row.total_ms,
        projects: row.projects,
        hackClubVerified: Boolean(profile.slackId),
        streak:
          row.total_ms > 0
            ? streaks(dailyTotals(store, row.id, 120, { publicOnly: true })).current
            : 0,
      };
    });
    boardCache.set(period, { at: Date.now(), body });
    return body;
  });
  app.get('/api/insights', async (request) =>
    insights(store, await account(request, 'read:stats')),
  );

  /** Resolves a handle, a verified Slack ID, or `current` for a Hackatime-shaped read. */
  async function statsSubject(request: FastifyRequest, user: string) {
    const bearer = request.headers.authorization?.startsWith('Bearer ')
      ? request.headers.authorization.slice(7)
      : '';
    const keyOwner = bearer ? store.key(bearer, 'read:stats') : undefined;
    if (user === 'current' || user === 'my') {
      if (!keyOwner) throw new StoreError('A read:stats API key is required.', 401);
      return { owner: keyOwner, publicOnly: false };
    }
    const profile = /^U[A-Z0-9]{6,15}$/.test(user)
      ? store.profileBySlackId(user)
      : store.findHandle(user);
    if (profile && keyOwner === profile.id) return { owner: profile.id, publicOnly: false };
    if (!profile || !profile.isPublic) throw new StoreError('User not found.', 404);
    return { owner: profile.id, publicOnly: true };
  }
  const statsQuery = z
    .object({
      start_date: z.string().max(40).optional(),
      end_date: z.string().max(40).optional(),
      start: z.string().max(40).optional(),
      end: z.string().max(40).optional(),
      filter_by_project: z.string().max(2000).optional(),
      features: z.string().max(200).optional(),
      limit: z.string().max(10).optional(),
      total_seconds: z.string().max(10).optional(),
    })
    .loose();
  function parseBoundary(value: string | undefined, timezone: string, endOfDay: boolean) {
    if (!value) return undefined;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      if (!endOfDay) return dayStart(value, timezone);
      const next = new Date(Date.parse(value + 'T12:00:00Z') + 86_400_000).toISOString();
      return dayStart(next.slice(0, 10), timezone);
    }
    const time = Date.parse(value);
    if (Number.isNaN(time)) throw new StoreError('Use YYYY-MM-DD or an ISO 8601 date.', 400);
    return time;
  }
  // Hackatime-compatible read endpoint so YSWS programs can switch by changing a base URL.
  app.get<{ Params: { user: string } }>('/api/v1/users/:user/stats', async (request) => {
    const subject = await statsSubject(request, request.params.user);
    const query = statsQuery.parse(request.query);
    const timezone = store.profile(subject.owner).timezone;
    const now = Date.now();
    const from =
      parseBoundary(query.start_date ?? query.start, timezone, false) ??
      store.historyStart(subject.owner);
    const to = Math.min(now, parseBoundary(query.end_date ?? query.end, timezone, true) ?? now);
    if (!(to > from)) throw new StoreError('The end date must be after the start date.', 400);
    const projects = query.filter_by_project
      ?.split(',')
      .map((name) => name.trim())
      .filter(Boolean)
      .slice(0, 50);
    const result = hackatimeStats(store, subject.owner, from, to, {
      publicOnly: subject.publicOnly,
      projects,
      policyVersion: trackingPolicy.version,
    });
    if (query.total_seconds === 'true')
      return { total_seconds: result.data.total_seconds, hacktrail: result.hacktrail };
    return result;
  });

  // README badge: public profiles and public projects only.
  app.get<{ Params: { handle: string } }>('/u/:handle/badge.svg', async (request, reply) => {
    const query = z
      .object({
        range: z.enum(['all', 'month', 'week', 'today']).default('all'),
        project: z.string().max(80).optional(),
        label: z.string().max(30).optional(),
      })
      .strict()
      .parse(request.query);
    reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
    reply.header('Cache-Control', 'public, max-age=300');
    const profile = store.findHandle(request.params.handle);
    if (!profile || !profile.isPublic) return badgeSvg('HackTrail', 'not found', '#7a7f93');
    const now = Date.now();
    const from =
      query.range === 'all'
        ? store.historyStart(profile.id)
        : query.range === 'today'
          ? dayStart(calendarDate(now, profile.timezone), profile.timezone)
          : now - (query.range === 'week' ? 7 : 30) * 86_400_000;
    const stats = rangeStats(store, profile.id, from, now, {
      publicOnly: true,
      projects: query.project ? [query.project] : undefined,
    });
    const label = query.label?.trim() || (query.project ? query.project : 'HackTrail');
    const suffix =
      query.range === 'all' ? '' : query.range === 'today' ? ' today' : ' this ' + query.range;
    const badgeColors = {
      indigo: '#4057cf',
      ember: '#e5334b',
      ocean: '#0a7ea4',
      forest: '#2b8049',
      grape: '#8338d6',
      sunset: '#d9480f',
    } as const;
    return badgeSvg(
      label,
      durationLabel(stats.editorMs) + suffix,
      badgeColors[profile.accent ?? 'indigo'],
    );
  });

  // Public, totals-only feed read by https://trackertracker.getclack.club every 10 minutes.
  let trackerCache: { at: number; body: unknown } | undefined;
  app.get('/.well-known/trackertracker.json', async (_request, reply) => {
    reply.header('Cache-Control', 'public, max-age=300');
    reply.header('Access-Control-Allow-Origin', '*');
    const now = Date.now();
    if (trackerCache && now - trackerCache.at < 300_000) return trackerCache.body;
    const total = store.database
      .prepare(
        'SELECT COALESCE(SUM(end - start), 0) AS ms, COUNT(DISTINCT p.scope_id) AS users FROM time_slices s JOIN projects p ON p.id = s.project_id',
      )
      .get() as { ms: number; users: number };
    const week = store.database
      .prepare(
        'SELECT COALESCE(SUM(MIN(end, ?) - MAX(start, ?)), 0) AS ms FROM time_slices WHERE end > ? AND start < ?',
      )
      .get(now, now - 7 * 86_400_000, now - 7 * 86_400_000, now) as { ms: number };
    const hours = (ms: number) => Math.round((ms / 3_600_000) * 10) / 10;
    const body = {
      // Spec: https://trackertracker.getclack.club/llms.txt. wp_approved and ysws_programs are
      // omitted until real approvals exist; the spec asks trackers not to estimate them.
      trackertracker: 1,
      hours_total: hours(total.ms),
      hours_week: hours(week.ms),
      users: total.users,
      updated_at: new Date(now).toISOString(),
    };
    trackerCache = { at: now, body };
    return body;
  });

  const digest = () =>
    options.extensionPath && existsSync(options.extensionPath)
      ? extensionDigest(options.extensionPath)
      : null;
  app.get('/install.sh', async (_request, reply) => {
    reply.header('Content-Type', 'text/x-shellscript; charset=utf-8');
    return shellInstaller(options.origin, digest());
  });
  app.get('/install.ps1', async (_request, reply) => {
    reply.header('Content-Type', 'text/plain; charset=utf-8');
    return powerShellInstaller(options.origin, digest());
  });
  app.get('/api/integrations/vscode', async (_request, reply) => {
    if (!options.extensionPath || !existsSync(options.extensionPath))
      throw new StoreError('The extension package is not available on this server.', 404);
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Disposition', 'attachment; filename="hacktrail.vsix"');
    return reply.send(createReadStream(options.extensionPath));
  });
  if (options.webRoot && existsSync(options.webRoot)) {
    app.register(fastifyStatic, { root: options.webRoot, index: 'index.html' });
    app.setNotFoundHandler((request, reply) =>
      request.method === 'GET' &&
      !request.url.startsWith('/api/') &&
      !request.url.startsWith('/assets/')
        ? reply.sendFile('index.html')
        : reply.code(404).send({ error: 'Not found.' }),
    );
  }
  return app;
}
