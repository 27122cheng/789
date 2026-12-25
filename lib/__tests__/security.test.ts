/**
 * Security boundaries: where signed requests may go, and how hard the admin
 * password is to guess.
 */
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { allowedBaseUrl, OKX_HOSTS, PIONEX_HOSTS } from "../venues";
import { OkxClient } from "../okx";
import { PionexClient } from "../pionex";
import { requireAdmin } from "../auth";

describe("exchange base URL allowlist", () => {
  it("keeps the venues' own hosts", () => {
    expect(allowedBaseUrl("https://www.okx.com", OKX_HOSTS)).toBe("https://www.okx.com");
    expect(allowedBaseUrl("https://my.okx.com/", OKX_HOSTS)).toBe("https://my.okx.com");
    expect(allowedBaseUrl("https://api.pionex.com", PIONEX_HOSTS)).toBe("https://api.pionex.com");
  });

  it("refuses any other host, plain http, and look-alikes", () => {
    // these would receive the API key and passphrase in request headers
    for (const bad of [
      "https://evil.example.com",
      "http://www.okx.com",
      "https://www.okx.com.evil.io",
      "https://okx.com@evil.io",
      "javascript:alert(1)",
    ]) {
      expect(allowedBaseUrl(bad, OKX_HOSTS)).toBeNull();
    }
  });

  it("the clients replace a tampered base URL instead of using it", () => {
    // the store is editable by others; the check must hold at the point of use
    const okx = new OkxClient("k", "s", "p", "https://evil.example.com") as any;
    expect(okx.baseUrl).toBe("https://www.okx.com");
    const px = new PionexClient("k", "s", "https://evil.example.com") as any;
    expect(px.baseUrl).toBe("https://api.pionex.com");
  });
});

describe("admin password brute-force brake", () => {
  const req = (pw: string, ip: string) =>
    new NextRequest("https://x/api/state", {
      headers: { "x-admin-password": pw, "x-forwarded-for": ip },
    });

  it("locks an address out after repeated wrong guesses", async () => {
    for (let i = 0; i < 10; i++) {
      expect((await requireAdmin(req("wrong", "203.0.113.7")))?.status).toBe(401);
    }
    // even the right password is refused for the rest of the window
    expect((await requireAdmin(req("123456789", "203.0.113.7")))?.status).toBe(429);
    // other addresses are unaffected
    expect(await requireAdmin(req("123456789", "198.51.100.2"))).toBeNull();
  });
});
