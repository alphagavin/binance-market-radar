/* 控盘雷达 · 网页面板
   数据：data/latest.js（window.RADAR_DATA，采集程序每分钟更新）、data/backtest.js（window.RADAR_BT，每天更新）
   实时价：浏览器直接向币安公开接口拉标记价（每 20 秒），拉不到就用数据文件里的价格。 */
(() => {
"use strict";

// ================================================================ 工具
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isNum = (x) => typeof x === "number" && isFinite(x);
const F = {
  pct: (x, d = 1) => (isNum(x) ? (x * 100).toFixed(d) + "%" : "—"),
  spct: (x, d = 1) => (isNum(x) ? (x > 0 ? "+" : "") + (x * 100).toFixed(d) + "%" : "—"),
  pp: (x) => (isNum(x) ? (x > 0 ? "+" : "") + (x * 100).toFixed(1) + "pp" : "—"),
  chg: (x) => (isNum(x) ? (x > 0 ? "+" : "") + x.toFixed(2) + "%" : "—"),
  x: (x, d = 2) => (isNum(x) ? x.toFixed(d) + "×" : "—"),
  n: (x, d = 2) => (isNum(x) ? x.toFixed(d) : "—"),
  int: (x) => (isNum(x) ? Math.round(x).toLocaleString("en-US") : "—"),
  bp: (x) => (isNum(x) ? (x * 1e4).toFixed(1) : "—"),
  fr: (x) => (isNum(x) ? (x * 100).toFixed(3) + "%" : "—"),
  usd: (x) => {
    if (!isNum(x)) return "—";
    const a = Math.abs(x), s = x < 0 ? "-" : "";
    if (a >= 1e9) return s + "$" + (a / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return s + "$" + (a / 1e6).toFixed(1) + "M";
    if (a >= 1e3) return s + "$" + (a / 1e3).toFixed(0) + "K";
    return s + "$" + a.toFixed(0);
  },
  price: (x) => {
    if (!isNum(x)) return "—";
    if (x >= 100) return x.toFixed(2);
    if (x >= 1) return x.toFixed(4);
    return x.toPrecision(4);
  },
};
const signCls = (x) => (isNum(x) ? (x > 0 ? "up" : x < 0 ? "dn" : "") : "muted");
const store = {
  get(k, d) { try { const v = localStorage.getItem("radar." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("radar." + k, JSON.stringify(v)); } catch { /* 无痕模式 */ } },
};
const utc = (s) => (s ? Date.parse(String(s).replace(" ", "T") + (/[zZ]$/.test(s) ? "" : "Z")) : NaN);
function ago(s) {
  const t = utc(s);
  if (!isFinite(t)) return "";
  const m = (Date.now() - t) / 60000;
  if (m < 1) return "刚刚";
  if (m < 60) return `${Math.round(m)} 分钟前`;
  if (m < 48 * 60) return `${Math.round(m / 60)} 小时前`;
  return `${Math.round(m / 1440)} 天前`;
}
function until(s) {
  const t = utc(s);
  if (!isFinite(t)) return "";
  const h = (t - Date.now()) / 3600000;
  if (h <= 0) return "已到期";
  return h < 48 ? `${Math.round(h)} 小时后到期` : `${Math.round(h / 24)} 天后到期`;
}
function localTime(iso) {
  const d = new Date(typeof iso === "number" ? iso : utc(iso) || iso);
  return isFinite(d) ? d.toLocaleString("zh-CN", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : String(iso);
}
const short = (s) => String(s || "").replace(/USDT$/, "");

// ================================================================ 状态
let D = window.RADAR_DATA || null;
let BT = window.RADAR_BT || null;
const S = {
  tab: "opps", search: "", chain: "", hideBoth: false, side: "", market: "",
  sort: store.get("sort", {}), coin: null, showWatch: store.get("showWatch", false),
};
const LIVE = { px: {}, ok: null, at: 0 };
const FEAT = () => (D && D.features) || {};
const coinBy = () => Object.fromEntries((D ? D.coins : []).map((c) => [c.symbol, c]));
function nowPx(sym, fallback) {
  const l = LIVE.px[sym];
  if (l && Date.now() - l.t < 120000) return l.mark;
  const c = D && D.coins.find((x) => x.symbol === sym);
  return (c && isNum(c.price)) ? c.price : fallback;
}

// ================================================================ 信号辅助
const TIER = {
  trade: { name: "可交易", cls: "t-trade", hint: "回测有效的规则" },
  live: { name: "盘中异动", cls: "t-live", hint: "每分钟检查，前向验证中" },
  risk: { name: "风险提示", cls: "t-risk", hint: "给持有者的提醒，不是做空信号" },
  watch: { name: "观察", cls: "t-watch", hint: "回测无效，只作参考" },
};
const SIDE = { long: ["做多", "up"], short: ["偏空", "dn"], none: ["方向未知", "muted"] };
function sigs() { return (D && D.signals) || []; }
function openSigs() { return sigs().filter((s) => s.status === "open"); }
function sigRet(s) {
  const p = nowPx(s.symbol, s.px_now);
  if (!isNum(p) || !isNum(s.entry)) return null;
  const r = p / s.entry - 1;
  return s.side === "long" ? r : s.side === "short" ? -r : r;
}
function sigFilter(list) {
  const q = S.search.trim().toLowerCase();
  return list.filter((s) =>
    (!S.side || (S.side === "long" ? s.side === "long" : s.side !== "long")) &&
    (!S.market || (s.market || []).some((m) => m.includes(S.market))) &&
    (!q || s.symbol.toLowerCase().includes(q) || String(s.name).toLowerCase().includes(q)));
}

function levelBar(s) {
  if (!isNum(s.stop) || !isNum(s.target) || !isNum(s.entry)) return "";
  const p = nowPx(s.symbol, s.px_now);
  const lo = Math.min(s.stop, s.target), hi = Math.max(s.stop, s.target);
  const pos = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
  const longish = s.target > s.stop;
  const pe = pos(s.entry);
  return `<div class="lvl" title="左端止损、右端目标，竖线是入场价，圆点是现价">
    <div class="lvl-track"><span class="lvl-sl" style="left:${longish ? 0 : pe}%;width:${longish ? pe : 100 - pe}%"></span>
      <span class="lvl-tp" style="left:${longish ? pe : 0}%;width:${longish ? 100 - pe : pe}%"></span>
      <span class="lvl-entry" style="left:${pe}%"></span>${isNum(p) ? `<span class="lvl-now" style="left:${pos(p)}%"></span>` : ""}</div>
    <div class="lvl-lab"><span>止损 ${F.price(s.stop)} <em>${F.spct(s.stop / s.entry - 1, 0)}</em></span><span>入场 ${F.price(s.entry)}</span>
      <span>目标 ${F.price(s.target)} <em>${F.spct(s.target / s.entry - 1, 0)}</em></span></div></div>`;
}
function btStrip(s) {
  const b = s.bt;
  if (!b) {
    const pf = ((D && D.perf) || []).find((p) => p.rule === s.rule);
    return `<div class="bt-strip none"><span class="grade g-n">未回测</span><span>盘中规则还没有足够历史回测${pf && pf.n ? `；模拟盘已结算 ${pf.n} 次，胜率 ${F.pct(pf.win, 0)}，平均 ${F.spct(pf.avg)}` : "，看「模拟盘」页的前向成绩"}</span></div>`;
  }
  if (s.tier === "risk") {
    return `<div class="bt-strip"><span class="grade g-${esc(b.grade)}">历史</span>
      <span>同类情况拿着 14 天：中位数 <b class="${signCls(b.h_med)}">${F.spct(b.h_med, 0)}</b>，${F.pct(b.h_down30, 0)} 会跌 30%，但 ${F.pct(b.h_up30, 0)} 途中也涨过 30%</span></div>`;
  }
  return `<div class="bt-strip"><span class="grade g-${esc(b.grade)}" title="${esc(b.text)}">回测 ${esc(b.grade)} · ${esc(b.label)}</span>
    <span>${F.int(b.n)} 笔</span><span>胜率 <b>${F.pct(b.win, 0)}</b></span><span>每笔均值 <b class="${signCls(b.avg)}">${F.spct(b.avg)}</b></span>
    <span>样本外 <b class="${signCls(b.oos_avg)}">${F.spct(b.oos_avg)}</b>（${F.int(b.oos_n)} 笔）</span><span class="muted">随机开仓 ${F.spct(b.base_avg)}</span></div>`;
}
function sizingLine(s) {
  const z = s.sizing;
  if (!z) return "";
  const caps = (z.caps || []).map(([k, v]) => `${k}约 ${F.usd(v)}`).join("，");
  return `<div class="sizing"><b>仓位参考</b>：止损距离 ${F.pct(z.stop_pct, 0)}，按每笔最多亏账户 1% 算，<b>每 1000U 账户开 ${F.int(z.per1000)}U</b>（不加杠杆的名义金额）。${caps ? `单笔别超过流动性上限：${caps}。` : ""}</div>`;
}
function bullets(list, cls) {
  if (!list || !list.length) return "";
  return `<ul class="bl ${cls}">${list.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
}
function ruleNote(s) {
  return `<div class="rule-note"><p>${esc(s.summary || "")}</p>${bullets(s.risks, "warn")}</div>`;
}
function sigCard(s, big = true) {
  const t = TIER[s.tier] || TIER.watch, sd = SIDE[s.side] || SIDE.none;
  const r = sigRet(s), p = nowPx(s.symbol, s.px_now);
  const c = (D.coins || []).find((x) => x.symbol === s.symbol);
  const status = s.kind === "daily" ? (s.active ? "条件仍成立" : "条件已消失 · 跟踪中") : until(s.expires);
  const hdr = `<div class="sc-head"><span class="sym" data-coin="${esc(s.symbol)}">${esc(short(s.symbol))}</span>
      <span class="tier ${t.cls}" title="${esc(t.hint)}">${t.name}</span><span class="side ${sd[1]}">${sd[0]}</span>
      <span class="rule">${esc(s.name || s.rule)}</span><span class="sc-time" title="${esc(localTime(s.created))}">${ago(s.created)}触发 · ${esc(status)}</span></div>`;
  const pxRow = `<div class="sc-px"><span>现价 <b class="num">${F.price(p)}</b>${LIVE.px[s.symbol] ? '<i class="livedot" title="浏览器实时价"></i>' : ""}</span>
      <span>${s.side === "none" ? "之后涨跌" : "浮动"} <b class="num ${signCls(r)}">${F.spct(r)}</b></span>
      ${c ? `<span>24h <b class="num ${signCls(c.chg24)}">${F.chg(c.chg24)}</b></span>` : ""}
      ${isNum(s.lift) ? `<span>翻倍概率 <b class="num">${F.x(s.lift, 1)}</b> 基准</span>` : ""}
      <span class="mk">${(s.market || []).map((m) => `<em>${esc(m)}</em>`).join("")}</span></div>`;
  if (!big) {
    return `<div class="sig mini" data-sig="${esc(s.id)}">${hdr}${pxRow}<p class="sc-sum">${esc((s.reasons || []).join("；"))}</p>
      ${s.caution && s.caution.length ? `<p class="sc-warn">注意：${esc(s.caution.slice(0, 2).join("；"))}</p>` : ""}</div>`;
  }
  return `<div class="sig" data-sig="${esc(s.id)}">${hdr}${pxRow}${levelBar(s)}
    <div class="sc-cols">
      <div><h5>为什么触发</h5>${bullets(s.reasons, "bwhy")}</div>
      <div><h5>数据支撑</h5>${bullets(s.support, "good") || '<p class="muted small">暂无额外加分项</p>'}</div>
      <div><h5>注意事项</h5>${bullets(s.caution, "warn") || '<p class="muted small">没有发现这个币特有的硬伤</p>'}</div>
    </div>
    ${btStrip(s)}${sizingLine(s)}
    <div class="sc-links"><a href="#" data-coin="${esc(s.symbol)}">看详情 →</a>
      <a href="https://www.binance.com/en/futures/${esc(s.symbol)}" target="_blank" rel="noopener">币安合约 ↗</a>
      ${c && c.links && c.links.web3 ? `<a href="${c.links.web3}" target="_blank" rel="noopener">链上持仓 / Alpha ↗</a>` : ""}</div>
  </div>`;
}

// ================================================================ 列定义（表格页）
const C = {
  sym: { label: "币", cls: "l", v: (c) => c.symbol, r: (c) => `<div class="sym-cell"><b>${esc(short(c.symbol))}${sigDot(c.symbol)}</b><span>${esc(c.chain || "")}</span></div>` },
  spark: { label: "30 日", sortable: false, r: (c) => spark(c.px && c.px.c ? c.px.c.slice(-30) : []) },
  i24: { label: "24 小时", sortable: false, r: (c) => spark(c.i24 || []) },
  pump: { label: "暴涨概率", h: "14 天内翻倍", tip: "模型估计：未来 14 天内最高价 ≥ 2 倍的概率", v: (c) => c.p_pump, r: (c) => pbar(c.p_pump, "pump") },
  pumpLift: { label: "×基准", tip: "暴涨概率 ÷ 历史平均暴涨率。≥ 2.5 会触发「可交易」信号", v: (c) => c.pump_lift, r: (c) => `<span class="${isNum(c.pump_lift) && c.pump_lift >= 2.5 ? "hot" : ""}">${F.x(c.pump_lift, 1)}</span>` },
  dump: { label: "下跌概率", h: "14 天跌 30%", tip: "只对距 60 日低点 ≥ 2 倍的币打分", v: (c) => c.p_dump, r: (c) => pbar(c.p_dump, "dump") },
  dumpLift: { label: "×基准", v: (c) => c.dump_lift, r: (c) => F.x(c.dump_lift, 1) },
  flag: { label: "提示", cls: "l", v: (c) => c.flag, r: (c) => flagHtml(c) },
  px: { label: "现价", v: (c) => nowPx(c.symbol, c.price), r: (c) => `<span class="num">${F.price(nowPx(c.symbol, c.price))}</span>` },
  r15: { label: "15 分钟", tip: "最近 15 分钟涨跌（5 分钟 K 线）", v: (c) => c.live && c.live.ret_15m, r: (c) => `<span class="${signCls(c.live && c.live.ret_15m)}">${F.spct(c.live && c.live.ret_15m)}</span>` },
  r1h: { label: "1 小时", v: (c) => c.live && c.live.ret_1h, r: (c) => `<span class="${signCls(c.live && c.live.ret_1h)}">${F.spct(c.live && c.live.ret_1h)}</span>` },
  vm: { label: "放量", tip: "最近 15 分钟成交额 ÷ 过去 24 小时的 15 分钟平均", v: (c) => c.live && c.live.vol_mult, r: (c) => { const v = c.live && c.live.vol_mult; return `<span class="${isNum(v) && v >= 3 ? "hot" : ""}">${F.x(v, 1)}</span>`; } },
  oi1h: { label: "持仓 1h", tip: "合约持仓量 1 小时变化", v: (c) => c.live && c.live.oi_chg_1h, r: (c) => `<span class="${signCls(c.live && c.live.oi_chg_1h)}">${F.spct(c.live && c.live.oi_chg_1h)}</span>` },
  chg24: { label: "24h", v: (c) => c.chg24, r: (c) => `<span class="${signCls(c.chg24)}">${F.chg(c.chg24)}</span>` },
  ret7: { label: "7 日", v: (c) => c.ret7, r: (c) => `<span class="${signCls(c.ret7)}">${F.spct(c.ret7)}</span>` },
  ret30: { label: "30 日", v: (c) => c.ret30, r: (c) => `<span class="${signCls(c.ret30)}">${F.spct(c.ret30)}</span>` },
  low60: { label: "距60日低", tip: "现价 ÷ 60 日最低价。回测里对暴涨最有用的单个因子", v: (c) => c.dist_low60, r: (c) => F.x(c.dist_low60) },
  high90: { label: "距90日高", v: (c) => c.dd_high90, r: (c) => `<span class="${signCls(c.dd_high90)}">${F.spct(c.dd_high90, 0)}</span>` },
  range20: { label: "20日振幅", v: (c) => c.range20, r: (c) => F.pct(c.range20, 0) },
  gls: { label: "散户多空比", tip: "全市场账户多空比（>1 多头账户多）", v: (c) => c.global_ls, r: (c) => F.n(c.global_ls) },
  lsgap: { label: "大户−散户", tip: "大户持仓多空比 − 散户账户多空比；正 = 大户比散户更看多", v: (c) => c.ls_gap, r: (c) => F.n(c.ls_gap) },
  taker: { label: "主动买卖比", tip: "合约主动买入量 ÷ 主动卖出量（3 日均）", v: (c) => c.taker3, r: (c) => F.n(c.taker3) },
  f3: { label: "费率 3 日", h: "基点", tip: "近 3 日平均资金费率，1 基点 = 0.01%", v: (c) => c.funding_3d, r: (c) => `<span class="${signCls(c.funding_3d)}">${F.bp(c.funding_3d)}</span>` },
  fnow: { label: "当前费率", tip: "当前资金费率（每个结算周期）。负 = 空头付钱给多头", v: (c) => livef(c), r: (c) => `<span class="${signCls(livef(c))}">${F.fr(livef(c))}</span>` },
  oivol: { label: "持仓/成交", v: (c) => c.oi_vol, r: (c) => F.n(c.oi_vol) },
  vol330: { label: "放量 3/30", v: (c) => c.vol3_30, r: (c) => F.x(c.vol3_30, 1) },
  oipeak: { label: "持仓/30日峰", v: (c) => c.oi_peak30, r: (c) => F.pct(c.oi_peak30, 0) },
  mcap: { label: "市值", v: (c) => c.mcap, r: (c) => F.usd(c.mcap) },
  fdv: { label: "FDV", v: (c) => c.fdv, r: (c) => F.usd(c.fdv) },
  float: { label: "流通比", v: (c) => c.float_ratio, r: (c) => F.pct(c.float_ratio, 0) },
  holders: { label: "持币人", v: (c) => c.holders, r: (c) => F.int(c.holders) },
  holdersChg: { label: "持币人24h", v: (c) => c.holders_chg, r: (c) => `<span class="${signCls(c.holders_chg)}">${F.spct(c.holders_chg)}</span>` },
  oi: { label: "合约持仓", v: (c) => c.oi, r: (c) => F.usd(c.oi) },
  oimcap: { label: "持仓/市值", v: (c) => c.oi_mcap, r: (c) => F.pct(c.oi_mcap, 0) },
  dexliq: { label: "DEX流动性", v: (c) => c.dex_liq, r: (c) => F.usd(c.dex_liq) },
  oidex: { label: "持仓/DEX", tip: "合约持仓价值 ÷ 链上池子流动性。越高越容易被拉爆或砸穿", v: (c) => c.oi_dex, r: (c) => F.x(c.oi_dex, 1) },
  nsrc: { label: "指数源", tip: "合约指数价格来自几个交易所。越少越容易被操纵", v: (c) => c.n_src, r: (c) => F.int(c.n_src) },
  depth: { label: "±2%深度", v: (c) => (isNum(c.bid2) && isNum(c.ask2) ? c.bid2 + c.ask2 : null), r: (c) => F.usd(isNum(c.bid2) && isNum(c.ask2) ? c.bid2 + c.ask2 : null) },
  ctrl: { label: "控盘度", tip: "前 100 持仓里除去交易所和池子的占比", v: (c) => c.controlled, r: (c) => F.pct(c.controlled) },
  eff: { label: "有效流通", v: (c) => c.eff_float, r: (c) => F.pct(c.eff_float) },
  cex: { label: "交易所持有", v: (c) => c.cex, r: (c) => F.pct(c.cex) },
  cexChg: { label: "交易所24h", v: (c) => c.cex_chg, r: (c) => `<span class="${signCls(c.cex_chg)}">${F.pp(c.cex_chg)}</span>` },
  cluster: { label: "集群占比", tip: "同一个 gas 来源的多个钱包合计持有", v: (c) => c.cluster, r: (c) => F.pct(c.cluster) },
  nclu: { label: "集群数", v: (c) => c.n_clusters, r: (c) => F.int(c.n_clusters) },
  cluChg: { label: "集群24h", v: (c) => c.cluster_chg, r: (c) => `<span class="${signCls(c.cluster_chg)}">${F.pp(c.cluster_chg)}</span>` },
  bundle: { label: "捆绑交易", v: (c) => c.bundle, r: (c) => F.pct(c.bundle) },
  sold: { label: "前排已卖", tip: "前排地址从历史最大持仓卖掉的比例", v: (c) => c.sold, r: (c) => F.pct(c.sold, 0) },
  soldChg: { label: "已卖24h", v: (c) => c.sold_chg, r: (c) => `<span class="${signCls(-(c.sold_chg ?? 0))}">${F.pp(c.sold_chg)}</span>` },
  cost: { label: "现价/大户成本", tip: "< 1 表示前排大户被套，有拉盘动机", v: (c) => c.cost_ratio, r: (c) => F.x(c.cost_ratio) },
  upnl: { label: "前排浮盈", v: (c) => c.holder_upnl, r: (c) => `<span class="${signCls(c.holder_upnl)}">${F.spct(c.holder_upnl)}</span>` },
  inflow: { label: "前排净流入", v: (c) => c.net_inflow, r: (c) => `<span class="${signCls(c.net_inflow)}">${F.usd(c.net_inflow)}</span>` },
  smart: { label: "聪明钱", v: (c) => c.smart_n, r: (c) => F.int(c.smart_n) },
  kol: { label: "KOL", v: (c) => c.kol_n, r: (c) => F.int(c.kol_n) },
  insider: { label: "Insider", v: (c) => c.insider_n, r: (c) => F.int(c.insider_n) },
};
function livef(c) { const l = LIVE.px[c.symbol]; return l && isNum(l.funding) ? l.funding : c.funding; }
function sigDot(sym) {
  const o = openSigs().filter((s) => s.symbol === sym && (s.tier === "trade" || s.tier === "live"));
  return o.length ? `<i class="sigdot ${o.some((s) => s.tier === "trade") ? "trade" : "live"}" title="有 ${o.length} 条进行中的信号"></i>` : "";
}

const TABLE_TABS = {
  pump: { rows: (cs) => cs.filter((c) => !c.running && isNum(c.p_pump)), sort: ["pumpLift", false],
    cols: ["sym", "spark", "pump", "pumpLift", "flag", "px", "r1h", "chg24", "ret7", "low60", "range20", "taker", "f3", "fnow", "ctrl", "sold", "cost", "mcap", "oimcap", "dexliq", "oidex", "nsrc"],
    note: () => `模型估计「未来 14 天最高价 ≥ 2 倍」的概率，历史平均 ${F.pct(D.model.pump_base)}。×基准 ≥ 2.5 的会出现在「机会」页（回测：扣成本后每笔平均 ${btAvg("model_pump")}）。近 7 日已涨超 50% 的不在这里。` },
  dump: { rows: (cs) => cs.filter((c) => c.is_high && isNum(c.p_dump)), sort: ["dump", false],
    cols: ["sym", "spark", "dump", "dumpLift", "flag", "px", "r1h", "chg24", "low60", "high90", "f3", "fnow", "oivol", "taker", "vol330", "oipeak", "cex", "cexChg", "sold", "soldChg", "holdersChg", "mcap"],
    note: () => `只看距 60 日低点 ≥ 2 倍的币。历史上 ${F.pct(D.model.dump_base)} 会在 14 天内跌 30%，但约 ${F.pct(D.model.rebound_base, 0)} 途中会先反抽 30%——回测在这里做空扣成本后亏钱，所以这里只用来提醒「别追高、拿着的考虑止盈」。` },
  move: { rows: (cs) => cs.filter((c) => c.live), sort: ["vm", false],
    cols: ["sym", "i24", "px", "r15", "r1h", "vm", "oi1h", "fnow", "chg24", "pump", "dump", "mcap", "depth", "oidex", "nsrc"],
    note: () => "每分钟更新。放量 = 最近 15 分钟成交额 ÷ 过去 24 小时的 15 分钟平均；≥ 4 倍且 15 分钟涨 ≥ 5% 会触发「盘中拉升启动」。" },
  chain: { rows: (cs) => cs.filter((c) => isNum(c.controlled)), sort: ["ctrl", false],
    cols: ["sym", "ctrl", "eff", "cex", "cexChg", "cluster", "nclu", "cluChg", "bundle", "sold", "soldChg", "cost", "upnl", "inflow", "smart", "kol", "insider", "holders", "holdersChg", "pump", "dump"],
    note: () => "前 100 持仓（币安 Web3 公开数据，每小时）。控盘度可能包含锁仓、跨链桥、质押合约；主链不在这条链上的币会被桥合约「控盘」，不代表庄家。这些因子还在积累历史，尚未回测验证。" },
  all: { rows: (cs) => cs, sort: ["mcap", true],
    cols: ["sym", "spark", "pump", "dump", "px", "r1h", "chg24", "ret7", "ret30", "low60", "mcap", "fdv", "float", "holders", "holdersChg", "oi", "oimcap", "dexliq", "oidex", "depth", "nsrc", "fnow", "ctrl", "cex", "sold"] },
};
const TABS = [
  { id: "opps", label: "机会" },
  { id: "market", label: "市场总览" },
  { id: "move", label: "盘中异动" },
  { id: "pump", label: "暴涨候选" },
  { id: "dump", label: "高位风险" },
  { id: "chain", label: "链上筹码" },
  { id: "funders", label: "同系资金" },
  { id: "backtest", label: "回测" },
  { id: "paper", label: "模拟盘" },
  { id: "alerts", label: "提醒" },
  { id: "all", label: "全部" },
  { id: "help", label: "说明" },
];
function btRule(id) { return BT && BT.rules ? BT.rules.find((r) => r.id === id) : null; }
function btAvg(id) { const r = btRule(id); return r ? F.spct(r.all.avg) : "—"; }

// ================================================================ 小部件
function pbar(p, kind) {
  if (!isNum(p)) return '<span class="muted">—</span>';
  const w = Math.max(2, Math.min(100, p * 100));
  return `<span class="pbar ${kind}"><span class="track"><span class="fill" style="width:${w}%"></span></span><span class="num">${F.pct(p)}</span></span>`;
}
function flagHtml(c) {
  if (!c.flag) return "";
  return `<span class="flag ${c.flag === "已在拉升" ? "run" : ""}">${esc(c.flag.split("：")[0])}</span>`;
}
function spark(ys0) {
  const ys = (ys0 || []).filter(isNum);
  if (ys.length < 2) return '<span class="muted">—</span>';
  const w = 84, h = 24, mn = Math.min(...ys), mx = Math.max(...ys), sp = mx - mn || 1;
  const pts = ys.map((y, i) => `${((i / (ys.length - 1)) * w).toFixed(1)},${(h - 2 - ((y - mn) / sp) * (h - 4)).toFixed(1)}`).join(" ");
  const up = ys[ys.length - 1] >= ys[0];
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="var(--${up ? "good" : "critical"})" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
}
function freshness(k, s) {
  if (!s) return ["无", "bad"];
  const t = s.length <= 10 ? Date.parse(s + "T23:59:59Z") : utc(s);
  if (!isFinite(t)) return [s, ""];
  const m = (Date.now() - t) / 60000;
  const lim = s.length <= 10 ? 48 * 60 : /行情|5分钟/.test(k) ? 4 : /盘口/.test(k) ? 12 : 130;
  return [ago(s), m < lim ? "ok" : m < lim * 3 ? "warn" : "bad"];
}

// ================================================================ 顶栏 / KPI / Tabs
function filtered(cs) {
  const q = S.search.trim().toLowerCase();
  return cs.filter((c) =>
    (!S.chain || c.chain === S.chain) &&
    (!S.hideBoth || !String(c.flag).startsWith("两边都高")) &&
    (!q || c.symbol.toLowerCase().includes(q) || String(c.base).toLowerCase().includes(q) || String(c.contract).toLowerCase().includes(q)));
}
function counts() {
  const o = openSigs(), day = Date.now() - 864e5;
  const pf = (D.perf || []).filter((p) => p.n > 0 && (p.tier === "trade" || p.tier === "live"));
  const nClosed = pf.reduce((a, p) => a + p.n, 0);
  const wins = pf.reduce((a, p) => a + (p.win || 0) * p.n, 0);
  return {
    trade: o.filter((s) => s.tier === "trade").length,
    live: o.filter((s) => s.tier === "live" && utc(s.created) >= day).length,
    risk: o.filter((s) => s.tier === "risk").length,
    alerts24: (D.alerts || []).filter((a) => utc(a.ts) >= day).length,
    move: D.coins.filter((c) => c.live && isNum(c.live.vol_mult) && c.live.vol_mult >= 3).length,
    paperN: nClosed, paperWin: nClosed ? wins / nClosed : null,
  };
}
function renderTop() {
  const chips = Object.entries(D.fresh || {}).map(([k, v]) => {
    const [t, cls] = freshness(k, v);
    return `<span class="chip" title="${esc(k)}：${esc(v || "无")}（UTC）"><span class="dot ${cls}"></span>${esc(k)} ${esc(t)}</span>`;
  }).join("");
  const lv = LIVE.ok === true ? `<span class="chip" title="浏览器每 20 秒直接从币安拉标记价和资金费率"><span class="dot ok pulse"></span>实时价 ${esc(ago(new Date(LIVE.at).toISOString()))}</span>`
    : LIVE.ok === false ? `<span class="chip" title="浏览器连不上币安公开接口（地区限制或网络），价格用数据文件里的"><span class="dot warn"></span>实时价不可用</span>` : "";
  $("#status").innerHTML = lv + chips;
  const n = counts();
  const reg = D.regime || "";
  const regShort = (reg.match(/（(.)）/) || [])[1] || "—";
  const regDev = (reg.match(/([+-][\d.]+%)/) || [])[1] || "";
  $("#kpis").innerHTML = [
    ["可交易信号", n.trade, "条", "回测有效的规则 · 进行中", "opps"],
    ["盘中异动", n.live, "条", "最近 24 小时触发", "move"],
    ["高位风险", n.risk, "个", "持有者注意", "dump"],
    ["模拟盘", n.paperN ? F.pct(n.paperWin, 0) : "—", n.paperN ? "胜率" : "", n.paperN ? `已结算 ${n.paperN} 条信号` : "信号到期后自动结算", "paper"],
    ["大盘环境", regShort, "", regDev ? `BTC 相对 50 日均线 ${regDev}` : "BTC 50 日均线", "market"],
  ].map(([l, v, u, h, go]) => `<div class="kpi" data-goto="${go}"><div class="label">${l}</div><div class="value">${esc(v)}<small>${u}</small></div><div class="hint">${esc(h)}</div></div>`).join("");
  $("#tabs").innerHTML = TABS.map((t) => {
    const b = t.id === "opps" ? n.trade + n.live : t.id === "move" ? n.move : t.id === "dump" ? D.coins.filter((c) => c.is_high).length
      : t.id === "pump" ? D.coins.filter((c) => !c.running && isNum(c.pump_lift) && c.pump_lift >= 2.5).length
      : t.id === "alerts" ? n.alerts24 : t.id === "funders" ? (D.funders || []).length : t.id === "all" ? D.coins.length : null;
    return `<button class="tab ${S.tab === t.id ? "active" : ""}" data-tab="${t.id}" role="tab">${t.label}${b !== null ? `<span class="badge">${b}</span>` : ""}</button>`;
  }).join("");
  const chains = [...new Set(D.coins.map((c) => c.chain).filter(Boolean))].sort();
  const sel = $("#chainFilter");
  if (sel.options.length !== chains.length + 1) sel.innerHTML = '<option value="">全部链</option>' + chains.map((c) => `<option>${esc(c)}</option>`).join("");
  sel.value = S.chain;
}

// ================================================================ 视图
function render() {
  if (!D) { $("#view").innerHTML = '<div class="empty">还没有数据。确认实时采集在运行，数据文件 data/latest.js 已生成。</div>'; return; }
  renderTop();
  const id = S.tab;
  $(".toolbar").style.display = TABLE_TABS[id] || id === "opps" ? "" : "none";
  $("#sigFilters").style.display = id === "opps" ? "" : "none";
  $("#coinFilters").style.display = TABLE_TABS[id] ? "" : "none";
  if (id === "opps") return renderOpps();
  if (id === "market") return renderMarket();
  if (id === "alerts") return renderAlerts();
  if (id === "funders") return renderFunders();
  if (id === "backtest") return renderBacktest();
  if (id === "paper") return renderPaper();
  if (id === "help") return renderHelp();
  renderTable(id);
}

function renderOpps() {
  const o = sigFilter(openSigs());
  const by = (t) => o.filter((s) => s.tier === t);
  const trade = by("trade").sort((a, b) => (b.lift || 0) - (a.lift || 0));
  const live = by("live").sort((a, b) => utc(b.created) - utc(a.created));
  const risk = by("risk").sort((a, b) => utc(b.created) - utc(a.created));
  const watch = by("watch").sort((a, b) => utc(b.created) - utc(a.created));
  $("#rowCount").textContent = `${o.length} 条进行中`;
  const bt = btRule("model_pump");
  $("#view").innerHTML = `
  <div class="intro">
    <b>怎么用这一页：</b>「可交易」来自回测有效的规则${bt ? `（${F.int(bt.all.n)} 笔历史交易，胜率 ${F.pct(bt.all.win, 0)}，扣成本后每笔平均 ${F.spct(bt.all.avg)}，样本外 ${F.spct(bt.oos.avg)}）` : ""}，
    特点是<b>胜率不高、靠少数大涨赚钱</b>：每笔小仓位、多笔分散、严格止损。「盘中异动」每分钟检查，还在前向验证，先看「模拟盘」成绩。
    「风险提示」给拿着币的人看，不是做空信号（回测里做空这些币是亏钱的）。所有内容只是统计参考，不是交易建议。
  </div>
  <section class="sec"><h3>可交易信号 <span class="cnt">${trade.length}</span><span class="sub">按「翻倍概率 ÷ 基准」从高到低</span></h3>
    ${trade.length ? ruleNote(trade[0]) : ""}
    ${trade.length ? `<div class="sig-grid">${trade.map((s) => sigCard(s)).join("")}</div>` : '<div class="empty">现在没有符合条件的可交易信号。没有信号也是信号：等。</div>'}</section>
  <section class="sec"><h3>盘中异动 <span class="cnt">${live.length}</span><span class="sub">每分钟检查 · 同一币同类 3 小时内不重复 · 未回测</span></h3>
    ${live.length ? `<div class="sig-grid mini">${live.map((s) => sigCard(s, false)).join("")}</div>` : '<div class="empty">暂无</div>'}</section>
  <section class="sec"><h3>风险提示 <span class="cnt">${risk.length}</span><span class="sub">持有者注意 · 不建议做空</span></h3>
    ${risk.length ? `<div class="sig-grid mini">${risk.map((s) => sigCard(s, false)).join("")}</div>` : '<div class="empty">暂无</div>'}</section>
  <section class="sec"><h3 class="clickable" id="toggleWatch">观察 <span class="cnt">${watch.length}</span><span class="sub">回测无效的经典形态，只作参考 · ${S.showWatch ? "点击收起" : "点击展开"}</span></h3>
    ${S.showWatch ? (watch.length ? `<div class="sig-grid mini">${watch.map((s) => sigCard(s, false)).join("")}</div>` : '<div class="empty">暂无</div>') : ""}</section>`;
}

function card(c, kind) {
  const p = kind === "pump" ? c.p_pump : c.p_dump, lift = kind === "pump" ? c.pump_lift : c.dump_lift;
  const facts = kind === "pump"
    ? [`24h <span class="${signCls(c.chg24)}">${F.chg(c.chg24)}</span>`, `距低 ${F.x(c.dist_low60, 1)}`, `控盘 ${F.pct(c.controlled, 0)}`]
    : [`费率 <span class="${signCls(c.funding_3d)}">${F.bp(c.funding_3d)}</span>bp`, `距低 ${F.x(c.dist_low60, 1)}`, `已卖 ${F.pct(c.sold, 0)}`];
  return `<div class="card" data-coin="${esc(c.symbol)}">
    <div class="row1"><span class="sym">${esc(short(c.symbol))}${sigDot(c.symbol)}</span><span class="chain">${esc(c.chain || "")}</span>
      <span class="prob" style="color:var(--series-${kind === "pump" ? 1 : 2})">${F.pct(p)}</span></div>
    <div class="row2"><span class="facts">${facts.map((f) => `<span>${f}</span>`).join("")}</span><span class="lift">${F.x(lift, 1)} 基准</span></div>
    <div class="row2">${spark(c.px && c.px.c ? c.px.c.slice(-30) : [])}${flagHtml(c)}</div></div>`;
}
function renderMarket() {
  const cs = D.coins;
  const pump = cs.filter((c) => !c.running && isNum(c.p_pump)).sort((a, b) => b.p_pump - a.p_pump).slice(0, 8);
  const dump = cs.filter((c) => c.is_high && isNum(c.p_dump)).sort((a, b) => b.p_dump - a.p_dump).slice(0, 8);
  const movers = cs.filter((c) => c.live && isNum(c.live.ret_1h)).sort((a, b) => Math.abs(b.live.ret_1h) - Math.abs(a.live.ret_1h)).slice(0, 10);
  const up = cs.filter((c) => isNum(c.chg24) && c.chg24 > 0).length, dn = cs.filter((c) => isNum(c.chg24) && c.chg24 < 0).length;
  const fneg = cs.filter((c) => isNum(livef(c)) && livef(c) < 0).length;
  $("#view").innerHTML = `
  <div class="panel"><h3>今天的市场</h3><div class="mstats">
    <div><span>监控币</span><b>${cs.length}</b></div><div><span>24h 上涨 / 下跌</span><b><span class="up">${up}</span> / <span class="dn">${dn}</span></b></div>
    <div><span>资金费率为负</span><b>${fneg}</b></div><div><span>大盘</span><b>${esc(D.regime || "—")}</b></div>
    <div><span>模型训练于</span><b>${esc(D.model.trained_at || "—")}</b></div></div></div>
  <div class="grid2" style="margin-top:18px">
    <div class="panel"><h3>暴涨候选 · 前 8<span class="more" data-goto="pump">查看全部 →</span></h3>
      <p class="note">14 天内最高价翻倍的模型概率。标「两边都高」的只说明波动大，不说明方向。</p>
      <div class="cards">${pump.map((c) => card(c, "pump")).join("") || '<div class="empty">暂无</div>'}</div></div>
    <div class="panel"><h3>1 小时波动最大<span class="more" data-goto="move">盘中异动 →</span></h3>
      <table class="mini-t"><tbody>${movers.map((c) => `<tr data-coin="${esc(c.symbol)}"><td class="l"><b>${esc(short(c.symbol))}</b></td><td>${spark(c.i24)}</td>
        <td class="n ${signCls(c.live.ret_1h)}">${F.spct(c.live.ret_1h)}</td><td class="n">放量 ${F.x(c.live.vol_mult, 1)}</td><td class="n ${signCls(c.live.oi_chg_1h)}">持仓 ${F.spct(c.live.oi_chg_1h)}</td></tr>`).join("") || '<tr><td class="empty">分钟数据积累中</td></tr>'}</tbody></table>
      <h3 style="margin-top:18px">高位风险 · 前 8<span class="more" data-goto="dump">查看全部 →</span></h3>
      <div class="cards">${dump.map((c) => card(c, "dump")).join("") || '<div class="empty">暂无</div>'}</div></div>
  </div>
  <div class="panel" style="margin-top:18px"><h3>最新提醒<span class="more" data-goto="alerts">全部提醒 →</span></h3>${alertList((D.alerts || []).slice(0, 12))}</div>`;
}
function alertList(al) {
  if (!al.length) return '<div class="empty">最近没有提醒</div>';
  const by = coinBy();
  return `<ul class="alerts">${al.map((a) => {
    const sym = a.symbol.endsWith("USDT") ? a.symbol : a.symbol + "USDT";
    return `<li><span class="t">${esc(localTime(a.ts))}</span><span class="s" ${by[sym] ? `data-coin="${esc(sym)}"` : ""}>${esc(short(a.symbol))}</span>
      <span class="m"><span class="kind ${a.kind.startsWith("链上") ? "chain" : /盘中|费率|持仓|标记/.test(a.kind) ? "live" : ""}">${esc(a.kind)}</span>${esc(a.message)}</span></li>`;
  }).join("")}</ul>`;
}
function renderAlerts() {
  $("#view").innerHTML = `<div class="panel"><h3>近 7 天提醒（${(D.alerts || []).length} 条）</h3>
    <p class="note">盘中（每分钟）：15 分钟涨 ≥ 5% 且放量 ≥ 4 倍（拉升启动）、跌 ≥ 6% 且放量（急跌）、1 小时持仓 +12% 价格不动、资金费率 ≤ −0.10% 或 ≥ +0.10%、标记价偏离指数 ≥ 2%（同一币同类 3 小时内不重复）。
    每小时：1 小时涨跌 ≥ 8% 且成交额 ≥ 前 24 小时均值 4 倍。链上：交易所持仓 24h +3 个百分点、前排已卖 24h +15 个百分点、集群占比 24h −5 个百分点。时间为你电脑的本地时间。</p>
    ${alertList(D.alerts || [])}</div>`;
}
function renderFunders() {
  const fs = D.funders || [];
  const bySym = coinBy();
  $("#view").innerHTML = `<div class="panel"><h3>同系资金</h3>
    <p class="note">同一个地址给多个币的前 100 钱包付过 gas：可能是同一批人在操作这几个币，也可能是做市商、机器人或分发脚本。出现在超过 8 个币里的已排除（多半是交易所出金地址）。用最近一次完整的前 100 明细（约每 6 小时）。</p>
    ${fs.length ? `<div class="table-wrap" style="max-height:none"><table><thead><tr><th class="l">gas 来源地址</th><th>涉及币数</th><th>钱包数</th><th class="l">币（点击查看）</th></tr></thead><tbody>
      ${fs.map((f) => `<tr style="cursor:default"><td class="l num">${esc(f.addr)}</td><td class="n">${f.n_tokens}</td><td class="n">${f.n_wallets}</td>
        <td class="l">${f.coins.map((s) => bySym[s] ? `<a href="#" data-coin="${esc(s)}">${esc(short(s))}</a>` : esc(s)).join("、")}</td></tr>`).join("")}
      </tbody></table></div>` : '<div class="empty">还没有完整的前 100 明细快照。</div>'}</div>`;
}
function renderTable(id) {
  const t = TABLE_TABS[id];
  const rows = filtered(t.rows(D.coins));
  const [key, asc] = S.sort[id] || t.sort;
  const col = C[key];
  if (col && col.v) {
    rows.sort((a, b) => {
      const x = col.v(a), y = col.v(b);
      const nx = x === null || x === undefined || x === "" || (typeof x === "number" && !isFinite(x));
      const ny = y === null || y === undefined || y === "" || (typeof y === "number" && !isFinite(y));
      if (nx && ny) return 0; if (nx) return 1; if (ny) return -1;
      if (typeof x === "string") return asc ? x.localeCompare(y) : y.localeCompare(x);
      return asc ? x - y : y - x;
    });
  }
  $("#rowCount").textContent = `${rows.length} 个币`;
  const head = t.cols.map((k) => {
    const c = C[k];
    const cls = [c.cls || "", k === key ? "sorted" + (asc ? " asc" : "") : ""].join(" ");
    return `<th class="${cls}" data-sort="${c.sortable === false ? "" : k}" ${c.tip ? `data-tip="${esc(c.tip)}"` : ""}>${c.label}${c.tip ? '<span class="q">?</span>' : ""}${c.h ? `<span class="h">${c.h}</span>` : ""}</th>`;
  }).join("");
  const body = rows.map((r) => `<tr data-coin="${esc(r.symbol)}">${t.cols.map((k) => `<td class="${C[k].cls || "n"}">${C[k].r(r)}</td>`).join("")}</tr>`).join("");
  $("#view").innerHTML = (t.note ? `<p class="note">${t.note()}</p>` : "") +
    `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${t.cols.length}" class="empty">没有符合条件的币</td></tr>`}</tbody></table></div>`;
}

// ---------------------------------------------------------------- 回测页
function statRow(label, s, isBase) {
  if (!s || !s.n) return `<tr><td class="l">${label}</td><td colspan="7" class="muted">无交易</td></tr>`;
  return `<tr><td class="l">${label}</td><td class="n">${F.int(s.n)}</td><td class="n">${F.pct(s.win, 0)}</td>
    <td class="n ${signCls(s.avg)}">${F.spct(s.avg)}</td><td class="n ${signCls(s.med)}">${F.spct(s.med)}</td>
    <td class="n">${isNum(s.pf) ? s.pf.toFixed(2) : "—"}</td><td class="n">${F.n(s.days, 1)} 天</td>
    <td class="n ${signCls(s.mdd)}">${isBase ? "" : F.spct(s.mdd, 0)}</td></tr>`;
}
function renderBacktest() {
  if (!BT) { $("#view").innerHTML = '<div class="empty">还没有回测结果。双击 5_backtest.bat（或等每日任务自动跑）。</div>'; return; }
  const order = { trade: 0, watch: 1, risk: 2 };
  const rules = [...BT.rules].sort((a, b) => (order[a.tier] ?? 9) - (order[b.tier] ?? 9));
  $("#view").innerHTML = `
  <div class="intro"><b>回测怎么做的：</b>数据 ${esc(BT.range[0])} ~ ${esc(BT.range[1])}，${BT.n_symbols} 个未上现货的永续（含已下架的，避免幸存者偏差）。
    信号在 UTC 日收盘后产生，按收盘价入场；止损 / 目标按 ATR（14 日平均真实波幅）的倍数，同一天两边都碰到按先止损算；到持有天数上限按收盘离场。
    每笔扣 ${F.pct(BT.cost, 1)} 手续费+滑点，资金费按实际费率计入。<b>${esc(BT.split)} 之后是样本外</b>。
    模型类信号用 walk-forward：每个月只用当时以前的数据重新训练。资金曲线模拟真实账户：每笔用 10% 资金、最多同时持有 10 笔（满仓不加杠杆，信号太多时同一天优先分数高的），按离场日单利累加；表格里的笔数/胜率/均值是全部信号。
    <br><b>局限：</b>日线粒度看不到盘中先碰哪边；滑点按固定值，大资金会更差；14 个月只覆盖一段行情；规则门槛是看过全段结果后定的，样本外也不是完全「没见过」。
    回测有效 ≠ 以后一定有效，所以还有「模拟盘」做前向验证。<span class="muted">生成于 ${esc(BT.generated)}</span></div>
  ${rules.map((r) => {
    const v = r.verdict || {};
    const ho = (r.holder || {}).signal || {}, ha = (r.holder || {}).all || {};
    const t = TIER[r.tier] || TIER.watch;
    return `<section class="panel bt-rule">
      <div class="bt-head"><h3>${esc(r.name)}</h3><span class="tier ${t.cls}">${t.name}</span>
        <span class="side ${(SIDE[r.side] || SIDE.none)[1]}">${r.side === "long" ? "做多" : "做空测试"}</span>
        <span class="grade g-${esc(v.grade)}">${esc(v.grade)} · ${esc(v.label)}</span></div>
      <p class="note">${esc(r.summary)}</p>
      <p class="verdict">${esc(v.text || "")}</p>
      <div class="bt-body">
        <div>
          <table class="bt-t"><thead><tr><th class="l"></th><th>笔数</th><th>胜率</th><th>每笔均值</th><th>中位数</th><th>盈亏比</th><th>平均持有</th><th>最大回撤</th></tr></thead><tbody>
            ${statRow("全部", r.all)}${statRow("样本内", r.is)}${statRow("<b>样本外</b>", r.oos)}${statRow("随机开仓（对照）", (r.base || {}).all, true)}
          </tbody></table>
          <p class="note small">离场参数：止损 ${r.sl_atr}×ATR，目标 ${r.tp_atr}×ATR，最长 ${r.hold} 天。止盈 ${F.pct(r.all.tp_rate, 0)} / 止损 ${F.pct(r.all.sl_rate, 0)} / 到期 ${F.pct(1 - (r.all.tp_rate || 0) - (r.all.sl_rate || 0), 0)}。
            平均盈利 ${F.spct(r.all.avg_win)}，平均亏损 ${F.spct(r.all.avg_loss)}。约每月 ${F.n(r.signals_per_month, 0)} 笔。</p>
          <p class="note small">不设止损、单纯拿 14 天：中位数 ${F.spct(ho.med, 0)}（全部币 ${F.spct(ha.med, 0)}），跌过 30% 的 ${F.pct(ho.down30, 0)}（全部 ${F.pct(ha.down30, 0)}），涨过 30% 的 ${F.pct(ho.up30, 0)}（全部 ${F.pct(ha.up30, 0)}），翻倍过的 ${F.pct(ho.up100, 0)}（全部 ${F.pct(ha.up100, 0)}）。</p>
        </div>
        <div class="chart-box"><div class="ct">资金曲线（每笔 10%，最多同时 10 笔，实际成交 ${F.int(r.all.n_port)} 笔）<b class="${signCls(r.all.total)}">${F.spct(r.all.total, 0)}</b></div>
          ${lineChart({ xs: r.equity.map((e) => e[0]), ys: r.equity.map((e) => e[1]), color: r.all.total >= 0 ? "var(--series-3)" : "var(--critical)", fmt: (v) => F.spct(v, 0), height: 170, zero: true, area: false })}
          <div class="note small">黄色虚线左边样本内，右边样本外（${esc(BT.split)} 起）</div></div>
      </div>
      <details><summary>换不同的止损 / 目标 / 持有天数，结果会怎样？</summary>
        <table class="bt-t"><thead><tr><th class="l">止损×ATR</th><th>目标×ATR</th><th>最长天数</th><th>笔数</th><th>胜率</th><th>每笔均值</th><th>中位数</th><th>样本内</th><th>样本外</th></tr></thead><tbody>
        ${(r.variants || []).map((x) => `<tr><td class="l">${x.sl}</td><td class="n">${x.tp}</td><td class="n">${x.hold}</td><td class="n">${x.n}</td><td class="n">${F.pct(x.win, 0)}</td>
          <td class="n ${signCls(x.avg)}">${F.spct(x.avg)}</td><td class="n ${signCls(x.med)}">${F.spct(x.med)}</td><td class="n ${signCls(x.is)}">${F.spct(x.is)}</td><td class="n ${signCls(x.oos)}">${F.spct(x.oos)}</td></tr>`).join("")}
        </tbody></table><p class="note small">如果换参数后结果一会儿正一会儿负，说明规则不稳；各种参数都赚钱才说明信号本身有用。</p></details>
      <details><summary>按月份 / 最近 40 笔</summary><div class="bt-body">
        <table class="bt-t"><thead><tr><th class="l">月份</th><th>笔数</th><th>每笔均值</th><th>胜率</th></tr></thead><tbody>
          ${(r.monthly || []).map((m) => `<tr><td class="l">${esc(m[0])}</td><td class="n">${m[1]}</td><td class="n ${signCls(m[2])}">${F.spct(m[2])}</td><td class="n">${F.pct(m[3], 0)}</td></tr>`).join("")}</tbody></table>
        <table class="bt-t"><thead><tr><th class="l">币</th><th>入场</th><th>离场</th><th>天</th><th>结果</th><th>收益</th></tr></thead><tbody>
          ${(r.recent || []).slice().reverse().map((x) => `<tr><td class="l">${esc(short(x.s))}</td><td class="n">${esc(x.d.slice(5))}</td><td class="n">${esc(x.x.slice(5))}</td><td class="n">${x.days}</td><td class="n">${esc(x.why)}</td><td class="n ${signCls(x.r)}">${F.spct(x.r)}</td></tr>`).join("")}</tbody></table>
      </div></details>
    </section>`;
  }).join("")}`;
}

// ---------------------------------------------------------------- 模拟盘
const ST = { open: "进行中", tp: "止盈", sl: "止损", expired: "到期" };
function renderPaper() {
  const pf = (D.perf || []).filter((p) => p.n || p.open);
  const all = sigs();
  const closed = all.filter((s) => s.status !== "open").sort((a, b) => utc(b.closed_at) - utc(a.closed_at));
  const open = all.filter((s) => s.status === "open" && (s.tier === "trade" || s.tier === "live")).sort((a, b) => utc(b.created) - utc(a.created));
  const row = (s) => {
    const r = s.status === "open" ? sigRet(s) : s.ret;
    const t = TIER[s.tier] || TIER.watch;
    return `<tr data-coin="${esc(s.symbol)}"><td class="l"><b>${esc(short(s.symbol))}</b></td><td class="l">${esc(s.name || s.rule)}</td>
      <td class="l"><span class="tier ${t.cls}">${t.name}</span></td>
      <td class="n">${esc(localTime(s.created))}</td><td class="n">${F.price(s.entry)}</td><td class="n">${F.price(s.stop)}</td><td class="n">${F.price(s.target)}</td>
      <td class="n">${s.status === "open" ? F.price(nowPx(s.symbol, s.px_now)) : F.price(s.exit)}</td>
      <td class="n">${esc(ST[s.status] || s.status)}</td><td class="n ${signCls(r)}">${F.spct(r)}</td>
      <td class="n up">${F.spct(s.mfe)}</td><td class="n dn">${F.spct(s.mae)}</td></tr>`;
  };
  const head = `<thead><tr><th class="l">币</th><th class="l">规则</th><th class="l">类型</th><th>触发时间</th><th>入场</th><th>止损</th><th>目标</th><th>现价/离场</th><th>状态</th><th>收益</th><th title="期间最大浮盈">最大浮盈</th><th title="期间最大浮亏">最大浮亏</th></tr></thead>`;
  $("#view").innerHTML = `
  <div class="intro"><b>模拟盘 = 前向验证。</b>每条信号触发时按当时的标记价记入场，之后每分钟用最新价格和 5 分钟 K 线检查止损 / 目标 / 到期，
    扣 0.2% 成本（资金费暂未计入）。这是以后接 API 自动下单之前最重要的一步：<b>回测好看、模拟盘也持续赚钱的规则，才值得用真钱自动执行。</b>
    「风险提示」和「方向未知」类只记录之后的涨跌，用来检验提示准不准。</div>
  <div class="panel"><h3>各规则前向成绩</h3><div class="table-wrap" style="max-height:none"><table>
    <thead><tr><th class="l">规则</th><th class="l">类型</th><th>进行中</th><th>已结算</th><th>胜率</th><th>平均</th><th>中位数</th><th>止盈</th><th>止损</th><th>回测每笔均值</th></tr></thead><tbody>
    ${pf.length ? pf.map((p) => { const t = TIER[p.tier] || TIER.watch; return `<tr style="cursor:default"><td class="l">${esc(p.name)}</td><td class="l"><span class="tier ${t.cls}">${t.name}</span></td>
      <td class="n">${p.open}</td><td class="n">${p.n}</td><td class="n">${F.pct(p.win, 0)}</td><td class="n ${signCls(p.avg)}">${F.spct(p.avg)}</td><td class="n ${signCls(p.med)}">${F.spct(p.med)}</td>
      <td class="n">${p.tp}</td><td class="n">${p.sl}</td><td class="n">${btRule(p.rule) ? F.spct(btRule(p.rule).all.avg) : "未回测"}</td></tr>`; }).join("") : '<tr><td colspan="10" class="empty">还没有信号</td></tr>'}
    </tbody></table></div><p class="note small">「可交易」信号最长持有 14 天，所以前两周基本只有「进行中」。至少积累 30 笔以上已结算再下结论。</p></div>
  <div class="panel" style="margin-top:18px"><h3>进行中（可交易 + 盘中）<span class="cnt">${open.length}</span></h3><div class="table-wrap"><table>${head}<tbody>${open.map(row).join("") || '<tr><td colspan="12" class="empty">无</td></tr>'}</tbody></table></div></div>
  <div class="panel" style="margin-top:18px"><h3>最近 10 天已结算<span class="cnt">${closed.length}</span></h3><div class="table-wrap"><table>${head}<tbody>${closed.map(row).join("") || '<tr><td colspan="12" class="empty">还没有到期的信号</td></tr>'}</tbody></table></div></div>`;
}

// ---------------------------------------------------------------- 说明
function renderHelp() {
  const cd = D.cadence || {};
  $("#view").innerHTML = `<div class="help">
  <div class="panel"><h3>这个面板是做什么的</h3>
    <p>盯住「币安 Alpha 上有、有 U 本位永续合约、还没上币安现货」的币（现在 ${D.coins.length} 个）。这类币市值小、筹码集中、经常被拉盘或砸盘。面板做三件事：</p>
    <ol><li><b>挖掘</b>：每天用 14 个月的历史训练模型，找出接下来 14 天最可能大涨的币；每分钟扫描盘中放量、持仓暴增、资金费率极端。</li>
      <li><b>提醒并说明理由</b>：每条信号写清为什么触发、哪些数据支持、哪些地方要小心、参考止损目标和仓位。</li>
      <li><b>验证</b>：每条规则都有历史回测；每条信号都进模拟盘，到期自动结算，积累真实的前向成绩。</li></ol></div>
  <div class="panel"><h3>数据多久更新</h3><table class="bt-t"><tbody>
    <tr><td class="l">价格、资金费率、持仓量、5 分钟 K 线、盘中信号</td><td class="l">每 ${cd.tick_s || 60} 秒（本地）</td></tr>
    <tr><td class="l">盘口深度</td><td class="l">每 ${cd.depth_min || 5} 分钟</td></tr>
    <tr><td class="l">链上筹码（前 100 持仓）</td><td class="l">每 ${cd.chain_min || 60} 分钟（非官方接口，太频繁会被限制）</td></tr>
    <tr><td class="l">日线因子、模型、回测</td><td class="l">每天 UTC 01:00 后（日线要收盘才有意义）</td></tr>
    <tr><td class="l">公网版（GitHub Pages）</td><td class="l">每 ${cd.publish_min || 10} 分钟发布一次；页面另外每 20 秒从币安直接拉实时价</td></tr></tbody></table>
    <p class="note">全部用币安和币安 Web3 的免费公开接口，不需要任何 Key。</p></div>
  <div class="panel"><h3>信号类型</h3><table class="bt-t"><tbody>
    <tr><td class="l"><span class="tier t-trade">可交易</span></td><td class="l">规则在历史回测里扣除成本后样本内、样本外都赚钱，并且跑赢随机开仓。目前只有「暴涨模型高分」达到这个标准。</td></tr>
    <tr><td class="l"><span class="tier t-live">盘中异动</span></td><td class="l">每分钟检查的短线信号。还没有足够的分钟级历史回测，先看模拟盘成绩。</td></tr>
    <tr><td class="l"><span class="tier t-risk">风险提示</span></td><td class="l">提醒持有者：下跌概率高、放量急跌、费率过热。<b>不是做空信号</b>：回测里做空这批币是亏钱的（反抽太猛）。</td></tr>
    <tr><td class="l"><span class="tier t-watch">观察</span></td><td class="l">突破、负费率、低位加仓等经典形态。回测在这批币上扣成本后不赚钱，只作参考。</td></tr></tbody></table></div>
  <div class="panel"><h3>名词</h3><dl class="gloss">
    <dt>×基准</dt><dd>模型概率 ÷ 历史平均概率。比如暴涨基准 5.7%，模型给 17%，就是 3 倍基准。</dd>
    <dt>资金费率</dt><dd>永续合约每 4 或 8 小时多空之间互相付的钱。正 = 多头付给空头（多头拥挤）；负 = 空头付给多头（空头拥挤）。1 基点 = 0.01%。</dd>
    <dt>持仓量（OI）</dt><dd>合约未平仓的总量。价格不动、持仓暴增 = 有大资金在建仓。</dd>
    <dt>主动买卖比</dt><dd>吃单买入量 ÷ 吃单卖出量。&lt; 1 表示卖方更主动。</dd>
    <dt>ATR</dt><dd>14 日平均真实波幅，衡量这个币一天通常波动多少。止损目标用它的倍数，波动大的币止损也更宽。</dd>
    <dt>样本外</dt><dd>回测里最后 30% 的时间。规则和参数没有用这段数据训练，成绩更接近真实。</dd>
    <dt>盈亏比（PF）</dt><dd>总盈利 ÷ 总亏损。&gt; 1 才赚钱。</dd>
    <dt>控盘度 / 集群</dt><dd>前 100 持仓里除去交易所和池子的占比；集群 = 同一个 gas 来源地址的多个钱包。</dd>
    <dt>现价/大户成本</dt><dd>&lt; 1 表示前排大户被套，有拉盘动机；很高表示大户浮盈大，可能随时卖。</dd>
    <dt>持仓/DEX</dt><dd>合约持仓价值 ÷ 链上池子流动性。越高，合约越容易被链上小资金带动（插针、爆仓）。</dd>
    <dt>合约 vs Alpha 现货</dt><dd>做多两边都可以：合约可以加杠杆但要付资金费、会被强平；Alpha 现货（币安钱包 / Alpha 区）不会爆仓，但链上池子薄时滑点大。做空只能用合约。</dd></dl></div>
  <div class="panel"><h3>怎么用信号（建议）</h3><ol>
    <li>只把「可交易」当候选，先看「注意事项」里有没有硬伤（指数源少、持仓远大于池子、大户已卖一半…）。</li>
    <li>按「仓位参考」下单：每笔最多亏账户 1%。这个规则胜率约 4 成，连亏 5~8 笔很正常。</li>
    <li>入场同时挂好止损；到「最长持有」时间没到目标就走。</li>
    <li>同时持有多个、分散到不同的币，单个币别超过账户 5%。</li>
    <li>每周看一次「模拟盘」：如果前向成绩明显差于回测，停用这条规则。</li></ol></div>
  <div class="panel"><h3>下一步：自动交易</h3>
    <p>信号已经带有方向、入场、止损、目标和持有时间，存放在数据库 signals 表里，自动下单模块只需读取「进行中 + 可交易」的信号。建议的上线顺序：</p>
    <ol><li>模拟盘积累至少 4~8 周、30 笔以上已结算信号，成绩和回测一致；</li>
      <li>先用币安合约测试网（testnet）跑下单程序，核对止损止盈单、断线重连、重复下单保护；</li>
      <li>真钱小额：API Key 只开「合约交易」、不开提现、绑定 IP 白名单，单笔和总仓位都设上限；</li>
      <li>每天自动对账：程序记录的持仓 = 交易所实际持仓。</li></ol></div>
  <p class="note">所有内容都是基于公开数据的统计参考，不是投资建议。加密货币、尤其是小市值合约，可能在几分钟内归零或翻倍。</p></div>`;
}

// ================================================================ 图表（SVG，带悬停十字线）
let chartSeq = 0;
const CHARTS = {};
function lineChart({ xs, ys, color = "var(--series-1)", fmt = F.price, height = 150, area = true, zero = false }) {
  const pts = xs.map((x, i) => [x, ys[i]]).filter((p) => isNum(p[1]));
  if (pts.length < 2) return '<div class="empty" style="padding:20px">数据不足</div>';
  const id = "ch" + (++chartSeq), W = 340, H = height, L = 6, R = 60, T = 8, B = 20;
  let mn = Math.min(...pts.map((p) => p[1])), mx = Math.max(...pts.map((p) => p[1]));
  if (zero) { mn = Math.min(mn, 0); mx = Math.max(mx, 0); }
  if (mn === mx) { mn -= 1; mx += 1; }
  const pad = (mx - mn) * 0.08; mn -= pad; mx += pad;
  const X = (i) => L + (i / (pts.length - 1)) * (W - L - R), Y = (v) => T + (1 - (v - mn) / (mx - mn)) * (H - T - B);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p[1]).toFixed(1)}`).join("");
  const ticks = [mn + (mx - mn) * 0.15, (mn + mx) / 2, mx - (mx - mn) * 0.15];
  const xl = [0, Math.floor((pts.length - 1) / 2), pts.length - 1];
  CHARTS[id] = { pts, X, Y, fmt, W, H, T, B };
  const split = zero && BT && BT.split && typeof pts[0][0] === "string" && pts[0][0].length === 10 ? pts.findIndex((p) => p[0] > BT.split) : -1;
  return `<svg class="chart" id="${id}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">
    <g class="grid">${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/>`).join("")}</g>
    ${zero && mn < 0 ? `<line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--text-tertiary)" stroke-width="1"/>` : ""}
    ${split > 0 ? `<line x1="${X(split)}" x2="${X(split)}" y1="${T}" y2="${H - B}" stroke="var(--warning)" stroke-dasharray="4 3"/>` : ""}
    ${area ? `<path d="${d}L${X(pts.length - 1)},${H - B}L${X(0)},${H - B}Z" fill="${color}" opacity=".10"/>` : ""}
    <path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <g class="axis">${ticks.map((v) => `<text x="${W - R + 6}" y="${Y(v) + 3}">${esc(fmt(v))}</text>`).join("")}
      ${xl.map((i, k) => `<text x="${X(i)}" y="${H - 5}" text-anchor="${k === 0 ? "start" : k === 2 ? "end" : "middle"}">${esc(String(pts[i][0]).slice(5))}</text>`).join("")}</g>
    <line class="crosshair" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
    <circle class="hdot" r="4" fill="${color}" stroke="var(--surface-2)" stroke-width="2" visibility="hidden"/>
    <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent" data-chart="${id}"/>
  </svg>`;
}
function barChart({ xs, ys, fmt = F.bp, height = 120 }) {
  const pts = xs.map((x, i) => [x, ys[i]]).filter((p) => isNum(p[1]));
  if (!pts.length) return '<div class="empty" style="padding:20px">数据不足</div>';
  const id = "ch" + (++chartSeq), W = 340, H = height, L = 6, R = 52, T = 8, B = 20;
  let mn = Math.min(0, ...pts.map((p) => p[1])), mx = Math.max(0, ...pts.map((p) => p[1]));
  if (mn === mx) mx = 1e-6;
  const bw = (W - L - R) / pts.length;
  const X = (i) => L + i * bw + bw / 2, Y = (v) => T + (1 - (v - mn) / (mx - mn)) * (H - T - B);
  CHARTS[id] = { pts, X, Y, fmt, W, H, T, B };
  const bars = pts.map((p, i) => {
    const y0 = Y(0), y1 = Y(p[1]);
    return `<rect x="${L + i * bw + 1}" width="${Math.max(1, bw - 2)}" y="${Math.min(y0, y1)}" height="${Math.max(1, Math.abs(y1 - y0))}" rx="2" fill="var(--${p[1] >= 0 ? "div-pos" : "div-neg"})"/>`;
  }).join("");
  return `<svg class="chart" id="${id}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">
    <line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--text-tertiary)"/>${bars}
    <g class="axis"><text x="${W - R + 6}" y="${Y(mx) + 8}">${esc(fmt(mx))}</text><text x="${W - R + 6}" y="${Y(mn)}">${esc(fmt(mn))}</text>
      <text x="${L}" y="${H - 5}">${esc(String(pts[0][0]).slice(5))}</text><text x="${W - R}" y="${H - 5}" text-anchor="end">${esc(String(pts[pts.length - 1][0]).slice(5))}</text></g>
    <line class="crosshair" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
    <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent" data-chart="${id}"/>
  </svg>`;
}
function chartHover(e) {
  const tip = $("#tip");
  const th = e.target.closest && e.target.closest("[data-tip]");
  if (th) {
    tip.innerHTML = esc(th.dataset.tip);
    tip.classList.add("show", "wrap");
    tip.style.left = Math.min(window.innerWidth - 300, e.clientX + 12) + "px";
    tip.style.top = e.clientY + 18 + "px";
    return;
  }
  tip.classList.remove("wrap");
  const r = e.target.closest && e.target.closest("[data-chart]");
  document.querySelectorAll(".chart .crosshair, .chart .hdot").forEach((el) => el.setAttribute("visibility", "hidden"));
  if (!r) { tip.classList.remove("show"); return; }
  const id = r.dataset.chart, c = CHARTS[id], svg = document.getElementById(id);
  if (!c || !svg) return;
  const box = svg.getBoundingClientRect();
  const sx = ((e.clientX - box.left) / box.width) * c.W;
  let best = 0, bd = Infinity;
  c.pts.forEach((p, i) => { const dd = Math.abs(c.X(i) - sx); if (dd < bd) { bd = dd; best = i; } });
  const p = c.pts[best], x = c.X(best);
  const ch = svg.querySelector(".crosshair"); ch.setAttribute("x1", x); ch.setAttribute("x2", x); ch.setAttribute("visibility", "visible");
  const dot = svg.querySelector(".hdot");
  if (dot) { dot.setAttribute("cx", x); dot.setAttribute("cy", c.Y(p[1])); dot.setAttribute("visibility", "visible"); }
  tip.innerHTML = `<span class="tk">${esc(p[0])}</span><b class="num">${esc(c.fmt(p[1]))}</b>`;
  tip.style.left = Math.min(window.innerWidth - 160, e.clientX + 14) + "px";
  tip.style.top = e.clientY - 34 + "px";
  tip.classList.add("show");
}

// ================================================================ 详情抽屉
function whyBlock(list, title, posTxt, negTxt) {
  if (!list || !list.length) return "";
  const mx = Math.max(0.2, ...list.map((w) => Math.abs(w[1] || 0)));
  const fe = FEAT();
  return `<div><h4>${title}</h4>${list.map(([f, v, raw]) => {
    const w = Math.min(50, (Math.abs(v || 0) / mx) * 50);
    const pos = (v || 0) >= 0;
    return `<div class="why-row" title="${esc(fe[f] || f)}：${pos ? posTxt : negTxt}"><span class="nm">${esc(fe[f] || f)}</span>
      <span class="why-bar"><span class="mid"></span><span class="b" style="${pos ? `left:50%` : `left:${50 - w}%`};width:${w}%;background:var(--${pos ? "div-pos" : "div-neg"})"></span></span>
      <span class="val">${isNum(raw) ? (Math.abs(raw) >= 100 ? raw.toFixed(0) : raw.toPrecision(3)) : "—"}</span></div>`;
  }).join("")}<p class="note" style="margin-top:6px">蓝色往右 = ${posTxt}，红色往左 = ${negTxt}。右边数字是该因子当前值。</p></div>`;
}
function openCoin(sym, push = true) {
  const c = D && D.coins.find((x) => x.symbol === sym);
  if (!c) return;
  S.coin = sym;
  if (push) updateHash();
  const st = (k, v) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div></div>`;
  const px = c.px || { d: [], c: [], v: [] };
  const oi = c.oi_hist || { d: [], oi: [], gls: [] };
  const fh = c.fund_hist || { d: [], f: [] };
  const chh = c.chain_hist;
  const lv = c.live || {};
  const last = (a) => (a && a.length ? a[a.length - 1] : null);
  const mySigs = sigs().filter((s) => s.symbol === sym && s.status === "open");
  const i24 = c.i24 || [];
  const gen = utc(D.generated) || Date.now();
  const i24x = i24.map((_, i) => localTime(gen - (i24.length - 1 - i) * 900000));
  const holders = (c.top_holders || []).map((h, i) => `<tr><td class="n muted">${i + 1}</td>
      <td class="num" title="${esc(h.a)}">${esc(h.a.slice(0, 6) + "…" + h.a.slice(-4))}</td>
      <td class="n">${F.pct(h.p / 100, 2)}</td>
      <td>${h.l ? `<span class="tag cex">${esc(h.l)}</span>` : ""}${(h.t || []).map((t) => `<span class="tag">${esc(t)}</span>`).join("")}${h.g ? `<span class="tag grp" title="同一 gas 来源">集群 ${esc(h.g)}</span>` : ""}</td></tr>`).join("");
  $("#drawerBody").innerHTML = `
    <div class="d-head"><h2>${esc(short(c.symbol))}</h2>${flagHtml(c)}
      <span class="d-px num">${F.price(nowPx(c.symbol, c.price))}${LIVE.px[c.symbol] ? '<i class="livedot"></i>' : ""}</span>
      <button class="icon-btn close" id="closeDrawer" aria-label="关闭">✕</button></div>
    <div class="d-sub"><span>${esc(c.chain || "")}</span>${c.contract ? `<code title="点击复制" data-copy="${esc(c.contract)}">${esc(c.contract.slice(0, 10) + "…" + c.contract.slice(-6))}</code>` : ""}
      ${c.links.futures ? `<a href="${c.links.futures}" target="_blank" rel="noopener">币安合约 ↗</a>` : ""}
      ${c.links.web3 ? `<a href="${c.links.web3}" target="_blank" rel="noopener">链上持仓 / Alpha ↗</a>` : ""}
      ${c.stale_days ? `<span class="flag">日线数据滞后 ${c.stale_days} 天</span>` : ""}</div>
    ${mySigs.length ? `<div class="d-section"><h4>进行中的信号（${mySigs.length}）</h4>${mySigs.map((s) => sigCard(s, s.tier === "trade")).join("")}</div>` : ""}
    <div class="d-probs">
      <div class="d-prob"><div class="k">14 天内翻倍概率</div><div class="v" style="color:var(--series-1)">${c.running ? "—" : F.pct(c.p_pump)}</div>
        <div class="h">${c.running ? "近 7 日已涨超 50%，不打分" : `${F.x(c.pump_lift, 1)} 历史基准（${F.pct(D.model.pump_base)}）${isNum(c.pump_lift) && c.pump_lift >= 2.5 ? " · 达到可交易门槛" : ""}`}</div></div>
      <div class="d-prob"><div class="k">14 天内跌 30% 概率</div><div class="v" style="color:var(--series-2)">${c.is_high ? F.pct(c.p_dump) : "—"}</div>
        <div class="h">${c.is_high ? `${F.x(c.dump_lift, 1)} 历史基准（${F.pct(D.model.dump_base)}）` : "只对距 60 日低点 ≥ 2 倍的币打分"}</div></div>
    </div>
    <div class="d-section"><h4>盘中（每分钟）</h4><div class="stats">
      ${st("15 分钟", `<span class="${signCls(lv.ret_15m)}">${F.spct(lv.ret_15m)}</span>`)}${st("1 小时", `<span class="${signCls(lv.ret_1h)}">${F.spct(lv.ret_1h)}</span>`)}${st("4 小时", `<span class="${signCls(lv.ret_4h)}">${F.spct(lv.ret_4h)}</span>`)}${st("放量（15 分钟）", F.x(lv.vol_mult, 1))}
      ${st("主动买入占比", F.pct(lv.taker_buy_15m, 0))}${st("持仓 15 分钟", `<span class="${signCls(lv.oi_chg_15m)}">${F.spct(lv.oi_chg_15m)}</span>`)}${st("持仓 1 小时", `<span class="${signCls(lv.oi_chg_1h)}">${F.spct(lv.oi_chg_1h)}</span>`)}${st("标记价/指数", F.spct(lv.premium, 2))}
    </div>
    ${i24.length > 4 ? `<div class="chart-box" style="margin-top:12px"><div class="ct">最近 24 小时（15 分钟一个点）<b>${F.price(last(i24))}</b></div>${lineChart({ xs: i24x, ys: i24, color: "var(--series-1)", height: 130 })}</div>` : ""}</div>
    <div class="d-section"><h4>行情与合约</h4><div class="stats">
      ${st("24h", `<span class="${signCls(c.chg24)}">${F.chg(c.chg24)}</span>`)}${st("7 日", `<span class="${signCls(c.ret7)}">${F.spct(c.ret7)}</span>`)}${st("30 日", `<span class="${signCls(c.ret30)}">${F.spct(c.ret30)}</span>`)}${st("日波动（ATR）", F.pct(c.atr_pct, 1))}
      ${st("距 60 日低点", F.x(c.dist_low60))}${st("距 90 日高点", F.spct(c.dd_high90, 0))}${st("市值 / FDV", `${F.usd(c.mcap)} / ${F.usd(c.fdv)}`)}${st("流通比", F.pct(c.float_ratio, 0))}
      ${st("合约持仓", F.usd(c.oi))}${st("持仓/市值", F.pct(c.oi_mcap, 0))}${st("当前费率", F.fr(livef(c)))}${st("散户多空比", F.n(c.global_ls))}
      ${st("DEX 流动性", F.usd(c.dex_liq))}${st("持仓/DEX", F.x(c.oi_dex, 1))}${st("±2% 深度", F.usd(isNum(c.bid2) && isNum(c.ask2) ? c.bid2 + c.ask2 : null))}${st("指数源 / 最大权重", `${F.int(c.n_src)} / ${F.pct(c.max_w, 0)}`)}
    </div></div>
    <div class="d-section"><h4>走势</h4><div class="charts2">
      <div class="chart-box"><div class="ct">价格（日收盘，90 天）<b>${F.price(last(px.c))}</b></div>${lineChart({ xs: px.d, ys: px.c, color: "var(--series-1)" })}</div>
      <div class="chart-box"><div class="ct">合约持仓价值（90 天）<b>${F.usd(last(oi.oi))}</b></div>${lineChart({ xs: oi.d, ys: oi.oi, color: "var(--series-7)", fmt: F.usd })}</div>
      <div class="chart-box"><div class="ct">每日资金费合计（30 天，基点）<b>${F.bp(last(fh.f))}</b></div>${barChart({ xs: fh.d, ys: fh.f })}</div>
      <div class="chart-box"><div class="ct">全市场账户多空比（90 天）<b>${F.n(last(oi.gls))}</b></div>${lineChart({ xs: oi.d, ys: oi.gls, color: "var(--series-3)", fmt: (v) => v.toFixed(2), area: false })}</div>
    </div></div>
    <div class="d-section"><h4>模型为什么这样打分</h4><div class="why">
      ${c.running ? "" : whyBlock(c.why_pump, "翻倍概率：贡献最大的因子", "推高翻倍概率", "压低翻倍概率")}
      ${c.is_high ? whyBlock(c.why_dump, "下跌概率：贡献最大的因子", "推高下跌概率", "压低下跌概率") : ""}
    </div></div>
    <div class="d-section"><h4>链上筹码</h4>${isNum(c.controlled) ? `<div class="stats">
      ${st("控盘度", F.pct(c.controlled))}${st("有效流通", F.pct(c.eff_float))}${st("交易所持有", `${F.pct(c.cex)} <span class="${signCls(c.cex_chg)}" style="font-size:11px">${F.pp(c.cex_chg)}</span>`)}${st("池子", F.pct(c.pool))}
      ${st("集群占比 / 数量", `${F.pct(c.cluster)} / ${F.int(c.n_clusters)}`)}${st("最大集群", F.pct(c.max_cluster))}${st("捆绑交易", F.pct(c.bundle))}${st("新钱包", F.pct(c.new_wallet))}
      ${st("前排已卖", `${F.pct(c.sold, 0)} <span class="${signCls(-(c.sold_chg ?? 0))}" style="font-size:11px">${F.pp(c.sold_chg)}</span>`)}${st("现价/大户成本", F.x(c.cost_ratio))}${st("前排浮盈", F.spct(c.holder_upnl))}${st("前排净流入", F.usd(c.net_inflow))}
      ${st("持币人", `${F.int(c.holders)} <span class="${signCls(c.holders_chg)}" style="font-size:11px">${F.spct(c.holders_chg)}</span>`)}${st("聪明钱", F.int(c.smart_n))}${st("KOL", F.int(c.kol_n))}${st("Insider", F.int(c.insider_n))}
    </div>
    ${chh && chh.t.length > 1 ? `<div class="charts2" style="margin-top:14px">
      <div class="chart-box"><div class="ct">交易所持有（7 天，每小时）<b>${F.pct((last(chh.cex) ?? NaN) / 100)}</b></div>${lineChart({ xs: chh.t, ys: chh.cex.map((v) => (isNum(v) ? v / 100 : null)), color: "var(--series-1)", fmt: (v) => F.pct(v), height: 120 })}</div>
      <div class="chart-box"><div class="ct">前排已卖比例（7 天）<b>${F.pct(last(chh.sold), 0)}</b></div>${lineChart({ xs: chh.t, ys: chh.sold, color: "var(--series-2)", fmt: (v) => F.pct(v, 0), height: 120 })}</div>
    </div>` : `<p class="note" style="margin-top:8px">链上历史曲线需要积累几个小时以上才会显示。</p>`}` : '<p class="note">暂无链上数据（该链或该币不支持）。</p>'}</div>
    ${holders ? `<div class="d-section"><h4>前 20 持仓（最近一次明细快照）</h4><div class="table-wrap" style="max-height:none">
      <table class="holders"><tbody>${holders}</tbody></table></div></div>` : ""}
  `;
  $("#drawer").classList.add("open");
  $("#drawer").setAttribute("aria-hidden", "false");
  $("#scrim").classList.add("open");
}
function closeCoin() {
  S.coin = null; updateHash();
  $("#drawer").classList.remove("open");
  $("#drawer").setAttribute("aria-hidden", "true");
  $("#scrim").classList.remove("open");
  $("#tip").classList.remove("show");
}

// ================================================================ 路由 / 事件
function updateHash() {
  const p = new URLSearchParams();
  if (S.tab !== "opps") p.set("tab", S.tab);
  if (S.coin) p.set("coin", S.coin);
  const h = p.toString();
  history.replaceState(null, "", h ? "#" + h : location.pathname + location.search);
}
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const t = p.get("tab");
  if (t && TABS.some((x) => x.id === t)) S.tab = t;
  return p.get("coin");
}
function goTab(id) { S.tab = id; updateHash(); render(); window.scrollTo({ top: 0 }); }
document.addEventListener("click", (e) => {
  const tab = e.target.closest("[data-tab]");
  if (tab) { goTab(tab.dataset.tab); return; }
  const go = e.target.closest("[data-goto]");
  if (go) { goTab(go.dataset.goto); return; }
  if (e.target.closest("#toggleWatch")) { S.showWatch = !S.showWatch; store.set("showWatch", S.showWatch); render(); return; }
  const th = e.target.closest("th[data-sort]");
  if (th && th.dataset.sort) {
    const t = TABLE_TABS[S.tab], k = th.dataset.sort;
    const cur = S.sort[S.tab] || t.sort;
    S.sort[S.tab] = cur[0] === k ? [k, !cur[1]] : [k, false];
    store.set("sort", S.sort); render(); return;
  }
  const cp = e.target.closest("[data-copy]");
  if (cp) { navigator.clipboard && navigator.clipboard.writeText(cp.dataset.copy); cp.textContent = "已复制"; return; }
  if (e.target.closest("#closeDrawer") || e.target.id === "scrim") { closeCoin(); return; }
  if (e.target.closest("a[target=_blank]")) return;
  const coin = e.target.closest("[data-coin]");
  if (coin) { e.preventDefault(); openCoin(coin.dataset.coin); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeCoin(); });
document.addEventListener("mousemove", chartHover);
$("#search").addEventListener("input", (e) => { S.search = e.target.value; render(); });
$("#chainFilter").addEventListener("change", (e) => { S.chain = e.target.value; render(); });
$("#hideBoth").addEventListener("change", (e) => { S.hideBoth = e.target.checked; render(); });
$("#sideFilter").addEventListener("change", (e) => { S.side = e.target.value; render(); });
$("#marketFilter").addEventListener("change", (e) => { S.market = e.target.value; render(); });

function setTheme(t) { document.documentElement.dataset.theme = t; store.set("theme", t); }
setTheme(store.get("theme", "dark"));
$("#themeBtn").addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));

// ================================================================ 新信号提醒（浏览器通知 + 页面提示）
function notifyBtn() {
  const b = $("#notifyBtn");
  const on = store.get("notify", false) && "Notification" in window && Notification.permission === "granted";
  b.textContent = on ? "🔔" : "🔕";
  b.title = on ? "新信号会弹出桌面通知（页面要开着）。点击关闭" : "点击开启新信号桌面通知";
}
$("#notifyBtn").addEventListener("click", async () => {
  if (!("Notification" in window)) { toast("这个浏览器不支持桌面通知"); return; }
  if (store.get("notify", false)) { store.set("notify", false); notifyBtn(); return; }
  const p = await Notification.requestPermission();
  store.set("notify", p === "granted");
  notifyBtn();
  toast(p === "granted" ? "已开启：有新的可交易 / 盘中信号会弹出通知（页面要开着）" : "浏览器拒绝了通知权限");
});
function toast(msg, coin) {
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = esc(msg);
  if (coin) { el.dataset.coin = coin; el.style.cursor = "pointer"; }
  $("#toasts").appendChild(el);
  setTimeout(() => el.classList.add("show"), 10);
  setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 400); }, 9000);
}
function checkNew() {
  const seen = new Set(store.get("seen", []));
  const first = seen.size === 0;
  const fresh = openSigs().filter((s) => (s.tier === "trade" || s.tier === "live") && !seen.has(s.id));
  fresh.forEach((s) => seen.add(s.id));
  store.set("seen", [...seen].slice(-800));
  if (first || !fresh.length) return;
  fresh.slice(0, 5).forEach((s) => {
    const txt = `${(TIER[s.tier] || {}).name || ""} · ${short(s.symbol)} · ${s.name}：${(s.reasons || [])[0] || ""}`;
    toast(txt, s.symbol);
    if (store.get("notify", false) && "Notification" in window && Notification.permission === "granted") {
      try { new Notification(`控盘雷达 · ${short(s.symbol)} ${s.name}`, { body: (s.reasons || []).join("；"), tag: s.id }); } catch { /* ignore */ }
    }
  });
}

// ================================================================ 实时价：浏览器直连币安（每 20 秒）
async function pollLive() {
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch("https://fapi.binance.com/fapi/v1/premiumIndex", { signal: ctl.signal, cache: "no-store" });
    clearTimeout(to);
    if (!r.ok) throw new Error(r.status);
    const arr = await r.json();
    const t = Date.now();
    const want = new Set((D ? D.coins : []).map((c) => c.symbol));
    for (const p of arr) {
      if (!want.has(p.symbol)) continue;
      LIVE.px[p.symbol] = { mark: +p.markPrice, index: +p.indexPrice, funding: p.lastFundingRate === "" ? null : +p.lastFundingRate, t };
    }
    LIVE.ok = true; LIVE.at = t;
  } catch { LIVE.ok = false; }
  if (!D) return;
  renderTop();
  // 机会页和模拟盘的浮动盈亏跟着实时价刷新；表格页等数据文件刷新时再重画，避免打断阅读
  if (S.tab === "opps" || S.tab === "paper") { const y = window.scrollY; render(); window.scrollTo(0, y); }
}

// ================================================================ 数据刷新
const LOCAL = location.protocol === "file:" || /^(localhost|127\.)/.test(location.hostname);
const REFRESH_MS = (LOCAL ? 60 : 120) * 1000;
let nextAt = Date.now() + REFRESH_MS;
function loadScript(src, cb) {
  const s = document.createElement("script");
  s.src = src + "?t=" + Date.now();
  s.onload = () => { cb(); s.remove(); };
  s.onerror = () => s.remove();
  document.body.appendChild(s);
}
let btAt = Date.now();
function reload() {
  loadScript("data/latest.js", () => {
    const nd = window.RADAR_DATA;
    if (nd && (!D || nd.generated !== D.generated)) {
      D = nd;
      const y = window.scrollY;
      render(); window.scrollTo(0, y);
      if (S.coin) openCoin(S.coin, false);
      checkNew();
    }
  });
  if (Date.now() - btAt > 30 * 60000) { btAt = Date.now(); loadScript("data/backtest.js", () => { BT = window.RADAR_BT || BT; }); }
  nextAt = Date.now() + REFRESH_MS;
}
setInterval(() => {
  const left = Math.max(0, Math.round((nextAt - Date.now()) / 1000));
  $("#refresh").textContent = D ? `数据 ${localTime(D.generated)}（${ago(D.generated)}）· ${left}s 后刷新` : "";
  if (left <= 0) reload();
}, 1000);
setInterval(pollLive, 20000);

window.addEventListener("hashchange", () => {
  const c = readHash(); render();
  if (c && c !== S.coin) openCoin(c, false); else if (!c && S.coin) closeCoin();
});
const startCoin = readHash();
notifyBtn();
render();
if (startCoin) openCoin(startCoin, false);
if (D) checkNew();
pollLive();
})();
