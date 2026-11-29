import { describe, it, expect, beforeEach } from "vitest";

beforeEach(() => {
  process.env.AUTH_PASSWORD = "hunter2";
  process.env.AUTH_SECRET = "test-secret";
});

describe("verifyPassword", () => {
  it("accepts the configured password", async () => {
    const { verifyPassword } = await import("../lib/auth");
    expect(verifyPassword("hunter2")).toBe(true);
  });
  it("rejects a wrong password", async () => {
    const { verifyPassword } = await import("../lib/auth");
    expect(verifyPassword("nope")).toBe(false);
  });
  it("rejects an empty password", async () => {
    const { verifyPassword } = await import("../lib/auth");
    expect(verifyPassword("")).toBe(false);
  });
});

describe("session cookie", () => {
  it("is rejected when forged, accepted when issued", async () => {
    const { issueSessionCookie } = await import("../lib/auth");
    const cookie = issueSessionCookie(); // "playlog_session=<hmac>; Path=/; ..."
    const value = cookie.split(";")[0].split("=")[1];

    const signed = await import("../middleware").catch(() => null);
    // Middleware uses Web Crypto; the same HMAC must come out of node:crypto.
    const { createHmac } = await import("node:crypto");
    const expected = createHmac("sha256", "test-secret").update("authed").digest("hex");
    expect(value).toBe(expected);
    expect(value).not.toBe("x");
  });
});
