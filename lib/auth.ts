import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const COOKIE = "playlog_session";

// Hash both sides first: timingSafeEqual throws on differing lengths, and the
// digest length must not leak the password length.
function digest(s: string): Buffer {
  return createHash("sha256").update(s).digest();
}

export function verifyPassword(input: string): boolean {
  const expected = process.env.AUTH_PASSWORD;
  if (!expected || !input) return false;
  return timingSafeEqual(digest(input), digest(expected));
}

function token(): string {
  return createHmac("sha256", process.env.AUTH_SECRET ?? "").update("authed").digest("hex");
}

export function issueSessionCookie(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE}=${token()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 90}${secure}`;
}

export function clearSessionCookie(): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function isAuthed(req: Request): boolean {
  const header = req.headers.get("cookie") ?? "";
  const value = header
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!value || !process.env.AUTH_SECRET) return false;
  const a = Buffer.from(value);
  const b = Buffer.from(token());
  return a.length === b.length && timingSafeEqual(a, b);
}
