import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import { fork3Api, type Fork3Ledger } from '../../api/fork3';
import { AppPage, Badge, Button, EmptyState, InlineAlert, Loading, PageHeader } from '../../components/common';
import DecisionSignalsPage from '../DecisionSignalsPage';
import { cn } from '../../utils/cn';
import { EmptyLine, SectionCard } from './shared';
import { fmtNum, fmtPct, fmtRate, toneClass } from './format';

/**
 * AI 对照（fork3.1）：DSA 判断 vs Muse 判断并排 + 判断账本命中率，
 * 下方保留原 AI 信号池（DecisionSignals）供下钻。
 * 口径：看次日涨跌方向；「观望」类判断，次日涨跌在 ±1.5% 以内算对。
 */

function hitBadge(hit: boolean | null | undefined): React.ReactNode {
  if (hit === null || hit === undefined) return <span className="text-secondary-text">待结算</span>;
  return hit ? <Badge variant="success">算对</Badge> : <Badge variant="danger">没对</Badge>;
}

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
  const recent = Array.isArray(ledger?.recent) ? ledger.recent : [];

  return (
    <AppPage>
      <div className="flex flex-col gap-4">
        <PageHeader
          title="AI 对照"
          description="DSA（系统）和 Muse 每天对同一只股的判断并排放在一起，看谁更准。判断对不对看次日涨跌方向；说「观望」的，次日涨跌在 ±1.5% 以内算对，超过就算没对。"
          actions={<Button variant="secondary" onClick={() => void load()} disabled={loading}>刷新对照</Button>}
        />

        {loading && !ledger ? <Loading label="正在加载判断对照…" /> : null}
        {error && !ledger && !loading ? (
          <EmptyState title="判断对照没加载出来" description={error} action={<Button onClick={() => void load()}>重试</Button>} />
        ) : null}
        {error && ledger ? <InlineAlert variant="warning" title="刷新失败，仍显示上次数据" message={error} /> : null}

        {ledger && summary ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-2xl border border-cyan/30 bg-card/50 p-4">
                <p className="text-xs text-secondary-text">DSA 判断命中率</p>
                <p className="mt-1 num text-3xl font-semibold text-foreground">{fmtRate(summary.dsa_hit_rate)}</p>
                <p className="text-xs text-secondary-text">对了 {summary.dsa_hits ?? 0} / 共 {summary.dsa_total ?? 0} 次</p>
              </div>
              <div className="rounded-2xl border border-purple/30 bg-card/50 p-4">
                <p className="text-xs text-secondary-text">Muse 判断命中率</p>
                <p className="mt-1 num text-3xl font-semibold text-foreground">{fmtRate(summary.claude_hit_rate)}</p>
                <p className="text-xs text-secondary-text">对了 {summary.claude_hits ?? 0} / 共 {summary.claude_total ?? 0} 次</p>
              </div>
              <div className="rounded-2xl border border-border/60 bg-card/50 p-3.5 sm:p-4">
                <p className="text-xs text-secondary-text">对照记录</p>
                <p className="mt-1 num text-3xl font-semibold text-foreground">{summary.total ?? recent.length} 条</p>
                <p className="text-xs text-secondary-text">每天自动记账、次日自动结算</p>
              </div>
              <div className="rounded-2xl border border-border/60 bg-card/50 p-3.5 sm:p-4">
                <p className="text-xs text-secondary-text">观望怎么算对</p>
                <p className="mt-1 num text-3xl font-semibold text-foreground">±1.5%</p>
                <p className="text-xs text-secondary-text">次日涨跌在这个范围内，观望算对</p>
              </div>
            </div>

            <SectionCard title="最近对照明细" subtitle="左边 DSA、右边 Muse，中间是后来实际涨跌">
              {recent.length === 0 ? (
                <EmptyLine text="还没有对照记录。明日起每天记账，这里会逐条列出两边的判断和结果。" />
              ) : (
                <div className="flex flex-col gap-2">
                  {recent.map((row, idx) => (
                    <div key={`${row.date}-${row.code}-${idx}`} className="rounded-xl border border-border/60 bg-card/50 p-3">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                        <span className="font-medium text-foreground">{row.name ?? row.code}</span>
                        {row.name ? <span className="text-xs text-secondary-text">{row.code}</span> : null}
                        <span className="text-xs text-secondary-text">{row.date}</span>
                        <span className="ml-auto text-xs text-secondary-text">
                          收盘 {fmtNum(row.close)} · 次日 <span className={cn(toneClass(row.next_change_pct))}>{fmtPct(row.next_change_pct)}</span>
                        </span>
                      </div>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        <div className="rounded-lg border border-cyan/25 bg-cyan/5 px-3 py-2 text-sm">
                          <span className="text-xs font-medium text-cyan">DSA</span>
                          <span className="ml-2 text-foreground">{row.dsa_verdict ?? '没给出判断'}{row.dsa_score !== null && row.dsa_score !== undefined ? `（评分 ${fmtNum(row.dsa_score, 0)}）` : ''}</span>
                          <span className="ml-2">{hitBadge(row.hit_dsa)}</span>
                        </div>
                        <div className="rounded-lg border border-purple/25 bg-purple/5 px-3 py-2 text-sm">
                          <span className="text-xs font-medium text-purple">Muse</span>
                          <span className="ml-2 text-foreground">{row.claude_view ?? '没给出判断'}</span>
                          <span className="ml-2">{hitBadge(row.hit_claude)}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </>
        ) : null}

        <div className="border-t border-border/60 pt-2">
          <h2 className="px-1 text-base font-semibold text-foreground">DSA 信号明细（下钻）</h2>
          <p className="px-1 text-xs text-secondary-text">下面是系统原来的信号池：每条信号的价位、止盈止损和跟踪结果，平时看上面对照就够了。</p>
        </div>
        <DecisionSignalsPage embedded />
      </div>
    </AppPage>
  );
};

export default AiComparePage;
