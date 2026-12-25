import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { requireAdmin } from "@/lib/auth";
import {
  getOrCreateCronSecret,
  getSettings,
  hasDurableStore,
  saveSettings,
} from "@/lib/store";
import { Settings } from "@/lib/types";
import { OKX_HOSTS, PIONEX_HOSTS, allowedBaseUrl as safeBaseUrl } from "@/lib/venues";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function masked(value: string): string {
  if (!value) return "";
  if (value.length <= 6) return "******";
  return value.slice(0, 3) + "****" + value.slice(-3);
}

export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;

  const settings = await getSettings();
  // never send raw secrets back to the browser
  const safe = structuredClone(settings) as Settings;
  safe.telegram.botToken = masked(settings.telegram.botToken);
  safe.pionex.apiKey = masked(settings.pionex.apiKey);
  safe.pionex.apiSecret = masked(settings.pionex.apiSecret);
  safe.okx.apiKey = masked(settings.okx.apiKey);
  safe.okx.apiSecret = masked(settings.okx.apiSecret);
  safe.okx.passphrase = masked(settings.okx.passphrase);
  safe.telegram.webhookSecret = settings.telegram.webhookSecret ? "(set)" : "";
  const origin = req.headers.get("x-forwarded-host")
    ? `https://${req.headers.get("x-forwarded-host")}`
    : new URL(req.url).origin;
  return NextResponse.json({
    settings: safe,
    durableStore: hasDurableStore(),
    monitor: {
      url: `${origin}/api/cron/monitor`,
      secret: process.env.CRON_SECRET ?? (await getOrCreateCronSecret()),
    },
  });
}

export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;

  let body: Partial<Settings>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const current = await getSettings();
  const next = structuredClone(current);

  // merge submitted fields; a masked/empty secret means "keep the stored one"
  if (body.telegram) {
    const t = body.telegram;
    if (typeof t.botToken === "string" && t.botToken && !t.botToken.includes("****"))
      next.telegram.botToken = t.botToken.trim();
    if (Array.isArray(t.allowedChats))
      next.telegram.allowedChats = t.allowedChats.map(String).filter(Boolean);
    if (typeof t.reactToEdits === "boolean")
      next.telegram.reactToEdits = t.reactToEdits;
  }
  if (body.pionex) {
    const p = body.pionex;
    if (typeof p.apiKey === "string" && p.apiKey && !p.apiKey.includes("****"))
      next.pionex.apiKey = p.apiKey.trim();
    if (typeof p.apiSecret === "string" && p.apiSecret && !p.apiSecret.includes("****"))
      next.pionex.apiSecret = p.apiSecret.trim();
    const pb = safeBaseUrl(p.baseUrl, PIONEX_HOSTS);
    if (pb) next.pionex.baseUrl = pb;
    if (typeof p.symbolFormat === "string" && p.symbolFormat.includes("{base}"))
      next.pionex.symbolFormat = p.symbolFormat.trim();
  }
  if (body.exchange === "okx" || body.exchange === "pionex") {
    next.exchange = body.exchange;
  }
  if (body.okx) {
    const o = body.okx;
    const keep = (v: unknown) =>
      typeof v === "string" && v && !v.includes("****");
    if (keep(o.apiKey)) next.okx.apiKey = o.apiKey!.trim();
    if (keep(o.apiSecret)) next.okx.apiSecret = o.apiSecret!.trim();
    if (keep(o.passphrase)) next.okx.passphrase = o.passphrase!.trim();
    const ob = safeBaseUrl(o.baseUrl, OKX_HOSTS);
    if (ob) next.okx.baseUrl = ob;
    if (o.tdMode === "cross" || o.tdMode === "isolated") next.okx.tdMode = o.tdMode;
    if (typeof o.demo === "boolean") next.okx.demo = o.demo;
  }
  if (body.trading) next.trading = { ...next.trading, ...body.trading };
  if (body.filters) next.filters = { ...next.filters, ...body.filters };
  if (Array.isArray(body.groupProfiles)) {
    // keep only well-formed rows; a profile with no group would match nothing
    next.groupProfiles = body.groupProfiles
      .filter((p: any) => p && typeof p.match === "string" && p.match.trim())
      .map((p: any) => ({
        id: String(p.id || `g${Date.now()}${Math.random().toString(36).slice(2, 6)}`),
        match: p.match.trim(),
        label: typeof p.label === "string" ? p.label.trim() : "",
        trading: p.trading && typeof p.trading === "object" ? p.trading : {},
      }));
  }

  if (!next.telegram.webhookSecret) {
    next.telegram.webhookSecret = randomBytes(24).toString("hex");
  }

  await saveSettings(next);
  return NextResponse.json({ ok: true, durableStore: hasDurableStore() });
}
