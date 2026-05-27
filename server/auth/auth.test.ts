import { describe, expect, it } from "vitest";
import { shouldUseSecureSessionCookie } from "./auth";

describe("session cookie security", () => {
  it("allows local production http when SESSION_COOKIE_SECURE=false", () => {
    expect(
      shouldUseSecureSessionCookie({
        NODE_ENV: "production",
        SESSION_COOKIE_SECURE: "false",
      } as NodeJS.ProcessEnv),
    ).toBe(false);
  });

  it("defaults to secure cookies in production", () => {
    expect(
      shouldUseSecureSessionCookie({
        NODE_ENV: "production",
      } as NodeJS.ProcessEnv),
    ).toBe(true);
  });

  it("allows explicit secure cookies outside production", () => {
    expect(
      shouldUseSecureSessionCookie({
        NODE_ENV: "development",
        SESSION_COOKIE_SECURE: "true",
      } as NodeJS.ProcessEnv),
    ).toBe(true);
  });
});
