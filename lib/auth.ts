import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { getAdminPasswordHash } from "./store";

/**
 * Admin auth for management endpoints (settings, state, setup-webhook).
 *
 * Two sources, env wins:
 *   1. ADMIN_PASSWORD environment variable (optional)
 *   2. a password created on first visit via /api/auth, stored (hashed) in KV
 *
 * When neither exists the endpoints return 428 so the UI can show the
 * "create your admin password" flow instead of a login prompt.
 */

export function hashPassword(pw: string): string {
  return createHash("sha256").update("tpx-admin:" + pw).digest("hex");
}

/** Used when neither ADMIN_PASSWORD env nor a KV-stored password exists.
 *  Change it by setting the ADMIN_PASSWORD environment variable in Vercel. */
export const DEFAULT_ADMIN_PASSWORD = "123456789";

export type AuthMode = "env" | "kv" | "default";

export async function adminAuthMode(): Promise<AuthMode> {
  if (process.env.ADMIN_PASSWORD) return "env";
  try {
    if (await getAdminPasswordHash()) return "kv";
  } catch {
    // the store is unreachable; requireAdmin reports that properly, and this
    // only decides which login prompt to draw
  }
  return "default";
}

/** Message for a store that cannot be read. The password lives there, so this
 *  is not a 401 - the credentials were never checked at all, and calling it
 *  "wrong password" sends the user off resetting a password that is fine. */
function storeDown(err: unknown): NextResponse {
  const msg = (err as Error).message;
  const quota = /max requests limit/i.test(msg);
  return NextResponse.json(
    {
      error: quota
        ? `Upstash 免費額度已用盡（每月 50 萬次指令），資料庫拒絕所有讀寫：${msg}。` +
          `最快的解法：到 upstash.com 建一個新的免費 Redis 資料庫，把它的 REST URL 和 TOKEN ` +
          `填進 Vercel 環境變數 UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN 後重新部署；` +
          `或在 Upstash 對現有資料庫啟用 pay-as-you-go。額度也會在帳單週期重置。`
        : `資料庫（Upstash KV）連線失敗，無法驗證密碼：${msg}。` +
          `若資料庫已停用或額度用盡，可先在 Vercel 設定 ADMIN_PASSWORD 環境變數登入 —— ` +
          `環境變數不需要讀取資料庫。`,
      storeDown: true,
    },
    { status: 503 }
  );
}

/** Constant-time string compare: a plain === leaks, through timing, how many
 *  leading characters of a guess were right. */
function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// Brute-force brake: too many wrong passwords from one address in a window
// locks that address out for the rest of it. Per serverless instance, so it
// slows an attacker rather than stopping one outright - which is the point
// of a password that is not the default.
const FAIL_WINDOW_MS = 10 * 60_000;
const FAIL_LIMIT = 10;
const failures = new Map<string, { n: number; since: number }>();

function clientAddr(req: NextRequest): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}

function lockedOut(addr: string): boolean {
  const f = failures.get(addr);
  if (!f) return false;
  if (Date.now() - f.since > FAIL_WINDOW_MS) {
    failures.delete(addr);
    return false;
  }
  return f.n >= FAIL_LIMIT;
}

function noteFailure(addr: string): NextResponse {
  const f = failures.get(addr);
  if (!f || Date.now() - f.since > FAIL_WINDOW_MS) failures.set(addr, { n: 1, since: Date.now() });
  else f.n += 1;
  return NextResponse.json({ error: "密碼錯誤" }, { status: 401 });
}

export async function requireAdmin(req: NextRequest): Promise<NextResponse | null> {
  const addr = clientAddr(req);
  if (lockedOut(addr)) {
    return NextResponse.json(
      { error: "密碼錯誤次數過多，請 10 分鐘後再試" },
      { status: 429 }
    );
  }
  const verdict = await checkAdmin(req);
  if (verdict && verdict.status === 401) return noteFailure(addr);
  if (!verdict) failures.delete(addr);
  return verdict;
}

async function checkAdmin(req: NextRequest): Promise<NextResponse | null> {
  const got = req.headers.get("x-admin-password") ?? "";
  // Checked first and without touching the store, so this stays a way in even
  // when the database is down.
  const envPw = process.env.ADMIN_PASSWORD;
  if (envPw) {
    if (same(got, envPw)) return null;
    return NextResponse.json({ error: "密碼錯誤" }, { status: 401 });
  }
  let storedHash: string | null;
  try {
    storedHash = await getAdminPasswordHash();
  } catch (err) {
    return storeDown(err);
  }
  if (storedHash) {
    if (got && same(hashPassword(got), storedHash)) return null;
    return NextResponse.json({ error: "密碼錯誤" }, { status: 401 });
  }
  if (same(got, DEFAULT_ADMIN_PASSWORD)) return null;
  return NextResponse.json({ error: "密碼錯誤" }, { status: 401 });
}
