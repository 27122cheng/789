/**
 * Per-group trading settings: each source group can carry its own stake,
 * leverage and entry rules; blanks fall back to the global settings, and a
 * trade keeps the rules of the group it was opened under.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyProfile, findProfile } from "../profiles";
import { handleIncomingMessage, monitorTick } from "../executor";
import { getOrders, getPositions, savePositions } from "../store";
import { DEFAULT_SETTINGS, Settings } from "../types";

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => savePositions({}));

function base(): Settings {
  const s = structuredClone(DEFAULT_SETTINGS) as Settings;
  s.telegram.allowedChats = ["主群"];
  s.trading.sizing = { mode: "fixed_usdt", fixedUsdt: 10, percentBalance: 5, basis: "margin" };
  s.trading.leverage = { default: 10, max: 20, whenUnspecified: "max" };
  s.trading.risk.cooldownSeconds = 0;
  s.trading.risk.maxOpenPositions = 20;
  s.trading.orders.entryType = "market";
  s.trading.orders.maxEntryDeviationPercent = 0;
  s.groupProfiles = [
    {
      id: "scalp",
      match: "賺錢錢",
      label: "快進快出",
      trading: { sizing: { fixedUsdt: 5 }, leverage: { max: 5 } },
    },
  ];
  return s;
}

describe("profile matching and merging", () => {
  it("finds a group by title, and nothing for others", () => {
    const s = base();
    expect(findProfile(s, { id: "-100", title: "賺錢錢" })?.id).toBe("scalp");
    expect(findProfile(s, { id: "-200", title: "別的群" })).toBeNull();
  });

  it("overrides only what the profile sets", () => {
    const eff = applyProfile(base(), "scalp");
    expect(eff.trading.sizing.fixedUsdt).toBe(5);
    expect(eff.trading.leverage.max).toBe(5);
    // untouched fields keep the global value
    expect(eff.trading.leverage.default).toBe(10);
    expect(eff.trading.sizing.basis).toBe("margin");
    expect(eff.trading.orders.entryType).toBe("market");
  });

  it("treats blanks as unset, never as zero", () => {
    const s = base();
    s.groupProfiles[0].trading = { sizing: { fixedUsdt: "" as any }, leverage: { max: NaN } };
    const eff = applyProfile(s, "scalp");
    expect(eff.trading.sizing.fixedUsdt).toBe(10);
    expect(eff.trading.leverage.max).toBe(20);
  });

  it("an unknown profile id falls back to the global settings", () => {
    const s = base();
    expect(applyProfile(s, "deleted-profile")).toBe(s);
  });
});

describe("trading with a group profile", () => {
  function stub(orders: any[]) {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: any) => {
      const body = init?.body ? JSON.parse(init.body) : null;
      let data: any[] = [];
      if (url.includes("/public/instruments")) {
        data = [{ instId: "ARB-USDT-SWAP", ctVal: "1", lotSz: "1", minSz: "1", tickSz: "0.0001", lever: "50" }];
      } else if (url.includes("/market/ticker")) data = [{ last: "0.5" }];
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

  function live(): Settings {
    const s = base();
    s.exchange = "okx";
    s.okx = {
      apiKey: "k", apiSecret: "s", passphrase: "p",
      baseUrl: "https://www.okx.com", tdMode: "cross", demo: false,
    };
    s.trading.liveTrading = true;
    return s;
  }

  const SIGNAL = "ARBUSDT LONG Entry: 0.5 SL: 0.49 TP1: 0.52";
  let n = 0;
  const meta = (title: string) => ({
    chatId: `-100${title.length}`, chatTitle: title, messageId: ++n, timestamp: Date.now(),
  });

  it("sizes a trade from the group's own stake and leverage", async () => {
    const orders: any[] = [];
    stub(orders);
    await handleIncomingMessage(SIGNAL, meta("賺錢錢"), live());
    const pos = (await getPositions())["ARBUSDT"];
    // 5 USDT x 5x = 25 notional (global would be 10 x 20 = 200)
    expect(pos.leverage).toBe(5);
    expect(pos.sizeUsdt).toBeCloseTo(25, 6);
    expect(pos.profile).toBe("scalp");
    expect(orders[0].sz).toBe("50"); // 25 / 0.5
  });

  it("uses the global settings for a group without a profile", async () => {
    const orders: any[] = [];
    stub(orders);
    await handleIncomingMessage(SIGNAL, meta("主群"), live());
    const pos = (await getPositions())["ARBUSDT"];
    expect(pos.leverage).toBe(20);
    expect(pos.sizeUsdt).toBeCloseTo(200, 6);
    expect(pos.profile).toBeUndefined();
  });

  it("manages the trade with the group's rules in the monitor", async () => {
    // the group gives up on unfilled entries after 1h; globally it is 6h
    const s = live();
    s.groupProfiles[0].trading.orders = { entryTimeoutHours: 1 };
    const orders: any[] = [];
    stub(orders);
    await savePositions({
      ARBUSDT: {
        symbol: "ARBUSDT", side: "long", entryPrice: 0.45, qty: 0, originalQty: 0,
        sizeUsdt: 25, leverage: 5, stopLoss: 0.44, takeProfits: [0.5],
        tpCountOriginal: 1, tpHit: [], addCount: 0, pendingAdds: [],
        openedAt: Date.now() - 2 * 3_600_000, // 2h old
        dryRun: false, initialRisk: 0.01, rTargets: [], orderIds: [],
        pendingEntry: { target: 0.45, dir: "down", mode: "watch", orderId: null, qty: 55 },
        profile: "scalp",
      } as any,
    });
    await monitorTick(s);
    expect((await getPositions())["ARBUSDT"]).toBeUndefined();
    const rec = (await getOrders()).find((o) => o.symbol === "ARBUSDT" && o.action === "cancel");
    expect(rec?.message).toMatch(/1 小時未成交/);
  });
});

describe("stop-entry fill price per group", () => {
  it("a group can choose market fills while the global default stays at entry", () => {
    const s = base();
    s.groupProfiles[0].trading = { orders: { triggerOrderPrice: "market" } };
    expect(s.trading.orders.triggerOrderPrice).toBe("entry");
    expect(applyProfile(s, "scalp").trading.orders.triggerOrderPrice).toBe("market");
  });
});
