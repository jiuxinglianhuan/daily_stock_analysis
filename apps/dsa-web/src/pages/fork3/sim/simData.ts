import type { Fork3SimAccount, Fork3SimOverview, Fork3SimWatchItem } from '../../../api/fork3';

/**
 * 模拟盘扩展数据形状（fork34 照自研账本逐页复刻）。
 *
 * 接口（后端 src/fork3/sim_proxy.py 代理账本）：
 * - GET /api/v1/fork3/sim/overview → { accounts[], total, groups, snapshots{total,accounts}, error }
 *   每户含 today_change、trades/closed_trades/win_rate、positions（含 today_pct/sellable/buy_date）。
 * - GET /api/v1/fork3/sim/methods → { date, gate, candidates, b4b5 }
 * - trades/watchlist/settings/fee-rates/api-keys/accounts CRUD、kline/minute/quote、backup/export。
 *
 * 字段仍声明为可选：账本连不上时界面明确标缺口，不编造、不拿 0 糊弄。
 */

export type SimPosition = {
  code: string;
  name: string;
  shares?: number | null;
  cost_price?: number | null;
  current_price?: number | null;
  market_value?: number | null;
  profit?: number | null;
  profit_pct?: number | null;
  today_pct?: number | null;
  sellable?: boolean | null;
  buy_date?: string | null;
};

export type SimTrade = {
  id?: number | string;
  account?: string | null;
  date: string;
  code: string;
  name?: string | null;
  side: string;
  price?: number | null;
  shares?: number | null;
  amount?: number | null;
  fee?: number | null;
};

export type SimClosedTrade = {
  date: string;
  code: string;
  name?: string | null;
  shares?: number | null;
  price?: number | null;
  pnl?: number | null;
  pnl_pct?: number | null;
};

export type SimAccount = Fork3SimAccount & {
  group?: string | null;
  initial_capital?: number | null;
  positions?: SimPosition[];
  today_change?: number | null;
  trade_count?: number | null;
  closed_count?: number | null;
  win_count?: number | null;
  win_rate?: number | null;
  realized_pnl?: number | null;
  trades?: SimTrade[];
  closed_trades?: SimClosedTrade[];
  account_name?: string | null;
  status?: string | null;
};

export type SimSnapshotPoint = { date: string; equity: number };

export type SimOverviewExt = Omit<Fork3SimOverview, 'accounts' | 'total'> & {
  accounts: SimAccount[];
  total: Fork3SimOverview['total'] & {
    accounts?: number | null;
    today_change?: number | null;
    today_pnl?: number | null;
    quote_time?: string | null;
  };
  snapshots?: { total?: SimSnapshotPoint[]; accounts?: Record<string, SimSnapshotPoint[]> } | SimSnapshotPoint[] | null;
};

export const pnlOf = (a: { pnl?: number | null; profit?: number | null }): number | null =>
  a.pnl ?? a.profit ?? null;
export const pnlPctOf = (a: { pnl_pct?: number | null; profit_pct?: number | null }): number | null =>
  a.pnl_pct ?? a.profit_pct ?? null;

/** 账户中文名优先：display → display_name → name。 */
export function accountName(a: SimAccount): string {
  return a.display?.trim() || a.display_name?.trim() || a.name || '未命名账户';
}

/** 账本内部账户名（接口写操作用它）：account_name 优先。 */
export function ledgerNameOf(a: SimAccount): string {
  return a.account_name?.trim() || a.name || '';
}

export function accountKey(a: SimAccount, idx: number): string {
  return String(a.id ?? a.name ?? idx);
}

export function positionsOf(a: SimAccount): SimPosition[] {
  return Array.isArray(a.positions) ? a.positions : [];
}

/** 现在资产：未开跑户账本口径 equity=本金；接口缺 equity 时退回本金，不显示 0。 */
export function equityOf(a: SimAccount): number | null {
  return a.equity ?? a.principal ?? a.initial_capital ?? null;
}

export function tradeCountOf(a: SimAccount): number {
  return a.trade_count ?? (Array.isArray(a.trades) ? a.trades.length : 0);
}

/** 状态照账本：有持仓=持有中，无持仓且交易数 0=未开跑，无持仓有交易=空仓。 */
export function accountStatus(a: SimAccount): string {
  if (a.status === '持有中' || a.status === '未开跑' || a.status === '空仓') return a.status;
  if (positionsOf(a).length > 0) return '持有中';
  return tradeCountOf(a) > 0 ? '空仓' : '未开跑';
}

export type SimGroup = {
  group: string;
  accounts: number;
  principal: number;
  equity: number;
  pnl: number;
  pnlPct: number | null;
};

/** 主模拟盘 / 短线分组小计：由每户 group 字段现场汇总（账本同口径）。 */
export function groupSummaries(accounts: SimAccount[]): SimGroup[] {
  const map = new Map<string, SimGroup>();
  for (const a of accounts) {
    const name = a.group?.trim() || '未分组';
    const g = map.get(name) ?? { group: name, accounts: 0, principal: 0, equity: 0, pnl: 0, pnlPct: null };
    g.accounts += 1;
    g.principal += a.principal ?? a.initial_capital ?? 0;
    g.equity += equityOf(a) ?? 0;
    g.pnl += pnlOf(a) ?? 0;
    map.set(name, g);
  }
  const order = (name: string) => (name === '主模拟盘' ? 0 : name === '短线' ? 1 : 2);
  return [...map.values()]
    .map((g) => ({ ...g, pnlPct: g.principal ? (g.pnl / g.principal) * 100 : null }))
    .sort((x, y) => order(x.group) - order(y.group));
}

export function snapshotPoints(sim: SimOverviewExt): SimSnapshotPoint[] {
  const raw = Array.isArray(sim.snapshots) ? sim.snapshots : sim.snapshots?.total;
  if (!Array.isArray(raw)) return [];
  return raw.filter((p) => p && Number.isFinite(p.equity));
}

/** 某户资产曲线点：snapshots.accounts 按账本账户名取（兼容中文名键）。 */
export function accountSnapshotPoints(sim: SimOverviewExt, a: SimAccount): SimSnapshotPoint[] {
  if (!sim.snapshots || Array.isArray(sim.snapshots)) return [];
  const byAccount = sim.snapshots.accounts ?? {};
  const raw = byAccount[ledgerNameOf(a)] ?? byAccount[a.name] ?? byAccount[accountName(a)] ?? [];
  return Array.isArray(raw) ? raw.filter((p) => p && Number.isFinite(p.equity)) : [];
}

export const UP = 'var(--home-price-up)';
export const DOWN = 'var(--home-price-down)';
export const toneColor = (v: number | null | undefined): string | undefined =>
  v == null || v === 0 ? undefined : v > 0 ? UP : DOWN;

/** 全站表格统一样式：淡框线、表头居中、数字右对齐（照账本右对齐，首列左对齐）。 */
export const tableWrapCls = 'w-full min-w-0 overflow-x-auto';
export const tableCls = 'w-full min-w-[640px] border-collapse text-sm';
export const thCls = 'border border-border/40 bg-card/60 px-2.5 py-2 text-center font-semibold text-secondary-text whitespace-nowrap';
export const tdCls = 'border border-border/40 px-2.5 py-2 text-right whitespace-nowrap num';
export const tdLeftCls = 'border border-border/40 px-2.5 py-2 text-left whitespace-nowrap';

export function todayStr(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/* ---------- 设置 / 费率 / 密钥（getSimSettings 返回 Record，这里收口解析） ---------- */

export type SimFeeRate = {
  id: number;
  effective_date: string;
  buy_rate: number;
  sell_rate: number;
  note: string;
  is_current: boolean;
  status: string;
};

export type SimChangelogEntry = { version: string; date: string; items: string[] };

export type SimSettingsData = {
  quote_source: string;
  actual_source: string;
  buy_fee_rate: number;
  sell_fee_rate: number;
  refresh_seconds: number;
  has_password: boolean;
  fee_rates: SimFeeRate[];
  version: string;
  changelog: SimChangelogEntry[];
};

const numOf = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const strOf = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

export function parseSimSettings(raw: Record<string, unknown> | null | undefined): SimSettingsData {
  const s = raw ?? {};
  const ratesRaw = Array.isArray(s.fee_rates) ? s.fee_rates : [];
  const feeRates: SimFeeRate[] = ratesRaw
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
    .map((r) => ({
      id: numOf(r.id, 0),
      effective_date: strOf(r.effective_date),
      buy_rate: numOf(r.buy_rate, 0),
      sell_rate: numOf(r.sell_rate, 0),
      note: strOf(r.note),
      is_current: r.is_current === true,
      status: strOf(r.status, r.is_current === true ? '当前生效' : '历史'),
    }));
  const changelogRaw = Array.isArray(s.changelog) ? s.changelog : [];
  const changelog: SimChangelogEntry[] = changelogRaw
    .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
    .map((c) => ({
      version: strOf(c.version),
      date: strOf(c.date),
      items: Array.isArray(c.items) ? c.items.map((i) => String(i)) : [],
    }));
  return {
    quote_source: strOf(s.quote_source, 'tencent'),
    actual_source: strOf(s.actual_source, strOf(s.quote_source, 'tencent')),
    buy_fee_rate: numOf(s.buy_fee_rate, 0.00026),
    sell_fee_rate: numOf(s.sell_fee_rate, 0.00076),
    refresh_seconds: numOf(s.refresh_seconds, 60),
    has_password: s.has_password === true,
    fee_rates: feeRates,
    version: strOf(s.version),
    changelog,
  };
}

/** 某日适用费率档（照账本 feeTierFor）：生效日<=该日的最新一档，早于所有档用最早一档。 */
export function feeTierFor(
  settings: SimSettingsData | null,
  dateStr: string,
): { buy_rate: number; sell_rate: number; effective_date: string; note: string } {
  const rates = settings?.fee_rates ?? [];
  if (!rates.length) {
    return {
      buy_rate: settings?.buy_fee_rate ?? 0.00026,
      sell_rate: settings?.sell_fee_rate ?? 0.00076,
      effective_date: '2026-12-10',
      note: '当前费率',
    };
  }
  const asc = [...rates].sort((a, b) => a.effective_date.localeCompare(b.effective_date) || a.id - b.id);
  let chosen = asc[0];
  for (const r of asc) if (r.effective_date <= dateStr) chosen = r;
  return chosen;
}

export type SimApiKeyItem = {
  id: number;
  name: string;
  prefix: string;
  created_at: string;
  last_used: string;
  revoked: boolean;
};

export function parseSimApiKeys(raw: Record<string, unknown> | null | undefined): SimApiKeyItem[] {
  const list = raw && Array.isArray(raw.keys) ? raw.keys : [];
  return list
    .filter((k): k is Record<string, unknown> => Boolean(k) && typeof k === 'object')
    .map((k) => ({
      id: numOf(k.id, 0),
      name: strOf(k.name, '未命名'),
      prefix: strOf(k.prefix),
      created_at: strOf(k.created_at),
      last_used: strOf(k.last_used) || strOf(k.last_used_at),
      revoked: k.revoked === true || Boolean(k.revoked_at),
    }));
}

/* ---------- 行情 / K线 / 分时 / 关注详情 ---------- */

export type SimQuote = {
  code: string;
  name: string;
  price: number | null;
  pct: number | null;
  prev_close: number | null;
};

export function parseSimQuote(raw: Record<string, unknown> | undefined, code: string): SimQuote | null {
  if (!raw) return null;
  const name = strOf(raw.name);
  if (!name) return null;
  const price = typeof raw.price === 'number' && Number.isFinite(raw.price) ? raw.price : null;
  const pct = typeof raw.pct === 'number' && Number.isFinite(raw.pct) ? raw.pct : null;
  const prev = typeof raw.prev_close === 'number' && Number.isFinite(raw.prev_close) ? raw.prev_close : null;
  return { code, name, price, pct, prev_close: prev };
}

export type KlineRow = { date: string; open: number; close: number; high: number; low: number; volume: number };
export type MinuteRow = { time: string; price: number; volume: number };

export function parseKline(rows: Array<Record<string, unknown>> | undefined): KlineRow[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => ({
      date: strOf(r.date),
      open: numOf(r.open, NaN),
      close: numOf(r.close, NaN),
      high: numOf(r.high, NaN),
      low: numOf(r.low, NaN),
      volume: numOf(r.volume, 0),
    }))
    .filter((r) => Number.isFinite(r.open) && Number.isFinite(r.close) && Number.isFinite(r.high) && Number.isFinite(r.low));
}

export function parseMinute(rows: Array<Record<string, unknown>> | undefined): MinuteRow[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => ({ time: strOf(r.time), price: numOf(r.price, NaN), volume: numOf(r.volume, 0) }))
    .filter((r) => Number.isFinite(r.price));
}

export type SimWatchItemExt = Fork3SimWatchItem & {
  created_at?: string | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  prev_close?: number | null;
  turnover?: number | null;
  amount?: number | null;
  mktcap?: number | null;
  circ_mktcap?: number | null;
  pe?: number | null;
  pb?: number | null;
};

/** 接口返回里的 error 字段（Record 形状）统一取文案。 */
export function simErrorOf(raw: Record<string, unknown> | null | undefined): string | null {
  const e = raw?.error;
  return typeof e === 'string' && e ? e : null;
}
