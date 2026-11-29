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
    findUnique: async ({ where }: any) => state.games.find((g) => g.steamAppId === where.steamAppId) ?? null,
  };
  const snapshot = {
    findFirst: async ({ where, orderBy }: any) => {
      const rows = state.snapshots.filter((s) => s.gameId === where.gameId);
      rows.sort((a, b) => b.capturedAt - a.capturedAt || b.id - a.id);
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
    create: async ({ data }: any) => { const r = { id: nextId++, ...data }; state.sessions.push(r); return r; },
    update: async ({ where, data }: any) => {
      const r = state.sessions.find((s) => s.id === where.id)!; Object.assign(r, data); return r;
    },
    findMany: async ({ where }: any) => state.sessions.filter((s) => where?.gameId ? s.gameId === where.gameId : true),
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
    state.sessions.push({ id: nextId++, gameId: g.id, startedAt: new Date("2026-11-29T10:00:00Z"), endedAt: null, source: "steam", minutes: 10 });

    const { POST } = await import("../app/api/sync/route");
    const res = await POST(authed({ capturedAt: "2026-11-29T10:40:00Z", nowPlaying: null }));
    expect(res.status).toBe(200);
    const s = state.sessions.find((x) => x.gameId === g.id)!;
    expect(s.endedAt).toEqual(new Date("2026-11-29T10:10:00Z"));
  });
});
