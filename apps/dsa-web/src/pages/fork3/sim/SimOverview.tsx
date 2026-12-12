import type React from 'react';
import { useMemo } from 'react';
import type { Fork3SimMethods } from '../../../api/fork3';
import { Badge, Button } from '../../../components/common';
import { cn } from '../../../utils/cn';
import { EmptyLine, SectionCard } from '../shared';
import { fmtMoney, fmtNum, fmtPct, fmtRate, fmtSigned, toneClass } from '../format';
import {
  DOWN, UP, accountKey, accountName, groupSummaries, pnlOf, pnlPctOf, positionsOf,
  snapshotPoints, tableCls, tableWrapCls, tdCls, tdLeftCls, thCls, tradeCountOf,
  type SimAccount, type SimOverviewExt, type SimSnapshotPoint,
} from './simData';

export const cardCls = 'min-w-0 rounded-2xl border border-border/60 bg-card/50 p-3.5 sm:p-4';
export const labelCls = 'text-xs text-secondary-text';
export const bigCls = 'mt-1 num break-words text-2xl font-semibold sm:text-3xl';

/** 接口没给的数据：明确标缺口，不显示假 0。 */
export const GapNote: React.FC<{ text: string }> = ({ text }) => (
  <p className="mt-1 text-xs leading-5 text-secondary-text">接口暂未提供：{text}</p>
);

/** 资产曲线（照账本 curveSVG）：虚线=原始本金，线在虚线上方就是赚；撑满版心。 */
export const EquityCurve: React.FC<{ points: SimSnapshotPoint[]; principal: number | null; equity: number | null }> = ({
  points, principal, equity,
}) => {
  const W = 720;
  const H = 190;
  const P = 34;
  const series = points.length > 0 ? points : equity != null ? [{ date: '现在', equity }] : [];
  if (principal == null || series.length === 0) {
    return <EmptyLine text="曲线从今天开始攒，明天起就能看到走势。" />;
  }
  const vals = series.map((p) => p.equity).concat([principal]);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (hi - lo < 1) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.15;
  hi += pad;
  lo -= pad;
  const x = (i: number) => (series.length === 1 ? W - P : P + (i * (W - 2 * P)) / (series.length - 1));
  const y = (v: number) => H - 24 - ((v - lo) / (hi - lo)) * (H - 48);
  const line = series.map((p, i) => `${x(i)},${y(p.equity)}`).join(' ');
  const last = series[series.length - 1];
  const stroke = last.equity >= principal ? UP : DOWN;
  return (
    <div className="min-w-0">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="资产曲线">
        <line x1={P} x2={W - P} y1={y(principal)} y2={y(principal)} stroke="#999" strokeDasharray="5 4" />
        <text x={P} y={y(principal) - 5} fontSize="12" fill="#888">原始本金 {fmtNum(principal)}</text>
        {series.length > 1 ? <polyline points={line} fill="none" stroke={stroke} strokeWidth="2.5" /> : null}
        <circle cx={x(series.length - 1)} cy={y(last.equity)} r="4.5" fill={stroke} />
        <text x={x(series.length - 1)} y={y(last.equity) - 10} fontSize="13" fontWeight="700" textAnchor="end" fill="currentColor">
          {fmtNum(last.equity)}
        </text>
        <text x={P} y={H - 5} fontSize="12" fill="#999">{series[0].date}</text>
        <text x={W - P} y={H - 5} fontSize="12" fill="#999" textAnchor="end">{last.date}</text>
      </svg>
      {points.length < 3 ? (
        <p className="mt-1 text-xs text-secondary-text">曲线从今天开始攒，每天记一个点，攒几天就能看走势了。</p>
      ) : null}
    </div>
  );
};

/** 方法排行榜（照账本）：只列已交易户，按赚亏%排，红赚绿亏，先元后%，点行看账户详情。 */
const Ranking: React.FC<{ accounts: SimAccount[]; onOpen: (a: SimAccount) => void }> = ({ accounts, onOpen }) => {
  const traded = useMemo(
    () => accounts.filter((a) => tradeCountOf(a) > 0)
      .sort((a, b) => (pnlPctOf(b) ?? -Infinity) - (pnlPctOf(a) ?? -Infinity)),
    [accounts],
  );
  const idle = accounts.length - traded.length;
  const max = Math.max(0.01, ...traded.map((a) => Math.abs(pnlPctOf(a) ?? 0)));
  if (traded.length === 0) return <EmptyLine text="还没有账户交易过。" />;
  return (
    <div className="min-w-0">
      <ul className="flex flex-col">
        {traded.map((a, idx) => {
          const pnl = pnlOf(a);
          const pct = pnlPctOf(a);
          const w = (Math.abs(pct ?? 0) / max) * 50;
          return (
            <li key={accountKey(a, idx)}>
              <button
                type="button"
                onClick={() => onOpen(a)}
                className="grid w-full min-w-0 grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-1.5 py-2 text-left hover:bg-hover sm:gap-3"
              >
                <span className="min-w-0 truncate text-sm text-foreground">
                  {accountName(a)}
                  {a.group ? <span className="ml-1.5 text-xs text-secondary-text">{a.group}</span> : null}
                </span>
                <span className="relative h-3 min-w-0 rounded bg-border/30" aria-hidden="true">
                  <span className="absolute inset-y-0 left-1/2 w-px bg-secondary-text/50" />
                  <span
                    className="absolute inset-y-0 rounded"
                    style={{
                      width: `${w}%`,
                      background: (pnl ?? 0) >= 0 ? UP : DOWN,
                      ...(pnl ?? 0) >= 0 ? { left: '50%' } : { right: '50%' },
                    }}
                  />
                </span>
                <span className={cn('num text-right text-sm font-semibold', toneClass(pnl))}>
                  {fmtSigned(pnl)} 元
                  <span className="block text-xs font-normal">{fmtPct(pct)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {idle > 0 ? <p className="mt-2 text-xs text-secondary-text">另有 {idle} 户未开跑，赚亏为 0，没画进来。</p> : null}
    </div>
  );
};

/** 资产构成（照账本）：现金/持仓环图 + 分组占比条。 */
const AssetMix: React.FC<{ sim: SimOverviewExt }> = ({ sim }) => {
  const total = sim.total;
  const equity = total.equity ?? 0;
  const cash = total.cash ?? 0;
  const cashPct = equity ? (cash / equity) * 100 : 0;
  const mvPct = equity ? 100 - cashPct : 0;
  const R = 64;
  const C = 2 * Math.PI * R;
  const cashLen = (C * cashPct) / 100;
  const groups = groupSummaries(sim.accounts);
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-5">
        <svg width="160" height="160" viewBox="0 0 160 160" role="img" aria-label="资产构成环图" className="shrink-0">
          <circle cx="80" cy="80" r={R} fill="none" stroke="#c0392b" strokeWidth="26" />
          <circle
            cx="80" cy="80" r={R} fill="none" stroke="#2e6da4" strokeWidth="26"
            strokeDasharray={`${cashLen} ${C - cashLen}`} transform="rotate(-90 80 80)"
          />
          <text x="80" y="76" textAnchor="middle" fontSize="15" fill="#888">现在资产</text>
          <text x="80" y="98" textAnchor="middle" fontSize="17" fontWeight="700" fill="currentColor">{fmtNum(total.equity)}</text>
        </svg>
        <div className="min-w-0 text-sm leading-8 text-secondary-text">
          <div>
            <span className="mr-2 inline-block h-3 w-3 rounded-sm align-middle" style={{ background: '#2e6da4' }} aria-hidden="true" />
            现金 <span className="num text-foreground">{fmtMoney(total.cash)}</span>（{cashPct.toFixed(1)}%）
          </div>
          <div>
            <span className="mr-2 inline-block h-3 w-3 rounded-sm align-middle" style={{ background: '#c0392b' }} aria-hidden="true" />
            持仓市值 <span className="num text-foreground">{fmtMoney(total.market_value)}</span>（{mvPct.toFixed(1)}%）
          </div>
        </div>
      </div>
      {groups.map((g) => {
        const p = equity ? (g.equity / equity) * 100 : 0;
        return (
          <div key={g.group} className="mt-3 min-w-0">
            <div className="flex flex-wrap justify-between gap-2 text-sm text-secondary-text">
              <span>{g.group}</span>
              <span className="num">{fmtMoney(g.equity)}（占 {p.toFixed(1)}%）</span>
            </div>
            <div className="relative mt-1 h-3.5 rounded bg-border/30" aria-hidden="true">
              <span className="absolute inset-y-0 left-0 rounded bg-primary/70" style={{ width: `${Math.min(100, Math.max(0, p))}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
};

/** 最大的 5 只持仓（照账本）：点行进账户详情。 */
const TopHoldings: React.FC<{ sim: SimOverviewExt; onOpen: (a: SimAccount) => void }> = ({ sim, onOpen }) => {
  const equity = sim.total.equity ?? 0;
  const top = sim.accounts
    .flatMap((a) => positionsOf(a).map((p) => ({ a, p })))
    .sort((x, y) => (y.p.market_value ?? 0) - (x.p.market_value ?? 0))
    .slice(0, 5);
  if (top.length === 0) return <EmptyLine text="现在没有持仓，全部是现金。" />;
  return (
    <div className={tableWrapCls}>
      <table className={tableCls} style={{ minWidth: 560 }}>
        <thead>
          <tr>
            <th className={thCls}>股票</th>
            <th className={thCls}>哪个账户</th>
            <th className={thCls}>市值</th>
            <th className={thCls}>占总资产</th>
            <th className={thCls}>浮盈</th>
          </tr>
        </thead>
        <tbody>
          {top.map(({ a, p }, idx) => (
            <tr key={`${accountKey(a, idx)}-${p.code}`} className="cursor-pointer hover:bg-hover" onClick={() => onOpen(a)}>
              <td className={tdLeftCls}>
                <span className="font-medium text-foreground">{p.name || '中文名缺失'}</span>{' '}
                <span className="text-xs text-secondary-text">{p.code}</span>
              </td>
              <td className={tdLeftCls}>{accountName(a)}</td>
              <td className={tdCls}>{fmtNum(p.market_value)}</td>
              <td className={tdCls}>{equity ? `${(((p.market_value ?? 0) / equity) * 100).toFixed(1)}%` : '—'}</td>
              <td className={cn(tdCls, toneClass(p.profit))}>{fmtSigned(p.profit)} 元（{fmtPct(p.profit_pct)}）</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export const SimOverview: React.FC<{
  sim: SimOverviewExt;
  methods: Fork3SimMethods | null;
  onOpenAccount: (a: SimAccount) => void;
  onOpenBacktest?: () => void;
}> = ({ sim, methods, onOpenAccount, onOpenBacktest }) => {
  const accounts = sim.accounts;
  const total = sim.total;
  const pnl = pnlOf(total);
  const today = total.today_change ?? total.today_pnl ?? null;
  const groups = useMemo(() => groupSummaries(accounts), [accounts]);
  const holdingCount = accounts.reduce((s, a) => s + positionsOf(a).length, 0);
  const gate = methods?.gate ?? null;
  const hasGate = Boolean(gate && (gate.close != null || gate.ma60 != null));
  const tradedCount = accounts.filter((a) => tradeCountOf(a) > 0).length;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* 五卡：原始本金 / 现在资产 / 累计赚亏（先元后%）/ 现金与持仓市值 / 今日变化 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className={cardCls}>
          <p className={labelCls}>原始本金（{accounts.length} 个账户）</p>
          <p className={cn(bigCls, 'text-foreground')}>{fmtMoney(total.principal)}</p>
        </div>
        <div className={cardCls}>
          <p className={labelCls}>现在资产</p>
          <p className={cn(bigCls, 'text-foreground')}>{fmtMoney(total.equity)}</p>
        </div>
        <div className={cardCls}>
          <p className={labelCls}>累计{pnl != null && pnl < 0 ? '亏' : '赚'}</p>
          <p className={cn(bigCls, toneClass(pnl))}>
            {fmtSigned(pnl)} <span className="text-sm font-normal">元（{fmtPct(pnlPctOf(total))}）</span>
          </p>
        </div>
        <div className={cardCls}>
          <p className={labelCls}>现金 / 持仓市值</p>
          <p className={cn(bigCls, 'text-foreground')}>{fmtMoney(total.cash)}</p>
          <p className="num text-sm text-secondary-text">持仓 {fmtMoney(total.market_value)} · {holdingCount} 只</p>
        </div>
        <div className={cn(cardCls, 'col-span-2 lg:col-span-1')}>
          <p className={labelCls}>今日变化（持仓涨跌）</p>
          {today != null ? (
            <p className={cn(bigCls, toneClass(today))}>{fmtSigned(today)} <span className="text-sm font-normal">元</span></p>
          ) : (
            <>
              <p className={cn(bigCls, 'text-secondary-text')}>—</p>
              <GapNote text="今日变化（today_change）账本有、DSA 接口还没透传，不拿累计盈亏冒充。" />
            </>
          )}
        </div>
      </div>

      <SectionCard
        title="总资产曲线"
        subtitle={`虚线=原始本金，线在虚线上方就是赚${total.quote_time ? ` · 行情 ${total.quote_time}` : ''}`}
      >
        <EquityCurve points={snapshotPoints(sim)} principal={total.principal ?? null} equity={total.equity ?? null} />
      </SectionCard>

      {groups.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {groups.map((g) => (
            <div key={g.group} className={cardCls}>
              <p className={labelCls}>{g.group}（{g.accounts} 户）</p>
              <p className={cn(bigCls, 'text-foreground')}>{fmtMoney(g.equity)}</p>
              <p className="mt-1 text-sm text-secondary-text">
                本金 {fmtMoney(g.principal)} ·{' '}
                <span className={cn('num font-semibold', toneClass(g.pnl))}>
                  {g.pnl >= 0 ? '赚' : '亏'} {fmtSigned(g.pnl)} 元（{fmtPct(g.pnlPct)}）
                </span>
              </p>
            </div>
          ))}
        </div>
      ) : null}

      <SectionCard
        title="方法排行榜：哪个方法行？"
        subtitle={`按赚亏%排（已交易的 ${tradedCount} 户，红赚绿亏，点一行看详情）· 金额先元后%`}
      >
        <Ranking accounts={accounts} onOpen={onOpenAccount} />
      </SectionCard>

      <SectionCard title="资产构成">
        <AssetMix sim={sim} />
      </SectionCard>

      <SectionCard title="最大的 5 只持仓">
        <TopHoldings sim={sim} onOpen={onOpenAccount} />
      </SectionCard>

      {methods ? (
        <SectionCard title="趋势门与 B4/B5" subtitle={methods.date ? `信号日期 ${methods.date}` : '指数站上均线才开门新开仓'}>
          {hasGate && gate ? (
            <div className="flex flex-col gap-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn('inline-block h-3 w-3 rounded-full', gate.gate_open ? 'bg-success' : 'bg-danger')} aria-hidden="true" />
                <span className="font-medium text-foreground">{gate.gate_open ? '门开（可按方法信号操作）' : '门关（只观察，不新开仓）'}</span>
                <Badge variant={gate.gate_open ? 'success' : 'danger'}>{gate.gate_open ? '开' : '关'}</Badge>
              </div>
              <p className="text-secondary-text">
                {gate.index_name ?? '指数'}收盘 {fmtNum(gate.close)} 点 · 40 日均线 {fmtNum(gate.ma40)} · 60 日均线 {fmtNum(gate.ma60)}
              </p>
              {gate.note ? <p className="text-secondary-text">{gate.note}</p> : null}
            </div>
          ) : <EmptyLine text="暂无趋势门数据（等每日方法信号推送）。" />}
          {methods.b4b5 && (methods.b4b5.fill_rate != null || methods.b4b5.win_rate != null) ? (
            <div className="mt-4 grid grid-cols-3 gap-2 text-center sm:gap-4">
              <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                <p className={labelCls}>B4/B5 买到了多少</p>
                <p className="mt-1 num text-2xl font-semibold text-foreground">{fmtRate(methods.b4b5.fill_rate)}</p>
              </div>
              <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                <p className={labelCls}>成交后胜率</p>
                <p className="mt-1 num text-2xl font-semibold text-foreground">{fmtRate(methods.b4b5.win_rate)}</p>
              </div>
              <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                <p className={labelCls}>已平仓</p>
                <p className="mt-1 num text-2xl font-semibold text-foreground">{fmtNum(methods.b4b5.closed_trades, 0)} 笔</p>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-xs text-secondary-text">B4/B5 两种打法暂无成交数据（还没买到过，或还没平仓）。</p>
          )}
        </SectionCard>
      ) : null}

      <SectionCard title="回测" subtitle="方法先在历史数据上验证，再进模拟盘">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" onClick={onOpenBacktest}>去回测看看</Button>
          <p className="text-xs leading-5 text-secondary-text">回测不在顶栏占位置，从这里进；链接 /sim?view=backtest 也能直达。</p>
        </div>
      </SectionCard>
    </div>
  );
};
