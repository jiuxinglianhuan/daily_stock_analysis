import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import BacktestPage from '../BacktestPage';
import { fork3Api, type Fork3SimMethods, type Fork3SimOverview } from '../../api/fork3';
import { AppPage, Badge, Button, EmptyState, InlineAlert, Loading, PageHeader } from '../../components/common';
import { cn } from '../../utils/cn';
import { EmptyLine, SectionCard } from './shared';
import { errorMessage, fmtMoney, fmtNum, fmtPct, fmtRate, fmtSigned, toneClass } from './format';

/** 接口报错时给大白话，不把英文报错原文甩给用户。 */
function plainError(err: unknown): string {
  const raw = errorMessage(err);
  return /[\u4e00-\u9fff]/.test(raw) ? raw : '没连上服务器，或模拟盘数据暂时拿不到。请稍等一会儿再点「重试」。';
}

/** 账户中文名优先：后端给了 display_name 就用它，否则用 name。 */
function accountDisplayName(a: Fork3SimOverview['accounts'][number]): string {
  return a.display?.trim() || a.display_name?.trim() || a.name || '未命名账户';
}
const pnlOf = (a: { pnl?: number | null; profit?: number | null }) => a.pnl ?? a.profit ?? null;
const pnlPctOf = (a: { pnl_pct?: number | null; profit_pct?: number | null }) => a.pnl_pct ?? a.profit_pct ?? null;

const SimMethodsPage: React.FC = () => {
  const [sim, setSim] = useState<Fork3SimOverview | null>(null);
  const [methods, setMethods] = useState<Fork3SimMethods | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [methodsError, setMethodsError] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'backtest' ? 'backtest' : 'accounts';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMethodsError(null);
    const [simResult, methodsResult] = await Promise.allSettled([fork3Api.getSimOverview(), fork3Api.getSimMethods()]);
    if (simResult.status === 'fulfilled') {
      setSim(simResult.value);
    } else {
      setError(plainError(simResult.reason));
    }
    if (methodsResult.status === 'fulfilled') {
      setMethods(methodsResult.value);
    } else {
      setMethodsError(plainError(methodsResult.reason));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([fork3Api.getSimOverview(), fork3Api.getSimMethods()]).then(([simResult, methodsResult]) => {
      if (cancelled) return;
      if (simResult.status === 'fulfilled') setSim(simResult.value);
      else setError(plainError(simResult.reason));
      if (methodsResult.status === 'fulfilled') setMethods(methodsResult.value);
      else setMethodsError(plainError(methodsResult.reason));
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const accounts = useMemo(
    () => (Array.isArray(sim?.accounts) ? sim.accounts : []),
    [sim],
  );
  const sortedAccounts = useMemo(
    () => [...accounts].sort((a, b) => (pnlOf(b) ?? -Infinity) - (pnlOf(a) ?? -Infinity)),
    [accounts],
  );

  const candidatesByMethod = useMemo(() => {
    const groups = new Map<string, Fork3SimMethods['candidates']>();
    for (const c of (Array.isArray(methods?.candidates) ? methods.candidates : [])) {
      const list = groups.get(c.method) ?? [];
      list.push(c);
      groups.set(c.method, list);
    }
    return [...groups.entries()];
  }, [methods]);

  const gate = methods?.gate ?? null;

  return (
    <AppPage>
      <div className="flex flex-col gap-4">
        <PageHeader
          title="模拟盘"
          description="模拟 · 不是真钱。每个账户是一套选股方法的实盘验证，先看本金、现值和赚亏金额；回测在第二个页签。"
          actions={<Button onClick={() => void load()} disabled={loading}>刷新</Button>}
        />

        <div className="flex gap-1.5" role="tablist" aria-label="模拟盘页签">
          <button type="button" role="tab" aria-selected={tab === 'accounts'} onClick={() => setSearchParams({})}
            className={cn('rounded-lg border px-3 py-1.5 text-sm', tab === 'accounts' ? 'border-primary/50 bg-primary/15 font-medium text-primary' : 'border-border/70 text-secondary-text')}>
            账户总览
          </button>
          <button type="button" role="tab" aria-selected={tab === 'backtest'} onClick={() => setSearchParams({ tab: 'backtest' })}
            className={cn('rounded-lg border px-3 py-1.5 text-sm', tab === 'backtest' ? 'border-primary/50 bg-primary/15 font-medium text-primary' : 'border-border/70 text-secondary-text')}>
            回测（方法验证）
          </button>
        </div>

        {tab === 'backtest' ? (
          <>
            <div className="rounded-2xl border border-border/70 bg-card/80 p-4 text-sm leading-6 text-secondary-text">
              <p className="font-semibold text-foreground">回测是干嘛的？</p>
              <p>拿过去的行情检验判断准不准：比如 AI 说涨，后来到底涨没涨。这里检验的是「AI 判断方向」，和选股方法在模拟盘里的真金白银验证是两回事——方法好不好，最终看左边「账户总览」赚亏了多少元。下面的专业指标都折叠起来了，平时只看方向准确率和胜率就够。</p>
            </div>
            <BacktestPage />
          </>
        ) : (
        <>
        {loading && !sim && !methods ? <Loading label="正在加载模拟盘…" /> : null}

        {error && !sim ? (
          <EmptyState title="模拟盘没加载出来" description={error} action={<Button onClick={() => void load()}>重试</Button>} />
        ) : null}
        {error && sim ? <InlineAlert variant="warning" title="刷新失败，仍显示上次数据" message={error} /> : null}

        {sim?.error ? (
          <InlineAlert
            variant="warning"
            title="模拟盘账本暂时连不上"
            message="下面显示的数据可能不完整，请稍后点右上角「刷新」再看。"
          />
        ) : null}

        {sim ? (
          <>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <div className="rounded-2xl border border-border/60 bg-card/50 p-4">
                <p className="text-xs text-secondary-text">总本金</p>
                <p className="mt-1 num text-3xl font-semibold text-foreground">{fmtMoney(sim.total.principal)}</p>
              </div>
              <div className="rounded-2xl border border-border/60 bg-card/50 p-4">
                <p className="text-xs text-secondary-text">总现值</p>
                <p className="mt-1 num text-3xl font-semibold text-foreground">{fmtMoney(sim.total.equity)}</p>
              </div>
              <div className="rounded-2xl border border-border/60 bg-card/50 p-4">
                <p className="text-xs text-secondary-text">总盈亏</p>
                <p className={cn('mt-1 num text-3xl font-semibold', toneClass(pnlOf(sim.total)))}>{fmtSigned(pnlOf(sim.total))}</p>
              </div>
              <div className="rounded-2xl border border-border/60 bg-card/50 p-4">
                <p className="text-xs text-secondary-text">总盈亏率（参考）</p>
                <p className={cn('mt-1 num text-3xl font-semibold', toneClass(pnlPctOf(sim.total)))}>{fmtPct(pnlPctOf(sim.total))}</p>
                <p className="text-xs text-secondary-text">先看左边赚亏了多少元</p>
              </div>
            </div>

            <SectionCard title="全部模拟账户" subtitle={`共 ${accounts.length} 个账户，按赚亏金额从高到低排 · 模拟，不是真钱`}>
              {sortedAccounts.length === 0 ? <EmptyLine text="暂无模拟账户数据。账本里有模拟账户后，这里会列出每个账户的本金、现值和盈亏。" /> : (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                  {sortedAccounts.map((a, idx) => (
                    <article key={String(a.id ?? `${a.name}-${idx}`)} className="rounded-xl border border-purple/25 bg-card/50 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="min-w-0 truncate font-medium text-foreground">{accountDisplayName(a)}</h3>
                        <Badge variant="history">模拟</Badge>
                      </div>
                      <p className={cn('num mt-2 text-2xl font-semibold', toneClass(pnlOf(a)))}>{fmtSigned(pnlOf(a))} <span className="text-xs font-normal text-secondary-text">元（{fmtPct(pnlPctOf(a))}）</span></p>
                      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-secondary-text">
                        <div className="flex justify-between gap-2"><span>本金</span><span className="num text-foreground">{fmtMoney(a.principal)}</span></div>
                        <div className="flex justify-between gap-2"><span>现值</span><span className="num text-foreground">{fmtMoney(a.equity)}</span></div>
                        <div className="flex justify-between gap-2"><span>现金</span><span className="num text-foreground">{fmtMoney(a.cash)}</span></div>
                        <div className="flex justify-between gap-2"><span>股票市值</span><span className="num text-foreground">{fmtMoney(a.market_value)}</span></div>
                        {a.positions_count != null ? <div className="flex justify-between gap-2"><span>持仓</span><span className="num text-foreground">{fmtNum(a.positions_count, 0)} 只</span></div> : null}
                        {a.status ? <div className="flex justify-between gap-2"><span>状态</span><span className="text-foreground">{{ active: '运行中', paused: '已暂停', stopped: '已停用', closed: '已关闭' }[a.status] ?? a.status}</span></div> : null}
                      </dl>
                    </article>
                  ))}
                </div>
              )}
            </SectionCard>
          </>
        ) : null}

        {methodsError && !methods ? (
          <EmptyState
            title="方法候选没加载出来"
            description={methodsError}
            action={<Button onClick={() => void load()}>重试</Button>}
          />
        ) : null}

        {methods ? (
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <SectionCard title="趋势门" subtitle={methods.date ? `信号日期 ${methods.date}` : '指数与均线位置决定新方法是否开门'}>
              {gate ? (
                <div className="flex flex-col gap-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('inline-block h-3 w-3 rounded-full', gate.gate_open ? 'bg-success' : 'bg-danger')} aria-hidden="true" />
                    <span className="font-medium text-foreground">{gate.gate_open ? '门开（可按方法信号操作）' : '门关（只观察，不新开仓）'}</span>
                    <Badge variant={gate.gate_open ? 'success' : 'danger'}>{gate.gate_open ? '开' : '关'}</Badge>
                  </div>
                  <p className="text-secondary-text">
                    {gate.index_name ?? '指数'}收盘 {fmtNum(gate.close)} 点 · 40 日均线 {fmtNum(gate.ma40)} · 60 日均线 {fmtNum(gate.ma60)}（站上均线才开门）
                  </p>
                  {gate.note ? <p className="text-secondary-text">{gate.note}</p> : null}
                </div>
              ) : <EmptyLine text="暂无趋势门数据" />}
              {methods.b4b5 ? (
                <div className="mt-4 grid grid-cols-3 gap-4 text-center">
                  <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                    <p className="text-xs text-secondary-text">B4/B5 买到了多少</p>
                    <p className="mt-1 num text-2xl font-semibold text-foreground">{fmtRate(methods.b4b5.fill_rate)}</p>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                    <p className="text-xs text-secondary-text">成交后胜率</p>
                    <p className="mt-1 num text-2xl font-semibold text-foreground">{fmtRate(methods.b4b5.win_rate)}</p>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                    <p className="text-xs text-secondary-text">已平仓</p>
                    <p className="mt-1 num text-2xl font-semibold text-foreground">{fmtNum(methods.b4b5.closed_trades, 0)} 笔</p>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-xs text-secondary-text">B4/B5 两种打法暂无成交数据（还没买到过，或还没平仓）。</p>
              )}
            </SectionCard>

            <SectionCard title="方法候选" subtitle="各方法当日候选名单（只展示，不自动下单）">
              {candidatesByMethod.length === 0 ? <EmptyLine text="今天各方法暂无候选股票（门关时本来就不选股）。" /> : (
                <div className="flex flex-col gap-4">
                  {candidatesByMethod.map(([method, list]) => (
                    <div key={method} className="rounded-xl border border-border/60 bg-card/50 p-3">
                      <p className="text-sm font-medium text-foreground">{method}<span className="ml-2 text-xs font-normal text-secondary-text">{list.length} 只</span></p>
                      <ul className="mt-1.5 flex flex-col gap-1 text-sm">
                        {list.map((c, idx) => (
                          <li key={`${c.code}-${idx}`} className="flex flex-wrap gap-x-2">
                            <span className="text-foreground">{c.name ?? c.code}</span>
                            <span className="text-xs text-secondary-text">{c.code}</span>
                            {c.note ? <span className="text-xs text-secondary-text">{c.note}</span> : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>
        ) : null}
        </>
        )}
      </div>
    </AppPage>
  );
};

export default SimMethodsPage;
