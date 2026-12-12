import type { Fork3SimAccount, Fork3SimOverview } from '../../../api/fork3';

/**
 * 模拟盘扩展数据形状（fork33 照自研账本搬）。
 *
 * 接口（后端 src/fork3/sim_proxy.py 代理账本）：
 * - GET /api/v1/fork3/sim/overview → { accounts[], total, groups, snapshots, error }
 *   含 today_change、每户 trades/closed_trades/win_rate（fork33 已透传）。
 * - GET /api/v1/fork3/sim/methods → { date, gate, candidates, b4b5 }
 * - GET /api/v1/fork3/sim/trades、/sim/watchlist，POST /sim/trades 记账。
 *
 * 字段仍声明为可选：账本连不上时界面明确标缺口，不编造、不拿 0 糊弄。
 * 剩余缺口：关注列表日K/分时图、账本设置（费率/行情源/备份）。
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
};

export type SimTrade = {
  id?: number | string;
  date: string;
  code: string;
  name?: string | null;
  side: string;
  price?: number | null;
  shares?: number | null;
  amount?: number | null;
};

export type SimAccount = Fork3SimAccount & {
  group?: string | null;
  positions?: SimPosition[];
  today_change?: number | null;
  trade_count?: number | null;
  closed_count?: number | null;
  win_count?: number | null;
  win_rate?: number | null;
  realized_pnl?: number | null;
  trades?: SimTrade[];
  closed_trades?: Array<{ date: string; code: string; name?: string | null; shares?: number | null; price?: number | null; pnl?: number | null; pnl_pct?: number | null }>;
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
  snapshots?: { total?: SimSnapshotPoint[] } | SimSnapshotPoint[] | null;
};

export const pnlOf = (a: { pnl?: number | null; profit?: number | null }): number | null =>
  a.pnl ?? a.profit ?? null;
export const pnlPctOf = (a: { pnl_pct?: number | null; profit_pct?: number | null }): number | null =>
  a.pnl_pct ?? a.profit_pct ?? null;

/** 账户中文名优先：display → display_name → name。 */
export function accountName(a: SimAccount): string {
  return a.display?.trim() || a.display_name?.trim() || a.name || '未命名账户';
}

export function accountKey(a: SimAccount, idx: number): string {
  return String(a.id ?? a.name ?? idx);
}

export function positionsOf(a: SimAccount): SimPosition[] {
  return Array.isArray(a.positions) ? a.positions : [];
}

/** 持仓状态只能由现有数据推导：有持仓=持有中，无持仓=空仓（分不清未开跑还是已清仓，不冒充）。 */
export function accountStatus(a: SimAccount): string {
  if (a.status) {
    return { active: '运行中', paused: '已暂停', stopped: '已停用', closed: '已关闭' }[a.status] ?? a.status;
  }
  return positionsOf(a).length > 0 ? '持有中' : '空仓';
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
    g.principal += a.principal ?? 0;
    g.equity += a.equity ?? 0;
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

export const UP = 'var(--home-price-up)';
export const DOWN = 'var(--home-price-down)';
export const toneColor = (v: number | null | undefined): string | undefined =>
  v == null || v === 0 ? undefined : v > 0 ? UP : DOWN;
