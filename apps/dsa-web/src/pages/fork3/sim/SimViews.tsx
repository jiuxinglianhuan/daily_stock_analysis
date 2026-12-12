import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { fork3Api, type Fork3SimMethods, type Fork3SimTrade, type Fork3SimWatchItem } from '../../../api/fork3';
import { StockSearchField } from '../../../components/fork31/StockSearchField';
import { Badge, Button } from '../../../components/common';
import { cn } from '../../../utils/cn';
import { EmptyLine, SectionCard } from '../shared';
import { fmtMoney, fmtNum, fmtPct, fmtSigned, toneClass } from '../format';
import { GapNote } from './SimOverview';
import {
  accountKey, accountName, accountStatus, pnlOf, pnlPctOf, positionsOf,
  type SimAccount, type SimOverviewExt, type SimPosition,
} from './simData';

export type TradeDraft = {
  side: 'BUY' | 'SELL';
  accountKey?: string;
  code?: string;
  name?: string;
  price?: number | null;
  shares?: number | null;
};

const inputCls = 'min-h-10 w-full min-w-0 rounded-lg border border-border/70 bg-card px-3 py-2 text-sm text-foreground';
const chipCls = (on: boolean) =>
  cn('min-h-10 rounded-lg border px-3 py-2 text-sm', on
    ? 'border-primary/50 bg-primary/15 font-medium text-primary'
    : 'border-border/70 text-secondary-text');

/**
 * 买入/卖出弹窗（照账本入口）：确认后走 POST /api/v1/fork3/sim/trades
 * 代理账本记账（自动扣/加现金、按账本费率算手续费）；失败如实报错，
 * 成功关弹窗并刷新总览，绝不假装记账成功。
 */
export const TradeModal: React.FC<{
  draft: TradeDraft;
  accounts: SimAccount[];
  onClose: () => void;
  onDone?: () => void;
}> = ({ draft, accounts, onClose, onDone }) => {
  const [accKey, setAccKey] = useState(draft.accountKey ?? (accounts[0] ? accountKey(accounts[0], 0) : ''));
  const [code, setCode] = useState(draft.code ?? '');
  const [stockName, setStockName] = useState<string | null>(draft.name ?? null);
  const [price, setPrice] = useState(draft.price != null ? String(draft.price) : '');
  const [shares, setShares] = useState(draft.shares != null ? String(draft.shares) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const account = accounts.find((a, i) => accountKey(a, i) === accKey);
  const amount = Number(price) > 0 && Number(shares) > 0 ? Number(price) * Number(shares) : null;
  const buy = draft.side === 'BUY';
  const valid = Boolean(account && /^\d{6}$/.test(code.trim()) && Number(price) > 0 && Number(shares) > 0);
  const submit = async () => {
    if (!account || !valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fork3Api.createSimTrade({
        account: account.account_name || account.name,
        side: draft.side,
        code: code.trim(),
        name: stockName ?? undefined,
        price: Number(price),
        shares: Math.floor(Number(shares)),
      });
      if (!res.ok) {
        setError(res.error || '记账没成功，请核对账户、代码、价格和股数再试。');
        return;
      }
      onDone?.();
      onClose();
    } catch {
      setError('记账没连上服务器，请稍等一会儿再试；账本里不会多一笔。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label={buy ? '买入股票' : '卖出股票'}>
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-border/60 bg-card p-4">
        <div className="mb-3 flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">
            {buy ? '＋ 买入股票' : '卖出股票'}
            {draft.name ? <span className="ml-2 text-sm font-normal text-secondary-text">{draft.name} {draft.code}</span> : null}
          </h2>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="关闭">✕</Button>
        </div>
        <div className="flex flex-col gap-3 text-sm">
          <label className="flex flex-col gap-1 text-secondary-text">账户
            <select className={inputCls} value={accKey} onChange={(e) => setAccKey(e.target.value)}>
              {accounts.map((a, i) => (
                <option key={accountKey(a, i)} value={accountKey(a, i)}>
                  {accountName(a)}{a.group ? `（${a.group}）` : ''} · 现金 {fmtMoney(a.cash)}
                </option>
              ))}
            </select>
          </label>
          <StockSearchField
            label="股票（代码 / 中文名 / 拼音）"
            value={code}
            name={stockName}
            onChange={(v) => { setCode(v); setStockName(null); }}
            onSelect={(selected, name) => { setCode(selected); setStockName(name ?? null); }}
          />
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-secondary-text">价格（元）
              <input className={inputCls} value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="0.00" />
            </label>
            <label className="flex flex-col gap-1 text-secondary-text">股数
              <input className={inputCls} value={shares} onChange={(e) => setShares(e.target.value)} inputMode="numeric" placeholder="100" />
            </label>
          </div>
          {amount != null ? (
            <p className="num text-secondary-text">
              预估金额 {fmtMoney(amount)}
              {buy && account?.cash != null ? ` · 买完剩现金约 ${fmtMoney(account.cash - amount)}（未扣手续费，账本记账时自动算）` : ''}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-xs leading-5 text-secondary-text">{error}</p>
          ) : null}
          <div className="flex gap-2">
            <Button className="flex-1" disabled={!valid || busy} onClick={() => void submit()}>
              {busy ? '记账中…' : buy ? '确认买入' : '确认卖出'}
            </Button>
            <Button variant="secondary" onClick={onClose}>取消</Button>
          </div>
        </div>
      </div>
    </div>
  );
};

/** 关注列表：账本 14:30 候选详情（sim/watchlist）+ 方法候选（sim/methods）。 */
export const SimWatch: React.FC<{ methods: Fork3SimMethods | null; onBuy: (d: TradeDraft) => void }> = ({ methods, onBuy }) => {
  const [watch, setWatch] = useState<{ date: string | null; items: Fork3SimWatchItem[] } | null>(null);
  const [watchError, setWatchError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fork3Api.getSimWatchlist()
      .then((res) => {
        if (cancelled) return;
        if (res.error) setWatchError(res.error);
        else setWatch({ date: res.date, items: res.items ?? [] });
      })
      .catch(() => { if (!cancelled) setWatchError('关注列表详情暂时读不到，下面先看方法候选。'); });
    return () => { cancelled = true; };
  }, []);
  const groups = useMemo(() => {
    const map = new Map<string, NonNullable<Fork3SimMethods['candidates']>>();
    for (const c of methods?.candidates ?? []) {
      const list = map.get(c.method) ?? [];
      list.push(c);
      map.set(c.method, list);
    }
    return [...map.entries()];
  }, [methods]);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SectionCard
        title="关注列表"
        subtitle={`超短线候选，今天进明天出${methods?.date ? ` · 信号日期 ${methods.date}` : ''}`}
      >
        <p className="mb-3 text-xs leading-5 text-secondary-text">
          数据来源：账本每天约 14:30 推送的关注列表详情（理由/计划）+ 各方法当日候选，买不买你拍板。
          日K与分时图还没接进 DSA，点股票代码先看理由和计划。
        </p>
        {watchError ? <p className="mb-3 text-xs text-warning" role="status">{watchError}</p> : null}
        {watch && watch.items.length > 0 ? (
          <ul className="mb-4 flex flex-col gap-2">
            {watch.items.map((it, idx) => (
              <li key={`${it.code}-${idx}`} className="min-w-0 rounded-xl border border-border/60 bg-card/50 p-3 text-sm">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium text-foreground">{it.name ?? '中文名缺失'}</span>
                  <span className="text-xs text-secondary-text">{it.code}</span>
                  {it.level ? <Badge variant="history">{it.level}</Badge> : null}
                  {it.score != null ? <span className="num text-xs text-secondary-text">评分 {fmtNum(it.score, 0)}</span> : null}
                  {it.price != null ? (
                    <span className={cn('num text-xs', toneClass(it.pct))}>
                      现价 {fmtNum(it.price)} 元（{fmtPct(it.pct)}）
                    </span>
                  ) : null}
                  <Button size="xsm" variant="secondary" className="ml-auto"
                    onClick={() => onBuy({ side: 'BUY', code: it.code, name: it.name ?? undefined, price: it.price ?? undefined })}>
                    买入这只
                  </Button>
                </div>
                {it.buy_low != null || it.buy_high != null ? (
                  <p className="num mt-1 text-xs text-secondary-text">买入区间 {fmtNum(it.buy_low)}–{fmtNum(it.buy_high)} 元</p>
                ) : null}
                {it.sell_plan ? <p className="mt-1 text-xs leading-5 text-secondary-text">卖出计划：{it.sell_plan}</p> : null}
                {it.stop_loss ? <p className="mt-1 text-xs leading-5 text-secondary-text">止损：{it.stop_loss}</p> : null}
                {it.risk ? <p className="mt-1 text-xs leading-5 text-secondary-text">风险：{it.risk}</p> : null}
                {it.reason ? <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-secondary-text">{it.reason}</p> : null}
              </li>
            ))}
          </ul>
        ) : watch ? (
          <p className="mb-3 text-xs text-secondary-text">账本关注列表{watch.date ? `（${watch.date}）` : ''}暂时是空的，下面看各方法候选。</p>
        ) : null}
        {groups.length === 0 ? (
          <EmptyLine text="今天各方法暂无候选股票（门关时本来就不选股，或信号还没推送）。" />
        ) : (
          <div className="flex flex-col gap-3">
            {groups.map(([method, list]) => (
              <div key={method} className="rounded-xl border border-border/60 bg-card/50 p-3">
                <p className="text-sm font-medium text-foreground">{method}<span className="ml-2 text-xs font-normal text-secondary-text">{list.length} 只</span></p>
                <ul className="mt-2 flex flex-col gap-2">
                  {list.map((c, idx) => (
                    <li key={`${c.code}-${idx}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      <span className="font-medium text-foreground">{c.name ?? '中文名缺失'}</span>
                      <span className="text-xs text-secondary-text">{c.code}</span>
                      {c.note ? <span className="min-w-0 text-xs text-secondary-text">{c.note}</span> : null}
                      <Button size="xsm" variant="secondary" className="ml-auto" onClick={() => onBuy({ side: 'BUY', code: c.code, name: c.name ?? undefined })}>
                        买入这只
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
};

const FILTERS = ['全部', '赚钱', '亏钱', '持有中', '空仓'] as const;

/** 账户：28 户卡片（照账本账户页的搜索/筛选/排序，卡片排布手机无横滑）。 */
export const SimAccounts: React.FC<{
  accounts: SimAccount[];
  onOpen: (a: SimAccount) => void;
}> = ({ accounts, onOpen }) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('全部');
  const [sort, setSort] = useState(0);
  const list = useMemo(() => {
    let rows = accounts.filter((a) => {
      if (query && !accountName(a).includes(query) && !(a.name ?? '').includes(query)) return false;
      const pnl = pnlOf(a) ?? 0;
      if (filter === '赚钱') return pnl > 0;
      if (filter === '亏钱') return pnl < 0;
      if (filter === '持有中') return positionsOf(a).length > 0;
      if (filter === '空仓') return positionsOf(a).length === 0;
      return true;
    });
    if (sort === 1) rows = [...rows].sort((x, y) => (pnlPctOf(y) ?? -Infinity) - (pnlPctOf(x) ?? -Infinity));
    if (sort === 2) rows = [...rows].sort((x, y) => (pnlPctOf(x) ?? Infinity) - (pnlPctOf(y) ?? Infinity));
    return rows;
  }, [accounts, query, filter, sort]);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="search" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索账户名…" aria-label="搜索账户名"
          className="min-h-10 min-w-0 flex-1 rounded-lg border border-border/70 bg-card px-3 py-2 text-sm text-foreground sm:max-w-56"
        />
        {FILTERS.map((f) => (
          <button key={f} type="button" className={chipCls(filter === f)} onClick={() => setFilter(f)}>{f}</button>
        ))}
        <button type="button" className={chipCls(false)} onClick={() => setSort((sort + 1) % 3)}>
          排序：{['默认', '赚亏% 高→低', '赚亏% 低→高'][sort]}
        </button>
      </div>
      <p className="text-xs text-secondary-text">共 {accounts.length} 个账户，当前显示 {list.length} 个 · 点卡片看详情 · 红赚绿亏，金额先元后%</p>
      {list.length === 0 ? <EmptyLine text="没有符合条件的账户。" /> : (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {list.map((a, idx) => {
            const pnl = pnlOf(a);
            return (
              <button
                key={accountKey(a, idx)} type="button" onClick={() => onOpen(a)}
                className="min-w-0 rounded-2xl border border-purple/25 bg-card/50 p-3.5 text-left hover:bg-hover"
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 truncate font-medium text-foreground">{accountName(a)}</span>
                  <Badge variant="history">{a.group || '模拟'}</Badge>
                </span>
                <span className={cn('num mt-2 block text-2xl font-semibold', toneClass(pnl))}>
                  {fmtSigned(pnl)} <span className="text-xs font-normal text-secondary-text">元（{fmtPct(pnlPctOf(a))}）</span>
                </span>
                <span className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-secondary-text">
                  <span className="flex justify-between gap-2"><span>原始本金</span><span className="num text-foreground">{fmtMoney(a.principal)}</span></span>
                  <span className="flex justify-between gap-2"><span>现在资产</span><span className="num text-foreground">{fmtMoney(a.equity)}</span></span>
                  <span className="flex justify-between gap-2"><span>现金</span><span className="num text-foreground">{fmtMoney(a.cash)}</span></span>
                  <span className="flex justify-between gap-2"><span>持仓市值</span><span className="num text-foreground">{fmtMoney(a.market_value)}</span></span>
                  <span className="flex justify-between gap-2"><span>持仓</span><span className="num text-foreground">{positionsOf(a).length} 只</span></span>
                  <span className="flex justify-between gap-2"><span>状态</span><span className="text-foreground">{accountStatus(a)}</span></span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

const PositionRow: React.FC<{
  p: SimPosition;
  accountLabel?: string;
  onSell: () => void;
}> = ({ p, accountLabel, onSell }) => (
  <li className="min-w-0 rounded-xl border border-border/60 bg-card/50 p-3">
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-medium text-foreground">{p.name || '中文名缺失'}</span>
      <span className="text-xs text-secondary-text">{p.code}</span>
      {accountLabel ? <Badge variant="history">{accountLabel}</Badge> : null}
      <Button size="xsm" variant="secondary" className="ml-auto" onClick={onSell}>卖出</Button>
    </div>
    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-secondary-text sm:grid-cols-3">
      <div className="flex justify-between gap-2"><span>股数</span><span className="num text-foreground">{fmtNum(p.shares, 0)}</span></div>
      <div className="flex justify-between gap-2"><span>成本价</span><span className="num text-foreground">{fmtNum(p.cost_price)}</span></div>
      <div className="flex justify-between gap-2"><span>现价</span><span className="num text-foreground">{fmtNum(p.current_price)}</span></div>
      <div className="flex justify-between gap-2"><span>市值</span><span className="num text-foreground">{fmtMoney(p.market_value)}</span></div>
      <div className="flex justify-between gap-2">
        <span>浮盈</span>
        <span className={cn('num font-semibold', toneClass(p.profit))}>{fmtSigned(p.profit)} 元（{fmtPct(p.profit_pct)}）</span>
      </div>
    </dl>
  </li>
);

/** 持仓：全部账户持仓汇总（接口 positions 明细），带卖出入口。 */
export const SimHoldings: React.FC<{
  accounts: SimAccount[];
  onSell: (d: TradeDraft) => void;
}> = ({ accounts, onSell }) => {
  const rows = accounts.flatMap((a, ai) => positionsOf(a).map((p) => ({ a, ai, p })));
  const mv = rows.reduce((s, r) => s + (r.p.market_value ?? 0), 0);
  const pnl = rows.reduce((s, r) => s + (r.p.profit ?? 0), 0);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0 rounded-2xl border border-border/60 bg-card/50 p-3.5">
          <p className="text-xs text-secondary-text">持有中 {rows.length} 只，总市值</p>
          <p className="num mt-1 break-words text-2xl font-semibold text-foreground">{fmtMoney(mv)}</p>
        </div>
        <div className="min-w-0 rounded-2xl border border-border/60 bg-card/50 p-3.5">
          <p className="text-xs text-secondary-text">浮盈合计（还没卖，浮动的）</p>
          <p className={cn('num mt-1 break-words text-2xl font-semibold', toneClass(pnl))}>{fmtSigned(pnl)} 元</p>
        </div>
      </div>
      <SectionCard title="全部持仓" subtitle="按账户列出，中文名必带；卖出走右上角同款弹窗">
        {rows.length === 0 ? <EmptyLine text="现在没有持仓，全部是现金。" /> : (
          <ul className="flex flex-col gap-2">
            {rows.map(({ a, ai, p }) => (
              <PositionRow
                key={`${accountKey(a, ai)}-${p.code}`} p={p} accountLabel={accountName(a)}
                onSell={() => onSell({ side: 'SELL', accountKey: accountKey(a, ai), code: p.code, name: p.name, price: p.current_price, shares: p.shares })}
              />
            ))}
          </ul>
        )}
        {(() => {
          const closed = accounts.reduce((sum, a) => sum + (a.closed_count ?? 0), 0);
          const wins = accounts.reduce((sum, a) => sum + (a.win_count ?? 0), 0);
          const realized = accounts.reduce((sum, a) => sum + (a.realized_pnl ?? 0), 0);
          return closed > 0 ? (
            <p className="mt-3 text-xs leading-5 text-secondary-text">
              已平仓 {closed} 笔，胜 {wins} 笔（胜率 {fmtPct((wins / closed) * 100)}），落袋{' '}
              <span className={cn('num font-semibold', toneClass(realized))}>{fmtSigned(realized)} 元</span>。
            </p>
          ) : <p className="mt-3 text-xs text-secondary-text">还没有已平仓记录，胜率等卖出落袋后再看。</p>;
        })()}
      </SectionCard>
    </div>
  );
};

/** 账户详情：排行榜/账户卡片点进来。 */
export const SimAccountDetail: React.FC<{
  account: SimAccount;
  accountIdx: number;
  onBack: () => void;
  onTrade: (d: TradeDraft) => void;
}> = ({ account: a, accountIdx, onBack, onTrade }) => {
  const pnl = pnlOf(a);
  const holds = positionsOf(a);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={onBack}>← 返回账户列表</Button>
        <h2 className="min-w-0 truncate text-lg font-semibold text-foreground">
          {accountName(a)}
          <span className="ml-2 text-sm font-normal text-secondary-text">{a.group ? `${a.group} · ` : ''}{accountStatus(a)}</span>
        </h2>
        <Button size="sm" className="ml-auto" onClick={() => onTrade({ side: 'BUY', accountKey: accountKey(a, accountIdx) })}>
          ＋ 用这个账户买入
        </Button>
      </div>
      <SectionCard title="一句话结论">
        <p className="text-sm leading-6 text-secondary-text">
          <span className={cn('num font-semibold', toneClass(pnl))}>
            {pnl != null && pnl < 0 ? '亏' : '赚'} {fmtSigned(pnl)} 元（{fmtPct(pnlPctOf(a))}）
          </span>
          {holds.length > 0 ? `，现在持有 ${holds.length} 只股票。` : '，现在空仓。'}
          {a.closed_count ? ` 已平仓 ${a.closed_count} 笔，胜率 ${fmtPct(a.win_rate)}，落袋 ${fmtSigned(a.realized_pnl)} 元。` : ' 还没有已平仓。'}
        </p>
      </SectionCard>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['原始本金', fmtMoney(a.principal)],
          ['现在资产', fmtMoney(a.equity)],
          ['现金', fmtMoney(a.cash)],
          ['持仓市值', fmtMoney(a.market_value)],
        ].map(([label, value]) => (
          <div key={label} className="min-w-0 rounded-2xl border border-border/60 bg-card/50 p-3.5">
            <p className="text-xs text-secondary-text">{label}</p>
            <p className="num mt-1 break-words text-xl font-semibold text-foreground">{value}</p>
          </div>
        ))}
      </div>
      <SectionCard title="持仓" subtitle="卖出按钮在每只股票右边">
        {holds.length === 0 ? <EmptyLine text="现在没有持仓。" /> : (
          <ul className="flex flex-col gap-2">
            {holds.map((p) => (
              <PositionRow
                key={p.code} p={p}
                onSell={() => onTrade({ side: 'SELL', accountKey: accountKey(a, accountIdx), code: p.code, name: p.name, price: p.current_price, shares: p.shares })}
              />
            ))}
          </ul>
        )}
      </SectionCard>
      <SectionCard title="这个账户的交易流水" subtitle={a.trade_count != null ? `共 ${a.trade_count} 笔，下面是最近的` : undefined}>
        {(a.trades ?? []).length === 0 ? <EmptyLine text="这个账户还没有交易记录。" /> : (
          <ul className="flex flex-col gap-2">
            {(a.trades ?? []).map((t, idx) => (
              <li key={String(t.id ?? idx)} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border/60 bg-card/50 p-3 text-sm">
                <span className="text-secondary-text">{t.date}</span>
                <span className="font-medium text-foreground">{t.name ?? '中文名缺失'} <span className="text-xs font-normal text-secondary-text">{t.code}</span></span>
                <span className={t.side === 'BUY' ? 'text-price-up' : 'text-price-down'}>{t.side === 'BUY' ? '买入' : '卖出'}</span>
                <span className="num ml-auto text-secondary-text">{fmtNum(t.price)} × {fmtNum(t.shares, 0)} 股 = {fmtMoney(t.amount)}</span>
              </li>
            ))}
          </ul>
        )}
        {(a.closed_trades ?? []).length > 0 ? (
          <>
            <p className="mb-2 mt-4 text-sm font-medium text-foreground">已平仓战绩</p>
            <ul className="flex flex-col gap-2">
              {(a.closed_trades ?? []).map((t, idx) => (
                <li key={`${t.date}-${t.code}-${idx}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border/60 bg-card/50 p-3 text-sm">
                  <span className="text-secondary-text">{t.date}</span>
                  <span className="font-medium text-foreground">{t.name ?? '中文名缺失'} <span className="text-xs font-normal text-secondary-text">{t.code}</span></span>
                  <span className={cn('num ml-auto font-semibold', toneClass(t.pnl))}>{fmtSigned(t.pnl)} 元（{fmtPct(t.pnl_pct)}）</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </SectionCard>
    </div>
  );
};

/** 交易记录：走 GET /api/v1/fork3/sim/trades 代理账本流水，可按账户筛选。 */
export const SimTrades: React.FC<{ accounts: SimAccount[] }> = ({ accounts }) => {
  const [accFilter, setAccFilter] = useState('全部');
  const [fetched, setFetched] = useState<Fork3SimTrade[] | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fork3Api.getSimTrades(undefined, 200)
      .then((res) => {
        if (cancelled) return;
        if (res.error) setFetchError(res.error);
        else setFetched(res.trades ?? []);
      })
      .catch(() => { if (!cancelled) setFetchError('交易流水暂时读不到，下面显示总览里每户最近的流水。'); });
    return () => { cancelled = true; };
  }, []);
  const labelOf = (ledgerName?: string | null) => {
    const found = accounts.find((a) => (a.account_name || a.name) === ledgerName);
    return found ? accountName(found) : (ledgerName ?? '未知账户');
  };
  const rows = fetched
    ? fetched.map((t) => ({
        t: { ...t, date: t.date ?? t.trade_date ?? '', amount: t.amount ?? (t.price != null && t.shares != null ? t.price * t.shares : null) },
        label: labelOf(t.account),
        key: t.account ?? '',
      }))
    : accounts.flatMap((a, ai) => (a.trades ?? []).map((t) => ({ t, label: accountName(a), key: accountKey(a, ai) })));
  const list = accFilter === '全部' ? rows : rows.filter((r) => r.key === accFilter || r.label === accFilter);
  return (
    <SectionCard title={`交易记录${rows.length ? `（${list.length} 笔）` : ''}`} subtitle="买入红、卖出绿，金额先元">
      {fetchError ? <p className="mb-3 text-xs text-warning" role="status">{fetchError}</p> : null}
      {rows.length === 0 ? (
        <EmptyLine text={fetched ? '账本里暂时没有交易流水。' : '正在读交易流水…'} />
      ) : (
        <>
          <label className="mb-3 flex flex-wrap items-center gap-2 text-sm text-secondary-text">看哪个账户：
            <select className={cn(inputCls, 'w-auto')} value={accFilter} onChange={(e) => setAccFilter(e.target.value)}>
              <option value="全部">全部</option>
              {accounts.map((a, i) => (
                <option key={accountKey(a, i)} value={fetched ? (a.account_name || a.name) : accountKey(a, i)}>{accountName(a)}</option>
              ))}
            </select>
          </label>
          <ul className="flex flex-col gap-2">
            {list.map(({ t, label }, idx) => (
              <li key={String(t.id ?? idx)} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border/60 bg-card/50 p-3 text-sm">
                <span className="text-secondary-text">{t.date}</span>
                <Badge variant="history">{label}</Badge>
                <span className="font-medium text-foreground">{t.name ?? '中文名缺失'} <span className="text-xs font-normal text-secondary-text">{t.code}</span></span>
                <span className={t.side === 'BUY' ? 'text-price-up' : 'text-price-down'}>{t.side === 'BUY' ? '买入' : '卖出'}</span>
                <span className="num ml-auto text-secondary-text">{fmtNum(t.price)} × {fmtNum(t.shares, 0)} 股 = {fmtMoney(t.amount)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </SectionCard>
  );
};

/** 设置：只展示真实状态与缺口，不放假开关。 */
export const SimSettings: React.FC<{ sim: SimOverviewExt; onRefresh: () => void; loading: boolean }> = ({ sim, onRefresh, loading }) => (
  <div className="flex min-w-0 flex-col gap-4">
    <SectionCard title="模拟盘设置" subtitle="数据只读代理自研账本，真实与模拟永远分开、永不相加">
      <dl className="flex flex-col gap-2 text-sm">
        <div className="flex flex-wrap justify-between gap-2"><dt className="text-secondary-text">数据来源</dt>
          <dd className="text-foreground">/api/v1/fork3/sim/* 代理账本（总览/流水/关注/买卖记账）</dd></div>
        <div className="flex flex-wrap justify-between gap-2"><dt className="text-secondary-text">账户数</dt>
          <dd className="num text-foreground">{sim.accounts.length} 户</dd></div>
        <div className="flex flex-wrap justify-between gap-2"><dt className="text-secondary-text">账本连接</dt>
          <dd className="text-foreground">{sim.error ? '暂时连不上（见页面顶部提示）' : '正常'}</dd></div>
      </dl>
      <Button variant="secondary" size="sm" className="mt-3" onClick={onRefresh} disabled={loading}>刷新数据</Button>
      <GapNote text="账本设置（行情源切换、手续费费率历史、刷新间隔、备份导出、API 密钥）还没接进 DSA 接口；接上前仍在自研账本的设置页改，这里不放假开关。" />
    </SectionCard>
  </div>
);

/** 关于：照账本关于页，写清口径与接口缺口清单。 */
export const SimAbout: React.FC = () => (
  <div className="flex min-w-0 flex-col gap-4">
    <SectionCard title="关于模拟盘">
      <p className="text-sm leading-7 text-secondary-text">
        几十个模拟账户并行验证选股方法：总览看总资产、曲线、分组与方法排行榜；
        关注列表看超短线候选；账户/持仓/交易记录看每户赚亏。模拟 · 不是真钱，
        与真实持仓永远分开、永不相加。金额先看元、再看百分比；红赚绿亏。
      </p>
    </SectionCard>
    <SectionCard title="数据来源与接口缺口" subtitle="能接的已接，接不到的明确标，不编造">
      <ul className="flex flex-col gap-2 text-sm leading-6 text-secondary-text">
        <li>已接：账户本金/现值/现金/持仓市值/赚亏、今日变化、总资产曲线快照、分组、持仓明细、每户交易流水与已平仓胜率、关注列表详情（理由/计划）、模拟买卖记账、趋势门、方法候选、B4/B5 成交率与胜率。</li>
        <li>缺口：关注列表的日K与分时图、账本设置（费率/行情源/备份导出/API 密钥）还没接进 DSA，接上前仍在自研账本里改。</li>
        <li>28 户与账本对平之前，自研账本不停用。</li>
      </ul>
    </SectionCard>
  </div>
);
