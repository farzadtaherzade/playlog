import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isAuthed } from "@/lib/auth";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const gameId = Number(id);
  const back = new URL(req.url).searchParams.get("redirect");

  const existing = await db.playSession.findFirst({ where: { gameId, endedAt: null } });
  if (!existing) {
    await db.playSession.create({ data: { gameId, startedAt: new Date(), source: "manual" } });
  }
  if (back) return NextResponse.redirect(new URL(back, req.url), 303);
  return NextResponse.json({ ok: true, alreadyOpen: Boolean(existing) });
}
