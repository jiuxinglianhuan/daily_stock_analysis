import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { fork3Api, type Fork3Ledger, type Fork3LedgerRecent } from '../../api/fork3';
import { AppPage, Badge, Button, EmptyState, InlineAlert, Loading, PageHeader } from '../../components/common';
import DecisionSignalsPage from '../DecisionSignalsPage';
import { cn } from '../../utils/cn';
import { EmptyLine, SectionCard } from './shared';
import { fmtNum, fmtPct, fmtRate, humanizeVerdict, toneClass } from './format';

/**
 * AI 对照记分牌（fork33）：DSA 与 Muse 各对几次、错几次一目了然；
 * 最近五条平铺，全部记录按股票折叠；判断文字一律人话，不露 JSON 方括号。
 * 口径：看次日涨跌方向；「观望」类判断，次日涨跌在 ±1.5% 以内算对。
 */

function hitBadge(hit: boolean | null | undefined): React.ReactNode {
  if (hit === null || hit === undefined) return <span className="text-secondary-text">等次日结算</span>;
  return hit ? <Badge variant="success">算对</Badge> : <Badge variant="danger">没对</Badge>;
}

const ScoreCard: React.FC<{
  title: string;
  hits: number;
  total: number;
  rate: number | null;
  accentClass: string;
}> = ({ title, hits, total, rate, accentClass }) => (
  <div className={cn('rounded-2xl border bg-card/50 p-4', accentClass)}>
    <p className="text-xs text-secondary-text">{title}</p>
    <p className="mt-1 text-2xl font-semibold text-foreground">
      对了 <span className="num">{hits}</span> 次 · 错了 <span className="num">{Math.max(total - hits, 0)}</span> 次
    </p>
    <p className="mt-1 text-sm text-secondary-text">
      {total > 0 ? <>一共判断 <span className="num">{total}</span> 次，命中率 <span className="num">{fmtRate(rate)}</span></> : '还没有结算完的判断'}
    </p>
  </div>
);

const CompareRow: React.FC<{ row: Fork3LedgerRecent }> = ({ row }) => (
  <div className="rounded-xl border border-border/60 bg-card/50 p-3">
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
      <span className="font-medium text-foreground">{row.name ?? row.code}</span>
      {row.name ? <span className="text-xs text-secondary-text">{row.code}</span> : null}
      <span className="text-xs text-secondary-text">{row.date}</span>
      <span className="ml-auto text-xs text-secondary-text">
        {row.next_change_pct === null || row.next_change_pct === undefined
          ? <>收盘 {fmtNum(row.close)} · 次日还没结算</>
          : <>收盘 {fmtNum(row.close)} · 次日实际 <span className={cn(toneClass(row.next_change_pct))}>{fmtPct(row.next_change_pct)}</span></>}
      </span>
    </div>
    <div className="mt-2 grid gap-2 sm:grid-cols-2">
      <div className="rounded-lg border border-cyan/25 bg-cyan/5 px-3 py-2 text-sm">
        <span className="text-xs font-medium text-cyan">DSA 说</span>
        <span className="ml-2 text-foreground">
          {humanizeVerdict(row.dsa_verdict)}
          {row.dsa_score !== null && row.dsa_score !== undefined ? `（评分 ${fmtNum(row.dsa_score, 0)} 分）` : ''}
        </span>
        <span className="ml-2">{hitBadge(row.hit_dsa)}</span>
      </div>
      <div className="rounded-lg border border-purple/25 bg-purple/5 px-3 py-2 text-sm">
        <span className="text-xs font-medium text-purple">Muse 说</span>
        <span className="ml-2 text-foreground">{humanizeVerdict(row.claude_view)}</span>
        <span className="ml-2">{hitBadge(row.hit_claude)}</span>
      </div>
    </div>
  </div>
);

const AiComparePage: React.FC = () => {
  const [ledger, setLedger] = useState<Fork3Ledger | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const overview = await fork3Api.getOverview();
      setLedger(overview?.ledger ?? null);
      if (!overview?.ledger) setError('判断账本暂时没有数据。等每天的分析跑完、Muse 判断记进来后，这里就会有对照。');
    } catch {
      setError('没连上服务器，判断账本暂时拿不到。请稍等一会儿再点「重试」。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = ledger?.summary;
  const recent = useMemo(
    () => (Array.isArray(ledger?.recent) ? ledger.recent : []),
    [ledger],
  );
  const latestFive = recent.slice(0, 5);
  const byStock = useMemo(() => {
    const groups = new Map<string, { code: string; name: string; rows: Fork3LedgerRecent[] }>();
    for (const row of recent) {
      const group = groups.get(row.code) ?? { code: row.code, name: row.name ?? row.code, rows: [] };
      group.rows.push(row);
      groups.set(row.code, group);
    }
    return Array.from(groups.values());
  }, [recent]);

  return (
    <AppPage>
      <div className="flex flex-col gap-4">
        <PageHeader
          title="AI 对照"
          description="DSA（系统）和 Muse 每天对同一只股的判断记在这里，看谁更准。判断对不对看次日涨跌方向；说「观望」的，次日涨跌在 ±1.5% 以内算对，超过就算没对。"
          actions={<Button variant="secondary" onClick={() => void load()} disabled={loading}>刷新对照</Button>}
        />

        {loading && !ledger ? <Loading label="正在加载判断对照…" /> : null}
        {error && !ledger && !loading ? (
          <EmptyState title="判断对照没加载出来" description={error} action={<Button onClick={() => void load()}>重试</Button>} />
        ) : null}
        {error && ledger ? <InlineAlert variant="warning" title="刷新失败，仍显示上次数据" message={error} /> : null}

        {ledger && summary ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <ScoreCard
                title="DSA 记分牌"
                hits={summary.dsa_hits ?? 0}
                total={summary.dsa_total ?? 0}
                rate={summary.dsa_hit_rate}
                accentClass="border-cyan/30"
              />
              <ScoreCard
                title="Muse 记分牌"
                hits={summary.claude_hits ?? 0}
                total={summary.claude_total ?? 0}
                rate={summary.claude_hit_rate}
                accentClass="border-purple/30"
              />
            </div>
            <p className="px-1 text-xs text-secondary-text">
              一共记了 {summary.total ?? recent.length} 条对照，每天自动记账、次日自动结算。
              {(summary.dsa_total ?? 0) === 0 && (summary.claude_total ?? 0) === 0
                ? '现在还没有结算完的判断，记分牌先空着，明天结算后就有对错了。'
                : ''}
            </p>

            <SectionCard title="最近五条" subtitle="左边 DSA、右边 Muse，中间是后来实际涨跌">
              {latestFive.length === 0 ? (
                <EmptyLine text="还没有对照记录。每天分析跑完后会自动记一条，明天起这里就能看到两边谁说对了。" />
              ) : (
                <div className="flex flex-col gap-2">
                  {latestFive.map((row, idx) => (
                    <CompareRow key={`${row.date}-${row.code}-${idx}`} row={row} />
                  ))}
                </div>
              )}
            </SectionCard>

            {byStock.length > 0 ? (
              <SectionCard title="按股票看全部记录" subtitle="点股票名展开，看这只股历次两边怎么说、谁对">
                <div className="flex flex-col gap-2">
                  {byStock.map((group) => {
                    const dsaHits = group.rows.filter((r) => r.hit_dsa === true).length;
                    const claudeHits = group.rows.filter((r) => r.hit_claude === true).length;
                    return (
                      <details key={group.code} className="rounded-xl border border-border/60 bg-card/50 px-3 py-2">
                        <summary className="cursor-pointer text-sm text-foreground">
                          <span className="font-medium">{group.name}</span>
                          {group.name !== group.code ? <span className="ml-2 text-xs text-secondary-text">{group.code}</span> : null}
                          <span className="ml-3 text-xs text-secondary-text">
                            共 {group.rows.length} 条 · DSA 对 {dsaHits} 次 · Muse 对 {claudeHits} 次
                          </span>
                        </summary>
                        <div className="mt-2 flex flex-col gap-2">
                          {group.rows.map((row, idx) => (
                            <CompareRow key={`${row.date}-${row.code}-${idx}`} row={row} />
                          ))}
                        </div>
                      </details>
                    );
                  })}
                </div>
              </SectionCard>
            ) : null}
          </>
        ) : null}

        <div className="border-t border-border/60 pt-2">
          <h2 className="px-1 text-base font-semibold text-foreground">DSA 信号明细（下钻）</h2>
          <p className="px-1 text-xs text-secondary-text">下面是系统原来的信号池：每条信号的价位、止盈止损和跟踪结果，平时看上面记分牌就够了。</p>
        </div>
        <DecisionSignalsPage embedded />
      </div>
    </AppPage>
  );
};

export default AiComparePage;
