import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isAuthed } from "@/lib/auth";

// Form-friendly sibling of POST /api/manual: the <form> in /manual posts here.
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const form = await req.formData();
  const name = String(form.get("name") ?? "").trim();
  if (name) await db.game.create({ data: { name, isManual: true } });
  return NextResponse.redirect(new URL("/manual", req.url), 303);
}
