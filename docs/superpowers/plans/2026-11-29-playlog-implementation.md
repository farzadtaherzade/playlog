# Playlog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A self-hosted personal game manager that imports a Steam library, derives play sessions from playtime deltas posted by a desktop agent, and shows per-game hours and weekly/monthly stats.

**Architecture:** One Next.js (App Router) app holds the UI and a small JSON API. A pure TypeScript module turns consecutive playtime snapshots into session operations; routes only load state, call it, and write the result. A windowless Node agent on the gaming PC polls Steam every 5 or 30 minutes and posts the currently-playing game's lifetime total plus a heartbeat. Postgres on Neon, app on Render free.

**Tech Stack:** Next.js 15 (App Router, TypeScript), Prisma, Postgres (Neon), Tailwind, Vitest, plain `fetch` in the agent. No other runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-11-29-playlog-design.md`

## Scope

This plan covers the **app and the agent**. The landing page is a separate repo with no shared code and gets its own plan once real screenshots exist.

## Global Constraints

- **$0/month.** Free tiers only. Render free web service, Neon free Postgres, Vercel for the landing.
- **Render free Postgres expires in 30 days — never use it.** `DATABASE_URL` is the Neon **pooled** connection string.
- **No server cron.** The agent is the only scheduler. Nothing may depend on a background job.
- **Postgres only.** No SQLite fallback; Prisma provider is `postgresql`.
- **Node 24**, `"type": "module"` off (Next.js default), TypeScript strict.
- **Single user.** No `User` table. Password comes from `AUTH_PASSWORD`; agent token from `AGENT_TOKEN`.
- **Stats buckets and session timestamps use `process.env.TZ`** (set at deploy). Never hardcode UTC for display buckets.
- **Sync must be idempotent.** A repeated `(gameId, capturedAt)` writes nothing and returns 200.
- **Name/UI copy uses "Playlog".**

## File Structure

```
prisma/schema.prisma              models + unique constraints
lib/db.ts                         Prisma client singleton
lib/auth.ts                       password check, cookie sign/verify
lib/time.ts                       tz-safe week/month bucket helpers
lib/sessions.ts                   PURE derivation: snapshots -> session ops
app/api/login/route.ts            password -> cookie
app/api/import/route.ts           full library import (idempotent)
app/api/sync/route.ts             per-poll snapshot + heartbeat
app/api/manual/[id]/start|stop    manual game timer
app/login/page.tsx                login form
app/page.tsx                      dashboard: now playing + this week
app/library/page.tsx              game grid
app/games/[id]/page.tsx           totals, sessions, per-week bars, manual buttons
app/stats/page.tsx                week / month / all-time per game
agent/agent.js                    the whole agent, one file
agent/install-windows.md          Task Scheduler setup
render.yaml                       Render blueprint
```

## Review Focus

The failure modes most likely to quietly corrupt a user's history, each pinned to a test:

1. **Agent retry after a Render cold-start** posts the same snapshot twice → no phantom session or doubled hours. (Task 3)
2. **Agent dead for days, then resumes** with a large real delta → hours credited, not rejected as a glitch. (Task 2)
3. **Game switch mid-session** → old game's session closes at its last increase, new game's opens. (Task 2, Task 3)
4. **A game bought after setup** has a lifetime total already → baseline equals lifetime, played-since starts at 0. (Task 3)
5. **Steam reports playtime lazily in one lump on exit** → a delta whose elapsed window covers it is accepted. (Task 2)

---

### Task 1: Skeleton, schema, login, deploy config

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `prisma/schema.prisma`, `lib/db.ts`, `lib/auth.ts`, `app/layout.tsx`, `app/login/page.tsx`, `app/api/login/route.ts`, `app/page.tsx`, `render.yaml`, `.env.example`, `.gitignore`
- Test: `tests/auth.test.ts`

**Interfaces:**
- Produces: `lib/auth.ts` → `verifyPassword(input: string): boolean`, `issueSessionCookie(): string` (returns the `Set-Cookie` value), `isAuthed(req: Request): boolean`. `lib/db.ts` → `export const db: PrismaClient`.

- [ ] **Step 1: Initialize the repo and app**

```bash
cd /home/farzad/backend-projects/game-manager
git init
npx create-next-app@latest . --typescript --tailwind --app --eslint --src-dir=false --import-alias="@/*" --use-npm --yes
npm i @prisma/client && npm i -D prisma vitest
npx prisma init --datasource-provider postgresql
```

- [ ] **Step 2: Write the schema**

`prisma/schema.prisma`:

```prisma
model Game {
  id             Int           @id @default(autoincrement())
  name           String
  steamAppId     Int?          @unique
  headerImageUrl String?
  isManual       Boolean       @default(false)
  baselineMinutes Int          @default(0)
  createdAt      DateTime      @default(now())
  snapshots      Snapshot[]
  sessions       PlaySession[]
}

model Snapshot {
  id           Int      @id @default(autoincrement())
  gameId       Int
  game         Game     @relation(fields: [gameId], references: [id], onDelete: Cascade)
  totalMinutes Int
  capturedAt   DateTime

  @@unique([gameId, capturedAt])
  @@index([gameId, capturedAt(sort: Desc)])
}

model PlaySession {
  id        Int       @id @default(autoincrement())
  gameId    Int
  game      Game      @relation(fields: [gameId], references: [id], onDelete: Cascade)
  startedAt DateTime
  endedAt   DateTime?
  source    String    // "steam" | "manual"
  minutes   Int       @default(0)

  @@index([gameId, startedAt(sort: Desc)])
}

model AgentHeartbeat {
  id            Int      @id @default(1)
  currentGameId Int?
  lastSeenAt    DateTime
}
```

- [ ] **Step 3: Write the failing auth test**

`tests/auth.test.ts`:

```ts
import { describe, it, expect, beforeEach } from "vitest";

beforeEach(() => {
  process.env.AUTH_PASSWORD = "hunter2";
  process.env.AUTH_SECRET = "test-secret";
});

describe("verifyPassword", () => {
  it("accepts the configured password", async () => {
    const { verifyPassword } = await import("../lib/auth");
    expect(verifyPassword("hunter2")).toBe(true);
  });
  it("rejects a wrong password", async () => {
    const { verifyPassword } = await import("../lib/auth");
    expect(verifyPassword("nope")).toBe(false);
  });
  it("rejects an empty password", async () => {
    const { verifyPassword } = await import("../lib/auth");
    expect(verifyPassword("")).toBe(false);
  });
});
```

- [ ] **Step 4: Run it, watch it fail**

Run: `npx vitest run tests/auth.test.ts`
Expected: FAIL — cannot resolve `../lib/auth`.

- [ ] **Step 5: Implement `lib/auth.ts`**

Signals to give the implementer: compare with `crypto.timingSafeEqual` over SHA-256 digests of both sides so length leaks nothing; cookie value is `HMAC-SHA256(AUTH_SECRET, "authed")` as hex, `httpOnly`, `sameSite=lax`, `secure` in production, 90-day max-age; `isAuthed` reads the cookie header and re-checks the HMAC.

- [ ] **Step 6: Run the test, see it pass**

Run: `npx vitest run tests/auth.test.ts` → PASS (3 tests).

- [ ] **Step 7: Login page and route**

`app/login/page.tsx`: a form posting to `/api/login` with one password field; server action or plain form POST both fine. `app/api/login/route.ts`: on `verifyPassword`, return 303 to `/` with the session cookie; otherwise 303 to `/login?error=1`. Add a `middleware.ts` that redirects any non-`/login`, non-`/api/` request without the cookie to `/login`.

- [ ] **Step 8: Minimal dashboard shell**

`app/page.tsx`: heading "Playlog", a placeholder "Nothing tracked yet" section. This task's deliverable is a deployable login-gated shell; real content comes in Task 4.

- [ ] **Step 9: Render blueprint and env example**

`render.yaml`: one `web` service, `runtime: node`, build `npm ci && npx prisma migrate deploy && npm run build`, start `npm start`, free plan, env vars `AUTH_PASSWORD`, `AUTH_SECRET`, `AGENT_TOKEN`, `DATABASE_URL`, `TZ` (all `sync: false`).

`.env.example`: the five vars above with empty values and a one-line comment each (Neon pooled string for `DATABASE_URL`).

- [ ] **Step 10: Verify the build**

Run: `npm run build`
Expected: compiles clean. Commit:

```bash
git add -A && git commit -m "feat: Next.js skeleton, schema, single-password login, Render blueprint"
```

---

### Task 2: Session derivation core (pure, TDD)

This is the heart of the app. Pure functions, no DB, no clock — every rule from the spec is testable here.

**Files:**
- Create: `lib/sessions.ts`
- Test: `tests/sessions.test.ts`

**Interfaces:**
- Produces: `deriveSnapshot(input: DeriveInput): SyncOp[]` where

```ts
export type DeriveInput = {
  prev: { totalMinutes: number; capturedAt: Date } | null;
  next: { totalMinutes: number; capturedAt: Date };
  openSession: { id: number; startedAt: Date } | null;
  lastIncreaseAt: Date | null;      // capturedAt of the last snapshot that increased
};

export type SyncOp =
  | { op: "ignore"; reason: "duplicate" | "noChange" | "glitch" }
  | { op: "open"; startedAt: Date; minutes: number }
  | { op: "extend"; minutes: number; lastIncreaseAt: Date }
  | { op: "close"; endedAt: Date };
```

- Produces: `isStale(lastIncreaseAt: Date, now: Date): boolean` — true when `now - lastIncreaseAt >= 15 * 60_000`.

- [ ] **Step 1: Write the failing tests**

`tests/sessions.test.ts`, all with `const T0 = new Date("2026-11-29T10:00:00Z")` and `const min = (n: number) => new Date(T0.getTime() + n * 60_000)`:

```ts
import { describe, it, expect } from "vitest";
import { deriveSnapshot, isStale } from "../lib/sessions";

const T0 = new Date("2026-11-29T10:00:00Z");
const min = (n: number) => new Date(T0.getTime() + n * 60_000);
const prev = (total: number, at: Date) => ({ totalMinutes: total, capturedAt: at });
const nextOf = (total: number, at: Date) => ({ totalMinutes: total, capturedAt: at });

describe("deriveSnapshot", () => {
  it("ignores an exact duplicate snapshot (retry after cold start)", () => {
    const ops = deriveSnapshot({
      prev: prev(600, min(0)),
      next: nextOf(600, min(0)),
      openSession: null,
      lastIncreaseAt: null,
    });
    expect(ops).toEqual([{ op: "ignore", reason: "duplicate" }]);
  });

  it("opens a session started at the previous snapshot when total rises", () => {
    const ops = deriveSnapshot({
      prev: prev(600, min(0)),
      next: nextOf(605, min(5)),
      openSession: null,
      lastIncreaseAt: null,
    });
    expect(ops).toEqual([{ op: "open", startedAt: min(0), minutes: 5 }]);
  });

  it("extends an open session when total rises again", () => {
    const ops = deriveSnapshot({
      prev: prev(605, min(5)),
      next: nextOf(610, min(10)),
      openSession: { id: 1, startedAt: min(0) },
      lastIncreaseAt: min(5),
    });
    expect(ops).toEqual([{ op: "extend", minutes: 5, lastIncreaseAt: min(10) }]);
  });

  it("does nothing when the total is unchanged and the session is fresh", () => {
    const ops = deriveSnapshot({
      prev: prev(610, min(10)),
      next: nextOf(610, min(15)),
      openSession: { id: 1, startedAt: min(0) },
      lastIncreaseAt: min(10),
    });
    expect(ops).toEqual([{ op: "ignore", reason: "noChange" }]);
  });

  it("closes an open session 15 minutes after the last increase", () => {
    const ops = deriveSnapshot({
      prev: prev(610, min(25)),
      next: nextOf(610, min(30)),
      openSession: { id: 1, startedAt: min(0) },
      lastIncreaseAt: min(10),
    });
    expect(ops).toEqual([{ op: "close", endedAt: min(10) }]);
  });

  it("accepts a large delta that fits the elapsed window (Steam reports on exit)", () => {
    const ops = deriveSnapshot({
      prev: prev(600, min(0)),
      next: nextOf(660, min(60)),
      openSession: null,
      lastIncreaseAt: null,
    });
    expect(ops).toEqual([{ op: "open", startedAt: min(0), minutes: 60 }]);
  });

  it("accepts a big delta after a multi-day outage", () => {
    const ops = deriveSnapshot({
      prev: prev(600, min(0)),
      next: nextOf(2600, min(60 * 24 * 3)),
      openSession: null,
      lastIncreaseAt: null,
    });
    expect(ops).toEqual([{ op: "open", startedAt: min(0), minutes: 2000 }]);
  });

  it("rejects a delta larger than elapsed time plus 15 minutes as a glitch", () => {
    const ops = deriveSnapshot({
      prev: prev(600, min(0)),
      next: nextOf(5000, min(5)),
      openSession: null,
      lastIncreaseAt: null,
    });
    expect(ops).toEqual([{ op: "ignore", reason: "glitch" }]);
  });

  it("closes a stale session and opens a new one when activity resumes later", () => {
    const ops = deriveSnapshot({
      prev: prev(610, min(120)),
      next: nextOf(620, min(125)),
      openSession: { id: 1, startedAt: min(0) },
      lastIncreaseAt: min(10),
    });
    expect(ops).toEqual([
      { op: "close", endedAt: min(10) },
      { op: "open", startedAt: min(120), minutes: 10 },
    ]);
  });
});

describe("isStale", () => {
  it("is false at 14 minutes and true at 15", () => {
    expect(isStale(min(0), min(14))).toBe(false);
    expect(isStale(min(0), min(15))).toBe(true);
  });
});
```

- [ ] **Step 2: Run the tests, watch them fail**

Run: `npx vitest run tests/sessions.test.ts`
Expected: FAIL — cannot resolve `../lib/sessions`.

- [ ] **Step 3: Implement `lib/sessions.ts`**

Order of checks, which the tests pin: duplicate (`next.capturedAt` equals `prev.capturedAt`) → no change (`delta === 0`) → glitch (`delta < 0` or `delta > elapsedMinutes + 15`) → stale-open-then-open (session is stale and delta > 0 → push `close` then `open`) → extend (`openSession` present) → open. Elapsed minutes are `(next.capturedAt - prev.capturedAt) / 60_000`. Keep it under 50 lines and comment only the 15-minute constant with `shortcut: fixed 15-minute close window, revisit if sub-10-minute sessions matter`.

- [ ] **Step 4: Run the tests, see them pass**

Run: `npx vitest run tests/sessions.test.ts` → PASS (10 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/sessions.ts tests/sessions.test.ts
git commit -m "feat: pure session derivation from playtime snapshots"
```

---

### Task 3: Import and sync endpoints

**Files:**
- Create: `app/api/import/route.ts`, `app/api/sync/route.ts`
- Test: `tests/sync-route.test.ts`

**Interfaces:**
- Consumes: `deriveSnapshot`, `isStale` from Task 2; `db` from Task 1.
- Produces: HTTP contract used by the agent (Task 6):
  - `POST /api/import` body `{ games: { appId: number; name: string; playtimeMinutes: number; headerImageUrl: string | null }[] }` → `{ imported: number, skipped: number }`
  - `POST /api/sync` body `{ capturedAt: string; nowPlaying: { appId: number; totalMinutes: number } | null }` → `{ ok: true, ops: SyncOp[] }`
  - Both require `Authorization: Bearer $AGENT_TOKEN`, else 401.

- [ ] **Step 1: Write the failing route tests**

`tests/sync-route.test.ts` — mock `@/lib/db` with a hand-built object (vitest `vi.mock`), then:

```ts
it("returns 401 without the bearer token", async () => { /* POST /api/sync, expect 401 */ });
it("creates the game with baseline = lifetime on first sighting, so played-since is 0", async () => {
  // import a game at 5000 minutes, then sync that same game; expect no session op credit
});
it("does not double-count when the same capturedAt is posted twice", async () => {
  // two identical syncs; the second must return [{ op: "ignore", reason: "duplicate" }]
  // and must not write a second Snapshot
});
it("closes a stale open session on an idle sync with nowPlaying null", async () => {});
```

- [ ] **Step 2: Run them, watch them fail**

Run: `npx vitest run tests/sync-route.test.ts` → FAIL (module missing).

- [ ] **Step 3: Implement `app/api/import/route.ts`**

Auth check first. For each game: `db.game.upsert({ where: { steamAppId }, create: { ..., baselineMinutes: playtimeMinutes }, update: { name, headerImageUrl } })`. Baseline is written **only on create** — this is what makes a later purchase start at 0 played-since. Skip entries with `playtimeMinutes === 0` and count them. Return the counts.

- [ ] **Step 4: Implement `app/api/sync/route.ts`**

Auth check. Upsert `AgentHeartbeat` (id 1) with `lastSeenAt = now`, `currentGameId = nowPlaying?.appId ?? null`. If `nowPlaying` is null: close every open session whose last increase is stale, return `{ ok: true, ops }`. Otherwise: resolve the game by `steamAppId` (404 if unknown — the agent sends `import` first), load the last `Snapshot`, the open `PlaySession`, and the `capturedAt` of the last increasing snapshot; call `deriveSnapshot`; apply each op (insert Snapshot in a transaction; `P2002` on the unique constraint → return the ignore op instead of failing). Write Snapshot **before** applying ops so a crash cannot re-credit.

- [ ] **Step 5: Run the tests to green**

Run: `npx vitest run tests/sync-route.test.ts` → PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add app/api/import app/api/sync tests/sync-route.test.ts
git commit -m "feat: library import and idempotent sync endpoints"
```

---

### Task 4: Read-only web UI

**Files:**
- Create: `lib/queries.ts`, `app/library/page.tsx`, `app/games/[id]/page.tsx`, `app/stats/page.tsx`, `lib/time.ts`
- Modify: `app/page.tsx`, `app/layout.tsx` (nav)
- Test: `tests/time.test.ts`

**Interfaces:**
- Consumes: `db`.
- Produces: `lib/time.ts` → `weekStart(d: Date, tz: string): Date`, `monthStart(d: Date, tz: string): Date` (both return the instant of the boundary in local time as a UTC `Date`).

- [ ] **Step 1: Write the failing time tests**

```ts
it("starts the week on Monday in the configured timezone", () => {
  // 2026-11-29T22:00:00Z is Monday 01:30 in Asia/Tehran (UTC+3:30)
  expect(weekStart(new Date("2026-11-29T22:00:00Z"), "Asia/Tehran").toISOString())
    .toBe("2026-11-29T20:30:00.000Z");
});
it("starts the month at local midnight, not UTC midnight", () => {
  // 2026-11-01T00:00 local Tehran === 2026-10-31T20:30:00Z
  expect(monthStart(new Date("2026-11-15T00:00:00Z"), "Asia/Tehran").toISOString())
    .toBe("2026-10-31T20:30:00.000Z");
});
```

- [ ] **Step 2: Run, watch fail** — `npx vitest run tests/time.test.ts` → FAIL.

- [ ] **Step 3: Implement `lib/time.ts` with `Intl.DateTimeFormat` parts arithmetic** (no date library), then run the tests to green.

- [ ] **Step 4: Build the pages**

- `app/page.tsx` (dashboard): now-playing banner from `AgentHeartbeat` (`currentGameId`, `lastSeenAt`), showing "stale since HH:MM" when `lastSeenAt` is older than 20 minutes; below it, this week's top 5 games with hours.
- `app/library/page.tsx`: grid — cover (`headerImageUrl`), name, **played-since hours as the headline** (`sum of session minutes`), Steam lifetime smaller under it.
- `app/games/[id]/page.tsx`: big played-since number, lifetime as a secondary line, session table (start–end, duration), and simple per-week bars for the last 12 weeks.
- `app/stats/page.tsx`: three columns — this week, this month, all time — each a sorted list of game + hours.
- `lib/queries.ts`: the four queries these pages need (`playedSinceByGame`, `weekTop`, `sessionsForGame`, `statsBuckets`), each a single Prisma `groupBy` or `findMany`. Use a week-boundary `PlaySession.startedAt` filter, never SQL `date_trunc` in UTC.

- [ ] **Step 5: Verify by eye with seeded rows**

Run: `npx prisma studio`, insert one game, two sessions, one heartbeat. Load `/`, `/library`, `/stats`, `/games/1`. Confirm hours match the inserted minutes and the banner appears.

- [ ] **Step 6: Commit**

```bash
git add app lib tests/time.test.ts
git commit -m "feat: dashboard, library, game page, and stats views"
```

---

### Task 5: Manual games and timer

**Files:**
- Create: `app/api/manual/route.ts`, `app/api/manual/[id]/start/route.ts`, `app/api/manual/[id]/stop/route.ts`, `app/manual/page.tsx`
- Modify: `app/games/[id]/page.tsx` (buttons when `isManual`), `app/page.tsx` (manual session shows in the banner)

**Interfaces:**
- Consumes: `db`, `isAuthed`.
- Produces: `POST /api/manual` `{ name }` → created game with `isManual: true`. `POST /api/manual/:id/start` → opens a `source: "manual"` session if none open (409 if one is). `POST /api/manual/:id/stop` → sets `endedAt = now`, `minutes = round((endedAt - startedAt)/60000)`.

- [ ] **Step 1: Implement the create + start + stop routes** with cookie auth (`isAuthed`). Start is a no-op returning the open session when one exists.

- [ ] **Step 2: Add the manual UI**

`app/manual/page.tsx`: a name field and a list of manual games with Start/Stop. Game page: when `isManual`, show Start/Stop instead of the Steam-only text. Dashboard banner: prefer an open manual session over the Steam heartbeat, labeled "manual".

- [ ] **Step 3: Verify the cycle by hand**

Create "Chess" → start → confirm banner shows it with "manual" → wait a minute → stop → confirm the game's played-since went up and a session row exists with `source: "manual"`.

- [ ] **Step 4: Commit**

```bash
git add app/api/manual app/manual app/games app/page.tsx
git commit -m "feat: manual games with start/stop timer"
```

---

### Task 6: The agent

**Files:**
- Create: `agent/agent.js`, `agent/.env.example`, `agent/install-windows.md`, `agent/start-hidden.vbs`

**Interfaces:**
- Consumes: `POST /api/import`, `POST /api/sync` from Task 3.

- [ ] **Step 1: Verify the Steam endpoints before writing code**

Fetch `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/` docs and
`https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/` docs. Confirm: `GetOwnedGames` takes
`key`, `steamid`, `include_appinfo=1`, `include_played_free_games=1` and returns
`response.games[].{appid,name,playtime_forever,img_icon_url}` with `playtime_forever` **in minutes**;
and that `GetPlayerSummaries` returns `players[0].gameid` only when a game is running. If either
shape differs, correct this task's field names before continuing. **Do not guess past this step.**

- [ ] **Step 2: Write `agent/agent.js`**

One file, `fetch` only. Env: `STEAM_KEY`, `STEAM_ID`, `PLAYLOG_URL`, `AGENT_TOKEN`.

Flow:
1. On start: `POST /api/import` with every owned game that has `playtime_forever > 0`, cover URL built as `https://cdn.akamai.steamstatic.com/steam/apps/{appid}/header.jpg`. Log the count.
2. Loop: fetch `GetPlayerSummaries`; if `gameid` present, fetch that game's current `playtime_forever` via `GetOwnedGames`; `POST /api/sync` with `{ capturedAt: new Date().toISOString(), nowPlaying: { appId, totalMinutes } }`. If no game, send `nowPlaying: null`.
3. Sleep 5 minutes while a game is running, 30 minutes otherwise.
4. On any non-2xx or network error: log and retry after 60 s, up to 3 times, then resume normal cadence. Retrying is safe — sync is idempotent.
5. Append one line per poll to `agent.log`: timestamp, game, total, HTTP status.

- [ ] **Step 3: Failure-path self-check**

Run the agent with `PLAYLOG_URL=http://localhost:3000` and a deliberately wrong `AGENT_TOKEN`. Expected: three logged 401 retries and no crash. Then with `PLAYLOG_URL` pointing at a closed port: three logged `ECONNREFUSED`, no crash, still looping.

- [ ] **Step 4: Windows install notes**

`agent/install-windows.md`: install Node, copy the folder, fill `.env`, then Task Scheduler → "At log on" → Program `wscript.exe`, arguments the full path to `start-hidden.vbs`, which in turn runs `node agent.js` with `cwd` the agent folder. Note the known failure: a suspended laptop misses polls — the web app's "stale since" line is how you notice.

- [ ] **Step 5: End-to-end verification**

Deploy to Render (Task 1 blueprint), import from the real Steam account, start a game for 5+ minutes, confirm: a session appears, the dashboard "now playing" shows it, closing the game shows a stale banner within 20 minutes.

- [ ] **Step 6: Commit**

```bash
git add agent
git commit -m "feat: Steam polling agent for Windows"
```

---

## Self-Review

- **Spec coverage:** library import (T3), baseline per game (T3), sync + derivation (T2, T3), idempotency (T2, T3), 15-min close (T2), glitch cap scaling with downtime (T2), now-playing + heartbeat (T1 schema, T3 write, T4 read), stats week/month with TZ (T4), manual games (T5), agent cadence and retries (T6), deploy (T1, T6), landing (out of scope, separate plan).
- **Not covered in this plan, deliberately:** the landing page. It has its own repo and needs real screenshots first.
- **Type consistency:** `SyncOp` variants are used identically in T2, T3, and the agent's expectations; `baselineMinutes` is spelled the same in schema, import, and UI.
- **Open verification:** Steam endpoint shapes (T6 Step 1) — blocked on network access at build time; the step says to confirm before coding.
