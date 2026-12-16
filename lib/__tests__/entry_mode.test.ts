/**
 * Scalp signals say how to enter: 「(市價)」 for now, 「(回踩)」 for a pullback
 * that waits at the entry price. That beats the configured default - a
 * pullback entered at market is a chase, a market call left resting at its
 * price may never fill.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseSignal } from "../parser";
import { handleIncomingMessage } from "../executor";
import { getPositions, savePositions } from "../store";
import { DEFAULT_SETTINGS, Settings } from "../types";

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => savePositions({}));

let n = 0;
const meta = () => ({ chatId: "-1", messageId: ++n, timestamp: Date.now() });
const scalp = (how: string) => `⚡ 快進快出訊號 — ONDO ▼ 做空
📍 進場： $0.3381 (${how})
🛑 止損： $0.340354 (0.6×ATR)
🎯 止盈一： $0.334719 (1.5R，減倉 60%)
🚀 止盈二： $0.333592 (2R)
🔁 若失守可等回踩再進`;

describe("entry mode from the signal", () => {
  it("reads 市價 and 回踩 from the entry line only", () => {
    expect(parseSignal(scalp("市價"), meta(), {})!.entryMode).toBe("market");
    expect(parseSignal(scalp("回踩掛單"), meta(), {})!.entryMode).toBe("limit");
    // the 回踩 in the last line is commentary, not the entry instruction
    expect(parseSignal(scalp("市價"), meta(), {})!.entryMode).not.toBe("limit");
    expect(parseSignal("ETHUSDT LONG Entry: 3000 SL: 2900 TP1: 3100", meta(), {})!.entryMode).toBeNull();
  });

  function cfg(entryType: "market" | "limit"): Settings {
    const s = structuredClone(DEFAULT_SETTINGS) as Settings;
    s.exchange = "okx";
    s.okx = { apiKey: "k", apiSecret: "s", passphrase: "p", baseUrl: "https://www.okx.com", tdMode: "cross", demo: false };
    s.trading.liveTrading = true;
    s.trading.risk.cooldownSeconds = 0;
    s.trading.orders.entryType = entryType;
    s.trading.orders.maxEntryDeviationPercent = 0.5;
    return s;
  }
  function stub(orders: any[], price: string) {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: any) => {
      const body = init?.body ? JSON.parse(init.body) : null;
      let data: any[] = [];
      if (url.includes("/public/instruments")) {
        data = [{ instId: "ONDO-USDT-SWAP", ctVal: "10", lotSz: "1", minSz: "1", tickSz: "0.0001", lever: "50" }];
      } else if (url.includes("/market/ticker")) data = [{ last: price }];
      else if (url.includes("/account/set-leverage")) data = [{ lever: "20" }];
      else if (url.includes("/account/positions")) data = [];
      else if (url.includes("algo") || url.includes("orders-pending")) data = [];
      else if (url.includes("/trade/order")) {
        orders.push(body);
        data = [{ ordId: `OID-${orders.length}`, sCode: "0" }];
      }
      return { ok: true, status: 200, json: async () => ({ code: "0", data }) };
    }));
  }

  it("a pullback rests a limit at the entry even when the default is market", async () => {
    // short, price 1% BELOW the pullback level: at market the drift guard
    // would refuse it; as a limit it simply waits for the bounce
    const orders: any[] = [];
    stub(orders, "0.3347");
    await handleIncomingMessage(scalp("回踩"), meta(), cfg("market"));
    expect(orders).toHaveLength(1);
    expect(orders[0].ordType).toBe("limit");
    expect(Number(orders[0].px)).toBeCloseTo(0.3381, 6);
    expect((await getPositions())["ONDOUSDT"].pendingEntry!.mode).toBe("limit_order");
  });

  it("a market call fills now even when the default is limit", async () => {
    const orders: any[] = [];
    stub(orders, "0.3379");
    await handleIncomingMessage(scalp("市價"), meta(), cfg("limit"));
    expect(orders[0].ordType).toBe("market");
  });
});
