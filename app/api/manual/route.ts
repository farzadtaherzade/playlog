import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isAuthed } from "@/lib/auth";

export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { name } = (await req.json()) as { name?: string };
  const clean = (name ?? "").trim();
  if (!clean) return NextResponse.json({ error: "name required" }, { status: 400 });
  const game = await db.game.create({ data: { name: clean, isManual: true } });
  return NextResponse.json({ id: game.id, name: game.name });
}
