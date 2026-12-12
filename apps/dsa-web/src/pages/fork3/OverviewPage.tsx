import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { fork3Api, type Fork3Overview } from '../../api/fork3';
import { AppPage, Badge, Button, EmptyState, InlineAlert, Loading, PageHeader } from '../../components/common';
import { cn } from '../../utils/cn';
import { EmptyLine, SectionCard } from './shared';
import { errorMessage, fmtDateTimeZh, fmtMoney, fmtNum, fmtPct, fmtRate, fmtSigned, toneClass } from './format';

const COMPLETENESS_LABEL: Record<string, { label: string; className: string }> = {
  measured: { label: '实测', className: 'border-success/30 bg-success/10 text-success' },
  feed: { label: '外部补齐', className: 'border-cyan/30 bg-cyan/10 text-cyan' },
  estimate: { label: '估算', className: 'border-warning/30 bg-warning/10 text-warning' },
  missing: { label: '缺失', className: 'border-danger/30 bg-danger/10 text-danger' },
};

/** 接口报错时给大白话，不把英文报错原文甩给用户。 */
function plainError(err: unknown): string {
  const raw = errorMessage(err);
  return /[\u4e00-\u9fff]/.test(raw) ? raw : '没连上服务器，或数据暂时拿不到。请稍等一会儿再点「重试」。';
}

/** 最近触发点的大白话：已在区内 / 还差多少元（距离为绝对值，0 表示已进区）。 */
function nearestTriggerText(h: Fork3Overview['holdings'][number]): string | null {
  const nearest = h.nearest_trigger as
    | { label: string; distance: number | null; distance_pct: number | null; inside?: boolean }
    | null;
  if (!nearest) return null;
  if (nearest.inside || nearest.distance === 0) {
    return `现价已进入「${nearest.label}」区间，请留意计划动作`;
  }
  if (nearest.distance === null || nearest.distance === undefined) {
    return `最近的计划触发点是「${nearest.label}」（距离暂算不出来）`;
  }
  const pct = nearest.distance_pct !== null && nearest.distance_pct !== undefined
    ? `（约 ${fmtNum(Math.abs(nearest.distance_pct))}%）`
    : '';
  return `距最近触发点「${nearest.label}」还差 ${fmtNum(Math.abs(nearest.distance))} 元${pct}`;
}

function hitBadge(hit: boolean | null): React.ReactNode {
  if (hit === null || hit === undefined) return <span className="text-secondary-text">待结算</span>;
  return hit ? <Badge variant="success">命中</Badge> : <Badge variant="danger">未中</Badge>;
}

const OverviewPage: React.FC = () => {
  const [data, setData] = useState<Fork3Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState('');
  // 刷新反馈：成功显示「已刷新 HH:MM:SS」，失败走下方中文提示，不再点了没反应。
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);

  const load = useCallback(async (targetDate?: string) => {
    setLoading(true);
    setError(null);
    try {
      const raw = await fork3Api.getOverview(targetDate || undefined);
      // 后端字段可能缺失/为 null：全部兜底，页面永不白屏。
      const overview: Fork3Overview = {
        ...raw,
        reports_summary: Array.isArray(raw?.reports_summary) ? raw.reports_summary : [],
        holdings: (Array.isArray(raw?.holdings) ? raw.holdings : []).map((h) => ({ ...h, triggers: Array.isArray(h?.triggers) ? h.triggers : [] })),
        ledger: raw?.ledger ?? { summary: { total: 0, dsa_hits: 0, dsa_total: 0, claude_hits: 0, claude_total: 0, dsa_hit_rate: null, claude_hit_rate: null }, recent: [] },
        completeness: raw?.completeness ?? { date: null, codes: [], items: [] },
        announcements: Array.isArray(raw?.announcements) ? raw.announcements : [],
        commodities: Array.isArray(raw?.commodities) ? raw.commodities : [],
        peers: Array.isArray(raw?.peers) ? raw.peers : [],
        newsnow: raw?.newsnow ?? { sources: [] },
      };
      overview.ledger = { ...overview.ledger, recent: Array.isArray(overview.ledger.recent) ? overview.ledger.recent : [] };
      overview.completeness = { ...overview.completeness, codes: overview.completeness.codes ?? [], items: Array.isArray(overview.completeness.items) ? overview.completeness.items : [] };
      overview.newsnow = { sources: Array.isArray(overview.newsnow.sources) ? overview.newsnow.sources : [] };
      setData(overview);
      setRefreshedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
      if (overview.date) setDate(overview.date);
    } catch (err) {
      setError(plainError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const completenessMatrix = useMemo(() => {
    if (!data) return { codes: [] as string[], itemNames: [] as string[], cell: new Map<string, Fork3Overview['completeness']['items'][number]>() };
    const codes = data.completeness.codes?.length
      ? data.completeness.codes
      : [...new Set(data.completeness.items.map((i) => i.code))];
    const itemNames = [...new Set(data.completeness.items.map((i) => i.item))];
    const cell = new Map(data.completeness.items.map((i) => [`${i.code}|${i.item}`, i]));
    return { codes, itemNames, cell };
  }, [data]);

  const realAccount = data?.real_account ?? null;
  const simSummary = data?.sim_summary ?? data?.sim ?? null;
  const holdingsMv = data?.holdings.reduce((sum, h) => sum + (h.market_value ?? 0), 0) ?? 0;
  const holdingsProfit = data?.holdings.reduce((sum, h) => sum + (h.profit ?? 0), 0) ?? 0;
  const realTotal = realAccount?.total_assets ?? realAccount?.total_equity
    ?? (realAccount && (realAccount.market_value != null || realAccount.cash != null)
      ? (realAccount.market_value ?? holdingsMv) + (realAccount.cash ?? realAccount.available_cash ?? 0)
      : null);
  const realMv = realAccount?.market_value ?? (data && data.holdings.length ? holdingsMv : null);
  const realCash = realAccount?.cash ?? realAccount?.available_cash ?? null;
  const realProfit = realAccount?.profit ?? (data && data.holdings.length ? holdingsProfit : null);
  const positionPct = realAccount?.position_pct ?? (realTotal && realMv != null ? (realMv / realTotal) * 100 : null);
  const missingItems = data?.completeness.items.filter((i) => i.status === 'missing') ?? [];
  const claudeByCode = new Map((data?.ledger.recent ?? []).map((r) => [r.code, r.claude_view]));

  return (
    <AppPage>
      <div className="flex flex-col gap-4">
        <PageHeader
          title="总览"
          description="今天的报告结论、真实持仓与计划触发点、判断对照、商品与同行、数据是否齐全、公告与新闻。"
          actions={(
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <input
                type="date"
                aria-label="总览日期"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="input-surface h-10 min-w-[9.5rem] flex-1 rounded-xl border bg-transparent px-3 text-sm text-foreground sm:flex-none"
              />
              <Button variant="secondary" className="flex-1 sm:flex-none" onClick={() => void load(date)} disabled={loading} aria-busy={loading}>{loading ? '加载中…' : '按日期查看'}</Button>
              <Button className="flex-1 sm:flex-none" onClick={() => void load()} disabled={loading} aria-busy={loading}>{loading ? '刷新中…' : '刷新'}</Button>
              <span role="status" aria-live="polite" className="w-full text-xs text-secondary-text sm:w-auto">
                {loading ? '正在刷新…' : refreshedAt ? `已刷新 ${refreshedAt}` : ''}
              </span>
            </div>
          )}
        />

        {loading && !data ? <Loading label="正在加载总览…" /> : null}

        {error && !data ? (
          <EmptyState
            title="总览没加载出来"
            description={error}
            action={<Button onClick={() => void load()}>重试</Button>}
          />
        ) : null}

        {error && data ? <InlineAlert variant="warning" title="刷新失败，仍显示上次数据" message={error} /> : null}

        {data ? (
          <>
            
            <div className="grid items-start gap-4 xl:grid-cols-2">
              <section className="rounded-2xl border-2 border-cyan/40 bg-card/60 p-4" aria-label="真实账户">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-foreground">真实账户</h2>
                  <Badge variant="info">真钱</Badge>
                  <Link to="/portfolio" className="ml-auto inline-flex min-h-10 items-center text-sm text-cyan hover:underline">去持仓页</Link>
                </div>
                {realTotal === null && realMv === null ? (
                  <p className="mt-3 text-sm text-secondary-text">真实账户汇总暂时拿不到。下面「真实持仓」里有每只股的市值和盈亏；汇总接口好了这里会自动显示总资产。</p>
                ) : (
                  <>
                    <p className="mt-2 text-xs text-secondary-text">总资产（元）</p>
                    <p className="num text-3xl font-bold text-foreground">{fmtMoney(realTotal)}</p>
                    <div className="mt-3 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                      <div><p className="text-xs text-secondary-text">股票市值</p><p className="num text-base font-semibold text-foreground">{fmtMoney(realMv)}</p></div>
                      <div><p className="text-xs text-secondary-text">现金</p><p className="num text-base font-semibold text-foreground">{fmtMoney(realCash)}</p></div>
                      <div><p className="text-xs text-secondary-text">持仓盈亏</p><p className={cn('font-medium', toneClass(realProfit))}>{fmtSigned(realProfit)} 元</p></div>
                      <div><p className="text-xs text-secondary-text">仓位</p><p className="num text-base font-semibold text-foreground">{positionPct === null ? '—' : `${fmtNum(positionPct, 1)}%`}</p></div>
                    </div>
                    {realAccount?.today_profit != null ? (
                      <p className="mt-2 text-xs text-secondary-text">今日盈亏 <span className={toneClass(realAccount.today_profit)}>{fmtSigned(realAccount.today_profit)} 元</span></p>
                    ) : null}
                  </>
                )}
              </section>

              <section className="rounded-2xl border-2 border-purple/40 bg-card/60 p-4" aria-label="模拟盘汇总">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-foreground">模拟盘汇总</h2>
                  <Badge variant="history">模拟 · 不是真钱</Badge>
                  <Link to="/sim" className="ml-auto inline-flex min-h-10 items-center text-sm text-cyan hover:underline">去模拟盘</Link>
                </div>
                {simSummary ? (
                  <>
                    <p className="mt-2 text-xs text-secondary-text">
                      {(simSummary.accounts_count ?? simSummary.count) != null ? `${simSummary.accounts_count ?? simSummary.count} 个方法账户 · ` : ''}
                      本金 {fmtMoney(simSummary.principal)} 元
                    </p>
                    <p className="num text-3xl font-bold text-foreground">{fmtMoney(simSummary.equity ?? simSummary.total_equity)} <span className="text-sm font-normal text-secondary-text">元（现值）</span></p>
                    <p className="mt-2 text-sm text-secondary-text">
                      累计赚亏 <span className={cn('font-medium', toneClass(simSummary.pnl ?? simSummary.profit))}>{fmtSigned(simSummary.pnl ?? simSummary.profit)} 元</span>
                      {(simSummary.pnl_pct ?? simSummary.profit_pct) != null ? `（${fmtPct(simSummary.pnl_pct ?? simSummary.profit_pct)}）` : ''}
                      {simSummary.today_pnl != null ? <> · 今日 <span className={toneClass(simSummary.today_pnl)}>{fmtSigned(simSummary.today_pnl)} 元</span></> : null}
                    </p>
                    {simSummary.error ? <p className="mt-1 text-xs text-warning">模拟账本暂时连不上，数字可能不完整。</p> : null}
                  </>
                ) : (
                  <p className="mt-3 text-sm text-secondary-text">模拟盘汇总暂时拿不到，点「去模拟盘」看每个账户。模拟的钱和上面的真钱永远分开算、永不相加。</p>
                )}
                <p className="mt-2 text-xs text-secondary-text">真钱和模拟分开显示，永不相加。</p>
              </section>
            </div>

            <p className="text-sm text-secondary-text" role="status">
              数据日期 {data.date ?? '—'} · 数据健康：{data.completeness.items.length === 0
                ? '还没有完整度记录，今天的结论先谨慎看。'
                : missingItems.length === 0
                  ? '没事，关键数据都齐全。'
                  : `有 ${missingItems.length} 项数据缺失（${[...new Set(missingItems.map((i) => i.item))].join('、')}），相关结论要打个折扣。`}
              <Link to="/data" className="ml-2 inline-flex min-h-10 items-center text-cyan hover:underline">看数据健康</Link>
            </p>

            <div className="grid items-start gap-4 xl:grid-cols-2">
              <SectionCard title="今日结论 · DSA vs Muse" subtitle="同一只股两边怎么看；Muse 没记的会写明">
                {data.reports_summary.length === 0 ? <EmptyLine text="暂无当日报告结论" /> : (
                  <ul className="divide-y divide-border/50">
                    {data.reports_summary.map((r) => (
                      <li key={r.code} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
                        <span className="font-medium text-foreground">{r.name ?? r.code}</span>
                        <span className="text-xs text-secondary-text">{r.code}</span>
                        <span className="text-secondary-text">DSA {r.verdict ?? '缺失'}</span>
                        <span className="text-secondary-text">Muse {claudeByCode.get(r.code) ?? '暂无记录'}</span>
                        <span className="text-secondary-text">评分 {fmtNum(r.score, 0)}</span>
                        <span className="num ml-auto text-right text-foreground sm:w-20">{fmtNum(r.close)}</span>
                        <span className={cn('num text-right sm:w-20', toneClass(r.change_pct))}>{fmtPct(r.change_pct)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>

              <SectionCard
                title="真实持仓"
                subtitle="真钱持仓（不含模拟盘）：现价、盈亏、距最近触发点还有多远"
                actions={<Link to="/settings?section=security" className="inline-flex min-h-10 items-center text-sm text-cyan hover:underline">编辑计划</Link>}
              >
                {data.holdings.length === 0 ? <EmptyLine text="暂无真实持仓数据。录入真实持仓后，这里会显示现价、浮盈和距触发点的距离。" /> : (
                  <div className="flex flex-col gap-4">
                    {data.holdings.map((h) => (
                      <div key={h.code} className="rounded-xl border border-border/60 bg-card/50 p-3">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                          <span className="font-medium text-foreground">{h.name && h.name !== h.code ? h.name : h.code}</span>
                          {h.name && h.name !== h.code ? <span className="text-xs text-secondary-text">{h.code}</span> : null}
                          <span className="text-secondary-text">{fmtNum(h.shares, 0)} 股</span>
                          <span className="num ml-auto text-foreground">现价 {fmtNum(h.current_price, 3)}</span>
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-secondary-text sm:grid-cols-4">
                          <span className="flex justify-between gap-2">成本价 <span className="num text-foreground">{fmtNum(h.cost_price, 3)} 元</span></span>
                          <span className="flex justify-between gap-2">市值 <span className="num text-foreground">{fmtMoney(h.market_value)}</span></span>
                          <span className="flex justify-between gap-2">浮盈 <span className={cn('num', toneClass(h.profit))}>{fmtSigned(h.profit)}（{fmtPct(h.profit_pct)}）</span></span>
                          <span className="flex justify-between gap-2">核心/活动 <span className="num text-foreground">{fmtNum(h.core_shares, 0)} / {fmtNum(h.active_shares, 0)}</span></span>
                        </div>
                        {nearestTriggerText(h) ? (
                          <p className="mt-1.5 text-xs font-medium text-warning">{nearestTriggerText(h)}</p>
                        ) : (
                          <p className="mt-1.5 text-xs text-secondary-text">还没设计划触发点，可在「设置 → 安全与 API → 持仓计划」里添加。</p>
                        )}
                        {h.triggers.length > 0 ? (
                          <details className="mt-2">
                            <summary className="flex min-h-10 cursor-pointer items-center text-xs text-secondary-text hover:text-foreground">全部计划触发点（{h.triggers.length} 个）</summary>
                          <ul className="mt-1.5 flex flex-col gap-0.5 text-xs text-secondary-text">
                            {h.triggers.map((t, idx) => (
                              <li key={`${t.label}-${idx}`} className="flex flex-wrap gap-x-2">
                                <span className="text-foreground">{t.label}</span>
                                <span>{fmtNum(t.price_low)}{t.price_high !== null && t.price_high !== t.price_low ? ` – ${fmtNum(t.price_high)}` : ''}</span>
                                {t.distance === 0 ? (
                                  <span className="text-warning">现价已在区内</span>
                                ) : t.distance !== null && t.distance !== undefined ? (
                                  <span>还差 {fmtNum(Math.abs(t.distance))} 元{t.distance_pct !== null && t.distance_pct !== undefined ? `（约 ${fmtNum(Math.abs(t.distance_pct))}%）` : ''}</span>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                          </details>
                        ) : null}
                        {h.note ? <p className="mt-1.5 text-xs text-secondary-text">{h.note}</p> : null}
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>
            </div>

            <SectionCard title="判断对照账本" subtitle="DSA 与 Muse 谁更准：看次日涨跌方向，观望按 ±1.5% 以内算对" actions={<Link to="/ai-compare" className="inline-flex min-h-10 items-center text-sm text-cyan hover:underline">去 AI 对照</Link>}>
              <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
                <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                  <p className="text-xs text-secondary-text">系统命中率</p>
                  <p className="mt-1 num text-3xl font-semibold text-foreground">{fmtRate(data.ledger.summary.dsa_hit_rate)}</p>
                  <p className="text-xs text-secondary-text">{data.ledger.summary.dsa_hits} / {data.ledger.summary.dsa_total}</p>
                </div>
                <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                  <p className="text-xs text-secondary-text">Muse 命中率</p>
                  <p className="mt-1 num text-3xl font-semibold text-foreground">{fmtRate(data.ledger.summary.claude_hit_rate)}</p>
                  <p className="text-xs text-secondary-text">{data.ledger.summary.claude_hits} / {data.ledger.summary.claude_total}</p>
                </div>
                <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                  <p className="text-xs text-secondary-text">对照记录</p>
                  <p className="mt-1 num text-3xl font-semibold text-foreground">{data.ledger.summary.total}</p>
                  <p className="text-xs text-secondary-text">条</p>
                </div>
                <div className="rounded-xl border border-border/60 bg-card/50 p-3">
                  <p className="text-xs text-secondary-text">最近明细</p>
                  <p className="mt-1 num text-3xl font-semibold text-foreground">{data.ledger.recent.length}</p>
                  <p className="text-xs text-secondary-text">条</p>
                </div>
              </div>
              {data.ledger.recent.length === 0 ? <EmptyLine text="暂无判断对照记录" /> : (<>
                <p className="table-scroll-hint mt-3">表格可左右滑动查看 →</p>
                <div className="table-scroll">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-border/60 text-xs text-secondary-text">
                        <th className="py-2 pr-3 font-medium">日期</th>
                        <th className="py-2 pr-3 font-medium">代码</th>
                        <th className="py-2 pr-3 font-medium">系统结论</th>
                        <th className="py-2 pr-3 font-medium">Muse 判断</th>
                        <th className="py-2 pr-3 text-right font-medium">收盘</th>
                        <th className="py-2 pr-3 text-right font-medium">次日涨跌</th>
                        <th className="py-2 pr-3 font-medium">系统</th>
                        <th className="py-2 font-medium">Muse</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.ledger.recent.map((row, idx) => (
                        <tr key={`${row.date}-${row.code}-${idx}`} className="border-b border-border/40">
                          <td className="py-2 pr-3 whitespace-nowrap">{row.date}</td>
                          <td className="py-2 pr-3">{row.code}</td>
                          <td className="py-2 pr-3">{row.dsa_verdict ?? '—'}{row.dsa_score !== null ? `（${fmtNum(row.dsa_score, 0)}）` : ''}</td>
                          <td className="py-2 pr-3">{row.claude_view ?? '—'}</td>
                          <td className="num py-2 pr-3 text-right">{fmtNum(row.close)}</td>
                          <td className={cn('num py-2 pr-3 text-right', toneClass(row.next_change_pct))}>{fmtPct(row.next_change_pct)}</td>
                          <td className="py-2 pr-3">{hitBadge(row.hit_dsa)}</td>
                          <td className="py-2">{hitBadge(row.hit_claude)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>)}
            </SectionCard>

            <div className="grid items-start gap-4 xl:grid-cols-2">
              <SectionCard title="商品价格" subtitle="钨精矿、APT（仲钨酸铵）、镨钕等，过期数据会标注">
                {data.commodities.length === 0 ? <EmptyLine text="暂无商品价格数据" /> : (
                  <ul className="divide-y divide-border/50">
                    {data.commodities.map((c) => (
                      <li key={c.symbol} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2 text-sm">
                        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{c.name ?? c.symbol}</span>
                        {c.stale ? <Badge variant="warning">数据已过期</Badge> : null}
                        <span className="num whitespace-nowrap text-right text-foreground">{c.price == null ? '—' : `${fmtNum(c.price)} ${c.unit ?? ''}`.trim()}</span>
                        <span className={cn('num whitespace-nowrap text-right sm:w-24', toneClass(c.week_change_pct))}>周 {fmtPct(c.week_change_pct)}</span>
                        <span className="w-full text-xs text-secondary-text">{c.date ?? '—'}{c.source ? ` · ${c.source}` : ''}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>

              <SectionCard title="同行对比" subtitle="个股涨跌相对同行中位数的强弱">
                {data.peers.length === 0 ? <EmptyLine text="暂无同行对比数据" /> : (
                  <div className="flex flex-col gap-4">
                    {data.peers.map((group) => (
                      <div key={group.code} className="rounded-xl border border-border/60 bg-card/50 p-3 text-sm">
                        <div className="flex flex-wrap gap-x-3 gap-y-1">
                          <span className="font-medium text-foreground">{data.holdings.find((h) => h.code === group.code)?.name ?? group.code}</span>{data.holdings.some((h) => h.code === group.code && h.name) ? <span className="text-xs text-secondary-text">{group.code}</span> : null}
                          <span className="text-secondary-text">同行中位 <span className={toneClass(group.median_change_pct)}>{fmtPct(group.median_change_pct)}</span></span>
                          <span className="text-secondary-text">相对强弱 <span className={toneClass(group.relative_strength)}>{fmtPct(group.relative_strength)}</span></span>
                        </div>
                        {group.peers.length > 0 ? (
                          <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-secondary-text">
                            {group.peers.map((p) => (
                              <li key={p.code}>{p.name ?? p.code} <span className={toneClass(p.change_pct)}>{fmtPct(p.change_pct)}</span></li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>
            </div>

            <SectionCard title="数据是否齐全" subtitle={`每只票逐项数据状态${data.completeness.date ? `（${data.completeness.date}）` : ''}：实测 / 外部补齐 / 估算 / 缺失`}>
              {completenessMatrix.codes.length === 0 || completenessMatrix.itemNames.length === 0 ? (
                <EmptyLine text="暂无数据完整度记录" />
              ) : (<>
                <p className="table-scroll-hint">表格可左右滑动查看 →</p>
                <div className="table-scroll">
                  <table className="w-full min-w-[560px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-border/60 text-xs text-secondary-text">
                        <th className="py-2 pr-3 font-medium">代码</th>
                        {completenessMatrix.itemNames.map((item) => (
                          <th key={item} className="py-2 pr-3 font-medium whitespace-nowrap">{item}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {completenessMatrix.codes.map((code) => (
                        <tr key={code} className="border-b border-border/40">
                          <td className="py-2 pr-3 font-medium text-foreground">{code}</td>
                          {completenessMatrix.itemNames.map((item) => {
                            const cell = completenessMatrix.cell.get(`${code}|${item}`);
                            if (!cell) return <td key={item} className="py-2 pr-3 text-secondary-text">—</td>;
                            const meta = COMPLETENESS_LABEL[cell.status] ?? { label: '状态未知', className: 'border-border/60 bg-card text-secondary-text' };
                            const detail = [cell.source, cell.detail].filter(Boolean).join(' · ');
                            return (
                              <td key={item} className="py-2 pr-3">
                                <span className={cn('inline-flex rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap', meta.className)}>
                                  {meta.label}
                                </span>
                                {detail ? <span className="mt-0.5 block text-xs text-secondary-text">{detail}</span> : null}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>)}
            </SectionCard>

            <div className="grid items-start gap-4 xl:grid-cols-2">
              <SectionCard title="公告动态" subtitle="自选股最新公告，高优先关键词会推送">
                {data.announcements.length === 0 ? <EmptyLine text="暂无公告" /> : (
                  <ul className="divide-y divide-border/50">
                    {data.announcements.map((a, idx) => {
                      const keywords = Array.isArray(a.keywords) ? a.keywords.join('、') : a.keywords;
                      return (
                        <li key={`${a.code ?? ''}-${a.title}-${idx}`} className="py-2.5 text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            {a.priority ? (
                              <Badge variant={a.priority === 'high' ? 'danger' : 'default'}>{a.priority === 'high' ? '重要' : a.priority === 'medium' ? '一般' : a.priority === 'low' ? '普通' : '公告'}</Badge>
                            ) : null}
                            {a.code ? <span className="text-xs text-secondary-text">{a.code}</span> : null}
                            <span className="num text-xs text-secondary-text">{fmtDateTimeZh(a.published_at)}</span>
                          </div>
                          {a.url ? (
                            <a href={a.url} target="_blank" rel="noreferrer" className="mt-0.5 block py-1 leading-6 text-foreground hover:text-cyan hover:underline">{a.title}</a>
                          ) : (
                            <p className="mt-0.5 text-foreground">{a.title}</p>
                          )}
                          {keywords ? <p className="mt-0.5 text-xs text-secondary-text">关键词：{keywords}</p> : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </SectionCard>

              <SectionCard title="热点新闻状态" subtitle="各新闻源今天拉到了多少条">
                {data.newsnow.sources.length === 0 ? <EmptyLine text="暂无新闻源状态" /> : (
                  <ul className="divide-y divide-border/50">
                    {data.newsnow.sources.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
                        <span className="font-medium text-foreground">{s.name ?? s.id}</span>
                                                {s.error ? (
                          <span className="ml-auto text-danger">{s.error}</span>
                        ) : (
                          <span className="ml-auto text-secondary-text">{fmtNum(s.count, 0)} 条</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>
            </div>
          </>
        ) : null}
      </div>
    </AppPage>
  );
};

export default OverviewPage;
