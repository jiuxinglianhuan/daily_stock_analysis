import type React from 'react';
import { useMemo } from 'react';
import type { Fork3SimMethods } from '../../../api/fork3';
import { Badge } from '../../../components/common';
import { cn } from '../../../utils/cn';
import { EmptyLine, SectionCard } from '../shared';
import { fmtMoney, fmtNum, fmtPct, fmtRate, fmtSigned, toneClass } from '../format';
import {
  DOWN, UP, accountKey, accountName, groupSummaries, pnlOf, pnlPctOf, positionsOf,
  snapshotPoints, type SimAccount, type SimOverviewExt, type SimSnapshotPoint,
} from './simData';

const cardCls = 'min-w-0 rounded-2xl border border-border/60 bg-card/50 p-3.5 sm:p-4';
const labelCls = 'text-xs text-secondary-text';
const bigCls = 'mt-1 num break-words text-2xl font-semibold sm:text-3xl';

/** 接口没给的数据：明确标缺口，不显示假 0。 */
export const GapNote: React.FC<{ text: string }> = ({ text }) => (
  <p className="mt-1 text-xs leading-5 text-secondary-text">接口暂未提供：{text}</p>
);

/** 总资产曲线：虚线=原始本金。历史快照接口未接时只画本金虚线+当前现值点并标明。 */
const EquityCurve: React.FC<{ points: SimSnapshotPoint[]; principal: number | null; equity: number | null }> = ({
  points, principal, equity,
}) => {
  const W = 720;
  const H = 190;
  const P = 34;
  const series = points.length > 0 ? points : equity != null ? [{ date: '现在', equity }] : [];
  if (principal == null || series.length === 0) {
    return <EmptyLine text="暂无本金/现值数据，曲线画不出来。账本连通后这里显示总资产走势。" />;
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
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="总资产曲线">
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
      {points.length === 0 ? (
        <GapNote text="历史快照（snapshots）还没接进 DSA 接口，现在只画本金虚线和当前现值一个点；账本里每天的曲线点接进来后自动连成线。" />
      ) : null}
    </div>
  );
};

/** 方法排行榜：按赚亏%排，红赚绿亏，先元后%，点行看账户详情（照账本）。 */
const Ranking: React.FC<{ accounts: SimAccount[]; onOpen: (a: SimAccount) => void }> = ({ accounts, onOpen }) => {
  const ranked = useMemo(
    () => [...accounts].sort((a, b) => (pnlPctOf(b) ?? -Infinity) - (pnlPctOf(a) ?? -Infinity)),
    [accounts],
  );
  const max = Math.max(0.01, ...ranked.map((a) => Math.abs(pnlPctOf(a) ?? 0)));
  if (ranked.length === 0) return <EmptyLine text="暂无模拟账户数据。" />;
  return (
    <ul className="flex flex-col">
      {ranked.map((a, idx) => {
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
  );
};

export const SimOverview: React.FC<{
  sim: SimOverviewExt;
  methods: Fork3SimMethods | null;
  onOpenAccount: (a: SimAccount) => void;
}> = ({ sim, methods, onOpenAccount }) => {
  const accounts = sim.accounts;
  const total = sim.total;
  const pnl = pnlOf(total);
  const today = total.today_change ?? total.today_pnl ?? null;
  const groups = useMemo(() => groupSummaries(accounts), [accounts]);
  const holdingCount = accounts.reduce((s, a) => s + positionsOf(a).length, 0);
  const gate = methods?.gate ?? null;
  const hasGate = Boolean(gate && (gate.close != null || gate.ma60 != null));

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

      <SectionCard title="总资产曲线" subtitle="虚线=原始本金，线在虚线上方就是赚">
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
        subtitle={`共 ${accounts.length} 户，按赚亏%排，红赚绿亏，点一行看详情 · 金额先元后%`}
      >
        <Ranking accounts={accounts} onOpen={onOpenAccount} />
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
    </div>
  );
};
