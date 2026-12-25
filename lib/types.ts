export type SignalAction =
  | "open"       // 建單 / 開倉
  | "add"        // 加倉確認｜請掛單 -> rest the tranche order
  | "add_plan"   // 加倉訊號 -> announced only; the breakout is NOT confirmed yet
  | "add_cancel" // 加倉掛單失效 -> pull the resting tranche order, keep the position
  | "close"      // 平倉
  | "cancel"     // 取消掛單
  | "update_sl"  // 移動/修改止損
  | "update_tp"; // 修改止盈

export interface ParsedSignal {
  action: SignalAction;
  symbol: string;               // normalized, e.g. "BTCUSDT"
  side: "long" | "short" | null;
  leverage: number | null;
  entryPrice: number | null;
  entryPriceHigh: number | null;
  /** the entry is a STOP entry: fill only once price crosses the entry level
   *  (「突破觸發・停損買進，價格穿過才成交」), never by resting at it */
  entryTrigger?: boolean;
  /** how the SIGNAL says to enter, when it says: "market" for 「(市價)」,
   *  "limit" for a pullback 「(回踩)」 that waits at the entry price. Overrides
   *  the configured entry type for this one trade; null = not stated. */
  entryMode?: "market" | "limit" | null;
  takeProfits: number[];
  // What share of the position each target closes, when the provider spells it
  // out (「止盈一：$X (1.5R，減倉 60%)」). null where it does not, and empty when
  // no target carries one - the configured R levels then decide the split.
  takeProfitPercents: (number | null)[];
  stopLoss: number | null;
  // 「成交後止損改至 X」on an add: applies only when that tranche FILLS, never
  // before - arming it early could close the position at a level that was not
  // meant to be live yet.
  stopLossAfterFill: number | null;
  stopLossBreakeven: boolean;   // "移至保本/成本" style update_sl
  sizeUsdt: number | null;
  addLevels: number[];          // 加倉計劃 price levels from long-term signals
  upgrade: boolean;             // 長線單升級信號: update existing position instead of rejecting
  rawText: string;
  chatId: string;
  messageId: number;
  editedFromId?: number;
  timestamp: number;            // unix ms
  warnings: string[];
  /** id of the group profile whose trading settings apply, when the message
   *  came from a group that has one */
  profile?: string;
}

/** One 加倉計劃 level with its pullback state machine:
 *  price beyond the level for >= armSeconds arms it (virtual limit order);
 *  the add then fills when price pulls back (回踩) to the level. */
export interface PendingAdd {
  level: number;
  armedAt: number | null;  // when price was first seen beyond the level
  armed: boolean;          // stayed beyond long enough -> waiting for pullback
  // A 加倉確認 signal has already confirmed the breakout and asks for a limit
  // order at `level`, so instead of arming a virtual order we rest a REAL one
  // on the exchange and fill the add when it leaves the order book.
  orderId?: string | null;
  qty?: number;            // base quantity submitted with that order
  sizeUsdt?: number;       // notional it represents
  stopLoss?: number | null; // the stop this order was placed with
  // the stop the whole position moves to once this tranche fills
  stopLossAfterFill?: number | null;
  // true when that stop/target rode along on the order itself, so the tranche
  // is already protected and must not be flattened into the main position's
  // levels when it fills
  attached?: boolean;
}

export interface Position {
  symbol: string;
  side: "long" | "short";
  leverage: number;
  entryPrice: number;          // average entry
  qty: number;                 // base asset quantity
  originalQty: number;
  sizeUsdt: number;
  stopLoss: number | null;
  takeProfits: number[];       // remaining TP targets
  /** The share each remaining target closes, when the provider stated it
   *  (「止盈一…減倉 60%」). Kept alongside takeProfits so re-placing the exchange
   *  orders later still splits the position the way the signal asked. */
  tpPercents?: (number | null)[];
  tpCountOriginal: number;
  pendingAdds: PendingAdd[];   // 加倉計劃 levels not yet filled
  entryOrderType: "market" | "limit";
  beMoved: boolean;            // SL already moved to breakeven after TP1
  initialRisk: number | null;  // |entry - stopLoss| at open, for R-multiples
  // realised PnL accumulated across partial closes, so the finished trade can be
  // recorded with its true total rather than only the last exit
  realizedPnl: number;
  closedQty: number;
  rTargets: { r: number; closePercent: number; done: boolean }[];
  // While set, the position hasn't been filled yet. Two ways of waiting:
  //   "limit_order" - a REAL limit order rests on Pionex at `target` (orderId
  //     set); it fills at exactly that price, even between monitor polls.
  //   "watch" - no exchange order (dry-run, or Pionex rejected the limit);
  //     the monitor market-enters when price touches `target` (到價進場).
  pendingEntry: {
    target: number;
    dir: "up" | "down";
    //   "limit_order" - a real resting order sits on the exchange
    //   "watch"       - no exchange order; the monitor enters at market on touch
    //   "scheduled"   - nothing placed yet, waiting for `placeAt`
    //   "trigger_order" - a conditional entry rests on the exchange (orderId =
    //                     algo id) and market-fills when price crosses `target`
    mode: "limit_order" | "watch" | "scheduled" | "trigger_order";
    orderId: string | null;
    qty: number;              // size submitted / to submit
    /** For "scheduled": when the order may be placed, measured from the
     *  SIGNAL's own timestamp rather than from when we happened to see it. */
    placeAt?: number | null;
  } | null;
  orderIds: string[];          // pending entry order ids (limit entries)
  openedAt: number;
  addCount: number;
  dryRun: boolean;
  /** the group profile this trade was opened under; the monitor manages it
   *  with that profile's settings for its whole life */
  profile?: string;
  /** opened from a stop-entry signal: the entry must be a conditional order */
  entryTrigger?: boolean;
}

export interface OrderRecord {
  at: number;
  action:
    | SignalAction
    | "tp_hit"
    | "sl_hit"
    | "trailing_move"
    | "upgrade"
    | "stops_synced";   // protective TP/SL (re)placed on the exchange
  symbol: string;
  side: string | null;
  sizeUsdt: number;
  qty: number;
  price: number | null;
  leverage: number;
  dryRun: boolean;
  success: boolean;
  message: string;
  orderIds: string[];
}

/** One finished trade, written when a position fully closes. Realised PnL is
 *  accumulated across every partial close, so a trade that scaled out at several
 *  R levels lands as a single row with the total. */
export interface TradeRecord {
  symbol: string;
  side: "long" | "short";
  leverage: number;
  entryPrice: number;          // average entry, including any adds
  exitPrice: number;           // price of the final close
  qty: number;                 // total size traded
  sizeUsdt: number;
  pnlUsdt: number;             // realised, summed over all partial closes
  pnlPercent: number;          // against the margin committed
  rMultiple: number | null;    // pnl expressed in initial-risk units
  addCount: number;
  openedAt: number;
  closedAt: number;
  reason: string;              // sl_hit | tp_hit | close | exchange | ...
  dryRun: boolean;
}

export interface SignalRecord {
  at: number;
  chatId: string;
  messageId: number;
  action: SignalAction | "ignored" | "filtered";
  symbol: string | null;
  side: string | null;
  summary: string;
  rawText: string;
}

/** Raw diagnostic record of a single update hitting the webhook, logged
 *  regardless of whether it was accepted, so the dashboard can explain why
 *  nothing is being detected. */
export interface WebhookEvent {
  at: number;
  updateType: string;         // "message" | "channel_post" | "edited_message" | ...
  chatId: string | null;
  chatTitle: string | null;
  chatType: string | null;    // "private" | "group" | "supergroup" | "channel"
  chatUsername: string | null;
  fromBot: boolean;           // sender is a bot -> normally undeliverable to us
  outcome: "accepted" | "chat_not_allowed" | "empty_text" | "unsupported" | "error";
  detail: string;
  textPreview: string;
}

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends (infer U)[]
    ? U[]
    : T[K] extends object
      ? DeepPartial<T[K]>
      : T[K];
};

/** Trading settings for ONE source group, layered over the global ones.
 *  Different providers want different stakes and leverage; anything left out
 *  here falls back to the global setting. */
export interface GroupProfile {
  id: string;
  /** the group: its name, @username or numeric chat id (as in 監聽群組) */
  match: string;
  label?: string;
  trading: DeepPartial<Settings["trading"]>;
}

export interface Settings {
  /** Which venue orders are sent to. Pionex gates perpetual-futures API
   *  trading behind a whitelist (TRADE_TYPE_DENIED for normal accounts);
   *  OKX's swap API is open to regular accounts. */
  exchange: "pionex" | "okx";
  okx: {
    apiKey: string;
    apiSecret: string;
    passphrase: string;        // OKX requires a 3rd credential
    baseUrl: string;
    tdMode: "cross" | "isolated";
    demo: boolean;             // demo (paper) trading endpoint
  };
  telegram: {
    botToken: string;
    // chat usernames (without @) or numeric chat ids; empty = reject all
    allowedChats: string[];
    webhookSecret: string;
    reactToEdits: boolean;
  };
  pionex: {
    apiKey: string;
    apiSecret: string;
    baseUrl: string;
    // How a normalized symbol like "BTCUSDT" maps to Pionex's contract symbol.
    // {base}=BTC, {quote}=USDT. Adjust to match what Pionex actually accepts
    // (discover the real format via the Pionex 探測 tool on the 其他 page).
    // Examples: "{base}_{quote}_PERP", "{base}_{quote}", "{base}{quote}"
    symbolFormat: string;
  };
  trading: {
    liveTrading: boolean;
    sizing: {
      mode: "fixed_usdt" | "percent_balance" | "signal";
      fixedUsdt: number;
      percentBalance: number;
      // What the amount above MEANS:
      //   "margin"   - it is the money committed; the position is
      //                amount x leverage (10 USDT at 20x -> 200 USDT position)
      //   "notional" - it is the position value itself, and leverage only
      //                changes how much margin that ties up
      basis: "margin" | "notional";
    };
    addPositionUsdt: number; // 加倉每次的名目 USDT，0 = 與主要 sizing 相同
    // 加倉位掛單前，價格需越過該價位持續的秒數（之後回踩到位才成交）
    addArmSeconds: number;
    // Whether to judge add timing OURSELVES from the 加倉計劃 levels carried by a
    // 長線單 upgrade signal (watch the level, arm it after addArmSeconds, fill on
    // the pullback). Leave off when the signal provider confirms the breakout
    // itself and sends an explicit 加倉確認｜請掛單 message - otherwise both act
    // on the same level and the position is added to twice.
    autoArmAddLevels: boolean;
    leverage: {
      default: number;
      max: number;
      // Which leverage to use when the signal itself doesn't state one:
      //   "default" - use the default above
      //   "max"     - use the maximum
      whenUnspecified: "default" | "max";
    };
    risk: {
      symbolWhitelist: string[];
      symbolBlacklist: string[];
      maxOpenPositions: number;
      // Circuit breaker, counted over today (Taipei time) from finished
      // trades: stop opening NEW trades once the day's realised loss reaches
      // this many USDT, or after this many losing trades in a row. Open trades
      // keep being managed. 0 = off.
      maxDailyLossUsdt: number;
      maxConsecutiveLosses: number;
      maxAddsPerPosition: number;
      cooldownSeconds: number;
      maxSignalAgeSeconds: number;
      // reject open signals that carry no entry price or no stop loss
      // (protects against analysis chatter being misread as a signal)
      requireEntryAndSl: boolean;
    };
    orders: {
      // What to do when the configured position size is below the venue's
      // minimum order size (e.g. 3 USDT on BTC-USDT-SWAP, whose smallest
      // order is 0.01 contracts ≈ 6.4 USDT):
      //   "lift" - raise the order to the minimum (trades, but risks more)
      //   "skip" - drop the signal (never exceeds the configured size)
      belowMinSize: "lift" | "skip";
      // Rest the stop-loss / first take-profit on the EXCHANGE as well, so a
      // position stays protected if this app, Vercel or the cron stops. The
      // monitor still runs and handles the parts an exchange stop cannot
      // express (split TPs, R-multiples, trailing).
      exchangeStops: boolean;
      entryType: "market" | "limit";
      // What to do when the venue refuses the resting LIMIT entry:
      //   "skip"  - drop the signal (the trade never happens)
      //   "watch" - keep it and let the monitor market-enter when price arrives
      // Watching is a poor substitute: it only samples the price once a minute,
      // enters at market rather than at the signal's price, and does nothing at
      // all if the monitor is down - so most of those trades never really enter.
      limitRejected: "skip" | "watch";
      // Wait this long after the SIGNAL'S OWN timestamp before placing the
      // entry order, for providers whose rule is "enter N minutes after the
      // call" (e.g. 站穩兩分鐘). 0 = place immediately. Measured from the
      // message time, so a slow delivery does not add to the wait. Opens only:
      // an 加倉確認 is already the provider's post-confirmation message.
      entryDelaySeconds: number;
      // Give up on an entry that has not filled this many hours after the
      // signal: the resting order is cancelled on the exchange and the tracked
      // position removed, freeing the symbol for a new signal. 0 = wait
      // indefinitely (the order then only ever goes away by filling or by hand).
      entryTimeoutHours: number;
      // Refuse a MARKET fill when the live price has drifted this far (%) from
      // the signal's entry. A signal reaches us seconds to minutes after it was
      // written; by then the price can have run - chasing it means a worse fill
      // than the provider got, with the same stop and therefore more risk than
      // the plan carried. Resting limit orders are exempt: they wait at the
      // entry price regardless. 0 = off.
      maxEntryDeviationPercent: number;
      // What a stop entry (條件單) sends once price crosses the trigger:
      //   "entry"  - a limit order AT the signal's entry price: never filled
      //              worse than the signal, but a fast move can leave it
      //              unfilled (it then waits, subject to entryTimeoutHours)
      //   "market" - fills for certain, at whatever price the market gives
      triggerOrderPrice: "entry" | "market";
      attachStopLoss: boolean;
      attachTakeProfit: boolean;
      // 分批止盈: close an equal share of the position at each TP target
      // (last target closes the remainder). Off = close all at the first TP.
      splitTakeProfit: boolean;
      // R-multiple scale-out: R = |entry - stopLoss| (the trade's risk). When
      // profit reaches `r`×R, close `closePercent`% of the ORIGINAL position.
      // Works off entry+stop, independent of the signal's own TP prices.
      rTakeProfit: {
        enabled: boolean;
        levels: { r: number; closePercent: number }[];
        // R levels are the single splitting mechanism for both signal shapes, so
        // 短線單 and 長線單 behave identically. Intermediate targets then close
        // nothing on their own (they still move the stop to breakeven) and the
        // FINAL target closes whatever is left - so a trade that never reaches
        // the higher R levels is simply closed in full at 止盈二.
        //   "always"        - R splits every trade (default)
        //   "single_target" - only when the signal has one target, leaving
        //                     multi-target signals to split across their targets
        applyWhen: "single_target" | "always";
      };
    };
    trailing: {
      enabled: boolean;
      activateProfitPercent: number; // 價格獲利 % 達標後啟動
      callbackPercent: number;       // 回撤 % 觸發（SL 跟在最新價後面這個距離）
      // 觸及止盈一後把止損移到進場價附近（多單移到進場價下方一點點，
      // 空單鏡像移到上方），offset 為距離進場價的百分比
      moveToBreakevenOnTp1: boolean;
      breakevenOffsetPercent: number;
    };
  };
  filters: {
    // 訊息包含任一關鍵字即忽略（過濾數據公布、新聞等）
    ignoreKeywords: string[];
    extraLongKeywords: string[];
    extraShortKeywords: string[];
  };
  /** per-group overrides of the trading settings; first match wins */
  groupProfiles: GroupProfile[];
}

export const DEFAULT_SETTINGS: Settings = {
  exchange: "okx",
  okx: {
    apiKey: "",
    apiSecret: "",
    passphrase: "",
    baseUrl: "https://www.okx.com",
    tdMode: "cross",
    demo: false,
  },
  telegram: {
    botToken: "",
    allowedChats: [],
    webhookSecret: "",
    reactToEdits: true,
  },
  pionex: {
    apiKey: "",
    apiSecret: "",
    baseUrl: "https://api.pionex.com",
    // Pionex perp futures TRADE symbol = base_quote_PERP on the /uapi/v1
    // endpoints (positionSide=BOTH one-way mode).
    symbolFormat: "{base}_{quote}_PERP",
  },
  trading: {
    liveTrading: false,
    sizing: {
      mode: "fixed_usdt",
      fixedUsdt: 100,
      percentBalance: 5,
      basis: "margin",
    },
    addPositionUsdt: 0,
    addArmSeconds: 60,
    autoArmAddLevels: false,
    leverage: { default: 10, max: 20, whenUnspecified: "max" },
    risk: {
      symbolWhitelist: [],
      symbolBlacklist: [],
      maxOpenPositions: 5,
      maxDailyLossUsdt: 0,
      maxConsecutiveLosses: 0,
      maxAddsPerPosition: 3,
      cooldownSeconds: 30,
      maxSignalAgeSeconds: 120,
      requireEntryAndSl: true,
    },
    orders: {
      belowMinSize: "lift",
      exchangeStops: true,
      entryType: "market",
      limitRejected: "skip",
      entryDelaySeconds: 0,
      entryTimeoutHours: 6,
      maxEntryDeviationPercent: 0.5,
      triggerOrderPrice: "entry",
      attachStopLoss: true,
      attachTakeProfit: true,
      splitTakeProfit: true,
      rTakeProfit: {
        enabled: true,
        levels: [{ r: 1, closePercent: 50 }],
        applyWhen: "always",
      },
    },
    trailing: {
      enabled: false,
      activateProfitPercent: 2,
      callbackPercent: 1,
      moveToBreakevenOnTp1: true,
      breakevenOffsetPercent: 0.2,
    },
  },
  filters: {
    ignoreKeywords: [
      "数据公布", "數據公布", "经济数据", "經濟數據", "非农", "非農",
      "CPI", "PPI", "FOMC", "利率决议", "利率決議",
      "新闻", "新聞", "快讯", "快訊", "空投", "airdrop",
      "广告", "廣告", "推广", "推廣", "注册链接", "註冊連結",
    ],
    extraLongKeywords: [],
    extraShortKeywords: [],
  },
  groupProfiles: [],
};
