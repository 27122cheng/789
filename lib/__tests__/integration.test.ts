/**
 * End to end through the real route handlers: the pieces that each have their
 * own tests also have to work TOGETHER - admin auth (with the brute-force
 * brake), the allowed-chats filter, group profiles, parsing, sizing and the
 * exchange client with its URL allowlist.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as ingest } from "../../app/api/ingest/route";
import { GET as monitor } from "../../app/api/cron/monitor/route";
import { GET as state } from "../../app/api/state/route";
import { getPositions, saveSettings, savePositions } from "../store";
import { DEFAULT_SETTINGS, Settings } from "../types";

afterEach(() => vi.unstubAllGlobals());

let ip = 0;
function post(body: any, pw = "123456789") {
  return new NextRequest("https://site/api/ingest", {
    method: "POST",
    headers: {
      "x-admin-password": pw,
      "content-type": "application/json",
      "x-forwarded-for": `192.0.2.${++ip % 250}`,
    },
    body: JSON.stringify(body),
  });
}

const orders: any[] = [];
const hosts = new Set<string>();
function stubOkx() {
  orders.length = 0;
  hosts.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: any) => {
    hosts.add(new URL(url).hostname);
    const body = init?.body ? JSON.parse(init.body) : null;
    let data: any[] = [];
    if (url.includes("/public/instruments")) {
      data = [{ instId: "ONDO-USDT-SWAP", ctVal: "10", lotSz: "1", minSz: "1", tickSz: "0.0001", lever: "50" }];
    } else if (url.includes("/market/ticker")) data = [{ last: "0.3380" }];
    else if (url.includes("/account/set-leverage")) data = [{ lever: body?.lever }];
    else if (url.includes("/account/positions")) data = [];
    else if (url.includes("algo") || url.includes("orders-pending")) data = [];
    else if (url.includes("/trade/order")) {
      orders.push(body);
      data = [{ ordId: `OID-${orders.length}`, sCode: "0" }];
    }
    return { ok: true, status: 200, json: async () => ({ code: "0", data }) };
  }));
}

async function configure() {
  const s = structuredClone(DEFAULT_SETTINGS) as Settings;
  s.exchange = "okx";
  // a tampered base URL in the store must never receive a signed request
  s.okx = { apiKey: "k", apiSecret: "s", passphrase: "p", baseUrl: "https://evil.example.com", tdMode: "cross", demo: false };
  s.trading.liveTrading = true;
  s.trading.risk.cooldownSeconds = 0;
  s.telegram.allowedChats = ["主群"];
  s.groupProfiles = [{ id: "fast", match: "賺錢錢", label: "快進快出", trading: { sizing: { fixedUsdt: 5 }, leverage: { max: 5 } } }];
  await saveSettings(s);
}

const SIGNAL = `⚡ 快進快出訊號 — ONDO ▼ 做空
📍 進場： $0.3381 (市價)
🛑 止損： $0.340354
🎯 止盈一： $0.334719 (1.5R，減倉 60%)
🚀 止盈二： $0.333592 (2R)`;

let mid = 0;
const msg = (chatTitle: string) => ({
  text: SIGNAL, chatId: "-100999", chatTitle, messageId: ++mid, timestamp: Date.now(),
});

beforeEach(async () => {
  await savePositions({});
  await configure();
  stubOkx();
});

describe("ingest -> trade, end to end", () => {
  it("a signal from a profiled group trades on that group's settings", async () => {
    const res = await ingest(post(msg("賺錢錢")));
    expect(res.status).toBe(200);
    expect((await res.json()).outcome).toBe("handled");
    const pos = (await getPositions())["ONDOUSDT"];
    expect(pos.profile).toBe("fast");
    expect(pos.leverage).toBe(5);                       // group cap, not global
    expect(orders[0].ordType).toBe("market");           // the signal said 市價
    expect([...hosts]).toEqual(["www.okx.com"]);        // never the tampered host
  });

  it("a group that is neither listed nor profiled is ignored", async () => {
    const res = await ingest(post(msg("陌生群")));
    expect((await res.json()).skipped).toBe("chat_not_allowed");
    expect(orders).toHaveLength(0);
  });

  it("a wrong password is refused before anything is parsed or traded", async () => {
    const res = await ingest(post(msg("賺錢錢"), "nope"));
    expect(res.status).toBe(401);
    expect(orders).toHaveLength(0);
  });

  it("the monitor and dashboard read the same state the trade wrote", async () => {
    await ingest(post(msg("賺錢錢")));
    const m = await monitor(new NextRequest("https://site/api/cron/monitor?listener=1&authorized=1", {
      headers: { "x-admin-password": "123456789", "x-forwarded-for": "192.0.2.251" },
    }));
    expect(m.status).toBe(200);
    const st = await (await state(new NextRequest("https://site/api/state", {
      headers: { "x-admin-password": "123456789", "x-forwarded-for": "192.0.2.252" },
    }))).json();
    expect(st.positions.ONDOUSDT.profileLabel).toBe("快進快出");
    expect(st.monitorRun.listener.authorized).toBe(true);
    expect(st.security.defaultPassword).toBe(true);     // the warning is live
  });
});
