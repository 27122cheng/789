"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, getStoredPassword } from "../client";
import LoginPanel from "../LoginPanel";

/** One group's overrides as the form holds them: strings, "" = use global. */
interface GroupRow {
  id: string;
  match: string;
  label: string;
  fixedUsdt: string;
  levDefault: string;
  levMax: string;
  levWhenUnspecified: string;
  entryType: string;
  maxDrift: string;
  entryDelay: string;
  entryTimeout: string;
  triggerPrice: string;
}

const EMPTY_ROW = (): GroupRow => ({
  id: `g${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
  match: "", label: "", fixedUsdt: "", levDefault: "", levMax: "",
  levWhenUnspecified: "", entryType: "", maxDrift: "", entryDelay: "", entryTimeout: "",
  triggerPrice: "",
});

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));

function rowFromProfile(p: any): GroupRow {
  const t = p.trading ?? {};
  return {
    id: p.id, match: p.match ?? "", label: p.label ?? "",
    fixedUsdt: str(t.sizing?.fixedUsdt),
    levDefault: str(t.leverage?.default),
    levMax: str(t.leverage?.max),
    levWhenUnspecified: str(t.leverage?.whenUnspecified),
    entryType: str(t.orders?.entryType),
    maxDrift: str(t.orders?.maxEntryDeviationPercent),
    entryDelay: str(t.orders?.entryDelaySeconds),
    entryTimeout: str(t.orders?.entryTimeoutHours),
    triggerPrice: str(t.orders?.triggerOrderPrice),
  };
}

/** Only filled-in fields become overrides; a blank one keeps the global value. */
function profileFromRow(r: GroupRow): any {
  const num = (v: string) => (v.trim() === "" ? undefined : Number(v));
  const txt = (v: string) => (v.trim() === "" ? undefined : v.trim());
  const prune = (o: any): any => {
    const out: any = {};
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === "object") {
        const inner = prune(v);
        if (Object.keys(inner).length) out[k] = inner;
      } else if (v !== undefined && !(typeof v === "number" && Number.isNaN(v))) {
        out[k] = v;
      }
    }
    return out;
  };
  return {
    id: r.id, match: r.match.trim(), label: r.label.trim(),
    trading: prune({
      sizing: { fixedUsdt: num(r.fixedUsdt) },
      leverage: {
        default: num(r.levDefault), max: num(r.levMax),
        whenUnspecified: txt(r.levWhenUnspecified),
      },
      orders: {
        entryType: txt(r.entryType),
        maxEntryDeviationPercent: num(r.maxDrift),
        entryDelaySeconds: num(r.entryDelay),
        entryTimeoutHours: num(r.entryTimeout),
        triggerOrderPrice: txt(r.triggerPrice),
      },
    }),
  };
}

export default function SettingsPage() {
  const [authed, setAuthed] = useState(false);
  const [monitorInfo, setMonitorInfo] = useState<{ url: string; secret: string } | null>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // form state
  const [botToken, setBotToken] = useState("");
  const [allowedChats, setAllowedChats] = useState("");
  const [reactToEdits, setReactToEdits] = useState(true);
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://api.pionex.com");
  const [exchange, setExchange] = useState("okx");
  const [okxKey, setOkxKey] = useState("");
  const [okxSecret, setOkxSecret] = useState("");
  const [okxPass, setOkxPass] = useState("");
  const [okxTdMode, setOkxTdMode] = useState("cross");
  const [okxDemo, setOkxDemo] = useState(false);
  const [symbolFormat, setSymbolFormat] = useState("{base}_{quote}");
  const [liveTrading, setLiveTrading] = useState(false);
  const [sizingMode, setSizingMode] = useState("fixed_usdt");
  const [fixedUsdt, setFixedUsdt] = useState(100);
  const [percentBalance, setPercentBalance] = useState(5);
  const [sizingBasis, setSizingBasis] = useState("margin");
  const [addPositionUsdt, setAddPositionUsdt] = useState(0);
  const [levDefault, setLevDefault] = useState(10);
  const [levMax, setLevMax] = useState(20);
  const [levWhenUnspecified, setLevWhenUnspecified] = useState("max");
  const [whitelist, setWhitelist] = useState("");
  const [blacklist, setBlacklist] = useState("");
  const [maxOpenPositions, setMaxOpenPositions] = useState(5);
  const [maxDailyLoss, setMaxDailyLoss] = useState(0);
  const [maxStreak, setMaxStreak] = useState(0);
  const [maxAdds, setMaxAdds] = useState(2);
  const [autoArmAdds, setAutoArmAdds] = useState(false);
  const [cooldown, setCooldown] = useState(30);
  const [maxAge, setMaxAge] = useState(120);
  const [entryType, setEntryType] = useState("market");
  const [belowMinSize, setBelowMinSize] = useState("lift");
  const [limitRejected, setLimitRejected] = useState("skip");
  const [entryDelay, setEntryDelay] = useState(0);
  const [entryTimeout, setEntryTimeout] = useState(6);
  const [maxDrift, setMaxDrift] = useState(0.5);
  const [triggerPrice, setTriggerPrice] = useState("entry");
  const [exchangeStops, setExchangeStops] = useState(true);
  const [attachSl, setAttachSl] = useState(true);
  const [attachTp, setAttachTp] = useState(true);
  const [splitTp, setSplitTp] = useState(true);
  const [rtpEnabled, setRtpEnabled] = useState(false);
  const [rtpLevels, setRtpLevels] = useState("1:50");
  const [rtpApplyWhen, setRtpApplyWhen] = useState("single_target");
  const [trailEnabled, setTrailEnabled] = useState(false);
  const [trailActivate, setTrailActivate] = useState(2);
  const [trailCallback, setTrailCallback] = useState(1);
  const [beOnTp1, setBeOnTp1] = useState(true);
  const [beOffset, setBeOffset] = useState(0.2);
  const [requireEntrySl, setRequireEntrySl] = useState(true);
  const [ignoreKeywords, setIgnoreKeywords] = useState("");
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const setGroup = (i: number, patch: Partial<GroupRow>) =>
    setGroups((gs) => gs.map((g, j) => (j === i ? { ...g, ...patch } : g)));

  const load = useCallback(async () => {
    const { status, body } = await apiFetch("/api/settings");
    if (status !== 200) {
      setAuthed(false);
      setError(body?.needsSetup ? "" : body?.error ?? `HTTP ${status}`);
      return;
    }
    setAuthed(true);
    setError("");
    setMonitorInfo(body.monitor ?? null);
    const s = body.settings;
    setBotToken(s.telegram.botToken ?? "");
    setAllowedChats((s.telegram.allowedChats ?? []).join(", "));
    setReactToEdits(!!s.telegram.reactToEdits);
    setExchange(s.exchange ?? "okx");
    setOkxKey(s.okx?.apiKey ?? "");
    setOkxSecret(s.okx?.apiSecret ?? "");
    setOkxPass(s.okx?.passphrase ?? "");
    setOkxTdMode(s.okx?.tdMode ?? "cross");
    setOkxDemo(!!s.okx?.demo);
    setApiKey(s.pionex.apiKey ?? "");
    setApiSecret(s.pionex.apiSecret ?? "");
    setBaseUrl(s.pionex.baseUrl ?? "https://api.pionex.com");
    setSymbolFormat(s.pionex.symbolFormat ?? "{base}_{quote}");
    setLiveTrading(!!s.trading.liveTrading);
    setSizingMode(s.trading.sizing.mode);
    setFixedUsdt(s.trading.sizing.fixedUsdt);
    setPercentBalance(s.trading.sizing.percentBalance);
    setSizingBasis(s.trading.sizing.basis ?? "margin");
    setAddPositionUsdt(s.trading.addPositionUsdt ?? 0);
    setLevDefault(s.trading.leverage.default);
    setLevMax(s.trading.leverage.max);
    setLevWhenUnspecified(s.trading.leverage.whenUnspecified ?? "max");
    setWhitelist((s.trading.risk.symbolWhitelist ?? []).join(", "));
    setBlacklist((s.trading.risk.symbolBlacklist ?? []).join(", "));
    setMaxOpenPositions(s.trading.risk.maxOpenPositions);
    setMaxDailyLoss(s.trading.risk.maxDailyLossUsdt ?? 0);
    setMaxStreak(s.trading.risk.maxConsecutiveLosses ?? 0);
    setMaxAdds(s.trading.risk.maxAddsPerPosition);
    setAutoArmAdds(!!s.trading.autoArmAddLevels);
    setCooldown(s.trading.risk.cooldownSeconds);
    setMaxAge(s.trading.risk.maxSignalAgeSeconds);
    setEntryType(s.trading.orders.entryType);
    setBelowMinSize(s.trading.orders.belowMinSize ?? "lift");
    setLimitRejected(s.trading.orders.limitRejected ?? "skip");
    setEntryDelay(s.trading.orders.entryDelaySeconds ?? 0);
    setEntryTimeout(s.trading.orders.entryTimeoutHours ?? 6);
    setMaxDrift(s.trading.orders.maxEntryDeviationPercent ?? 0.5);
    setTriggerPrice(s.trading.orders.triggerOrderPrice ?? "entry");
    setExchangeStops(s.trading.orders.exchangeStops !== false);
    setAttachSl(!!s.trading.orders.attachStopLoss);
    setAttachTp(!!s.trading.orders.attachTakeProfit);
    setSplitTp(s.trading.orders.splitTakeProfit !== false);
    const rtp = s.trading.orders.rTakeProfit ?? { enabled: false, levels: [] };
    setRtpEnabled(!!rtp.enabled);
    setRtpApplyWhen(rtp.applyWhen ?? "single_target");
    setRtpLevels(
      (rtp.levels ?? []).map((l: any) => `${l.r}:${l.closePercent}`).join(", ") || "1:50"
    );
    setTrailEnabled(!!s.trading.trailing.enabled);
    setTrailActivate(s.trading.trailing.activateProfitPercent);
    setTrailCallback(s.trading.trailing.callbackPercent);
    setBeOnTp1(s.trading.trailing.moveToBreakevenOnTp1 !== false);
    setBeOffset(s.trading.trailing.breakevenOffsetPercent ?? 0.2);
    setRequireEntrySl(s.trading.risk.requireEntryAndSl !== false);
    setIgnoreKeywords((s.filters.ignoreKeywords ?? []).join(", "));
    setGroups((s.groupProfiles ?? []).map(rowFromProfile));
  }, []);

  useEffect(() => {
    if (getStoredPassword()) load();
  }, [load]);

  const splitList = (v: string) =>
    v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

  async function save() {
    setSaving(true);
    setMsg(null);
    const { status, body } = await apiFetch("/api/settings", {
      method: "POST",
      body: JSON.stringify({
        telegram: {
          botToken,
          allowedChats: splitList(allowedChats),
          reactToEdits,
        },
        exchange,
        okx: {
          apiKey: okxKey, apiSecret: okxSecret, passphrase: okxPass,
          tdMode: okxTdMode, demo: okxDemo,
        },
        pionex: { apiKey, apiSecret, baseUrl, symbolFormat },
        trading: {
          liveTrading,
          sizing: {
            mode: sizingMode,
            fixedUsdt: Number(fixedUsdt),
            percentBalance: Number(percentBalance),
            basis: sizingBasis,
          },
          addPositionUsdt: Number(addPositionUsdt),
          autoArmAddLevels: autoArmAdds,
          leverage: {
            default: Number(levDefault), max: Number(levMax),
            whenUnspecified: levWhenUnspecified,
          },
          risk: {
            symbolWhitelist: splitList(whitelist).map((s) => s.toUpperCase()),
            symbolBlacklist: splitList(blacklist).map((s) => s.toUpperCase()),
            maxOpenPositions: Number(maxOpenPositions),
            maxDailyLossUsdt: Number(maxDailyLoss),
            maxConsecutiveLosses: Number(maxStreak),
            maxAddsPerPosition: Number(maxAdds),
            cooldownSeconds: Number(cooldown),
            maxSignalAgeSeconds: Number(maxAge),
            requireEntryAndSl: requireEntrySl,
          },
          orders: {
            entryType,
            belowMinSize,
            limitRejected,
            entryDelaySeconds: Number(entryDelay),
            entryTimeoutHours: Number(entryTimeout),
            maxEntryDeviationPercent: Number(maxDrift),
            triggerOrderPrice: triggerPrice,
            exchangeStops,
            attachStopLoss: attachSl,
            attachTakeProfit: attachTp,
            splitTakeProfit: splitTp,
            rTakeProfit: {
              enabled: rtpEnabled,
              applyWhen: rtpApplyWhen,
              levels: rtpLevels
                .split(/[,\n]/)
                .map((s) => s.trim())
                .filter(Boolean)
                .map((pair) => {
                  const [r, pct] = pair.split(":").map((x) => Number(x.trim()));
                  return { r, closePercent: pct };
                })
                .filter((l) => l.r > 0 && l.closePercent > 0),
            },
          },
          trailing: {
            enabled: trailEnabled,
            activateProfitPercent: Number(trailActivate),
            callbackPercent: Number(trailCallback),
            moveToBreakevenOnTp1: beOnTp1,
            breakevenOffsetPercent: Number(beOffset),
          },
        },
        filters: { ignoreKeywords: splitList(ignoreKeywords) },
        groupProfiles: groups.filter((g) => g.match.trim()).map(profileFromRow),
      }),
    });
    setSaving(false);
    if (status === 200) {
      setMsg({ ok: true, text: "已儲存 ✅" + (body.durableStore ? "" : "（注意：未連接 KV，serverless 上不會保存）") });
      load();
    } else {
      setMsg({ ok: false, text: body?.error ?? `儲存失敗 (HTTP ${status})` });
    }
  }

  async function registerWebhook() {
    setMsg(null);
    const { status, body } = await apiFetch("/api/setup-webhook", { method: "POST" });
    if (status === 200) {
      const err = body.lastErrorMessage ? `；Telegram 最近錯誤：${body.lastErrorMessage}` : "";
      setMsg({
        ok: true,
        text: `✅ 已重新註冊並同步新密鑰。積壓更新：${body.pendingUpdateCount}${err}。回儀表板看「原始進站事件」確認訊息有進來。`,
      });
    } else {
      setMsg({ ok: false, text: body?.error ?? `註冊失敗 (HTTP ${status})` });
    }
  }

  if (!authed) {
    return (
      <div>
        <LoginPanel onAuthed={load} />
        {error && (
          <div className="msg err" style={{ maxWidth: 460, margin: "0 auto" }}>
            {error}
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <h1>設定</h1>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Telegram 機器人</h2>
        <p className="hint">
          用 @BotFather 建立機器人取得 token，把機器人加入信號群組（頻道要設為管理員）。
          在群組中機器人預設收不到所有訊息，請對 BotFather 用 /setprivacy 設為 Disabled。
        </p>
        <label>Bot Token</label>
        <input type="text" value={botToken} onChange={(e) => setBotToken(e.target.value)}
               placeholder="123456:ABC-DEF..." />
        <label>監聽的群組／頻道（群組名稱、username 或數字 chat id，逗號分隔）</label>
        <input type="text" value={allowedChats} onChange={(e) => setAllowedChats(e.target.value)}
               placeholder="賺錢錢, mysignalgroup, -1001234567890" />
        <p className="hint">
          ⚠️ <b>留空 = 接受所有群組</b>。監聽器是用<b>你的帳號</b>登入的，
          看得到你所有的群組，所以留空代表<b>任何群組裡長得像訊號的訊息都會下單</b>。
          請至少填一個。群組名稱、@username、數字 id 三種寫法都可以。
          被擋掉的訊息會記在「其他」分頁，寫明是哪個群組，方便你補進清單。
          <br />
          注意：群組升級成超級群組時 chat id 會改變（-123… 變成 -100123…），
          用<b>群組名稱</b>比較不會因此失效。
        </p>
        <div className="checkbox">
          <input type="checkbox" id="edits" checked={reactToEdits}
                 onChange={(e) => setReactToEdits(e.target.checked)} />
          <label htmlFor="edits" style={{ margin: 0 }}>訊息被編輯時視為新信號重新解析</label>
        </div>
        <button className="secondary" onClick={registerWebhook}>
          註冊 Telegram Webhook（儲存 token 後按這裡）
        </button>
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>交易所</h2>
        <p className="hint">
          Pionex 的合約 API 需要白名單，一般帳號會被拒（TRADE_TYPE_DENIED）；
          OKX 的合約 API 對一般帳號開放，建議用 OKX。
        </p>
        <label>下單交易所</label>
        <select value={exchange} onChange={(e) => setExchange(e.target.value)}>
          <option value="okx">OKX（合約，建議）</option>
          <option value="pionex">Pionex（需合約 API 白名單）</option>
        </select>
      </div>

      {exchange === "okx" && (
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>OKX API</h2>
          <p className="hint">
            OKX →「API」建立金鑰，權限勾選<b>交易</b>（不要勾提現）。
            建立時你自己設定的 <b>Passphrase</b> 一定要記下來，這裡要填。
            IP 白名單建議先留空（Vercel 的出口 IP 不固定）。
          </p>
          <div className="row">
            <div>
              <label>API Key</label>
              <input type="text" value={okxKey} onChange={(e) => setOkxKey(e.target.value)} />
            </div>
            <div>
              <label>API Secret</label>
              <input type="password" value={okxSecret} onChange={(e) => setOkxSecret(e.target.value)} />
            </div>
          </div>
          <div className="row">
            <div>
              <label>Passphrase（建立金鑰時自己設的密碼）</label>
              <input type="password" value={okxPass} onChange={(e) => setOkxPass(e.target.value)} />
            </div>
            <div>
              <label>保證金模式</label>
              <select value={okxTdMode} onChange={(e) => setOkxTdMode(e.target.value)}>
                <option value="cross">全倉 cross</option>
                <option value="isolated">逐倉 isolated</option>
              </select>
            </div>
          </div>
          <div className="checkbox">
            <input type="checkbox" id="okxdemo" checked={okxDemo}
                   onChange={(e) => setOkxDemo(e.target.checked)} />
            <label htmlFor="okxdemo">使用 OKX 模擬盤（Demo Trading，用模擬盤金鑰）</label>
          </div>
        </div>
      )}

      <div className="panel" style={{ display: exchange === "pionex" ? undefined : "none" }}>
        <h2 style={{ marginTop: 0 }}>Pionex API</h2>
        <p className="hint">在 Pionex 的 API 管理建立金鑰；只開交易權限，不要開提現。</p>
        <div className="row">
          <div>
            <label>API Key</label>
            <input type="text" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
          </div>
          <div>
            <label>API Secret</label>
            <input type="password" value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} />
          </div>
        </div>
        <label>API Base URL</label>
        <input type="text" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
        <label>
          合約代碼格式（{"{base}"}=幣種、{"{quote}"}=計價幣）— 若下單出現
          TRADE_INVALID_SYMBOL，用「其他」頁的 Pionex 探測查真實格式後改這裡
        </label>
        <input type="text" value={symbolFormat}
               onChange={(e) => setSymbolFormat(e.target.value)}
               placeholder="{base}_{quote}" />
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>交易</h2>
        <div className="checkbox">
          <input type="checkbox" id="live" checked={liveTrading}
                 onChange={(e) => setLiveTrading(e.target.checked)} />
          <label htmlFor="live" style={{ margin: 0, color: "var(--red)" }}>
            ⚠️ 啟用真實下單（LIVE）— 未勾選時所有信號只做模擬
          </label>
        </div>
        <div className="row3">
          <div>
            <label>部位大小模式</label>
            <select value={sizingMode} onChange={(e) => setSizingMode(e.target.value)}>
              <option value="fixed_usdt">固定 USDT</option>
              <option value="percent_balance">餘額百分比</option>
              <option value="signal">依信號指定（無則用固定值）</option>
            </select>
          </div>
          <div>
            <label>固定金額 (USDT)</label>
            <input type="number" value={fixedUsdt} onChange={(e) => setFixedUsdt(+e.target.value)} />
          </div>
          <div>
            <label>餘額百分比 (%)</label>
            <input type="number" value={percentBalance} onChange={(e) => setPercentBalance(+e.target.value)} />
          </div>
        </div>
        <div className="row">
          <div>
            <label>金額的意義</label>
            <select value={sizingBasis} onChange={(e) => setSizingBasis(e.target.value)}>
              <option value="margin">保證金（會再乘上槓桿）</option>
              <option value="notional">倉位名目金額（槓桿只影響佔用保證金）</option>
            </select>
          </div>
          <div style={{ display: "flex", alignItems: "flex-end" }}>
            <p className="hint" style={{ margin: 0 }}>
              {sizingBasis === "margin" ? (
                <>
                  目前設定 = 投入 <b>{fixedUsdt}</b> USDT 保證金，
                  以 {levWhenUnspecified === "max" ? levMax : levDefault}x 開出約{" "}
                  <b>{(Number(fixedUsdt) || 0) *
                      (levWhenUnspecified === "max" ? Number(levMax) : Number(levDefault))}</b>{" "}
                  USDT 的倉位。
                </>
              ) : (
                <>
                  目前設定 = 開出 <b>{fixedUsdt}</b> USDT 的倉位，
                  以 {levWhenUnspecified === "max" ? levMax : levDefault}x 只佔用約{" "}
                  <b>{((Number(fixedUsdt) || 0) /
                      (levWhenUnspecified === "max" ? Number(levMax) || 1 : Number(levDefault) || 1)
                     ).toFixed(2)}</b>{" "}
                  USDT 保證金。
                </>
              )}
            </p>
          </div>
        </div>
        <div className="row3">
          <div>
            <label>加倉金額 (USDT，0 = 同主要設定)</label>
            <input type="number" value={addPositionUsdt} onChange={(e) => setAddPositionUsdt(+e.target.value)} />
          </div>
          <div>
            <label>預設槓桿</label>
            <input type="number" value={levDefault} onChange={(e) => setLevDefault(+e.target.value)} />
          </div>
          <div>
            <label>槓桿上限</label>
            <input type="number" value={levMax} onChange={(e) => setLevMax(+e.target.value)} />
          </div>
          <div>
            <label>信號沒指定槓桿時</label>
            <select value={levWhenUnspecified}
                    onChange={(e) => setLevWhenUnspecified(e.target.value)}>
              <option value="max">用槓桿上限</option>
              <option value="default">用預設槓桿</option>
            </select>
          </div>
        </div>
        <p className="hint">
          加密掃描 Pro 的信號通常不寫槓桿。信號有寫就照它（仍受槓桿上限限制），
          沒寫就依上面的選擇 —— 預設是直接用槓桿上限。
        </p>
        <div className="row">
          <div>
            <label>進場單類型</label>
            <select value={entryType} onChange={(e) => setEntryType(e.target.value)}>
              <option value="market">市價 (market)</option>
              <option value="limit">限價 (limit，用信號的入場價)</option>
            </select>
            <p className="hint">
              「自行判斷加倉時機」= 用長線單的加倉計劃價位，自己盯價站穩後回踩市價加倉。
              若信號提供方已經自己做確認、會另外發「加倉確認｜請掛單」，
              請<b>保持關閉</b> —— 兩邊都動作會對同一個價位加倉兩次。
            </p>
            <label style={{ marginTop: 12 }}>訊號出現後延後幾秒才掛單</label>
            <input type="number" min={0} step={10} value={entryDelay}
                   onChange={(e) => setEntryDelay(Number(e.target.value))} />
            <p className="hint">
              0 = 收到訊號立刻掛單。若訊號提供方的規則是「站穩 N 分鐘才進場」，
              填相同秒數（兩分鐘 = <b>120</b>），系統會等到<b>訊號本身的發出時間</b>加上這段時間才掛單 ——
              從訊號時間起算，所以轉發延遲算在等待內，不會累加。
              等待期間持倉列會顯示「⏳ 等待延遲」，時間到才會真的送單到交易所；
              若那時價格已經穿過進場價，就直接用市價進場。
              只影響開倉，加倉不受影響（「加倉確認｜請掛單」本來就是提供方確認後才發的）。
            </p>
            <label style={{ marginTop: 12 }}>掛單多久沒成交就刪除（小時）</label>
            <input type="number" min={0} step={1} value={entryTimeout}
                   onChange={(e) => setEntryTimeout(Number(e.target.value))} />
            <p className="hint">
              從<b>訊號時間</b>起算，超過這個時數還沒成交就<b>撤掉交易所的掛單</b>並移除追蹤，
              那個幣種就重新開放接收新訊號（預設 <b>6</b> 小時）。
              紀錄會留一筆說明，不會無聲消失；若撤單失敗會保留追蹤、下一分鐘再試，
              以免留下一張沒人管理的單。
              填 <b>0</b> = 永不刪除，掛單只會靠成交或你自己撤掉才消失 —— 它會一直佔著一個持倉名額。
            </p>
            <label style={{ marginTop: 12 }}>現價偏離進場價超過幾 % 就不進場</label>
            <input type="number" min={0} step={0.1} value={maxDrift}
                   onChange={(e) => setMaxDrift(Number(e.target.value))} />
            <p className="hint">
              要<b>用市價進場</b>的那一刻，先抓交易所現價跟訊號的進場價比對，偏離超過這個百分比就
              <b>放棄這筆、不追價</b>（預設 <b>0.5%</b>，0 = 關閉）。
              訊號傳到這裡有延遲，價格常常已經跑掉；追進去等於用比提供方更差的價格扛一樣的止損。
              快進快出的止損距離大約 0.6～0.9%，所以 0.5% 的偏離已經吃掉大半個 R。
              往哪個方向偏都算 —— 價格「超前」穿過進場價多半代表那個設定已經走完了，不是撿便宜。
              限價掛單不受影響（它本來就掛在進場價等）。「延後掛單」時間到的那一刻也會用當下價格再檢查一次。
            </p>
            <label style={{ marginTop: 12 }}>條件單（突破觸發）觸發後</label>
            <select value={triggerPrice} onChange={(e) => setTriggerPrice(e.target.value)}>
              <option value="entry">以訊號進場價掛限價單（建議）</option>
              <option value="market">市價成交</option>
            </select>
            <p className="hint">
              訊號寫「突破觸發・停損買進，價格穿過才成交」時，系統掛 OKX 的<b>計劃委託</b>，
              觸發價＝訊號的進場價。觸發後：
              <b>以進場價掛限價單</b>＝成交價不會比訊號差，但行情走太快可能沒成交（之後照「掛單逾時」撤單）；
              <b>市價成交</b>＝一定進場，但可能有滑價。
            </p>
            <label style={{ marginTop: 12 }}>掛限價單被交易所拒絕時</label>
            <select value={limitRejected} onChange={(e) => setLimitRejected(e.target.value)}>
              <option value="skip">略過這筆，不進場（建議）</option>
              <option value="watch">自己盯價，到價用市價進場</option>
            </select>
            <p className="hint">
              限價單掛不上去（保證金不足、價格帶、精度…）時要怎麼辦。
              「自己盯價」是很弱的替代方案：每分鐘才看一次價格、用市價成交而不是信號的價格，
              監控停掉時完全不會進場 —— 實際上大多進不去，還會佔著持倉名額。
              帳號層級的拒絕（權限、保證金不足、幣種沒上架）一律直接略過，因為市價單也會被拒。
            </p>
            <label style={{ marginTop: 12 }}>金額低於交易所最低下單量時</label>
            <select value={belowMinSize} onChange={(e) => setBelowMinSize(e.target.value)}>
              <option value="lift">自動提高到最低量（一定會進場）</option>
              <option value="skip">跳過這筆訊號（絕不超過設定金額）</option>
            </select>
            <p className="hint">
              交易所對每個合約有最低下單量，例如 OKX 的 BTC-USDT-SWAP 最小 0.01 張
              （0.0001 BTC，約 6~7 USDT）。若你設的固定金額比它小，
              「自動提高」會用最低量下單（實際風險大於設定值，紀錄會標明）；
              「跳過」則不交易，高價幣的訊號會被略過。
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 16 }}>
            <div className="checkbox">
              <input type="checkbox" id="autoarm" checked={autoArmAdds}
                     onChange={(e) => setAutoArmAdds(e.target.checked)} />
              <label htmlFor="autoarm" style={{ margin: 0 }}>自行判斷加倉時機</label>
            </div>
            <div className="checkbox">
              <input type="checkbox" id="exstops" checked={exchangeStops}
                     onChange={(e) => setExchangeStops(e.target.checked)} />
              <label htmlFor="exstops" style={{ margin: 0 }}>把止盈止損掛到交易所</label>
            </div>
            <div className="checkbox">
              <input type="checkbox" id="asl" checked={attachSl}
                     onChange={(e) => setAttachSl(e.target.checked)} />
              <label htmlFor="asl" style={{ margin: 0 }}>套用信號止損</label>
            </div>
            <div className="checkbox">
              <input type="checkbox" id="atp" checked={attachTp}
                     onChange={(e) => setAttachTp(e.target.checked)} />
              <label htmlFor="atp" style={{ margin: 0 }}>套用信號止盈</label>
            </div>
          </div>
        </div>
        <div className="checkbox">
          <input type="checkbox" id="splittp" checked={splitTp}
                 onChange={(e) => setSplitTp(e.target.checked)} />
          <label htmlFor="splittp" style={{ margin: 0 }}>
            分批止盈：每個止盈價位平掉一部分（例如兩檔各平一半、三檔各平 1/3，
            最後一檔平剩餘）。取消勾選＝第一個止盈就全部平倉。
          </label>
        </div>

        <div className="checkbox" style={{ marginTop: 16 }}>
          <input type="checkbox" id="rtp" checked={rtpEnabled}
                 onChange={(e) => setRtpEnabled(e.target.checked)} />
          <label htmlFor="rtp" style={{ margin: 0 }}>
            啟用「R 倍數分批止盈」（依進場到止損的風險倍數提前止盈一部分）
          </label>
        </div>
        <label>R 止盈設定（格式 <code>R:平倉%</code>，逗號分隔）</label>
        <input type="text" value={rtpLevels}
               onChange={(e) => setRtpLevels(e.target.value)}
               placeholder="1:50, 2:30, 3:20" />
        <label>套用時機</label>
        <select value={rtpApplyWhen} onChange={(e) => setRtpApplyWhen(e.target.value)}>
          <option value="single_target">只在信號只有一個止盈時（建議）</option>
          <option value="always">一律套用</option>
        </select>
        <p className="hint">
          R = 進場價到止損價的距離（單筆風險）。例如 <code>1:50</code> 代表帳面獲利到
          <b> 1R</b> 先平 <b>50%</b>（比例以「原始倉位」計算），剩下的到止盈價再平。
          需要信號有止損才會啟用。
          <br />
          <b>套用時機</b>：短線單有止盈一／止盈二，可以直接按價位分批，不需要 R；
          長線單只有一個最終止盈，沒辦法按價位分，就靠 R 來分批。選「只在信號只有一個
          止盈時」= 系統自動判斷該用哪一種，兩者不會同時平掉同一批倉位。
        </p>
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>移動止損（trailing stop）</h2>
        <p className="hint">
          由監控端點每次執行時檢查：獲利達「啟動門檻」後，止損會跟在最新價格後方
          「回撤距離」處，只上移不下移。信號的止盈止損也由同一個端點監控觸發。
        </p>
        {monitorInfo && (
          <div className="banner warn" style={{ wordBreak: "break-all" }}>
            <b>啟用監控（免費做法）：</b>到 cron-job.org 註冊，建立一個每分鐘執行的排程：
            <br />網址：<code>{monitorInfo.url}</code>
            <br />加一個 Header：<code>Authorization</code> ＝{" "}
            <code>Bearer {monitorInfo.secret}</code>
          </div>
        )}
        <div className="row3">
          <div className="checkbox" style={{ alignSelf: "end" }}>
            <input type="checkbox" id="trail" checked={trailEnabled}
                   onChange={(e) => setTrailEnabled(e.target.checked)} />
            <label htmlFor="trail" style={{ margin: 0 }}>啟用移動止損</label>
          </div>
          <div>
            <label>啟動門檻（價格獲利 %）</label>
            <input type="number" step="0.1" value={trailActivate}
                   onChange={(e) => setTrailActivate(+e.target.value)} />
          </div>
          <div>
            <label>回撤距離 (%)</label>
            <input type="number" step="0.1" value={trailCallback}
                   onChange={(e) => setTrailCallback(+e.target.value)} />
          </div>
        </div>
        <div className="row">
          <div className="checkbox" style={{ alignSelf: "end" }}>
            <input type="checkbox" id="betp1" checked={beOnTp1}
                   onChange={(e) => setBeOnTp1(e.target.checked)} />
            <label htmlFor="betp1" style={{ margin: 0 }}>
              觸及止盈一後把止損移到進場價附近（多單下方、空單上方）
            </label>
          </div>
          <div>
            <label>距進場價的偏移 (%)</label>
            <input type="number" step="0.05" value={beOffset}
                   onChange={(e) => setBeOffset(+e.target.value)} />
          </div>
        </div>
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>風控與過濾</h2>
        <div className="row">
          <div>
            <label>幣種白名單（留空 = 全部允許）</label>
            <input type="text" value={whitelist} onChange={(e) => setWhitelist(e.target.value)}
                   placeholder="BTCUSDT, ETHUSDT" />
          </div>
          <div>
            <label>幣種黑名單</label>
            <input type="text" value={blacklist} onChange={(e) => setBlacklist(e.target.value)} />
          </div>
        </div>
        <div className="row">
          <div>
            <label>每日虧損上限（USDT，0 = 關閉）</label>
            <input type="number" min={0} value={maxDailyLoss} onChange={(e) => setMaxDailyLoss(+e.target.value)} />
          </div>
          <div>
            <label>連續虧損幾筆就停（0 = 關閉）</label>
            <input type="number" min={0} value={maxStreak} onChange={(e) => setMaxStreak(+e.target.value)} />
          </div>
        </div>
        <p className="hint">
          熔斷機制：今天（台北時間）已實現的虧損達到上限，或連續輸到設定筆數，就<b>停止開新倉</b>，
          已經開的單照常管理止盈止損，隔天 0 點自動恢復。以每筆風險約 2～3 USDT 來說，
          每日上限設 10、連續 4 筆是保守的起點。計算的是所有群組合計的成績。
        </p>
        <div className="row3">
          <div>
            <label>最大同時持倉數</label>
            <input type="number" value={maxOpenPositions} onChange={(e) => setMaxOpenPositions(+e.target.value)} />
          </div>
          <div>
            <label>單一持倉最大加倉次數</label>
            <input type="number" value={maxAdds} onChange={(e) => setMaxAdds(+e.target.value)} />
          </div>
          <div>
            <label>同幣種冷卻（秒）</label>
            <input type="number" value={cooldown} onChange={(e) => setCooldown(+e.target.value)} />
          </div>
        </div>
        <label>信號最大時效（秒，過舊的訊息不執行）</label>
        <input type="number" value={maxAge} onChange={(e) => setMaxAge(+e.target.value)} />
        <div className="checkbox">
          <input type="checkbox" id="reqsl" checked={requireEntrySl}
                 onChange={(e) => setRequireEntrySl(e.target.checked)} />
          <label htmlFor="reqsl" style={{ margin: 0 }}>
            開倉信號必須有進場價與止損才執行（建議開啟，避免分析文被誤判成信號）
          </label>
        </div>
        <label>忽略關鍵字（訊息含任一關鍵字即過濾，逗號分隔）— 用來擋數據公布、新聞、廣告</label>
        <textarea value={ignoreKeywords} onChange={(e) => setIgnoreKeywords(e.target.value)} />
      </div>

      <div className="panel">
        <h2>各群組交易設定</h2>
        <p className="hint">
          不同群組的訊號可以用不同的本金、槓桿與進場規則。<b>留空的欄位沿用上面的全域設定</b>，
          只填想不一樣的就好。這筆交易用哪個群組的設定開倉，之後的監控（逾時、止盈止損管理）就一直用同一套，
          中途改設定不會影響已開的單。
          有設定的群組會<b>自動視為監聽群組</b>，不用再另外加進上面的清單。
        </p>
        {groups.map((g, i) => (
          <div key={g.id} style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12, marginBottom: 12 }}>
            <div className="row">
              <div>
                <label>群組（名稱、@username 或數字 id）</label>
                <input type="text" value={g.match} placeholder="賺錢錢"
                       onChange={(e) => setGroup(i, { match: e.target.value })} />
              </div>
              <div>
                <label>顯示名稱（可空）</label>
                <input type="text" value={g.label} placeholder="快進快出"
                       onChange={(e) => setGroup(i, { label: e.target.value })} />
              </div>
            </div>
            <div className="row">
              <div>
                <label>本金（固定金額 USDT）</label>
                <input type="number" value={g.fixedUsdt} placeholder={`全域 ${fixedUsdt}`}
                       onChange={(e) => setGroup(i, { fixedUsdt: e.target.value })} />
              </div>
              <div>
                <label>預設槓桿（倍）</label>
                <input type="number" value={g.levDefault} placeholder={`全域 ${levDefault}`}
                       onChange={(e) => setGroup(i, { levDefault: e.target.value })} />
              </div>
              <div>
                <label>槓桿上限（倍）</label>
                <input type="number" value={g.levMax} placeholder={`全域 ${levMax}`}
                       onChange={(e) => setGroup(i, { levMax: e.target.value })} />
              </div>
            </div>
            <div className="row">
              <div>
                <label>訊號沒寫槓桿時</label>
                <select value={g.levWhenUnspecified}
                        onChange={(e) => setGroup(i, { levWhenUnspecified: e.target.value })}>
                  <option value="">沿用全域</option>
                  <option value="max">用槓桿上限</option>
                  <option value="default">用預設槓桿</option>
                </select>
              </div>
              <div>
                <label>進場單類型</label>
                <select value={g.entryType} onChange={(e) => setGroup(i, { entryType: e.target.value })}>
                  <option value="">沿用全域</option>
                  <option value="market">市價</option>
                  <option value="limit">限價（信號的入場價）</option>
                </select>
              </div>
              <div>
                <label>現價偏離上限 %</label>
                <input type="number" step={0.1} value={g.maxDrift} placeholder={`全域 ${maxDrift}`}
                       onChange={(e) => setGroup(i, { maxDrift: e.target.value })} />
              </div>
            </div>
            <div className="row">
              <div>
                <label>延後掛單秒數</label>
                <input type="number" value={g.entryDelay} placeholder={`全域 ${entryDelay}`}
                       onChange={(e) => setGroup(i, { entryDelay: e.target.value })} />
              </div>
              <div>
                <label>掛單逾時（小時）</label>
                <input type="number" value={g.entryTimeout} placeholder={`全域 ${entryTimeout}`}
                       onChange={(e) => setGroup(i, { entryTimeout: e.target.value })} />
              </div>
              <div>
                <label>條件單（突破觸發）觸發後</label>
                <select value={g.triggerPrice} onChange={(e) => setGroup(i, { triggerPrice: e.target.value })}>
                  <option value="">沿用全域</option>
                  <option value="entry">以進場價掛限價單</option>
                  <option value="market">市價成交</option>
                </select>
              </div>
            </div>
            <div className="row">
              <div style={{ display: "flex", alignItems: "flex-end" }}>
                <button className="secondary"
                        onClick={() => setGroups((gs) => gs.filter((_, j) => j !== i))}>
                  刪除這個群組設定
                </button>
              </div>
            </div>
          </div>
        ))}
        <button className="secondary" onClick={() => setGroups((gs) => [...gs, EMPTY_ROW()])}>
          ＋ 新增群組設定
        </button>
      </div>

      <button onClick={save} disabled={saving}>{saving ? "儲存中..." : "儲存設定"}</button>
      {msg && <div className={`msg ${msg.ok ? "ok" : "err"}`}>{msg.text}</div>}
    </div>
  );
}
