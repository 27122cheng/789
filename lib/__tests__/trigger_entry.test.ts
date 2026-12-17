/**
 * Stop entries: 「突破觸發・停損買進，價格穿過才成交」. The entry sits on the far
 * side of the market (below it for a short), so it may only fill once price
 * CROSSES it. A resting limit there is the opposite instruction - a sell limit
 * below the market fills immediately at the current price.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseSignal } from "../parser";
import { dropPosition, handleIncomingMessage, monitorTick } from "../executor";
import { getOrders, getPositions, savePositions } from "../store";
import { DEFAULT_SETTINGS, Settings } from "../types";

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => savePositions({}));

const SIGNAL = `🚨 加密掃描 Pro — 短線單信號
▼ 做空（Short）：BLUR/USDT
📍 進場： $0.00322759 (突破觸發・停損買進，價格穿過才成交｜高勝率模式)
🛑 止損： $0.00325716 (+0.92%)
🎯 止盈一： $0.00319802 (-0.92% | R:R 1.0:1)
🚀 止盈二： $0.0031093 (-3.66% | R:R 4.0:1)`;

let n = 0;
const meta = () => ({ chatId: "-1", messageId: ++n, timestamp: Date.now() });

function cfg(entryType: "market" | "limit" = "limit"): Settings {
  const s = structuredClone(DEFAULT_SETTINGS) as Settings;
  s.exchange = "okx";
  s.okx = { apiKey: "k", apiSecret: "s", passphrase: "p", baseUrl: "https://www.okx.com", tdMode: "cross", demo: false };
  s.trading.liveTrading = true;
  s.trading.risk.cooldownSeconds = 0;
  s.trading.orders.entryType = entryType;
  s.trading.orders.maxEntryDeviationPercent = 0;
  return s;
}

interface Calls { orders: any[]; algos: any[]; cancels: any[]; }

function stub(price: () => string, opts: { held?: () => any[]; triggerState?: () => string } = {}): Calls {
  const c: Calls = { orders: [], algos: [], cancels: [] };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: any) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    let data: any[] = [];
    if (url.includes("/public/instruments")) {
      data = [{ instId: "BLUR-USDT-SWAP", ctVal: "10", lotSz: "1", minSz: "1", tickSz: "0.00000001", lever: "20" }];
    } else if (url.includes("/market/ticker")) data = [{ last: price() }];
    else if (url.includes("/account/set-leverage")) data = [{ lever: "20" }];
    else if (url.includes("/account/positions")) data = opts.held?.() ?? [];
    else if (url.includes("cancel-algos")) { c.cancels.push(body); data = [{ sCode: "0" }]; }
    else if (url.includes("/trade/order-algo") && init?.method === "POST") {
      c.algos.push(body); data = [{ algoId: `ALGO-${c.algos.length}`, sCode: "0" }];
    } else if (url.includes("/trade/order-algo")) {
      data = [{ state: opts.triggerState?.() ?? "live" }];
    } else if (url.includes("algo") || url.includes("orders-pending")) data = [];
    else if (url.includes("/trade/order")) {
      c.orders.push(body); data = [{ ordId: `OID-${c.orders.length}`, sCode: "0" }];
    }
    return { ok: true, status: 200, json: async () => ({ code: "0", data }) };
  }));
  return c;
}

describe("stop-entry signals", () => {
  it("are recognised by the parser", () => {
    const s = parseSignal(SIGNAL, meta(), {})!;
    expect(s.action).toBe("open");
    expect(s.entryTrigger).toBe(true);
    expect(parseSignal("ETHUSDT LONG Entry: 3000 SL: 2900 TP1: 3100", meta(), {})!.entryTrigger).toBe(false);
  });

  it("go out as a conditional order, never as a limit that would fill at once", async () => {
    // short, price ABOVE the entry: a sell limit at 0.00322759 would fill now
    const c = stub(() => "0.00324");
    await handleIncomingMessage(SIGNAL, meta(), cfg("limit"));
    expect(c.orders).toHaveLength(0);              // no regular order at all
    expect(c.algos).toHaveLength(1);
    const a = c.algos[0];
    expect(a.ordType).toBe("trigger");
    expect(a.side).toBe("sell");
    expect(a.triggerPx).toBe("0.00322759");        // exactly the signal's entry
    expect(a.orderPx).toBe("0.00322759");          // and fills AT it once crossed
    expect(a.attachAlgoOrds[0].slTriggerPx).toBe("0.00325716");
    const pos = (await getPositions())["BLURUSDT"];
    expect(pos.pendingEntry).toMatchObject({ mode: "trigger_order", orderId: "ALGO-1", dir: "down" });
    expect(pos.entryTrigger).toBe(true);
  });

  it("already crossed: rest at the entry price, exactly as a fired trigger would", async () => {
    const c = stub(() => "0.00322");               // below the short's trigger
    await handleIncomingMessage(SIGNAL, meta(), cfg("market"));
    expect(c.algos.filter((a) => a.ordType === "trigger")).toHaveLength(0);
    expect(c.orders[0].ordType).toBe("limit");
    expect(Number(c.orders[0].px)).toBeCloseTo(0.00322759, 10);
  });

  it("already crossed with market fills: enters at market", async () => {
    const c = stub(() => "0.00322");
    const s = cfg("limit");
    s.trading.orders.triggerOrderPrice = "market";
    await handleIncomingMessage(SIGNAL, meta(), s);
    expect(c.orders[0].ordType).toBe("market");
  });

  it("lay the full target plan once the trigger fills", async () => {
    let held: any[] = [];
    const c = stub(() => "0.00324", { held: () => held });
    const s = cfg();
    await handleIncomingMessage(SIGNAL, meta(), s);
    // price falls through, the exchange fills the trigger
    held = [{ instId: "BLUR-USDT-SWAP", pos: "-6000", avgPx: "0.00322700", posSide: "net" }];
    c.algos.length = 0;
    await monitorTick(s);
    const pos = (await getPositions())["BLURUSDT"];
    expect(pos.pendingEntry).toBeNull();
    expect(pos.qty).toBe(60000);
    // the target orders that could not ride on the trigger are placed now
    expect(c.algos.some((a) => a.tpTriggerPx)).toBe(true);
  });

  it("drop the trade when the trigger fired but its order was refused", async () => {
    stub(() => "0.00324", { triggerState: () => "order_failed" });
    const s = cfg();
    await handleIncomingMessage(SIGNAL, meta(), s);
    await monitorTick(s);
    expect((await getPositions())["BLURUSDT"]).toBeUndefined();
    const rec = (await getOrders()).find((o) => o.symbol === "BLURUSDT" && o.action === "cancel");
    expect(rec?.message).toMatch(/條件單已觸發，但市價單被交易所拒絕/);
  });

  it("are withdrawn on the dashboard delete", async () => {
    const c = stub(() => "0.00324");
    const s = cfg();
    await handleIncomingMessage(SIGNAL, meta(), s);
    const res = await dropPosition("BLURUSDT", s);
    expect(res.cancelledEntry).toBe(true);
    expect(c.cancels[0]).toEqual([{ algoId: "ALGO-1", instId: "BLUR-USDT-SWAP" }]);
  });
});

describe("trigger order price setting", () => {
  it("sends a market order on trigger when set to market", async () => {
    const c = stub(() => "0.00324");
    const s = cfg();
    s.trading.orders.triggerOrderPrice = "market";
    await handleIncomingMessage(SIGNAL, meta(), s);
    expect(c.algos[0].triggerPx).toBe("0.00322759");
    expect(c.algos[0].orderPx).toBe("-1");
  });

  it("withdraws the triggered limit too when the entry is cancelled", async () => {
    // once triggered, the entry-price limit rests in the ordinary book
    const c = stub(() => "0.00324");
    const s = cfg();
    await handleIncomingMessage(SIGNAL, meta(), s);
    await dropPosition("BLURUSDT", s);
    expect(c.cancels).toHaveLength(1);
  });
});

describe("withdrawing a trigger that already fired", () => {
  it("still cancels the entry-price limit it left behind", async () => {
    // OKX refuses to cancel a fired trigger; the limit it sent is what must go
    const cancelled: string[] = [];
    let resting = false; // the triggered limit appears only after the trigger fired
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: any) => {
      const body = init?.body ? JSON.parse(init.body) : null;
      let data: any[] = [];
      if (url.includes("/public/instruments")) {
        data = [{ instId: "BLUR-USDT-SWAP", ctVal: "10", lotSz: "1", minSz: "1", tickSz: "0.00000001", lever: "20" }];
      } else if (url.includes("/market/ticker")) data = [{ last: "0.00324" }];
      else if (url.includes("/account/set-leverage")) data = [{ lever: "20" }];
      else if (url.includes("cancel-algos")) {
        return { ok: true, status: 200, json: async () => ({ code: "1", msg: "", data: [{ sCode: "51000", sMsg: "order already triggered" }] }) };
      } else if (url.includes("/trade/order-algo") && init?.method === "POST") {
        data = [{ algoId: "ALGO-1", sCode: "0" }];
      } else if (url.includes("/trade/order-algo")) data = [{ state: "effective" }];
      else if (url.includes("orders-pending")) data = resting ? [{ instId: "BLUR-USDT-SWAP", ordId: "LIM-9" }] : [];
      else if (url.includes("cancel-order")) { cancelled.push(body.ordId); data = [{ sCode: "0" }]; }
      else if (url.includes("algo") || url.includes("/account/positions")) data = [];
      return { ok: true, status: 200, json: async () => ({ code: "0", data }) };
    }));
    const s = cfg();
    await handleIncomingMessage(SIGNAL, meta(), s);
    resting = true;
    const res = await dropPosition("BLURUSDT", s);
    expect(res.warning).toBeNull();
    expect(cancelled).toEqual(["LIM-9"]);
  });
});

describe("a partially filled entry", () => {
  it("withdraws the rest and protects only what was filled", async () => {
    let held: any[] = [];
    const cancelledOrders: string[] = [];
    const algos: any[] = [];
    let resting = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: any) => {
      const body = init?.body ? JSON.parse(init.body) : null;
      let data: any[] = [];
      if (url.includes("/public/instruments")) {
        data = [{ instId: "BLUR-USDT-SWAP", ctVal: "10", lotSz: "1", minSz: "1", tickSz: "0.00000001", lever: "20" }];
      } else if (url.includes("/market/ticker")) data = [{ last: "0.00324" }];
      else if (url.includes("/account/set-leverage")) data = [{ lever: "20" }];
      else if (url.includes("/account/positions")) data = held;
      else if (url.includes("cancel-algos")) data = [{ sCode: "0" }];
      else if (url.includes("/trade/order-algo") && init?.method === "POST") {
        algos.push(body); data = [{ algoId: `ALGO-${algos.length}`, sCode: "0" }];
      } else if (url.includes("/trade/order-algo")) data = [{ state: "effective" }];
      else if (url.includes("orders-pending")) data = resting ? [{ instId: "BLUR-USDT-SWAP", ordId: "LIM-9" }] : [];
      else if (url.includes("cancel-order")) { cancelledOrders.push(body.ordId); data = [{ sCode: "0" }]; }
      else if (url.includes("algo")) data = [];
      return { ok: true, status: 200, json: async () => ({ code: "0", data }) };
    }));
    const s = cfg();
    await handleIncomingMessage(SIGNAL, meta(), s);
    const planned = (await getPositions())["BLURUSDT"].pendingEntry!.qty;
    resting = true;
    // a third of it filled
    held = [{ instId: "BLUR-USDT-SWAP", pos: String(-Math.round(planned / 30)), avgPx: "0.00322759", posSide: "net" }];
    algos.length = 0;
    await monitorTick(s);
    const pos = (await getPositions())["BLURUSDT"];
    expect(pos.qty).toBeLessThan(planned);
    expect(cancelledOrders).toContain("LIM-9");
    // stops re-laid at the size actually held
    expect(algos.some((a) => a.slTriggerPx)).toBe(true);
  });
});
