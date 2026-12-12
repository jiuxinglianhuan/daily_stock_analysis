import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { fork3Api, type Fork3Overview } from '../../api/fork3';
import { AppPage, Badge, Button, EmptyState, InlineAlert, Loading, PageHeader } from '../../components/common';
import { cn } from '../../utils/cn';
import { EmptyLine, SectionCard } from './shared';
import { AnalysisProgress } from '../../components/fork31/AnalysisProgress';
import { LatestReports } from '../../components/fork31/LatestReports';
import { errorMessage, fmtDateTimeZh, fmtNum, fmtPct, fmtRate, fmtSigned, toneClass } from './format';

/**
 * fork34 总览 =「今天决策台」：只回答今天要不要动、离动作还有多远。
 * 顶部今日结论大字（动/不动 + 一句理由 + 盘中结论时间）→ 触发点距离条
 * → 自选股动态横向小卡 → 模拟盘一行摘要 → AI 对照记分小条 → 数据健康一行。
 * 持仓明细（股数/成本/市值/浮盈）只在持仓页，总览只留总资产/今日盈亏/仓位三数。
 */
type WatchlistRow = {
  code: string;
  name: string | null;
  close: number | null;
  change_pct: number | null;
  price_date: string | null;
  buy_label: string | null;
  buy_price_low: number | null;
  buy_price_high: number | null;
  buy_distance: number | null;
  buy_distance_pct: number | null;
  buy_inside: boolean;
};

type OverviewData = Omit<Fork3Overview, 'announcements' | 'peers' | 'holdings'> & {
  watchlist?: WatchlistRow[];
  announcements: Array<Fork3Overview['announcements'][number] & { name?: string | null }>;
  peers: Array<Fork3Overview['peers'][number] & { date?: string | null; stale?: boolean; name?: string | null }>;
  holdings: Array<Fork3Overview['holdings'][number] & {
    triggers: Array<Fork3Overview['holdings'][number]['triggers'][number] & {
      inside?: boolean; action?: string | null; shares?: number | null;
    }>;
    nearest_trigger: (Fork3Overview['holdings'][number]['nearest_trigger'] & { inside?: boolean }) | null;
  }>;
};

type TriggerLike = {
  label: string;
  price_low: number | null;
  price_high: number | null;
  distance?: number | null;
  distance_pct?: number | null;
  inside?: boolean;
  action?: string | null;
  shares?: number | null;
};

function plainError(err: unknown): string {
  const raw = errorMessage(err);
  return /[\u4e00-\u9fff]/.test(raw) ? raw : '没连上服务器，或数据暂时拿不到。请稍等一会儿再点「重试」。';
}

function yuan(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '暂无数据'
    : `${fmtNum(value)} 元`;
}

function signedYuan(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '暂无数据'
    : `${fmtSigned(value)} 元`;
}

function displayName(name: string | null | undefined, code: string): string {
  return name && name.trim() && name.trim() !== code ? name.trim() : code;
}

/** 距离条宽度：0% 距离=满格，5% 及以外=空；已进区满格标红。 */
function distanceBarPct(t: TriggerLike): number {
  if (t.inside || t.distance === 0) return 100;
  if (t.distance_pct === null || t.distance_pct === undefined) return 0;
  const pct = Math.abs(t.distance_pct);
  if (pct >= 5) return 2;
  return Math.max(4, Math.round((1 - pct / 5) * 100));
}

function triggerState(t: TriggerLike): { label: string; barClass: string; textClass: string } {
  if (t.inside || t.distance === 0) return { label: '已进区，要按计划确认', barClass: 'bg-danger', textClass: 'text-danger' };
  if (t.distance === null || t.distance === undefined) return { label: '现价暂无', barClass: 'bg-border', textClass: 'text-secondary-text' };
  if (t.distance_pct !== null && t.distance_pct !== undefined && Math.abs(t.distance_pct) <= 1.5) {
    return { label: '很接近了', barClass: 'bg-warning', textClass: 'text-warning' };
  }
  if (t.distance_pct !== null && t.distance_pct !== undefined && Math.abs(t.distance_pct) <= 3) {
    return { label: '接近中', barClass: 'bg-warning/60', textClass: 'text-secondary-text' };
  }
  return { label: '还远', barClass: 'bg-cyan/60', textClass: 'text-secondary-text' };
}

function triggerDistanceText(t: TriggerLike): string {
  if (t.inside || t.distance === 0) return '现价已在区内';
  if (t.distance === null || t.distance === undefined) return '现价暂无，距离算不出来';
  const pct = t.distance_pct !== null && t.distance_pct !== undefined
    ? `（约 ${fmtNum(Math.abs(t.distance_pct))}%）` : '';
  return `还差 ${fmtNum(Math.abs(t.distance))} 元${pct}`;
}

function staleText(dateText: string | null | undefined, baseDate: string | null): string {
  if (!dateText) return '数据日期暂无';
  const d = new Date(`${String(dateText).slice(0, 10)}T00:00:00`);
  const base = baseDate ? new Date(`${baseDate.slice(0, 10)}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime()) || Number.isNaN(base.getTime())) return `数据日期 ${String(dateText).slice(0, 10)}`;
  const days = Math.round((base.getTime() - d.getTime()) / 86400000);
  if (days <= 0) return `数据日期 ${String(dateText).slice(0, 10)}（今天）`;
  if (days === 1) return `数据日期 ${String(dateText).slice(0, 10)}（昨天）`;
  return `数据日期 ${String(dateText).slice(0, 10)}（${days} 天前）`;
}

const OverviewPage: React.FC = () => {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState('');
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);

  const load = useCallback(async (targetDate?: string) => {
    setLoading(true);
    setError(null);
    try {
      const raw = await fork3Api.getOverview(targetDate || undefined) as OverviewData;
      const overview: OverviewData = {
        ...raw,
        reports_summary: Array.isArray(raw?.reports_summary) ? raw.reports_summary : [],
        watchlist: Array.isArray(raw?.watchlist) ? raw.watchlist : undefined,
        holdings: (Array.isArray(raw?.holdings) ? raw.holdings : []).map((h) => ({
          ...h, triggers: Array.isArray(h?.triggers) ? h.triggers : [],
        })),
        ledger: raw?.ledger ?? { summary: { total: 0, dsa_hits: 0, dsa_total: 0, claude_hits: 0, claude_total: 0, dsa_hit_rate: null, claude_hit_rate: null }, recent: [] },
        completeness: raw?.completeness ?? { date: null, codes: [], items: [] },
        announcements: Array.isArray(raw?.announcements) ? raw.announcements : [],
        commodities: Array.isArray(raw?.commodities) ? raw.commodities : [],
        peers: Array.isArray(raw?.peers) ? raw.peers : [],
        newsnow: raw?.newsnow ?? { sources: [] },
        intraday_notes: Array.isArray(raw?.intraday_notes) ? raw.intraday_notes : [],
        intraday_note: raw?.intraday_note ?? null,
      };
      overview.ledger = { ...overview.ledger, recent: Array.isArray(overview.ledger.recent) ? overview.ledger.recent : [] };
      overview.completeness = { ...overview.completeness, codes: overview.completeness.codes ?? [], items: Array.isArray(overview.completeness.items) ? overview.completeness.items : [] };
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

  const realAccount = data?.real_account ?? null;
  const simSummary = data?.sim_summary ?? data?.sim ?? null;
  const holdingsMv = data?.holdings.reduce((sum, h) => sum + (h.market_value ?? 0), 0) ?? 0;
  const realTotal = realAccount?.total_assets ?? realAccount?.total_equity
    ?? (realAccount && (realAccount.market_value != null || realAccount.cash != null)
      ? (realAccount.market_value ?? holdingsMv) + (realAccount.cash ?? realAccount.available_cash ?? 0)
      : null);
  const realMv = realAccount?.market_value ?? (data && data.holdings.length ? holdingsMv : null);
  const todayProfit = realAccount?.today_profit ?? null;
  const positionPct = realAccount?.position_pct ?? (realTotal && realMv != null ? (realMv / realTotal) * 100 : null);
  const missingItems = data?.completeness.items.filter((i) => i.status === 'missing') ?? [];

  const nameByCode = useMemo(() => {
    const map = new Map<string, string>();
    const put = (code: string | null | undefined, name: string | null | undefined) => {
      if (code && name && name.trim() && name.trim() !== code && !map.has(code)) map.set(code, name.trim());
    };
    data?.watchlist?.forEach((r) => put(r.code, r.name));
    data?.holdings.forEach((h) => put(h.code, h.name));
    data?.reports_summary.forEach((r) => put(r.code, r.name));
    data?.announcements.forEach((a) => put(a.code, a.name));
    data?.ledger.recent.forEach((r) => put(r.code, r.name));
    data?.peers.forEach((p) => put(p.code, p.name));
    return map;
  }, [data]);
  const nameOf = useCallback(
    (code: string | null | undefined, fallback?: string | null) => (
      code ? (nameByCode.get(code) ?? displayName(fallback, code)) : (fallback ?? '未知股票')
    ),
    [nameByCode],
  );

  const watchRows: WatchlistRow[] = useMemo(() => {
    if (!data) return [];
    if (data.watchlist && data.watchlist.length > 0) return data.watchlist;
    const codes = [...new Set([
      ...data.reports_summary.map((r) => r.code),
      ...data.holdings.map((h) => h.code),
    ])];
    return codes.map((code) => {
      const report = data.reports_summary.find((r) => r.code === code);
      const holding = data.holdings.find((h) => h.code === code);
      return {
        code,
        name: nameByCode.get(code) ?? null,
        close: report?.close ?? holding?.current_price ?? null,
        change_pct: report?.change_pct ?? null,
        price_date: null,
        buy_label: null,
        buy_price_low: null,
        buy_price_high: null,
        buy_distance: null,
        buy_distance_pct: null,
        buy_inside: false,
      };
    });
  }, [data, nameByCode]);

  const announcementCountByCode = useMemo(() => {
    const map = new Map<string, number>();
    data?.announcements.forEach((a) => {
      if (a.code) map.set(a.code, (map.get(a.code) ?? 0) + 1);
    });
    return map;
  }, [data]);

  const allTriggers = useMemo(() => {
    if (!data) return [] as Array<{ code: string; name: string; trigger: TriggerLike }>;
    return data.holdings.flatMap((h) => (h.triggers as TriggerLike[]).map((t) => ({
      code: h.code, name: nameOf(h.code, h.name), trigger: t,
    })));
  }, [data, nameOf]);

  const nearestTriggerKey = useMemo<string | null>(() => {
    let bestKey: string | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    allTriggers.forEach(({ code, trigger }, idx) => {
      if (trigger.distance === null || trigger.distance === undefined) return;
      const dist = Math.abs(trigger.distance);
      if (dist < bestDist) {
        bestDist = dist;
        bestKey = `${code}-${trigger.label}-${idx}`;
      }
    });
    return bestKey;
  }, [allTriggers]);

  const intraday = data?.intraday_note ?? null;

  const todayVerdict = useMemo(() => {
    if (!data) return { headline: '加载中', reason: '', move: false };
    if (intraday?.verdict) {
      const move = /卖|买|动|减|加/.test(intraday.verdict) && !/不动|持有|观望/.test(intraday.verdict);
      return { headline: intraday.verdict, reason: intraday.content, move };
    }
    if (data.holdings.length === 0) {
      return { headline: '今天先不动', reason: '暂无真实持仓数据，今天要不要动先看下面的自选股动态。', move: false };
    }
    const inside = allTriggers.filter(({ trigger }) => trigger.inside || trigger.distance === 0);
    if (inside.length > 0) {
      const names = inside.map(({ name, trigger }) => `${name}「${trigger.label}」`).join('、');
      return {
        headline: '要按计划确认',
        reason: `${names}现价已进计划区间，按计划动作确认，不要临时改主意。`,
        move: true,
      };
    }
    if (allTriggers.length === 0) {
      return { headline: '今天不动', reason: '还没设计划触发点，今天没有到价动作；先在「设置 → 持仓计划」里把触发点设好。', move: false };
    }
    let nearest: { name: string; label: string; distance: number; pct: number | null } | null = null;
    allTriggers.forEach(({ name, trigger }) => {
      if (trigger.distance === null || trigger.distance === undefined || trigger.distance === 0) return;
      if (!nearest || Math.abs(trigger.distance) < Math.abs(nearest.distance)) {
        nearest = { name, label: trigger.label, distance: trigger.distance, pct: trigger.distance_pct ?? null };
      }
    });
    if (nearest) {
      const n = nearest as { name: string; label: string; distance: number; pct: number | null };
      const pct = n.pct !== null ? `（约 ${fmtNum(Math.abs(n.pct))}%）` : '';
      return {
        headline: '今天不动',
        reason: `还没到任何触发点，最近的是${n.name}「${n.label}」，还差 ${fmtNum(Math.abs(n.distance))} 元${pct}。`,
        move: false,
      };
    }
    return { headline: '今天先不动', reason: '现价暂时拿不到，触发点距离算不出来，今天先不按价格做动作。', move: false };
  }, [data, intraday, allTriggers]);

  const fedCommodities = (data?.commodities ?? []).filter((c) => c.price !== null);
  const peersWithData = (data?.peers ?? []).filter((g) => g.peers.length > 0 || g.median_change_pct !== null);

  return (
    <AppPage>
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader
          title="总览"
          description="今天决策台：先看结论，再看离动作还有多远。持仓明细在持仓页，这里不重复。"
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
              <Button className="flex-1 sm:flex-none" onClick={() => void load()} disabled={loading} aria-busy={loading}>{loading ? '刷新中…' : '刷新数据'}</Button>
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

        {/* 分析进度（进行中才显示；完成时自动刷新并给「看报告」） */}
        <AnalysisProgress onFinished={() => void load()} />

        {/* 最新报告入口：分析完不用去邮件里找 */}
        <LatestReports limit={3} />

        {data ? (
          <>
            {/* 今日结论大字 + 三数 */}
            <SectionCard
              title="今日结论"
              subtitle={`数据日期 ${data.date ?? '暂无'}`}
              actions={<Link to="/portfolio" className="inline-flex min-h-10 items-center text-sm text-cyan hover:underline">持仓明细去持仓页</Link>}
            >
              <p className={cn('text-3xl font-bold leading-tight', todayVerdict.move ? 'text-danger' : 'text-foreground')}>
                {todayVerdict.headline}
              </p>
              <p className="mt-1.5 text-base leading-7 text-secondary-text">{todayVerdict.reason}</p>
              {intraday ? (
                <p className="mt-1 text-xs text-secondary-text">
                  盘中结论更新于 {fmtDateTimeZh(intraday.created_at)}{intraday.title ? ` · ${intraday.title}` : ''}
                </p>
              ) : (
                <p className="mt-1 text-xs text-secondary-text">还没有盘中结论，上面是按计划触发点算的。</p>
              )}
              <div className="mt-3 grid grid-cols-3 gap-3 border-t border-border/40 pt-3 text-center">
                <div>
                  <p className="text-xs text-secondary-text">总资产（真钱）</p>
                  <p className="num text-xl font-bold text-foreground">{yuan(realTotal)}</p>
                </div>
                <div>
                  <p className="text-xs text-secondary-text">今日盈亏</p>
                  <p className={cn('num text-xl font-semibold', toneClass(todayProfit))}>{signedYuan(todayProfit)}</p>
                </div>
                <div>
                  <p className="text-xs text-secondary-text">仓位</p>
                  <p className="num text-xl font-semibold text-foreground">{positionPct === null ? '暂无数据' : `${fmtNum(positionPct, 1)}%`}</p>
                </div>
              </div>
            </SectionCard>

            {/* 触发点距离条 */}
            <SectionCard
              title="触发点距离"
              subtitle="条越满离动作越近；标「最接近」的那条先盯"
              actions={<Link to="/settings" className="inline-flex min-h-10 items-center text-sm text-cyan hover:underline">编辑计划</Link>}
            >
              {allTriggers.length === 0 ? (
                <EmptyLine text="还没设计划触发点。可在「设置 → 持仓计划」里添加，设好后这里用距离条提醒。" />
              ) : (
                <ul className="flex flex-col gap-3">
                  {allTriggers.map(({ code, name, trigger }, idx) => {
                    const key = `${code}-${trigger.label}-${idx}`;
                    const state = triggerState(trigger);
                    const isNearest = key === nearestTriggerKey;
                    return (
                      <li key={key}>
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
                          <span className="font-medium text-foreground">{name}</span>
                          <span className="text-secondary-text">{trigger.label}</span>
                          <span className="num text-foreground">
                            {trigger.price_low === null ? '价格暂无' : `${fmtNum(trigger.price_low)}${trigger.price_high !== null && trigger.price_high !== trigger.price_low ? ` – ${fmtNum(trigger.price_high)}` : ''} 元`}
                          </span>
                          {trigger.action ? <span className="text-secondary-text">{trigger.action}{trigger.shares ? ` ${trigger.shares} 股` : ''}</span> : null}
                          {isNearest ? <Badge variant="warning">最接近</Badge> : null}
                          <span className={cn('ml-auto font-medium', state.textClass)}>
                            {state.label} · {triggerDistanceText(trigger)}
                          </span>
                        </div>
                        <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-border/30" role="img" aria-label={`${name}${trigger.label}距离`}>
                          <div className={cn('h-full rounded-full transition-all', state.barClass)} style={{ width: `${distanceBarPct(trigger)}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </SectionCard>

            {/* 自选股动态横向小卡 */}
            <SectionCard title="自选股动态" subtitle="涨跌、距买点、公告；点公告去原文">
              {watchRows.length === 0 ? (
                <EmptyLine text="自选股暂无数据。加了自选股后，这里横向显示每只的涨跌、距买点和公告。" />
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {watchRows.map((r) => {
                    const annCount = announcementCountByCode.get(r.code) ?? 0;
                    const ann = data.announcements.find((a) => a.code === r.code);
                    const bigMove = r.change_pct !== null && Math.abs(r.change_pct) >= 3;
                    return (
                      <div key={r.code} className="rounded-xl border border-border/50 bg-card/50 p-3">
                        <div className="flex items-baseline gap-2">
                          <span className="font-semibold text-foreground">{nameOf(r.code, r.name)}</span>
                          <span className="text-xs text-secondary-text">{r.code}</span>
                          {bigMove ? <Badge variant="warning">异动</Badge> : null}
                          <span className={cn('num ml-auto text-lg font-bold', toneClass(r.change_pct))}>
                            {r.change_pct === null ? '—' : fmtPct(r.change_pct)}
                          </span>
                        </div>
                        <p className="num mt-0.5 text-sm text-secondary-text">
                          {r.close === null ? '现价暂无' : `${fmtNum(r.close, 3)} 元`}
                          {r.price_date ? ` · ${r.price_date}` : ''}
                        </p>
                        <p className="mt-1 text-xs leading-5 text-secondary-text">
                          {!r.buy_label ? '未设买点'
                            : r.buy_inside ? `已到买点「${r.buy_label}」区间`
                              : r.buy_distance === null ? `买点「${r.buy_label}」，现价暂无`
                                : `距买点「${r.buy_label}」还差 ${fmtNum(Math.abs(r.buy_distance))} 元${r.buy_distance_pct !== null ? `（约 ${fmtNum(Math.abs(r.buy_distance_pct))}%）` : ''}`}
                        </p>
                        <p className="mt-1 text-xs leading-5">
                          {ann ? (
                            ann.url ? (
                              <a href={ann.url} target="_blank" rel="noreferrer" className="text-foreground hover:text-cyan hover:underline">
                                公告：{ann.title}{annCount > 1 ? `（共 ${annCount} 条）` : ''}
                              </a>
                            ) : <span className="text-foreground">公告：{ann.title}{annCount > 1 ? `（共 ${annCount} 条）` : ''}</span>
                          ) : <span className="text-secondary-text">近 3 天无公告</span>}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>

            {/* 模拟盘一行 + AI 对照小条 */}
            <SectionCard
              title="模拟盘与 AI 对照"
              subtitle="模拟的钱和真钱永远分开、永不相加"
              actions={(
                <span className="flex items-center gap-2">
                  <Link to="/sim" className="inline-flex min-h-10 items-center text-sm text-cyan hover:underline">去模拟盘</Link>
                  <Link to="/ai-compare" className="inline-flex min-h-10 items-center text-sm text-cyan hover:underline">去 AI 对照</Link>
                </span>
              )}
            >
              <div className="flex flex-col gap-1.5 text-sm leading-6 text-secondary-text">
                {simSummary ? (
                  <p>
                    模拟盘{(simSummary.accounts_count ?? simSummary.count) != null ? ` ${simSummary.accounts_count ?? simSummary.count} 个方法账户` : ''}：
                    总资产 {yuan(simSummary.equity ?? simSummary.total_equity)}，
                    累计 <span className={cn('font-medium', toneClass(simSummary.pnl ?? simSummary.profit))}>{signedYuan(simSummary.pnl ?? simSummary.profit)}</span>
                    {(simSummary.pnl_pct ?? simSummary.profit_pct) != null ? `（${fmtPct(simSummary.pnl_pct ?? simSummary.profit_pct)}）` : ''}
                    {simSummary.today_pnl != null ? <>，今日 <span className={toneClass(simSummary.today_pnl)}>{signedYuan(simSummary.today_pnl)}</span></> : null}
                    {simSummary.error ? <span className="text-warning">（模拟账本暂时连不上，数字可能不完整）</span> : null}
                    。最佳方法去模拟盘总览看。
                  </p>
                ) : (
                  <p>模拟盘汇总暂时拿不到，点「去模拟盘」看每个账户。</p>
                )}
                <p>
                  AI 对照记分（看次日方向，观望按 ±1.5% 以内算对）：
                  DSA <span className="num font-medium text-foreground">{fmtRate(data.ledger.summary.dsa_hit_rate)}</span>
                  （{data.ledger.summary.dsa_hits}/{data.ledger.summary.dsa_total}）·
                  Muse <span className="num font-medium text-foreground">{fmtRate(data.ledger.summary.claude_hit_rate)}</span>
                  （{data.ledger.summary.claude_hits}/{data.ledger.summary.claude_total}）
                </p>
              </div>
            </SectionCard>

            {/* 持仓股同行对比（只比持仓股） */}
            {peersWithData.length > 0 ? (
              <SectionCard title="持仓股同行对比" subtitle="只对比真实持仓股：个股涨跌相对同行中位数的强弱">
                <div className="flex flex-col gap-3">
                  {peersWithData.map((group) => (
                    <div key={group.code} className="rounded-xl border border-border/50 bg-card/50 p-3 text-sm">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-medium text-foreground">{nameOf(group.code, group.name)}</span>
                        <span className="text-xs text-secondary-text">{group.code}</span>
                        {group.stale ? <Badge variant="warning">已过期</Badge> : null}
                        <span className="text-secondary-text">
                          同行中位 {group.median_change_pct === null ? '暂无（同行价格没更新到）' : <span className={toneClass(group.median_change_pct)}>{fmtPct(group.median_change_pct)}</span>}
                        </span>
                        <span className="text-secondary-text">
                          相对强弱 {group.relative_strength === null ? '暂算不出来' : <span className={toneClass(group.relative_strength)}>{fmtPct(group.relative_strength)}</span>}
                        </span>
                        <span className="ml-auto text-xs text-secondary-text">{staleText(group.date, data.date)}</span>
                      </div>
                      {group.peers.length > 0 ? (
                        <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-secondary-text">
                          {group.peers.map((p) => (
                            <li key={p.code}>
                              {displayName(p.name, p.code)}{' '}
                              {p.change_pct === null
                                ? <span className="text-warning">暂无涨跌</span>
                                : <span className={toneClass(p.change_pct)}>{fmtPct(p.change_pct)}</span>}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ))}
                </div>
              </SectionCard>
            ) : null}

            {/* 商品价格：没喂入就不占总览 */}
            {fedCommodities.length > 0 ? (
              <SectionCard title="商品价格" subtitle="钨精矿、APT（仲钨酸铵）、镨钕；过期会标数据日期">
                <ul className="divide-y divide-border/40">
                  {fedCommodities.map((c) => (
                    <li key={c.symbol} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                      <span className="font-medium text-foreground">{c.name ?? c.symbol}</span>
                      {c.stale ? <Badge variant="warning">已过期</Badge> : null}
                      <span className="num text-foreground">{`${fmtNum(c.price)} ${c.unit ?? ''}`.trim()}</span>
                      <span className={cn('num', toneClass(c.week_change_pct))}>
                        {c.week_change_pct === null ? '周涨跌暂无（历史不够）' : `周 ${fmtPct(c.week_change_pct)}`}
                      </span>
                      <span className="ml-auto text-xs text-secondary-text">
                        {staleText(c.date, data.date)}{c.source ? ` · 来源 ${c.source}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </SectionCard>
            ) : null}

            {/* 数据健康一行 */}
            <p className="rounded-xl border border-border/50 bg-card/50 px-3 py-2.5 text-sm text-secondary-text" role="status">
              数据健康：{data.completeness.items.length === 0
                ? '还没有完整度记录，今天的结论先谨慎看。'
                : missingItems.length === 0
                  ? '没事，关键数据都齐全。'
                  : `有 ${missingItems.length} 项数据缺失（${[...new Set(missingItems.map((i) => i.item))].join('、')}），相关结论要打个折扣。`}
              {fedCommodities.length === 0 ? '商品价格（钨精矿/APT/镨钕）还没喂入，不占总览版面。' : ''}
              <Link to="/data" className="ml-2 inline-flex min-h-10 items-center text-cyan hover:underline">看数据健康与修复办法</Link>
            </p>
          </>
        ) : null}
      </div>
    </AppPage>
  );
};

export default OverviewPage;
