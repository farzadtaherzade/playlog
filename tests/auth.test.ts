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
