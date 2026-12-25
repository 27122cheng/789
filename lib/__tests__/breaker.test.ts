/**
 * The circuit breaker: once today's realised loss, or today's losing streak,
 * reaches its limit, no new trades open until tomorrow (Taipei time). Open
 * trades keep being managed; management signals still pass.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { handleIncomingMessage } from "../executor";
import { appendTrade, clearTrades, getOrders, getPositions, savePositions } from "../store";
import { DEFAULT_SETTINGS, Settings, TradeRecord } from "../types";

let n = 0;
const meta = () => ({ chatId: "-1", messageId: ++n, timestamp: Date.now() });

function cfg(maxLoss: number, maxStreak: number): Settings {
  const s = structuredClone(DEFAULT_SETTINGS) as Settings;
  s.trading.liveTrading = false; // simulated; the breaker counts simulated trades then
  s.trading.risk.cooldownSeconds = 0;
  s.trading.risk.maxOpenPositions = 20;
  s.trading.risk.maxDailyLossUsdt = maxLoss;
  s.trading.risk.maxConsecutiveLosses = maxStreak;
  s.trading.orders.maxEntryDeviationPercent = 0;
  return s;
}

function trade(pnl: number, hoursAgo = 0, dryRun = true): TradeRecord {
  const t = Date.now() - hoursAgo * 3_600_000;
  return {
    symbol: "XUSDT", side: "long", leverage: 10, entryPrice: 1, exitPrice: 1, qty: 1,
    sizeUsdt: 10, pnlUsdt: pnl, pnlPercent: 0, rMultiple: null, addCount: 0,
    openedAt: t, closedAt: t, reason: "sl_hit", dryRun,
  };
}

beforeEach(async () => {
  await savePositions({});
  await clearTrades();
});

const SIGNAL = (sym: string) => `${sym} LONG Entry: 100 SL: 90 TP1: 130`;

describe("circuit breaker", () => {
  it("stops new trades once today's loss reaches the limit", async () => {
    await appendTrade(trade(-6));
    await appendTrade(trade(-5));
    await handleIncomingMessage(SIGNAL("AAAUSDT"), meta(), cfg(10, 0));
    expect((await getPositions())["AAAUSDT"]).toBeUndefined();
    const rec = (await getOrders()).find((o) => o.symbol === "AAAUSDT");
    expect(rec?.message).toMatch(/每日虧損上限 10 USDT/);
  });

  it("stops after N losses in a row, counting only the latest run", async () => {
    // oldest first: a win, then three losses
    await appendTrade(trade(+4));
    await appendTrade(trade(-1));
    await appendTrade(trade(-1));
    await appendTrade(trade(-1));
    await handleIncomingMessage(SIGNAL("BBBUSDT"), meta(), cfg(0, 3));
    expect((await getPositions())["BBBUSDT"]).toBeUndefined();
    // with a limit of 4 the same history still trades
    await handleIncomingMessage(SIGNAL("CCCUSDT"), meta(), cfg(0, 4));
    expect((await getPositions())["CCCUSDT"]).toBeDefined();
  });

  it("ignores yesterday's losses and the other mode's trades", async () => {
    await appendTrade(trade(-50, 30));          // 30h ago: yesterday
    await appendTrade(trade(-50, 0, false));    // a real trade; we run simulated
    await handleIncomingMessage(SIGNAL("DDDUSDT"), meta(), cfg(10, 1));
    expect((await getPositions())["DDDUSDT"]).toBeDefined();
  });

  it("is off at 0 / 0", async () => {
    await appendTrade(trade(-100));
    await handleIncomingMessage(SIGNAL("EEEUSDT"), meta(), cfg(0, 0));
    expect((await getPositions())["EEEUSDT"]).toBeDefined();
  });
});
