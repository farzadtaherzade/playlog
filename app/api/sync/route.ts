import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { deriveSnapshot, isStale, type SyncOp } from "@/lib/sessions";

export async function POST(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.AGENT_TOKEN}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = (await req.json()) as {
    capturedAt: string;
    nowPlaying: { appId: number; totalMinutes: number } | null;
    // Totals reported at the moment a game exits: Steam lumps playtime there,
    // and dropping them loses the final chunk of every session.
    lastTotals?: { appId: number; totalMinutes: number }[];
  };
  const capturedAt = new Date(body.capturedAt);
  const nowPlaying = body.nowPlaying;
  // A null total means Steam listed the game but not its playtime; skip rather
  // than let NaN slide through the delta checks into an Int column.
  if (nowPlaying && typeof nowPlaying.totalMinutes !== "number") {
    return NextResponse.json({ error: "totalMinutes required" }, { status: 400 });
  }

  await db.agentHeartbeat.upsert({
    where: { id: 1 },
    create: { id: 1, currentGameId: nowPlaying?.appId ?? null, lastSeenAt: new Date() },
    update: { currentGameId: nowPlaying?.appId ?? null, lastSeenAt: new Date() },
  });

  // Credit exit lumps to the game that earned them, before closing it.
  const lunpOps: SyncOp[] = [];
  for (const t of body.lastTotals ?? []) {
    if (typeof t?.totalMinutes !== "number") continue;
    const g = await db.game.findUnique({ where: { steamAppId: t.appId } });
    if (!g) continue;
    const s = await db.playSession.findFirst({ where: { gameId: g.id, endedAt: null } });
    if (!s) continue;
    const prev = await db.snapshot.findFirst({ where: { gameId: g.id }, orderBy: { capturedAt: "desc" } });
    if (!prev) continue;
    const delta = t.totalMinutes - prev.totalMinutes;
    const elapsed = (capturedAt.getTime() - prev.capturedAt.getTime()) / 60_000;
    if (delta <= 0 || delta > elapsed + 15) continue;
    await db.playSession.update({
      where: { id: s.id },
      data: { minutes: { increment: delta }, lastIncreasedAt: capturedAt },
    });
    await db.snapshot.create({
      data: { gameId: g.id, totalMinutes: t.totalMinutes, capturedAt },
    }).catch(() => {});
    lunpOps.push({ op: "extend", minutes: delta, lastIncreaseAt: capturedAt });
  }

  if (!nowPlaying) {
    const ops: SyncOp[] = [...lunpOps];
    const open = await db.playSession.findMany({ where: { endedAt: null, source: "steam" } });
    for (const s of open) {
      const lastIncreaseAt = s.lastIncreasedAt ?? s.startedAt;
      if (isStale(lastIncreaseAt, capturedAt)) {
        await db.playSession.update({ where: { id: s.id }, data: { endedAt: lastIncreaseAt } });
        ops.push({ op: "close", endedAt: lastIncreaseAt });
      }
    }
    return NextResponse.json({ ok: true, ops });
  }

  const game = await db.game.findUnique({ where: { steamAppId: nowPlaying.appId } });
  if (!game) return NextResponse.json({ error: "unknown game; import first" }, { status: 404 });

  // Newest snapshot, never the oldest: that is what makes the delta incremental.
  const prevRow = await db.snapshot.findFirst({
    where: { gameId: game.id },
    orderBy: { capturedAt: "desc" },
  });
  const openSession = await db.playSession.findFirst({ where: { gameId: game.id, endedAt: null } });

  // Switching games closes the other game's open session. This game's own
  // session is handled by deriveSnapshot below, so it is excluded here.
  const staleOthers = await db.playSession.findMany({ where: { endedAt: null, source: "steam" } });
  for (const s of staleOthers) {
    if (s.gameId === game.id) continue;
    await db.playSession.update({
      where: { id: s.id },
      data: { endedAt: s.lastIncreasedAt ?? s.startedAt },
    });
  }

  const ops = deriveSnapshot({
    prev: prevRow ? { totalMinutes: prevRow.totalMinutes, capturedAt: prevRow.capturedAt } : null,
    next: { totalMinutes: nowPlaying.totalMinutes, capturedAt },
    openSession: openSession ? { id: openSession.id, startedAt: openSession.startedAt } : null,
    lastIncreaseAt: openSession?.lastIncreasedAt ?? prevRow?.capturedAt ?? null,
  });

  // Snapshot first: a crash mid-apply must not re-credit the same delta.
  try {
    await db.snapshot.create({
      data: { gameId: game.id, totalMinutes: nowPlaying.totalMinutes, capturedAt },
    });
  } catch (e: any) {
    if (e?.code === "P2002") {
      return NextResponse.json({ ok: true, ops: [{ op: "ignore", reason: "duplicate" }] });
    }
    throw e;
  }

  // Apply in order, carrying the current session, so a close-then-open pair
  // creates exactly one new session.
  let current = openSession;
  for (const op of ops) {
    if (op.op === "open") {
      current = await db.playSession.create({
        data: {
          gameId: game.id,
          startedAt: op.startedAt,
          lastIncreasedAt: capturedAt,
          source: "steam",
          minutes: op.minutes,
        },
      });
    } else if (op.op === "extend" && current) {
      current = await db.playSession.update({
        where: { id: current.id },
        data: { minutes: { increment: op.minutes }, lastIncreasedAt: op.lastIncreaseAt, endedAt: null },
      });
    } else if (op.op === "close" && current) {
      await db.playSession.update({ where: { id: current.id }, data: { endedAt: op.endedAt } });
      current = null;
    }
  }

  return NextResponse.json({ ok: true, ops });
}
