import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { deriveSnapshot, isStale, type SyncOp } from "@/lib/sessions";

const EMPTY = { op: "ignore", reason: "noChange" } as const;

export async function POST(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.AGENT_TOKEN}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = (await req.json()) as {
    capturedAt: string;
    nowPlaying: { appId: number; totalMinutes: number } | null;
  };
  const capturedAt = new Date(body.capturedAt);
  const nowPlaying = body.nowPlaying;

  await db.agentHeartbeat.upsert({
    where: { id: 1 },
    create: { id: 1, currentGameId: nowPlaying?.appId ?? null, lastSeenAt: new Date() },
    update: { currentGameId: nowPlaying?.appId ?? null, lastSeenAt: new Date() },
  });

  if (!nowPlaying) {
    const ops: SyncOp[] = [];
    const open = await db.playSession.findMany({ where: { endedAt: null, source: "steam" } });
    for (const s of open) {
      const last = await db.snapshot.findFirst({ where: { gameId: s.gameId } });
      const lastIncreaseAt = last?.capturedAt ?? s.startedAt;
      if (isStale(lastIncreaseAt, capturedAt)) {
        await db.playSession.update({ where: { id: s.id }, data: { endedAt: lastIncreaseAt } });
        ops.push({ op: "close", endedAt: lastIncreaseAt });
      } else {
        ops.push(EMPTY);
      }
    }
    return NextResponse.json({ ok: true, ops });
  }

  const game = await db.game.findUnique({ where: { steamAppId: nowPlaying.appId } });
  if (!game) return NextResponse.json({ error: "unknown game; import first" }, { status: 404 });

  const prevRow = await db.snapshot.findFirst({ where: { gameId: game.id } });
  const openSession = await db.playSession.findFirst({ where: { gameId: game.id, endedAt: null } });

  const ops = deriveSnapshot({
    prev: prevRow ? { totalMinutes: prevRow.totalMinutes, capturedAt: prevRow.capturedAt } : null,
    next: { totalMinutes: nowPlaying.totalMinutes, capturedAt },
    openSession: openSession ? { id: openSession.id, startedAt: openSession.startedAt } : null,
    lastIncreaseAt: prevRow?.capturedAt ?? null,
  });

  // Insert the snapshot first so a crash mid-apply cannot re-credit the delta.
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

  for (const op of ops) {
    if (op.op === "open") {
      await db.playSession.create({
        data: { gameId: game.id, startedAt: op.startedAt, source: "steam", minutes: op.minutes },
      });
    } else if (op.op === "extend" && openSession) {
      await db.playSession.update({
        where: { id: openSession.id },
        data: { minutes: { increment: op.minutes } },
      });
    } else if (op.op === "close") {
      const targets = openSession
        ? [openSession]
        : (await db.playSession.findMany({ where: { gameId: game.id, endedAt: null } }));
      for (const s of targets) {
        await db.playSession.update({ where: { id: s.id }, data: { endedAt: op.endedAt } });
      }
      const [closeOp, openOp] = ops;
      if (ops.length > 1 && openOp?.op === "open") {
        await db.playSession.create({
          data: {
            gameId: game.id,
            startedAt: openOp.startedAt,
            source: "steam",
            minutes: openOp.minutes,
          },
        });
      }
      void closeOp;
    }
  }

  return NextResponse.json({ ok: true, ops });
}
