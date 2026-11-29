# Playlog — Project Report

2026-11-29

## What it is

A self-hosted personal game manager. Steam library in, playtime tracked automatically, hours per
game and per week/month out. $0/month to run.

**Repo:** https://github.com/farzadtaherzade/playlog
**PR:** https://github.com/farzadtaherzade/playlog/pull/1
**Status:** code complete, reviewed, not deployed.

## Shape

Three parts:

| Part | Where | What it does |
|---|---|---|
| Web app + API | `app/`, `lib/` | Next.js App Router. Login, library, game pages, stats, sync endpoints. |
| Agent | `agent/agent.js` | One file, no runtime deps. Polls Steam, posts the running game's total. Ships as a Windows `.exe`. |
| Database | Neon Postgres | Games, snapshots, sessions, agent heartbeat. |

Render serves the web app. Neon holds the data. The landing page is a separate repo, not started.

## How tracking works

Steam only reports cumulative lifetime minutes per game, never sessions. So the server derives
sessions:

1. The agent posts `{ capturedAt, nowPlaying: { appId, totalMinutes } }` every 5 minutes while
   something is running, every 30 when idle.
2. The server diffs against the newest snapshot. An increase opens or extends a session; flat
   totals for 15 minutes close it.
3. Snapshots are unique on `(gameId, capturedAt)`, so a retry after a Render cold-start cannot
   double-count.
4. A delta larger than elapsed time plus 15 minutes is rejected as a glitch — but the cap scales
   with elapsed time, so a multi-day outage still credits real hours.

The delta logic lives in `lib/sessions.ts` as a pure function with no DB and no clock. Everything
above is tested there and in `tests/sync-route.test.ts`.

## The four bugs the review caught

All fixed, each pinned by a test that failed first.

1. **Hours would have multiplied.** `snapshot.findFirst` had no `orderBy`, so "previous" was the
   *oldest* row. A 60-minute session would have recorded ~390. The unit test's mock was sorting
   descending, which is why the suite looked green — the mock now behaves like Postgres.
2. **Double sessions on resume.** Coming back after a gap produced `[close, open]`, and the route
   created the open twice. Both left open, hours doubled.
3. **Deploy created no tables.** `prisma migrate deploy` with no migration files succeeds and does
   nothing. There was no `prisma/migrations/`. Render would have served a broken app.
4. **Any cookie got you in.** Middleware checked that `playlog_session` existed, not that it was
   valid. It now verifies the HMAC.

Also fixed: exit lumps are credited instead of dropped, games bought while the agent runs are
re-imported instead of 404ing forever, the game page no longer truncates totals past 50 sessions,
and switching games closes the old session at its last increase.

## The `.exe`

`agent/agent.js` packages into a 58 MB single-file Windows executable with `pkg`. Two things were
needed to make that work, both verified by running the packaged binary against a mock server with
a scrubbed environment:

- **Log path.** Inside a packaged binary `__dirname` is a read-only snapshot, so `agent.log` is
  written next to the executable via `process.execPath`.
- **Config.** A packaged exe does not inherit a shell environment, so it reads `.env` from its own
  directory with `dotenv`.

Workflow: `.github/workflows/release-agent.yml`. Runs on any `v*` tag or manually, builds the exe,
asserts it is a real `PE32+`, and attaches `playlog-agent.exe` plus `.env.example` to a release.

## Numbers

- 9 commits on `feat/playlog-app`, 45 files, +6,542 lines (includes `package-lock.json`).
- 1,409 lines of first-party code: `app/` 559, tests 372, `lib/` 246, agent 183, prisma 126.
- 24 tests, all passing. Typecheck and production build clean.
- One `shortcut:` marker: fixed 15-minute session-close window in `lib/sessions.ts`.

## What is not done

**Deployment.** Nothing is running. Outstanding:

- Create a Neon project, copy the **pooled** connection string to `DATABASE_URL`.
- Create a Render web service from `render.yaml`, set `AUTH_PASSWORD`, `AUTH_SECRET`,
  `AGENT_TOKEN`, `DATABASE_URL`, `TZ`.
- Get a Steam API key, set the Steam profile's game details to public, fill `agent/.env` on the
  Windows PC.

**Unverified:** Steam's response field names (`playtime_forever`, `players[0].gameid`) follow the
documented shape but were never checked against a live key — no key was available during the
build. If they differ it is a one-line fix in each of two functions in `agent/agent.js`.

**Never run against a real database.** All 24 tests use a hand-built in-memory stand-in for the
Prisma surface. The first deploy is where migrations and real query behavior get tested.

**Deferred minors:** the `?redirect=` param on manual start/stop is not restricted to same-origin;
`/stats` has week and month but not the all-time column the spec sketched.

**The landing page** is a separate repo and has not been started. It needs real screenshots, which
need the deployment.

**Repo visibility:** public, by explicit choice after creation. If that was a slip,
`gh repo edit --visibility private`.

## Two facts worth knowing before deploying

- Render's free Postgres **deletes itself after 30 days**. That is why the database is Neon.
- Vercel Hobby cron runs **once per day maximum**, so nothing depends on a server cron. The agent
  is the only scheduler.
