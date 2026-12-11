import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { fork3Api, type Fork3SimMethods, type Fork3SimOverview } from '../../api/fork3';
import { AppPage, Badge, Button, EmptyState, InlineAlert, Loading, PageHeader } from '../../components/common';
import { cn } from '../../utils/cn';
import { EmptyLine, SectionCard } from './shared';
import { errorMessage, fmtMoney, fmtNum, fmtPct, fmtRate, fmtSigned, toneClass } from './format';

const SimMethodsPage: React.FC = () => {
  const [sim, setSim] = useState<Fork3SimOverview | null>(null);
  const [methods, setMethods] = useState<Fork3SimMethods | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [methodsError, setMethodsError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMethodsError(null);
    const [simResult, methodsResult] = await Promise.allSettled([fork3Api.getSimOverview(), fork3Api.getSimMethods()]);
    if (simResult.status === 'fulfilled') {
      setSim(simResult.value);
    } else {
      setError(errorMessage(simResult.reason));
    }
    if (methodsResult.status === 'fulfilled') {
      setMethods(methodsResult.value);
    } else {
      setMethodsError(errorMessage(methodsResult.reason));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([fork3Api.getSimOverview(), fork3Api.getSimMethods()]).then(([simResult, methodsResult]) => {
      if (cancelled) return;
      if (simResult.status === 'fulfilled') setSim(simResult.value);
      else setError(errorMessage(simResult.reason));
      if (methodsResult.status === 'fulfilled') setMethods(methodsResult.value);
      else setMethodsError(errorMessage(methodsResult.reason));
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const sortedAccounts = useMemo(() => {
    if (!sim) return [];
    return [...sim.accounts].sort((a, b) => (b.profit_pct ?? -Infinity) - (a.profit_pct ?? -Infinity));
  }, [sim]);

  const candidatesByMethod = useMemo(() => {
    const groups = new Map<string, Fork3SimMethods['candidates']>();
    for (const c of methods?.candidates ?? []) {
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
          eyebrow="Fork3 模拟盘"
          title="模拟盘与方法"
          description="全部模拟账户净值与盈亏、趋势门状态、各方法当日候选与 B4/B5 成交情况。数据只读引用自研账本。"
          actions={<Button onClick={() => void load()} disabled={loading}>刷新</Button>}
        />

        {loading && !sim && !methods ? <Loading label="正在加载模拟盘…" /> : null}

        {error && !sim ? (
          <EmptyState title="模拟盘加载失败" description={error} action={<Button onClick={() => void load()}>重试</Button>} />
        ) : null}
        {error && sim ? <InlineAlert variant="warning" title="刷新失败，仍显示上次数据" message={error} /> : null}

        {sim?.error ? (
          <InlineAlert variant="warning" title="账本连接异常" message={`${sim.error}（下方为降级展示，可能不完整）`} />
        ) : null}

        {sim ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-2xl border border-border/60 bg-card/50 p-4">
                <p className="text-xs text-secondary-text">总本金</p>
                <p className="mt-1 text-lg font-semibold text-foreground sm:text-xl">{fmtMoney(sim.total.principal)}</p>
              </div>
              <div className="rounded-2xl border border-border/60 bg-card/50 p-4">
                <p className="text-xs text-secondary-text">总净值</p>
                <p className="mt-1 text-lg font-semibold text-foreground sm:text-xl">{fmtMoney(sim.total.equity)}</p>
              </div>
              <div className="rounded-2xl border border-border/60 bg-card/50 p-4">
                <p className="text-xs text-secondary-text">总盈亏</p>
                <p className={cn('mt-1 text-lg font-semibold sm:text-xl', toneClass(sim.total.profit))}>{fmtSigned(sim.total.profit)}</p>
              </div>
              <div className="rounded-2xl border border-border/60 bg-card/50 p-4">
                <p className="text-xs text-secondary-text">总收益率</p>
                <p className={cn('mt-1 text-lg font-semibold sm:text-xl', toneClass(sim.total.profit_pct))}>{fmtPct(sim.total.profit_pct)}</p>
              </div>
            </div>

            <SectionCard title="全部模拟账户" subtitle={`共 ${sim.accounts.length} 个账户，按收益率排序`}>
              {sortedAccounts.length === 0 ? <EmptyLine text="暂无模拟账户数据" /> : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-border/60 text-xs text-secondary-text">
                        <th className="py-2 pr-3 font-medium">账户</th>
                        <th className="py-2 pr-3 text-right font-medium">本金</th>
                        <th className="py-2 pr-3 text-right font-medium">净值</th>
                        <th className="py-2 pr-3 text-right font-medium">盈亏</th>
                        <th className="py-2 pr-3 text-right font-medium">收益率</th>
                        <th className="py-2 text-right font-medium">持仓数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedAccounts.map((a) => (
                        <tr key={String(a.id)} className="border-b border-border/40">
                          <td className="py-2 pr-3 font-medium text-foreground">{a.name}</td>
                          <td className="py-2 pr-3 text-right">{fmtMoney(a.principal)}</td>
                          <td className="py-2 pr-3 text-right">{fmtMoney(a.equity)}</td>
                          <td className={cn('py-2 pr-3 text-right', toneClass(a.profit))}>{fmtSigned(a.profit)}</td>
                          <td className={cn('py-2 pr-3 text-right', toneClass(a.profit_pct))}>{fmtPct(a.profit_pct)}</td>
                          <td className="py-2 text-right">{fmtNum(a.positions_count, 0)}</td>
                        </tr>
                      ))}
                      <tr className="font-medium text-foreground">
                        <td className="py-2 pr-3">总计</td>
                        <td className="py-2 pr-3 text-right">{fmtMoney(sim.total.principal)}</td>
                        <td className="py-2 pr-3 text-right">{fmtMoney(sim.total.equity)}</td>
                        <td className={cn('py-2 pr-3 text-right', toneClass(sim.total.profit))}>{fmtSigned(sim.total.profit)}</td>
                        <td className={cn('py-2 pr-3 text-right', toneClass(sim.total.profit_pct))}>{fmtPct(sim.total.profit_pct)}</td>
                        <td className="py-2 text-right">—</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>
          </>
        ) : null}

        {methodsError && !methods ? (
          <InlineAlert variant="warning" title="方法信号加载失败" message={methodsError} />
        ) : null}

        {methods ? (
          <div className="grid gap-4 xl:grid-cols-2">
            <SectionCard title="趋势门" subtitle={methods.date ? `信号日期 ${methods.date}` : '指数与均线位置决定新方法是否开门'}>
              {gate ? (
                <div className="flex flex-col gap-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('inline-block h-3 w-3 rounded-full', gate.gate_open ? 'bg-success' : 'bg-danger')} aria-hidden="true" />
                    <span className="font-medium text-foreground">{gate.gate_open ? '门开（可按方法信号操作）' : '门关（只观察，不新开仓）'}</span>
                    <Badge variant={gate.gate_open ? 'success' : 'danger'}>{gate.gate_open ? '开' : '关'}</Badge>
                  </div>
                  <p className="text-secondary-text">
                    {gate.index_name ?? '指数'} 收盘 {fmtNum(gate.close)} · MA40 {fmtNum(gate.ma40)} · MA60 {fmtNum(gate.ma60)}
                  </p>
                  {gate.note ? <p className="text-secondary-text">{gate.note}</p> : null}
                </div>
              ) : <EmptyLine text="暂无趋势门数据" />}
              {methods.b4b5 ? (
                <div className="mt-4 grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                    <p className="text-xs text-secondary-text">B4/B5 成交率</p>
                    <p className="mt-1 text-lg font-semibold text-foreground">{fmtRate(methods.b4b5.fill_rate)}</p>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                    <p className="text-xs text-secondary-text">成交后胜率</p>
                    <p className="mt-1 text-lg font-semibold text-foreground">{fmtRate(methods.b4b5.win_rate)}</p>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                    <p className="text-xs text-secondary-text">已平仓</p>
                    <p className="mt-1 text-lg font-semibold text-foreground">{fmtNum(methods.b4b5.closed_trades, 0)} 笔</p>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-xs text-secondary-text">B4/B5 成交率暂无数据</p>
              )}
            </SectionCard>

            <SectionCard title="方法候选" subtitle="各方法当日候选名单（只展示，不自动下单）">
              {candidatesByMethod.length === 0 ? <EmptyLine text="暂无方法候选" /> : (
                <div className="flex flex-col gap-3">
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
      </div>
    </AppPage>
  );
};

export default SimMethodsPage;
