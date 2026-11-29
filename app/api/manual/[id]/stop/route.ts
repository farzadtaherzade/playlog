import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isAuthed } from "@/lib/auth";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const gameId = Number(id);
  const back = new URL(req.url).searchParams.get("redirect");

  const open = await db.playSession.findFirst({ where: { gameId, endedAt: null } });
  if (open) {
    const endedAt = new Date();
    const minutes = Math.max(1, Math.round((endedAt.getTime() - open.startedAt.getTime()) / 60_000));
    await db.playSession.update({ where: { id: open.id }, data: { endedAt, minutes } });
  }
  if (back) return NextResponse.redirect(new URL(back, req.url), 303);
  return NextResponse.json({ ok: true });
}
