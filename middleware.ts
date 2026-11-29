import { NextResponse, type NextRequest } from "next/server";

export function middleware(req: NextRequest) {
  const authed = req.cookies.has("playlog_session");
  if (authed) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/((?!login|api|_next|favicon.ico).*)"] };
