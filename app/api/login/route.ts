import { NextResponse } from "next/server";
import { issueSessionCookie, verifyPassword } from "@/lib/auth";

export async function POST(req: Request) {
  const form = await req.formData();
  const password = String(form.get("password") ?? "");
  const target = new URL("/", req.url);

  if (!verifyPassword(password)) {
    target.pathname = "/login";
    target.searchParams.set("error", "1");
    return NextResponse.redirect(target, 303);
  }

  const res = NextResponse.redirect(target, 303);
  res.headers.append("Set-Cookie", issueSessionCookie());
  return res;
}
