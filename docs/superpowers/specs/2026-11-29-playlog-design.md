# Playlog — Design

Date: 2026-11-29

## Intent and why

A personal game manager: see what I own, what I'm playing, and how many hours each game gets.
Self-hosted, free to run, deployable in minutes.

The interesting part is the tracking. Manual hour logging always fails, so a small agent on the
gaming PC reports Steam playtime totals and the server turns the deltas into sessions. The web app
is where the numbers are read.

A separate private repo holds a showcase landing page. It shares no code, no API, and no data with
the app.

## Goals

- Game library with cover art, synced from Steam.
- Per-game total playtime and per-session history, derived server-side.
- "Now playing" state that goes stale visibly when the agent stops.
- Weekly and monthly per-game stats.
- Manually added non-Steam games with a manual start/stop timer.
- Deploy: Next.js app on Render free, Postgres on Neon free, agent on a Windows PC, landing on
  Vercel. **$0/month.**

## Non-goals (v1)

- Backlog/wishlist statuses, ratings, reviews, achievements.
- Non-Steam process detection.
- Multi-user. No signup, no invites, no sharing.
- Mobile app, notifications, exports.
- Agent tray UI. It runs windowless and writes a log file.

## Anti-goals

- Anything that makes the app work only while the agent is running. Hours must survive a dead
  agent; only "now playing" goes stale.
- Anything that puts real personal data (hours, library, Steam id) into the landing repo.
- Paid infrastructure, paid cron, or a host whose free database expires.

## Constraints (verified 2026-11-29)

| Fact | Consequence |
|---|---|
| Render free Postgres **expires after 30 days** | DB is Neon free (permanent, no expiry, scales to zero) |
| Render free web service sleeps after 15 min idle, ~1 min to wake | Agent's 5-min ping keeps it warm while gaming; cold start on first visit is accepted |
| Vercel Hobby cron runs **once per day max** | No server cron. The agent is the only scheduler |
| Steam Web API gives **cumulative totals only**, no session boundaries | Sessions are derived from deltas of successive snapshots |
| Steam covers are CDN URLs by appid | No image storage, no uploads |

Unverified until the agent is built: exact Steam endpoint shapes and rate limits. Confirm against
Steam's docs before writing the agent (see Risks).

## Decisions (as agreed with the owner)

1. **Game source**: Steam on the Windows PC, via Steam Web API. Dev happens on the Linux box.
2. **Steam access**: free API key, profile "Game details: public". Accepted by the owner.
3. **Auth**: single user. Password login for the web UI (session cookie); a separate bearer token
   for the agent.
4. **Stack**: Next.js App Router + Postgres (Prisma). Agent is one Node script.
5. **Session derivation**: agent POSTs cumulative totals; server diffs against the last snapshot.
6. **Baseline**: first ever sync stores lifetime totals as the game's starting hours, so all-time
   charts are not empty on day one. New sessions still start at zero.
7. **Manual games**: created in the web UI, timed with start/stop there.
8. **Cadence**: agent polls every 5 min while a game is running, every 30 min otherwise.
9. **Repos**: app + agent in one repo (agent is a single file; Render only builds the app).
   Landing in a second repo, standalone.
10. **Landing**: static, self-contained clickable demo screens with hardcoded numbers, plus real
    screenshots. No API calls. Private repo, public Vercel site.
11. **Name**: Playlog.
12. **Shipped** means: app live at a public URL, agent running on the Windows PC with hours
    appearing, landing live. Not "code merged".

Superseded during discussion: an earlier idea of a second seeded deployment to power the landing
was dropped when the landing became fully separate. Its demo is hand-written HTML.

## Data model

```
Game
  id, name, steamAppId? (unique), headerImageUrl, isManual,
  baselineMinutes        // lifetime total at THIS game's first sighting
  createdAt

Snapshot              // raw agent input, kept for debugging and for re-deriving
  id, gameId, totalMinutes, capturedAt
  UNIQUE (gameId, capturedAt)   // makes sync idempotent under retries

AgentHeartbeat        // one row, overwritten each poll (including idle polls)
  id, currentGameId?, lastSeenAt

PlaySession
  id, gameId, startedAt, endedAt?, source (steam | manual), minutes
```

Rules:

- **Sync payload**: the agent POSTs only the running game's lifetime total plus a heartbeat.
  It does not send the whole library per poll.
- **Library import**: on first sync, every owned game with playtime > 0 becomes a `Game`, its
  `baselineMinutes` = its lifetime total at that moment. Games at 0 minutes are skipped.
- **Baseline is per game at first sighting**, so a game bought after setup starts at 0
  played-since. Its lifetime becomes its baseline.
- Played-since-install = `latestTotal - baselineMinutes`.
- **Headline number in the UI** is played-since-install; Steam's lifetime total is shown smaller
  as a secondary line. (Owner may flip this; see Left to the builder.)
- A session opens when total increases and no session is open; it extends while totals keep rising.
  `startedAt` is the previous snapshot's `capturedAt` (the last known-playing-inactive moment).
- A session closes when totals stay unchanged for **15 minutes of elapsed time**, measured from
  `capturedAt` values, not poll count — so the rule is identical at 5-min and 30-min cadence.
  Close time is the last snapshot that showed an increase.
- **Idempotency**: a repeated `(gameId, capturedAt)` is accepted and ignored, so an agent retry
  after a Render cold-start cannot fabricate a session. The agent may retry freely.
- **Glitch cap scales with downtime**: a delta is rejected only if it exceeds
  `elapsed + 15 min`. A flat 24 h cap would discard real hours after a multi-day outage.
  Rejected deltas are logged and skipped, never credited.
- Manual games: the UI owns the open session; the agent never touches them.
- **Now-playing**: current game comes from `AgentHeartbeat.currentGameId`; the banner shows
  "stale since HH:MM" when `lastSeenAt` is older than 20 minutes.
- **Stats buckets** (week/month) use the `TZ` env var, set at deploy time.

## Parts

### 1. Web app (`game-manager/`, this repo)

- **Login** — one password from `AUTH_PASSWORD`, signed httpOnly cookie. No user table.
- **Library** — grid of games with cover, total hours, last played.
- **Game page** — totals, session list, per-week chart, manual start/stop if manual.
- **Now playing** — banner on the dashboard; shows "stale since HH:MM" when the last agent ping is
  older than 20 minutes.
- **Stats** — hours this week / this month / all time, per game, sorted.
- **API**: `POST /api/sync` (bearer token) and `POST /api/manual/{id}/start|stop` (session cookie).
- **Env**: `AUTH_PASSWORD`, `AGENT_TOKEN`, `DATABASE_URL` (Neon pooled), `TZ` (stats buckets).

### 2. Agent (`agent/` in this repo)

One Node file, no dependencies beyond `fetch`. Started at login by Task Scheduler (a `.bat`
wrapper that runs `node agent.js`, hidden). Reads config from `.env` (Steam key, Steam id, server
URL, agent token). Writes `agent.log`. No tray, no window.

### 3. Landing (`playlog-landing/`, separate repo)

Static site, dark editorial direction. Sections: hero, the three demo screens as a clickable
strip, feature list, self-hosting steps, footer. Built with `frontend-design` guidance. Deployed
to Vercel from the private repo.

## Risks

- **Steam endpoint details unverified.** Web search is unavailable in the working environment. The
  agent's first task is confirming `GetOwnedGames` and the currently-playing field
  (`GetPlayerSummaries` → `gameid`) against Steam's docs, and checking rate limits.
- **Steam playtime is coarse.** Steam updates totals lazily, sometimes only on exit, so sessions
  can be lumpy. Accepted: charts are monthly-oriented, not minute-accurate.
- **Free-tier cold start.** First page load after idle takes ~1 min and Neon adds a few hundred ms.
  Accepted, not fixed.
- **Task Scheduler login task** can be disabled by Windows updates or a suspended laptop. The
  "stale since" banner is the detection mechanism.
- **Single password** has no rate limiting beyond a simple in-memory counter. Acceptable for a
  single-user personal deploy; note it if the app ever becomes public.

## Left to the builder

- Exact UI layout beyond the described screens.
- Whether stats charts use a chart library already in the project or inline SVG.
- Log file rotation in the agent.
- Neon connection pooling details (use the pooled connection string).
- Session duration display (minutes vs h/m) and chart granularity within a month.
- Whether the game page's headline is played-since-install or Steam lifetime — the doc says
  played-since with lifetime as a secondary line; flipping it is a display change only.

## Build order

1. Next.js app skeleton, login, schema, deploy to Render + Neon. Nothing tracked yet.
2. Library import + sync endpoint + session derivation, tested against hand-made payloads.
3. Web UI: library, game page, stats, now-playing banner.
4. Manual games + timer.
5. Agent on the Windows PC; live data replaces the test payloads.
6. Landing repo last, when there are real screenshots to show.
