import { db } from "@/lib/db";
import { monthStart, weekStart } from "@/lib/time";

const tz = () => process.env.TZ || "UTC";

/** Minutes credited per game since it was first seen. */
export async function playedSinceByGame(): Promise<Map<number, number>> {
  const rows = await db.playSession.groupBy({ by: ["gameId"], _sum: { minutes: true } });
  return new Map(rows.map((r) => [r.gameId, r._sum.minutes ?? 0]));
}

export async function library() {
  const games = await db.game.findMany({
    orderBy: { name: "asc" },
    include: { snapshots: { orderBy: { capturedAt: "desc" }, take: 1 } },
  });
  const played = await playedSinceByGame();
  return games.map((g) => ({
    id: g.id,
    name: g.name,
    headerImageUrl: g.headerImageUrl,
    isManual: g.isManual,
    playedMinutes: played.get(g.id) ?? 0,
    lifetimeMinutes: g.snapshots[0]?.totalMinutes ?? 0,
  }));
}

export async function topSince(since: Date) {
  const rows = await db.playSession.groupBy({
    by: ["gameId"],
    where: { startedAt: { gte: since } },
    _sum: { minutes: true },
    orderBy: { _sum: { minutes: "desc" } },
    take: 5,
  });
  const games = await db.game.findMany({ where: { id: { in: rows.map((r) => r.gameId) } } });
  const byId = new Map(games.map((g) => [g.id, g]));
  return rows.map((r) => ({ game: byId.get(r.gameId)!, minutes: r._sum.minutes ?? 0 }));
}

export const thisWeek = () => topSince(weekStart(new Date(), tz()));
export const thisMonth = () => topSince(monthStart(new Date(), tz()));

export async function statsBuckets() {
  return {
    week: await topSince(weekStart(new Date(), tz())),
    month: await topSince(monthStart(new Date(), tz())),
  };
}

export async function gameDetail(id: number) {
  const game = await db.game.findUnique({ where: { id } });
  if (!game) return null;
  // The row list is capped for display, but totals come from an aggregate over
  // every session, so the headline matches the library grid.
  const sessions = await db.playSession.findMany({
    where: { gameId: id },
    orderBy: { startedAt: "desc" },
    take: 50,
  });
  const all = await db.playSession.findMany({ where: { gameId: id } });
  const last = await db.snapshot.findFirst({ where: { gameId: id }, orderBy: { capturedAt: "desc" } });
  const played = all.reduce((n, s) => n + s.minutes, 0);

  const weeks: { label: string; minutes: number }[] = [];
  for (let i = 11; i >= 0; i--) {
    const anchor = new Date(Date.now() - i * 7 * 86_400_000);
    const start = weekStart(anchor, tz());
    const end = new Date(start.getTime() + 7 * 86_400_000);
    const minutes = all
      .filter((s) => s.startedAt >= start && s.startedAt < end)
      .reduce((n, s) => n + s.minutes, 0);
    weeks.push({ label: start.toISOString().slice(5, 10), minutes });
  }

  return { game, sessions, playedMinutes: played, lifetimeMinutes: last?.totalMinutes ?? 0, weeks };
}

export async function heartbeat() {
  const hb = await db.agentHeartbeat.findUnique({ where: { id: 1 } });
  if (!hb) return null;
  if (!hb.currentGameId) return { ...hb, gameName: null };
  const game = await db.game.findUnique({ where: { steamAppId: hb.currentGameId } });
  return { ...hb, gameName: game?.name ?? `Steam app ${hb.currentGameId}` };
}

export async function openManualSession() {
  return db.playSession.findFirst({
    where: { endedAt: null, source: "manual" },
    include: { game: true },
  });
}
