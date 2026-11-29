import { describe, it, expect, beforeEach, vi } from "vitest";

// Hand-built in-memory stand-in for the Prisma surface the routes touch.
type Row = Record<string, any>;
const state: { games: Row[]; snapshots: Row[]; sessions: Row[]; heartbeat: Row | null } = {
  games: [], snapshots: [], sessions: [], heartbeat: null,
};
let nextId = 1;

vi.mock("@/lib/db", () => {
  const game = {
    upsert: async ({ where, create, update }: any) => {
      const found = state.games.find((g) => g.steamAppId === where.steamAppId);
      if (found) { Object.assign(found, update); return found; }
      const row = { id: nextId++, isManual: false, baselineMinutes: 0, createdAt: new Date(), ...create };
      state.games.push(row);
      return row;
    },
    findUnique: async ({ where }: any) =>
      where.id !== undefined
        ? state.games.find((g) => g.id === where.id) ?? null
        : state.games.find((g) => g.steamAppId === where.steamAppId) ?? null,
  };
  const snapshot = {
    findFirst: async ({ where, orderBy }: any) => {
      const rows = state.snapshots.filter((s) => s.gameId === where.gameId);
      // Postgres returns heap order without ORDER BY; only sort when asked.
      if (orderBy) rows.sort((a, b) => b.capturedAt - a.capturedAt || b.id - a.id);
      return rows[0] ?? null;
    },
    create: async ({ data }: any) => {
      if (state.snapshots.some((s) => s.gameId === data.gameId && +s.capturedAt === +data.capturedAt)) {
        const e: any = new Error("unique"); e.code = "P2002"; throw e;
      }
      const row = { id: nextId++, ...data };
      state.snapshots.push(row);
      return row;
    },
  };
  const playSession = {
    findFirst: async ({ where }: any) =>
      state.sessions.find((s) => s.gameId === where.gameId && s.endedAt === null) ?? null,
    create: async ({ data }: any) => {
      const r = { id: nextId++, endedAt: null, minutes: 0, ...data };
      state.sessions.push(r);
      return r;
    },
    update: async ({ where, data }: any) => {
      const r = state.sessions.find((s) => s.id === where.id)!;
      for (const [k, v] of Object.entries(data)) {
        if (v && typeof v === "object" && "increment" in (v as any)) r[k] = (r[k] ?? 0) + (v as any).increment;
        else r[k] = v;
      }
      return r;
    },
    findMany: async ({ where }: any) => state.sessions.filter((s) => {
      if (!where) return true;
      if (where.gameId !== undefined && s.gameId !== where.gameId) return false;
      if (where.endedAt !== undefined && s.endedAt !== where.endedAt) return false;
      if (where.source !== undefined && s.source !== where.source) return false;
      return true;
    }),
  };
  const agentHeartbeat = {
    upsert: async ({ create, update }: any) => {
      state.heartbeat = { ...(state.heartbeat ?? create), ...update };
      return state.heartbeat;
    },
  };
  return { db: { game, snapshot, playSession, agentHeartbeat, $transaction: async (fn: any) => fn({ game, snapshot, playSession, agentHeartbeat }) } };
});

process.env.AGENT_TOKEN = "secret-agent-token";

const req = (body: unknown) =>
  new Request("http://localhost/api/sync", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const authed = (body: unknown) =>
  new Request("http://localhost/api/sync", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer secret-agent-token" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  state.games.length = 0; state.snapshots.length = 0; state.sessions.length = 0; state.heartbeat = null;
});

async function seedGame(appId: number, lifetime: number) {
  const { POST } = await import("../app/api/import/route");
  const r = new Request("http://localhost/api/import", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer secret-agent-token" },
    body: JSON.stringify({ games: [{ appId, name: "Test", playtimeMinutes: lifetime, headerImageUrl: null }] }),
  });
  return POST(r);
}

describe("sync route", () => {
  it("returns 401 without the bearer token", async () => {
    const { POST } = await import("../app/api/sync/route");
    const res = await POST(req({ capturedAt: new Date().toISOString(), nowPlaying: null }));
    expect(res.status).toBe(401);
  });

  it("creates the game with baseline = lifetime on first sighting, so played-since is 0", async () => {
    await seedGame(440, 5000);
    const g = state.games.find((x) => x.steamAppId === 440)!;
    expect(g.baselineMinutes).toBe(5000);

    const { POST } = await import("../app/api/sync/route");
    const res = await POST(authed({ capturedAt: new Date("2026-11-29T10:00:00Z").toISOString(), nowPlaying: { appId: 440, totalMinutes: 5000 } }));
    expect(res.status).toBe(200);
    const sessions = state.sessions.filter((s) => s.gameId === g.id);
    expect(sessions).toEqual([]);
  });

  it("does not double-count when the same capturedAt is posted twice", async () => {
    await seedGame(440, 5000);
    const { POST } = await import("../app/api/sync/route");
    const at = "2026-11-29T10:00:00Z";
    await POST(authed({ capturedAt: at, nowPlaying: { appId: 440, totalMinutes: 5000 } }));
    await POST(authed({ capturedAt: at, nowPlaying: { appId: 440, totalMinutes: 5010 } }));
    const g = state.games.find((x) => x.steamAppId === 440)!;
    expect(state.snapshots.filter((s) => s.gameId === g.id).length).toBe(1);
    expect(state.sessions.filter((s) => s.gameId === g.id).length).toBe(0);
  });

  it("closes a stale open session on an idle sync with nowPlaying null", async () => {
    await seedGame(440, 5000);
    const g = state.games.find((x) => x.steamAppId === 440)!;
    state.snapshots.push({ id: nextId++, gameId: g.id, totalMinutes: 5010, capturedAt: new Date("2026-11-29T10:10:00Z") });
    state.sessions.push({ id: nextId++, gameId: g.id, startedAt: new Date("2026-11-29T10:00:00Z"), lastIncreasedAt: new Date("2026-11-29T10:10:00Z"), endedAt: null, source: "steam", minutes: 10 });

    const { POST } = await import("../app/api/sync/route");
    const res = await POST(authed({ capturedAt: "2026-11-29T10:40:00Z", nowPlaying: null }));
    expect(res.status).toBe(200);
    const s = state.sessions.find((x) => x.gameId === g.id)!;
    expect(s.endedAt).toEqual(new Date("2026-11-29T10:10:00Z"));
  });

  it("does not create two sessions when activity resumes after a stale gap", async () => {
    await seedGame(440, 5000);
    const g = state.games.find((x) => x.steamAppId === 440)!;
    // A session that started long ago and has been idle: stale by any measure.
    state.snapshots.push({ id: nextId++, gameId: g.id, totalMinutes: 5010, capturedAt: new Date("2026-11-29T10:10:00Z") });
    state.sessions.push({ id: nextId++, gameId: g.id, startedAt: new Date("2026-11-29T10:00:00Z"), lastIncreasedAt: new Date("2026-11-29T10:10:00Z"), endedAt: null, source: "steam", minutes: 10 });

    const { POST } = await import("../app/api/sync/route");
    // Resumes 2 hours later with 10 more minutes played.
    const res = await POST(authed({ capturedAt: "2026-11-29T12:15:00Z", nowPlaying: { appId: 440, totalMinutes: 5020 } }));
    expect(res.status).toBe(200);

    const open = state.sessions.filter((x) => x.gameId === g.id && x.endedAt === null);
    expect(open.length).toBe(1);
    expect(state.sessions.filter((x) => x.gameId === g.id).length).toBe(2);
  });

  it("uses the newest snapshot as prev, not the oldest", async () => {
    await seedGame(440, 5000);
    const g = state.games.find((x) => x.steamAppId === 440)!;
    state.snapshots.push({ id: nextId++, gameId: g.id, totalMinutes: 5000, capturedAt: new Date("2026-11-29T10:00:00Z") });
    state.snapshots.push({ id: nextId++, gameId: g.id, totalMinutes: 5005, capturedAt: new Date("2026-11-29T10:05:00Z") });
    state.sessions.push({ id: nextId++, gameId: g.id, startedAt: new Date("2026-11-29T10:00:00Z"), lastIncreasedAt: new Date("2026-11-29T10:05:00Z"), endedAt: null, source: "steam", minutes: 5 });

    const { POST } = await import("../app/api/sync/route");
    await POST(authed({ capturedAt: "2026-11-29T10:10:00Z", nowPlaying: { appId: 440, totalMinutes: 5010 } }));

    const s = state.sessions.find((x) => x.gameId === g.id)!;
    expect(s.minutes).toBe(10); // 5 + 5 from the newest snapshot, not 10 re-credited
  });

  it("closes another game's open session when the game changes", async () => {
    await seedGame(440, 5000);
    await seedGame(570, 1000);
    const a = state.games.find((x) => x.steamAppId === 440)!;
    const b = state.games.find((x) => x.steamAppId === 570)!;

    const { POST } = await import("../app/api/sync/route");
    await POST(authed({ capturedAt: "2026-11-29T10:00:00Z", nowPlaying: { appId: 440, totalMinutes: 5000 } }));
    await POST(authed({ capturedAt: "2026-11-29T10:05:00Z", nowPlaying: { appId: 440, totalMinutes: 5010 } }));
    // First sighting of B cannot be dated, so it opens nothing; a second poll can.
    await POST(authed({ capturedAt: "2026-11-29T10:10:00Z", nowPlaying: { appId: 570, totalMinutes: 1010 } }));
    await POST(authed({ capturedAt: "2026-11-29T10:15:00Z", nowPlaying: { appId: 570, totalMinutes: 1015 } }));

    const oldOpen = state.sessions.filter((x) => x.gameId === a.id && x.endedAt === null);
    expect(oldOpen).toEqual([]);
    const newOpen = state.sessions.filter((x) => x.gameId === b.id && x.endedAt === null);
    expect(newOpen.length).toBe(1);
  });

  it("credits a lump reported when the game has just exited", async () => {
    // Steam reports playtime on exit; the agent posts that total with nowPlaying null.
    await seedGame(440, 5000);
    const g = state.games.find((x) => x.steamAppId === 440)!;
    state.snapshots.push({ id: nextId++, gameId: g.id, totalMinutes: 5000, capturedAt: new Date("2026-11-29T10:00:00Z") });
    state.sessions.push({ id: nextId++, gameId: g.id, startedAt: new Date("2026-11-29T10:00:00Z"), lastIncreasedAt: new Date("2026-11-29T10:00:00Z"), endedAt: null, source: "steam", minutes: 0 });

    const { POST } = await import("../app/api/sync/route");
    const res = await POST(authed({
      capturedAt: "2026-11-29T10:30:00Z",
      nowPlaying: null,
      lastTotals: [{ appId: 440, totalMinutes: 5040 }],
    }));
    expect(res.status).toBe(200);
    const s = state.sessions.find((x) => x.gameId === g.id)!;
    expect(s.minutes).toBe(40);
  });
});
