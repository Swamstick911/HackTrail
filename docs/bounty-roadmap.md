# Bounty roadmap

HackTrail should become a useful daily record for people building with AI, with hours that reviewers can inspect. The target is productive struggle. Editor activity, agent runtime, typing patterns, and commit counts do not establish that by themselves.

## Current scope

Build around the original eleven bounty requirements. Hackatime is the reference for simple, passive tracking and useful project statistics. Keep the existing dashboard and reports, and prioritize correctness, low-friction setup, privacy, integration coverage, and auditability. Extra creative features come after the core requirements.

A standalone organizer management system, payout handling, and program approval queues are deferred. External parties must be able to audit submitted hours, but the bounty does not require HackTrail to replace their management tools. Typing-style classifiers and invented productive-struggle scores are not part of the current plan.

The immediate implementation work is to check passive tracking through idle boundaries, focus changes, sleep, project switching, and offline recovery. Fix reproducible errors and preserve those cases as regression tests. Real-session validation remains separate from these automated counting checks.

## Original requirements

This checklist paraphrases the original bounty announcement supplied by Swamstick, recovered from the earlier project discussion on November 24. It is separate from our implementation choices and the later acceptance clarification below.

| Requirement                                                                                                             | Current position                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Open source under AGPLv3                                                                                             | License in place.                                                                                                                                                                                                                                       |
| 2. Accurately measure productive-struggle hours spent building projects with AI                                         | Editor activity is estimated; productive-struggle accuracy needs reference-session validation.                                                                                                                                                          |
| 3. Be useful and motivating without YSWS incentives                                                                     | Personal statistics, project history, and goals provide the initial experience. Validate usefulness with builders.                                                                                                                                      |
| 4. Track passively, including short visits and project switching                                                        | VS Code collection, idle handling, and offline replay exist. Continue testing real workflow boundaries.                                                                                                                                                 |
| 5. Central accounts, public-by-default profiles, projects, Git integration, and real-time statistics                    | Implemented in the local/shared platform. Production operation remains to be validated.                                                                                                                                                                 |
| 6. Be comfortable for privacy-conscious users                                                                           | Collection and sharing controls exist; independent review remains outstanding.                                                                                                                                                                          |
| 7. Support AI models and harnesses broadly, starting with popular tools and an extensible plugin approach               | Claude Code, Codex, and Gemini CLI adapters run off one registry, with the contract and limits in [harness adapters](adapters.md). Gemini CLI is not yet exercised against an installed CLI, and harnesses without lifecycle hooks remain unobservable. |
| 8. Support Windows, macOS, Linux, and low-spec computers                                                                | Builds and automated checks pass on all three. Real installations and the Dell still need validation.                                                                                                                                                   |
| 9. Make a submitted hour reliably represent a productive-struggle hour toward a shipped project                         | Not established by current activity counts. Validate with independently reviewed sessions.                                                                                                                                                              |
| 10. Let external parties audit submitted hours, with different privacy guarantees allowed for logged and submitted data | Selected-period reports, disclosure previews, and raw exports exist. Validate them with external reviewers.                                                                                                                                             |
| 11. Host within $500/month for 15,488 monthly active users logging 109,759 hours/month                                  | Target-scale load and cost measurements remain outstanding.                                                                                                                                                                                             |

The original acceptance criterion requires both meeting these requirements and tracking 1,000 weighted projects in the Hack Club Unified Projects DB. Code, automated fixtures, and installations alone do not satisfy it.

## Acceptance update: November 23, 2026

The organizer discussion shared by Swamstick says there is no fixed deadline: the first qualifying tracker to reach 1,000 weighted projects in the unified database wins. Program organizers adopt the method, participants submit projects using it, and accepted work reaches the database through the program's submission process.

The discussion gives 10,000 hours approved by both the YSWS program and quality/integrity (Q&I) as equivalent to 1,000 weighted projects. This is the working planning conversion, not a complete weighting specification. Confirm caps, exclusions, attribution to HackTrail, and how corrections affect the total before displaying an official progress counter.

The same discussion says Q&I can fine the YSWS program when approved work fails its checks. Problems caught earlier by reviewers or Fraud Squad do not count toward weighted projects until fixed. We should help organizers produce reviewable evidence and correct problems before approval; HackTrail cannot guarantee approval or make a Q&I decision itself.

The subsequent implementation decision is to finish and test a working tracker and platform before asking a program to adopt it. Organizer feedback can shape the evidence format, but live participation waits for reference-session and real-device validation. The other bounty requirements still apply.

## Review findings: November 26, 2026

An adversarial review of the 0.5 baseline against the eleven requirements produced the items below. They are recorded here so they are not rediscovered. A first-use reviewer meets requirements 4, 5, and 7 first; an acceptance reviewer should challenge 2 and 9 first, and no amount of adapter coverage addresses those two.

### Fixed

- An agent run that began before a selected period and never stopped reported no runtime and no incomplete run, so an unterminated run appeared as the absence of one. `reviewActivity` now reports it as incomplete while it could still have contributed runtime, and stops once it passes the 12-hour cap. Covered in `tests/evidence.test.ts`.
- **December 12: shared reports preserve the same warning.** Reviews and report selection now use `reconstructAgentRuns` in `src/shared/agent-runs.ts`, retaining only the boundaries needed to reproduce totals and incomplete-run warnings. Shared-report tests cover pre-period open runs, interruptions, replacement starts, session cleanup, and disclosure limits. Submission text describes failures and interrupted runtime without claiming resolution or absence of AI use.

### Open defects

- **Source precedence is inconsistent.** `TrackingStore.heartbeat` credits overlapping time to the first accepted sample, while `rebuild` prefers native signals over compatibility heartbeats. A WakaTime interval followed by an overlapping native interval stays credited to `heartbeat` until a rebuild changes it to `keyboard`. Choose one documented, deterministic projection and apply it whenever affected observations arrive.
- **Duplicate starts shorten a run.** Two `agent_started` events on one run key keep only the later start. The earlier interval is dropped rather than reported as an unknown.
- **Ordering depends on identifiers.** Events with equal timestamps break ties on event ID, so ordering can depend on UUID order. Preserve native sequence where a harness supplies one.
- **`source` conflates harness with provenance.** One field carries both which harness ran and how it was observed. Hook and transcript observations of the same run cannot be distinguished, and there is no device or harness-instance identity, so two computers reusing native identifiers are indistinguishable.
- **Subagents have no representation.** Parent and child executions cannot be expressed without risking counting both as wall-clock time.
- **Schema versions are entangled.** `eventSchema` accepts only version 1, and the wire protocol, stored observations, counting policy, and report format share that single number. Separate them before changing any of the four.

### Coverage must be recorded, not inferred

"Unobserved" is currently inferred from the last activity timestamp. A quiet hook-only harness cannot show that its hooks still work merely because the collector is alive. Persist a coverage ledger that distinguishes not configured, configured but not verified, observer reachable and caught up, delayed or failed, collection disabled, and evidence not disclosed to the platform. Carry those states through sync and into selected-period reports, so withheld agent data reads as not disclosed rather than no agent use. On observer failure, open an unknown interval instead of synthesizing `agent_stopped`.

### Requirement 11 needs a benchmark before any architecture change

The load model must include connected editor time, not only logged hours. The extension syncs every 15 seconds even with nothing new, and each sync updates credential usage and client state. As a stress assumption, 15,488 users each leaving an editor open eight hours a day is roughly 892 million sync requests a month against 109,759 logged hours. Suppressing empty uploads behind a less frequent presence lease is a far smaller change than replacing the platform.

Derived workload at 15,488 monthly active users and 109,759 hours over a 30-day month: 7.09 hours per user, about 152 users logging simultaneously on average, roughly 26.3 million samples a month at one per 15 active seconds, about 10 samples a second, and about 102 samples a second at a 10x peak. These are workload calculations, not measured capacity.

The minimum publishable test: a production topology on one persistent Linux host with the real databases, proxy, authentication, and rate limits, with the load generator elsewhere; seeded with 15,488 accounts and a month of history totaling 109,759 hours including heavy users near 200 hours in one project; a declared agent-event density per logged hour; a sustained mixed workload of roughly 1,524 active collectors plus idle ones to 2,000 connected clients, dashboard viewers at the real polling cadence, public reads, authentication, and report creation, for at least an hour after warm-up; replay and restart recovery including a bounded reconnect storm at the 500-record batch limit; and an increase in load until something fails, reporting the failure point as well as the working envelope. Do not disable rate limiting to obtain a throughput number, and test a shared school NAT separately against the 300-requests-per-minute IP limit.

Likely hotspots to profile before considering PostgreSQL, Redis, or queues: `TrackingStore` overlap searches and rebuilds, `dashboard()` in `src/platform/analytics.ts`, `ActivityStore.listProjects()` event counting, community aggregation over public slices, empty syncs with per-request credential writes, and report payload size. Cost must cover compute, provisioned disk, retained backups, outbound traffic, SMTP, monitoring retention, and contingency, computed from measured database growth including indexes and WAL headroom, with a published retention horizon. A first-month cost does not establish a sustainable monthly cost.

### Harness order after Gemini CLI

Cursor Agent in the desktop editor exposes prompt, tool, and stop hooks and adds a substantial editor workflow without database scraping. GitHub Copilot agent mode has CLI hooks and a documented VS Code preview hook surface, which are separate compatibility targets; agent hooks say nothing about inline completions. OpenCode should be integrated through its plugin and event API rather than its database, pinned to a supported major version. Aider is the first reasonable tailing candidate through its documented local analytics file, but it has not been shown to supply complete execution boundaries, so advertise evidence collection only until fixtures prove otherwise. Cline's hooks exist but some completion behavior is still marked unreleased. Do not ship an assumed local database path for Windsurf; establish the exact product and version first. Model identity should stay orthogonal: accept a bounded provider and model identifier when supplied, allow unknown, and never require a second adapter for a second model behind the same harness.

A Python adapter installed outside this repository and exercised through a platform report would demonstrate extensibility better than several more in-tree adapters. The stable third-party contract should be versioned JSON observations with durable acknowledgments, where an acknowledgment means committed storage, an exact retry returns a successful duplicate, and a reused identifier with different immutable content returns a conflict.

## Shipped: 0.4

- Passive editor collection, idle handling, offline replay, and project switching.
- Claude and Codex lifecycle adapters with a shared installer and delivery queue.
- Observed Git commits and branches attached to editor samples, plus checkpoints to resume work.
- Separate editor activity, agent runtime, and their overlap.
- Local metadata storage and consent before expanding an existing installation's collection.

These are implementation milestones, not validation of productive-struggle hours. The local export still contains full history; the 0.5 platform adds selected-period reports.

## Shipped: 0.5 platform

Accounts, private synced projects, profile visibility, time zones, statistics, daily goals, opt-in community statistics, device approval, durable editor sync, WakaTime-compatible heartbeat ingestion, and expiring selected-period reports are implemented. Git and agent collection/disclosure have separate choices. Public totals exclude private projects. See the [platform guide](platform.md) for operation and limits.

No program integration or authoritative weighted-project counter exists. The next gate is a tested tracker, reference-session results, and a security/capacity review before a live program pilot.

## Evidence package and organizer evaluation

The selected-period package is implemented. Validate it against these requirements before an organizer relies on it. A participant should be able to:

1. Identify the project and provide its repository and demo links.
2. Select the time range being submitted and preview the exact information included.
3. Include relevant Git checkpoints and optional notes about attempts, tests, decisions, and unresolved problems.
4. Export a readable summary and versioned machine-readable evidence that reproduce the measured intervals, counting rules, overlaps, and missing boundaries.
5. Keep estimated editor time, agent runtime, and any participant claim distinct. None is prefilled as approved productive-struggle time.

The export must exclude activity outside the selection, unrelated project data, credentials, and unselected note text. Required start/stop context crossing the boundary must be explicitly shown in the preview, with reported time clipped to the selected range. Re-exporting the same evidence should preserve stable references so reviewers can detect duplicate claims; identifiers and checksums do not prove authorship.

Reports can be downloaded as JSON or shared through an expiring link. Choose a program-specific import only after an organizer confirms its requirements. Do not invent a direct Unified write API or ask participants for program credentials.

A useful implementation reference is [Scare's program submission adapter](https://github.com/hackclub/scare/blob/main/src/server/airtable.ts), inspected on November 23. It mirrors project records into the program's Airtable submission table, includes alternate tracking evidence, and leaves the Unified submission control to a person. This demonstrates one program's workflow, not official acceptance of HackTrail or a universal integration contract.

## Organizer pilot, alongside implementation

Start with one willing program and a small cohort, initially five to ten consenting builders. Use the program's required tracker alongside HackTrail until the organizer explicitly accepts the new method. Comparison sessions are research; do not count their hours toward the bounty without confirmed eligibility and attribution.

Agree on these points before relying on pilot submissions:

- Which work is eligible under the program's AI policy and productive-struggle rubric?
- What evidence does its reviewer need, and where should the report fit into the current submission form?
- Who approves the method, records accepted hours, and submits the project to Unified?
- What establishes Q&I approval, and how are rejected or revised hours reconciled?
- How will the bounty owner attribute qualifying hours to HackTrail and prevent duplicate credit across trackers, revisions, or programs?

The first adoption milestone is one organizer agreeing to evaluate the format. The next is one real project completing the program's review and database workflow with confirmed eligibility. Then expand within that program and use the observed results when approaching another organizer.

No outreach has been sent and no program has agreed to a pilot. A possible message for the user to send once the export is demonstrable:

> I'm building HackTrail, an AGPL tracker for work with AI. It already records local editor activity, Claude/Codex runtime, and Git context. It includes a selected-period report your reviewers can inspect. Would you help shape a small pilot alongside your existing process? I'd like to compare the evidence and review effort before asking you to accept its hours officially.

## Validate time and review effort

Include short prompt/read/test loops, debugging, planning, unattended agent runs, browser-assisted work, project switching, sleep, and offline recovery.

For each session, collect the participant's explanation, observed signals, and an independent review using an agreed rubric. Historical hour reductions are not clean training labels. Reviewer disagreement and missing observations should stay visible.

Compare candidate counting policies with that reference. Report absolute time error, missed work, excess counted time, and results per workflow. Freeze a policy before evaluating it on different sessions. Keep policy versions and original evidence so decisions can be reproduced.

Record installation success, time to first recorded session, review minutes per submission, clarification requests, approved hours, and subsequent corrections. A faster review is useful only if its decisions remain reliable. Set pilot expansion criteria with the organizer after measuring a baseline, rather than promising a speedup now.

Measure startup time, CPU, memory, queue size, and delivery reliability on the Dell Inspiron 5775 with 8 GB RAM and SSD. Cross-platform CI does not substitute for this device check.

## Central service and wider adoption

Accounts, projects, public-by-default profiles, user-provided repository links, and real-time statistics now exist. Validate the shared service around the record and the first program's submission needs. Public project summaries need a different disclosure policy from detailed local evidence. Preview what will be shared, including branch names and optional notes.

Keep observed hours, participant claims, program-approved hours, Unified records, and Q&I outcomes distinct. Database presence alone must not imply Q&I acceptance. An official progress total must derive from the confirmed external records, including revisions and removals. A local checkbox cannot establish official eligibility.

For capacity planning, 500 qualifying submissions averaging 20 jointly approved hours would total 10,000 hours. This is arithmetic using the shared conversion, not an adoption forecast or a claim that every submission receives that credit.

Continue adapter support according to pilot usage while keeping unknown activity explicit. Load-test the central service against the stated 15,488 monthly active users and 109,759 monthly hours. Publish measurements and a cost model against the $500 monthly limit before claiming the scaling requirement.

AGPLv3, low-spec support, useful personal feedback, privacy, auditable hours, broad adapters, the central service, and qualifying adoption all remain part of the goal. The immediate priority is a reliable tracker and platform, followed by evidence that a real organizer can evaluate.
