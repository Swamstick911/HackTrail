# Running the shared platform

HackTrail 0.5 includes a multiuser server alongside the existing local collector. The collector keeps working offline. The platform stores accounts, synced project activity, profile settings, and report snapshots in its own data directory.

## Try it locally

Install Node.js 26, then run:

```sh
npm ci
npm run build
npm run start:platform
```

Open http://127.0.0.1:47657 and create an account. The development server generates a persistent authentication secret in `.hacktrail-platform/auth.secret`. Do not delete that file between starts. Email verification and recovery are available when SMTP is configured; without SMTP this is a local development setup.

The old `npm start` command still opens the local collector at http://127.0.0.1:47654. Its existing database is preserved. The shared platform does not import it or expose its access token.

## Connect VS Code

1. Open **Connections** and download the extension, or use `releases/hacktrail.vsix` from the build.
2. Install it through **Extensions: Install from VSIX**, then reload VS Code.
3. Enable local tracking for your project. Choose Git, Claude, and Codex collection independently.
4. Run **HackTrail: Connect Account**. Enter the platform address, choose which optional metadata to sync, and approve the displayed code in your browser.
5. Return to your editor. Synced projects start private. Use the platform's project settings to add repository/demo links or publish a project.

The credential is held in VS Code SecretStorage. The browser approval grants activity uploads only; it does not grant account management or access to other records. **HackTrail: Open Platform** opens the account dashboard. The status-bar tooltip shows sync status. A connection is specific to the current workspace; connecting another workspace requires its own approval.

**HackTrail: Disconnect Account** stops uploads and attempts to revoke that device. If the server is offline, remove its key from **Connections** when you can reach it. Local tracking continues. You can also revoke a device immediately from the platform.

## What leaves the computer

Editor sync includes the project name, counted intervals, input signal type, language, and editor name. Optional agent sync includes lifecycle timestamps, source, tool names, and outcomes. Optional Git sync includes commit IDs, branch names, and aggregate changes. These choices are separate from local collection settings.

Local notes, prompt excerpts, tool arguments, outputs, source code, and transcript filenames are not automatically uploaded. Notes written on the platform are stored on the platform. Publishing a project exposes its description, links, and aggregate statistics, not its raw event trail or notes.

The first sync covers available records from roughly the previous seven days. Older local records remain local and can be exported from the collector. Sync uses a durable increasing cursor and uploads already-counted intervals, so local pauses cannot be credited again. A pending batch is saved before sending, then replayed unchanged after a lost response. Reconnecting resumes the cursor for that account; changed disclosure choices apply to new batches. Previously uploaded records remain unchanged.

Different accounts have independent ledgers. Overlapping devices within an account count once. The account pause excludes editor intervals during the pause, including late uploads. It does not disable local collection or agent hooks. Deleting a platform project prevents background sync from recreating it; create a new local project if you intend to start over.

## Other editors

The WakaTime-compatible receiver accepts single and bulk heartbeats:

- `POST /api/v1/users/current/heartbeats`
- `POST /api/v1/users/current/heartbeats.bulk`

Create a **Send activity only** key in Connections. Configure a plugin that supports a custom endpoint:

```ini
[settings]
api_url = https://trail.example.org/api/v1
api_key = YOUR_HACKTRAIL_KEY
```

Both Bearer authentication and Basic authentication containing the key are accepted. Bulk requests support up to 25 entries and return a status for each entry. Heartbeats older than seven days or more than five seconds in the future are rejected. File paths, branches, dependencies, and unrecognized payload fields are discarded.

These are heartbeat estimates: consecutive points from a device must be at most two minutes apart. An isolated point adds no time. An out-of-order point rebuilds affected intervals, including project changes and pause exclusions. Direct editor samples take precedence when those compatibility intervals are rebuilt. Explicit `ai coding` heartbeats do not become editor time. Other heartbeat categories are not evidence of human authorship. Their signal is identified as `heartbeat` in statistics and exports.

This implements heartbeat ingestion, not the entire WakaTime or Hackatime API. Existing plugins may transmit paths to the endpoint even though HackTrail discards them. Use their privacy options where needed. Individual editors still need real-device validation; API compatibility alone does not certify every plugin.

## Accounts and disclosure

Profiles start public, with an opt-out in Settings. Synced projects start private, and public totals include only published projects. Community-board participation requires a separate opt-in and a public profile. The board ranks today, the last 7, or the last 30 UTC calendar days; personal statistics use the account time zone.

A streak counts consecutive days with at least 15 minutes of editor activity, the same threshold Hackatime uses. An unfinished today does not break it. Profiles show the current streak and a 26-week heatmap built from the same counted time.

## One-line install

`/install.sh` (macOS and Linux) and `/install.ps1` (Windows) are generated per server: each carries this server's `HACKTRAIL_ORIGIN` and the SHA-256 of the extension package it serves. The Connections page shows the commands. Run from a project folder, a script installs the extension into every VS Code-based editor it finds (VS Code, Insiders, VSCodium, Cursor, Windsurf), opens the folder, and opens the extension's account link for this server. Editors that reject the package are skipped with a message. Run from the home folder, it only installs.

## Hack Club Auth

Set `HACKCLUB_CLIENT_ID` and `HACKCLUB_CLIENT_SECRET` to enable **Continue with Hack Club**. Create the client at [auth.hackclub.com/developer/apps](https://auth.hackclub.com/developer/apps) with the redirect URI `HACKTRAIL_ORIGIN/api/auth/callback/hackclub`. HackTrail requests `openid profile email name slack_id verification_status`, the scopes Hack Club Auth offers community apps, and uses PKCE with a nonce. New apps start as `community_untrusted`, which shows a warning on the consent screen until Hack Club promotes the app.

The verified Slack ID is stored on the profile and never accepted from user input. If a different account later proves the same Slack ID, the ID moves to that account. Existing password accounts can link Hack Club from Settings. Public profiles show that an account is Hack Club verified without exposing the ID.

In production, Hack Club Auth can replace account email. Without SMTP, email and password sign-in is disabled because passwords could not be verified or recovered.

## Program API

YSWS programs that read Hackatime can switch by changing the base URL to `HACKTRAIL_ORIGIN/api/v1`:

```http
GET /api/v1/users/{handle | Slack ID | current}/stats?start_date=2026-12-01&end_date=2026-12-08&filter_by_project=my-game
```

The response follows Hackatime's `data` shape (`total_seconds`, `human_readable_total`, `projects`, `languages`, `daily_average`) plus `trust_factor`. Dates in `YYYY-MM-DD` use the builder's time zone and `end_date` is inclusive; ISO 8601 timestamps are also accepted. `total_seconds=true` returns only the total. Without dates, the range starts at the earliest synced activity.

- `total_seconds` is estimated editor activity only. Agent runtime, overlap, and incomplete runs are reported separately under `hacktrail` and are never added.
- Anonymous reads see public projects of public profiles. A `read:stats` key reads every project of its own account, and `current` requires one.
- `trust_factor` is always `blue` (not yet scored). HackTrail does not score trust.

`/u/{handle}/badge.svg?range=all|month|week|today&project=NAME` renders a README badge from public projects. `/.well-known/trackertracker.json` publishes aggregate totals for [TrackerTracker](https://trackertracker.getclack.club) without names.

Shared reports include an **Override Hours Spent** value and a **Justification** text for program forms. The suggested hours are editor activity only, and the justification describes agent runtime without adding it.

Device keys can send activity. Statistics keys can read project metadata and aggregate statistics. Both are stored as hashes, displayed once, scoped, and revocable. Account settings, raw evidence, exports, notes, and reports require a browser session.

Reports are immutable snapshots of a selected period up to 32 days. Preview optional Git and note disclosure before sharing. A changed preview requires another review before a link is created. Start/stop metadata outside the period is included only when needed to reproduce runtime or incomplete-run warnings, up to 12 hours away. Counted time is clipped to the selected period. A recent run that started before the period without a stop remains visible as incomplete and adds no runtime. Existing shared reports remain immutable; create a new report to apply updated evidence selection.

Share links expire after 1, 7, or 30 days and can be revoked. Anyone with a link can read it. The server stores a hash of the token; the full URL is shown only when created. Revocation cannot erase a downloaded copy. Project or account deletion revokes its reports. A report fingerprint identifies its contents; it does not authenticate authorship or prove eligibility for approved hours.

## Deploy on a persistent host

This server needs a writable persistent disk. GitHub Pages and static hosting cannot run its authenticated API or SQLite databases. Use a Node.js host behind an HTTPS reverse proxy. No public deployment is created by the build or GitHub Actions.

Copy `.env.example` to `.env` and configure it for the host. `npm run start:platform` reads `.env` if present. For production, set:

| Variable                      | Purpose                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------- |
| `NODE_ENV=production`         | Enforce HTTPS, persistent secret, and Hack Club Auth or account mail            |
| `HACKTRAIL_ORIGIN`            | Exact external HTTPS origin, without a trailing slash                           |
| `HACKTRAIL_AUTH_SECRET`       | Random persistent secret of at least 32 characters                              |
| `HACKTRAIL_SMTP_URL`          | SMTP transport URL for verification and recovery                                |
| `HACKCLUB_CLIENT_ID`          | Hack Club Auth client; with the secret, enables Hack Club sign-in               |
| `HACKCLUB_CLIENT_SECRET`      | Hack Club Auth client secret                                                    |
| `HACKTRAIL_MAIL_FROM`         | Sender accepted by your mail provider                                           |
| `HACKTRAIL_PLATFORM_DATA_DIR` | Persistent private directory, default `.hacktrail-platform`                     |
| `HACKTRAIL_PLATFORM_HOST`     | Default `127.0.0.1`; use `0.0.0.0` only when the network boundary is configured |
| `HACKTRAIL_PLATFORM_PORT`     | Internal port, default `47657`                                                  |
| `HACKTRAIL_TRUST_PROXY`       | Optional comma-separated trusted proxy IPs or CIDRs                             |
| `HACKTRAIL_REGISTRATION_OPEN` | Set `false` to close new registrations                                          |

A secret can be generated locally with:

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Set the proxy's upstream `Host` to the host portion of `HACKTRAIL_ORIGIN`, and overwrite forwarded client IP headers. Trust only the actual proxy addresses. Without this setting, rate limits use the direct peer IP, which may be shared by everyone behind a proxy. Do not trust arbitrary incoming forwarded headers. Default limits are 300 requests per minute per IP, with tighter authentication and device-start limits.

Run the process under your host's service manager with restart handling and log collection. Health is available at `/api/health`. Verify real email delivery, HTTPS cookies, device approval, restart persistence, backups, and restore on the chosen host before inviting participants. Configure your provider's retention policy for request logs, which can otherwise retain link tokens or incoming heartbeat metadata.

Stop the platform before copying its entire data directory and authentication secret for a consistent backup. Keep backups private. Restore both `auth.sqlite` and `activity.sqlite` together, including any SQLite sidecar files present in the stopped backup. JSON project/report exports are inspection records, not restorable server backups. Keep one server process per database directory; do not place SQLite on a shared network filesystem or ephemeral function storage.

### Automatic updates on a single server

`deploy/nest/` holds a pull-based deploy for one Linux server with systemd, written for Hack Club Nest. A timer runs `autodeploy.sh` every two minutes. When `origin/main` has a new commit, it waits until every GitHub check on that commit has passed, then fast-forwards, runs `npm ci` and `npm run build`, restarts the service and waits for `/api/health`. If the build fails or the service does not come back healthy, it resets to the previous commit, rebuilds, restarts, and records the bad commit in `~/.hacktrail-deploy-skip` so it is not retried. Commits whose checks fail are skipped the same way. No deploy credentials are stored on GitHub.

The units assume the checkout is `/root/hacktrail` and Node comes from nvm. They explicitly set `User=root` so systemd supplies the home directory needed by nvm and the deploy script. Running as the default root user without `User=` does not guarantee that `HOME` is set. When updating an existing installation, copy the changed service units into `/etc/systemd/system/` and run `systemctl daemon-reload`; pulling repository changes alone does not update installed units. Install them once:

```sh
cd ~/hacktrail && git pull
cp deploy/nest/hacktrail-autodeploy.service deploy/nest/hacktrail-autodeploy.timer /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now hacktrail-autodeploy.timer
```

Follow deploys with `journalctl -u hacktrail-autodeploy -f`. Run one immediately with `systemctl start hacktrail-autodeploy`. `deploy/nest/hacktrail.service` is the matching service unit for the platform itself. Unauthenticated GitHub API calls are rate limited per IP; on a shared host the script simply retries on the next run.

### Nightly backups on a single server

`deploy/nest/backup.mjs` copies `auth.sqlite` and `activity.sqlite` with SQLite's online backup, so the server keeps running and each copy is consistent. It checks each copy's integrity and also saves `.env` and `auth.secret`, which hold the secrets needed to restore working sign-ins. Copies go to `~/hacktrail-backups/<date>` with owner-only permissions; the newest 14 are kept (`HACKTRAIL_BACKUP_DIR` and `HACKTRAIL_BACKUP_KEEP` change this). The timer runs it at 03:30 server time, and catches up after downtime.

```sh
cp deploy/nest/hacktrail-backup.service deploy/nest/hacktrail-backup.timer /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now hacktrail-backup.timer
systemctl start hacktrail-backup && journalctl -u hacktrail-backup -n 5
```

Backups on the same server do not survive losing the server. Copy one off it regularly, for example from your own computer with `scp -r <user>@<host>:hacktrail-backups ./hacktrail-backups`, and keep it private: it contains every account and the auth secret.

To restore, stop the service, copy `auth.sqlite`, `activity.sqlite` and `auth.secret` (when present) from one backup folder into the data directory, restore `.env` from `env` if needed, and start the service.

## Verification and remaining release gates

```sh
npm run check
npx playwright install chromium --only-shell
npm run test:e2e
npm run test:e2e:platform
```

The platform browser suite uses temporary servers on ports 47658 and 47659. It exercises real accounts and databases, browser device approval, collector-to-platform sync, project privacy, report sharing/revocation, account deletion, and mobile layouts. The existing collector browser suite remains separate.

The GitHub workflow runs formatting, TypeScript, tests, and builds on Linux, Windows, and macOS, plus both browser suites on Linux. A green workflow is a development release gate, not a live YSWS approval.

Still required before a program pilot: reference-session validation of the counting policy, tests on the Dell Inspiron 5775 and other target devices, validation of remote editor environments, independent security review, measured capacity/cost at the bounty traffic target, and explicit organizer acceptance. No production SMTP delivery, live program integration, official approved-hours ledger, or Unified database submission is claimed by this release.
