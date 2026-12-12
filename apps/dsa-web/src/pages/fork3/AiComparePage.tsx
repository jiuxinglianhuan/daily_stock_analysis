import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { fork3Api, type Fork3Ledger, type Fork3LedgerRecent } from '../../api/fork3';
import { decisionSignalsApi } from '../../api/decisionSignals';
import type { DecisionSignalItem } from '../../types/decisionSignals';
import { AppPage, Badge, Button, EmptyState, InlineAlert, Loading, PageHeader } from '../../components/common';
import DecisionSignalsPage from '../DecisionSignalsPage';
import { cn } from '../../utils/cn';
import { EmptyLine, SectionCard } from './shared';
import { fmtNum, fmtPct, fmtRate, humanizeVerdict, toneClass } from './format';

/**
 * fork34 AI 对照：左选一只股，右看同一只股的 DSA 判断 vs Muse 判断。
 * 左右永远同一只股，不再卡片墙。理由/催化/观察条件/风险改中文分条，
 * 去掉 JSON 方括号引号。底部记分牌：各自胜率/样本数。
 * 口径：看次日涨跌方向；「观望」类判断，次日涨跌在 ±1.5% 以内算对。
 */

function hitBadge(hit: boolean | null | undefined): React.ReactNode {
  if (hit === null || hit === undefined) return <span className="text-secondary-text">等次日结算</span>;
  return hit ? <Badge variant="success">算对</Badge> : <Badge variant="danger">没对</Badge>;
}

/** JSON/长句 → 中文分条：去方括号引号，按句号/分号/顿号拆。 */
function toBullets(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const text = raw.trim();
  if (!text) return [];
  const flatten = (value: unknown): string[] => {
    if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
    if (Array.isArray(value)) return value.flatMap(flatten);
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      const picked = [obj.summary, obj.reason, obj.text, obj.note, obj.condition, obj.risk, obj.action]
        .flatMap(flatten);
      if (picked.length) return picked;
      return Object.entries(obj)
        .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
        .map(([k, v]) => `${k}：${String(v)}`);
    }
    return [];
  };
  let parts: string[] = [];
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      parts = flatten(JSON.parse(text) as unknown);
    } catch {
      parts = [text.replace(/[{}[\]"']/g, ' ')];
    }
  } else {
    parts = [text];
  }
  return parts
    .flatMap((p) => p.split(/[；;。\n]/))
    .map((p) => p.replace(/^[-·•\s]+/, '').trim())
    .filter((p) => p.length > 0);
}

const BulletBlock: React.FC<{ title: string; raw: string | null | undefined }> = ({ title, raw }) => {
  const bullets = toBullets(raw);
  if (bullets.length === 0) return null;
  return (
    <div className="mt-2">
      <p className="text-xs font-medium text-secondary-text">{title}</p>
      <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-sm leading-6 text-foreground">
        {bullets.map((b, idx) => <li key={`${title}-${idx}`}>{b}</li>)}
      </ul>
    </div>
  );
};

type StockEntry = {
  code: string;
  name: string;
  holding: boolean;
  latestVerdict: string | null;
  latestDate: string | null;
};

const AiComparePage: React.FC = () => {
  const [ledger, setLedger] = useState<Fork3Ledger | null>(null);
  const [stocks, setStocks] = useState<StockEntry[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [signal, setSignal] = useState<DecisionSignalItem | null>(null);
  const [signalLoading, setSignalLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const overview = await fork3Api.getOverview();
      const led = overview?.ledger ?? null;
      setLedger(led);
      const recentRows: Fork3LedgerRecent[] = Array.isArray(led?.recent) ? led.recent : [];
      const latestByCode = new Map<string, Fork3LedgerRecent>();
      recentRows.forEach((r) => { if (!latestByCode.has(r.code)) latestByCode.set(r.code, r); });
      const entries = new Map<string, StockEntry>();
      const put = (code: string, name: string | null | undefined, holding: boolean) => {
        if (!code) return;
        const prev = entries.get(code);
        const latest = latestByCode.get(code);
        entries.set(code, {
          code,
          name: (name && name.trim() && name.trim() !== code) ? name.trim() : (prev?.name ?? latest?.name ?? code),
          holding: holding || (prev?.holding ?? false),
          latestVerdict: latest?.dsa_verdict ?? prev?.latestVerdict ?? null,
          latestDate: latest?.date ?? prev?.latestDate ?? null,
        });
      };
      (overview?.holdings ?? []).forEach((h) => put(h.code, h.name, true));
      ((overview as { watchlist?: Array<{ code: string; name: string | null }> } | null)?.watchlist ?? []).forEach((w) => put(w.code, w.name, false));
      (overview?.reports_summary ?? []).forEach((r) => put(r.code, r.name, false));
      recentRows.forEach((r) => put(r.code, r.name, false));
      const list = [...entries.values()].sort((a, b) => Number(b.holding) - Number(a.holding) || a.code.localeCompare(b.code));
      setStocks(list);
      setSelected((prev) => (prev && entries.has(prev) ? prev : (list[0]?.code ?? '')));
      if (!led) setError('判断账本暂时没有数据。等每天的分析跑完、Muse 判断记进来后，这里就会有对照。');
    } catch {
      setError('没连上服务器，判断账本暂时拿不到。请稍等一会儿再点「重试」。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selected) return;
    // 窄屏时对照区在列表下方，选股后滚过去
    if (window.innerWidth < 1024) {
      window.setTimeout(() => {
        document.querySelector('[data-compare-detail]')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      }, 200);
    }
    let cancelled = false;
    setSignalLoading(true);
    decisionSignalsApi.getLatest(selected)
      .then((resp) => {
        if (cancelled) return;
        const items = (resp as { items?: DecisionSignalItem[] })?.items ?? [];
        setSignal(items[0] ?? null);
      })
      .catch(() => { if (!cancelled) setSignal(null); })
      .finally(() => { if (!cancelled) setSignalLoading(false); });
    return () => { cancelled = true; };
  }, [selected]);

  const summary = ledger?.summary;
  const recent = useMemo(
    () => (Array.isArray(ledger?.recent) ? ledger.recent : []),
    [ledger],
  );
  const selectedRows = useMemo(
    () => recent.filter((r) => r.code === selected),
    [recent, selected],
  );
  const latestRow = selectedRows[0] ?? null;
  const selectedStock = stocks.find((s) => s.code === selected) ?? null;

  const priceBits = signal ? [
    signal.entryLow != null || signal.entryHigh != null
      ? `入场 ${signal.entryLow ?? '暂无'}${signal.entryHigh != null && signal.entryHigh !== signal.entryLow ? ` – ${signal.entryHigh}` : ''} 元` : null,
    signal.stopLoss != null ? `止损 ${signal.stopLoss} 元` : null,
    signal.targetPrice != null ? `目标 ${signal.targetPrice} 元` : null,
    signal.score != null ? `评分 ${fmtNum(signal.score, 0)} 分` : null,
  ].filter(Boolean) : [];

  return (
    <AppPage>
      <div className="flex flex-col gap-4">
        <PageHeader
          title="AI 对照"
          description="左边选一只股，右边看同一只股的 DSA 判断 vs Muse 判断。判断对不对看次日涨跌方向；说「观望」的，次日涨跌在 ±1.5% 以内算对。"
          actions={<Button variant="secondary" onClick={() => void load()} disabled={loading}>刷新对照</Button>}
        />

        {loading && !ledger ? <Loading label="正在加载判断对照…" /> : null}
        {error && !ledger && !loading ? (
          <EmptyState title="判断对照没加载出来" description={error} action={<Button onClick={() => void load()}>重试</Button>} />
        ) : null}
        {error && ledger ? <InlineAlert variant="warning" title="刷新失败，仍显示上次数据" message={error} /> : null}

        {stocks.length > 0 ? (
          <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
            {/* 左侧股票列表 */}
            <SectionCard title="选一只股" subtitle="自选 + 持仓，徽章是最新 DSA 结论">
              <ul className="flex flex-col gap-1.5">
                {stocks.map((s) => (
                  <li key={s.code}>
                    <button
                      type="button"
                      onClick={() => setSelected(s.code)}
                      aria-pressed={selected === s.code}
                      className={cn(
                        'flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border px-3 py-2 text-left text-sm transition-colors',
                        selected === s.code
                          ? 'border-cyan/50 bg-cyan/10'
                          : 'border-border/50 bg-card/50 hover:border-cyan/30',
                      )}
                    >
                      <span className="font-medium text-foreground">{s.name}</span>
                      <span className="text-xs text-secondary-text">{s.code}</span>
                      {s.holding ? <Badge variant="info">持仓</Badge> : null}
                      <span className="ml-auto">
                        {s.latestVerdict
                          ? <Badge variant="default">{humanizeVerdict(s.latestVerdict)}</Badge>
                          : <span className="text-xs text-secondary-text">暂无结论</span>}
                      </span>
                      {s.latestDate ? <span className="w-full text-xs text-secondary-text">{s.latestDate}</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
            </SectionCard>

            {/* 右侧同股对照 */}
            <div className="flex min-w-0 flex-col gap-4" data-compare-detail>
              <SectionCard
                title={selectedStock ? `${selectedStock.name}（${selectedStock.code}）同股对照` : '同股对照'}
                subtitle="左边 DSA、右边 Muse，看的是同一只股"
              >
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-xl border border-cyan/25 bg-cyan/5 p-3">
                    <p className="text-xs font-medium text-cyan">DSA 判断</p>
                    {signalLoading ? (
                      <p className="mt-2 text-sm text-secondary-text">正在读取最新信号…</p>
                    ) : signal ? (
                      <>
                        <p className="mt-1 text-lg font-semibold text-foreground">
                          {humanizeVerdict(signal.actionLabel ?? signal.action)}
                        </p>
                        {priceBits.length ? <p className="num mt-0.5 text-sm text-secondary-text">{priceBits.join(' · ')}</p> : null}
                        <BulletBlock title="理由" raw={signal.reason} />
                        <BulletBlock title="催化" raw={signal.catalystSummary} />
                        <BulletBlock title="观察条件" raw={signal.watchConditions} />
                        <BulletBlock title="风险" raw={signal.riskSummary} />
                        <BulletBlock title="什么情况说明判断错了" raw={signal.invalidation} />
                      </>
                    ) : latestRow ? (
                      <>
                        <p className="mt-1 text-lg font-semibold text-foreground">
                          {humanizeVerdict(latestRow.dsa_verdict)}
                          {latestRow.dsa_score !== null && latestRow.dsa_score !== undefined ? `（评分 ${fmtNum(latestRow.dsa_score, 0)} 分）` : ''}
                        </p>
                        <p className="mt-1 text-sm text-secondary-text">{latestRow.date} 的账本记录，信号明细暂无。</p>
                      </>
                    ) : (
                      <p className="mt-2 text-sm text-secondary-text">这只股还没有 DSA 判断记录。每天 18:00 分析跑完后会自动记进来。</p>
                    )}
                  </div>
                  <div className="rounded-xl border border-purple/25 bg-purple/5 p-3">
                    <p className="text-xs font-medium text-purple">Muse 判断</p>
                    {latestRow ? (
                      <>
                        <p className="mt-1 text-lg font-semibold text-foreground">{humanizeVerdict(latestRow.claude_view)}</p>
                        <p className="mt-1 text-sm text-secondary-text">
                          {latestRow.date} 记录 · 收盘 {fmtNum(latestRow.close)} 元
                          {latestRow.next_change_pct !== null && latestRow.next_change_pct !== undefined
                            ? <> · 次日实际 <span className={toneClass(latestRow.next_change_pct)}>{fmtPct(latestRow.next_change_pct)}</span></>
                            : ' · 次日还没结算'}
                        </p>
                        <p className="mt-2 flex flex-wrap gap-2 text-sm">
                          <span>DSA {hitBadge(latestRow.hit_dsa)}</span>
                          <span>Muse {hitBadge(latestRow.hit_claude)}</span>
                        </p>
                      </>
                    ) : (
                      <p className="mt-2 text-sm text-secondary-text">这只股还没有 Muse 判断记录。Muse 每天对照时记进来。</p>
                    )}
                  </div>
                </div>

                {selectedRows.length > 0 ? (
                  <div className="mt-4">
                    <p className="text-sm font-medium text-foreground">这只股的历史对照（{selectedRows.length} 条）</p>
                    <div className="table-scroll mt-1">
                      <table className="num w-full min-w-[640px] border-collapse text-sm">
                        <thead>
                          <tr className="text-xs text-secondary-text">
                            <th className="border border-border/40 px-2 py-2 text-center font-medium">日期</th>
                            <th className="border border-border/40 px-2 py-2 text-center font-medium">DSA</th>
                            <th className="border border-border/40 px-2 py-2 text-center font-medium">Muse</th>
                            <th className="border border-border/40 px-2 py-2 text-center font-medium">收盘（元）</th>
                            <th className="border border-border/40 px-2 py-2 text-center font-medium">次日涨跌</th>
                            <th className="border border-border/40 px-2 py-2 text-center font-medium">DSA 对错</th>
                            <th className="border border-border/40 px-2 py-2 text-center font-medium">Muse 对错</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedRows.map((row, idx) => (
                            <tr key={`${row.date}-${idx}`} className="text-foreground">
                              <td className="border border-border/30 px-2 py-2 text-center">{row.date}</td>
                              <td className="border border-border/30 px-2 py-2 text-center">{humanizeVerdict(row.dsa_verdict)}{row.dsa_score != null ? `（${fmtNum(row.dsa_score, 0)}）` : ''}</td>
                              <td className="border border-border/30 px-2 py-2 text-center">{humanizeVerdict(row.claude_view)}</td>
                              <td className="border border-border/30 px-2 py-2 text-center">{fmtNum(row.close)}</td>
                              <td className={cn('border border-border/30 px-2 py-2 text-center', toneClass(row.next_change_pct))}>
                                {row.next_change_pct === null || row.next_change_pct === undefined ? '待结算' : fmtPct(row.next_change_pct)}
                              </td>
                              <td className="border border-border/30 px-2 py-2 text-center">{hitBadge(row.hit_dsa)}</td>
                              <td className="border border-border/30 px-2 py-2 text-center">{hitBadge(row.hit_claude)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-secondary-text">这只股暂无历史对照记录。</p>
                )}
              </SectionCard>

              {/* 底部记分牌 */}
              {summary ? (
                <SectionCard title="记分牌" subtitle={`一共记了 ${summary.total ?? recent.length} 条对照，每天自动记账、次日自动结算`}>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-cyan/30 bg-card/50 p-3">
                      <p className="text-xs text-secondary-text">DSA</p>
                      <p className="mt-1 text-xl font-semibold text-foreground">
                        胜率 <span className="num">{fmtRate(summary.dsa_hit_rate)}</span>
                      </p>
                      <p className="mt-0.5 text-sm text-secondary-text">
                        样本 {summary.dsa_total ?? 0} 次 · 对了 {summary.dsa_hits ?? 0} 次 · 错了 {Math.max((summary.dsa_total ?? 0) - (summary.dsa_hits ?? 0), 0)} 次
                      </p>
                    </div>
                    <div className="rounded-xl border border-purple/30 bg-card/50 p-3">
                      <p className="text-xs text-secondary-text">Muse</p>
                      <p className="mt-1 text-xl font-semibold text-foreground">
                        胜率 <span className="num">{fmtRate(summary.claude_hit_rate)}</span>
                      </p>
                      <p className="mt-0.5 text-sm text-secondary-text">
                        样本 {summary.claude_total ?? 0} 次 · 对了 {summary.claude_hits ?? 0} 次 · 错了 {Math.max((summary.claude_total ?? 0) - (summary.claude_hits ?? 0), 0)} 次
                      </p>
                    </div>
                  </div>
                  {(summary.dsa_total ?? 0) === 0 && (summary.claude_total ?? 0) === 0 ? (
                    <p className="mt-2 text-xs text-secondary-text">现在还没有结算完的判断，记分牌先空着，明天结算后就有对错了。</p>
                  ) : null}
                </SectionCard>
              ) : null}
            </div>
          </div>
        ) : (!loading && !error ? (
          <EmptyLine text="暂无股票可对照。加了自选股或持仓后，这里按股票对照两边判断。" />
        ) : null)}

        <details className="border-t border-border/60 pt-2">
          <summary className="flex min-h-11 cursor-pointer items-center px-1 text-base font-semibold text-foreground">
            DSA 信号明细（下钻）
          </summary>
          <p className="px-1 text-xs text-secondary-text">系统原来的信号池：每条信号的价位、止盈止损和跟踪结果，平时看上面同股对照就够了。</p>
          <DecisionSignalsPage embedded />
        </details>
      </div>
    </AppPage>
  );
};

export default AiComparePage;
