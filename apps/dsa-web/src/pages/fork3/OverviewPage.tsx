import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { fork3Api, type Fork3Overview } from '../../api/fork3';
import { AppPage, Badge, Button, EmptyState, InlineAlert, Loading, PageHeader } from '../../components/common';
import { cn } from '../../utils/cn';
import { EmptyLine, SectionCard } from './shared';
import { errorMessage, fmtDateTimeZh, fmtNum, fmtPct, fmtRate, fmtSigned, toneClass } from './format';

/**
 * fork33 线1 总览：按四个问题顺序排——
 * ① 我的钱怎样 ② 今天要不要动 ③ 自选股动态 ④ 方法行不行，
 * 商品/同行/数据健康/新闻压到后面，空卡只占一行。
 * 后端 overview 另带 watchlist（中文名/涨跌/价格日期/距买点）、
 * announcements[].name、peers[].date/stale；旧后端没有这些字段时前端兜底推导。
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
  peers: Array<Fork3Overview['peers'][number] & { date?: string | null; stale?: boolean }>;
  holdings: Array<Fork3Overview['holdings'][number] & {
    triggers: Array<Fork3Overview['holdings'][number]['triggers'][number] & {
      inside?: boolean; action?: string | null; shares?: number | null;
    }>;
    nearest_trigger: (Fork3Overview['holdings'][number]['nearest_trigger'] & { inside?: boolean }) | null;
  }>;
};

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

/** 金额先元后百分比、不带 CNY/¥：123,456.78 元；没数据如实说暂无，不拿横线糊弄。 */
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

function triggerStatus(t: TriggerLike): { label: string; variant: 'danger' | 'warning' | 'default' } {
  if (t.inside || t.distance === 0) return { label: '已进区', variant: 'danger' };
  if (t.distance === null || t.distance === undefined) return { label: '现价暂无', variant: 'default' };
  if (t.distance_pct !== null && t.distance_pct !== undefined && Math.abs(t.distance_pct) <= 2) {
    return { label: '接近了', variant: 'warning' };
  }
  return { label: '还远', variant: 'default' };
}

function triggerDistanceText(t: TriggerLike): string {
  if (t.inside || t.distance === 0) return '现价已在区内';
  if (t.distance === null || t.distance === undefined) return '现价暂无，距离算不出来';
  const pct = t.distance_pct !== null && t.distance_pct !== undefined
    ? `（约 ${fmtNum(Math.abs(t.distance_pct))}%）` : '';
  return `还差 ${fmtNum(Math.abs(t.distance))} 元${pct}`;
}

/** 距最近触发点的大白话（持仓表最后一列）。 */
function nearestTriggerText(h: OverviewData['holdings'][number]): string {
  const nearest = h.nearest_trigger;
  if (!nearest) return h.triggers.length ? '现价暂无，距触发点算不出来' : '还没设计划触发点';
  if (nearest.inside || nearest.distance === 0) return `已进入「${nearest.label}」区间`;
  if (nearest.distance === null || nearest.distance === undefined) {
    return `最近触发点「${nearest.label}」，距离暂算不出来`;
  }
  const pct = nearest.distance_pct !== null && nearest.distance_pct !== undefined
    ? `（约 ${fmtNum(Math.abs(nearest.distance_pct))}%）` : '';
  return `距最近触发点「${nearest.label}」还差 ${fmtNum(Math.abs(nearest.distance))} 元${pct}`;
}

function hitBadge(hit: boolean | null): React.ReactNode {
  if (hit === null || hit === undefined) return <span className="text-secondary-text">待结算</span>;
  return hit ? <Badge variant="success">命中</Badge> : <Badge variant="danger">未中</Badge>;
}

/** 数据日期离今天几天（按总览日期算）；算不出返回 null。 */
function daysAgo(dateText: string | null | undefined, baseDate: string | null): number | null {
  if (!dateText) return null;
  const d = new Date(`${String(dateText).slice(0, 10)}T00:00:00`);
  const base = baseDate ? new Date(`${baseDate.slice(0, 10)}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime()) || Number.isNaN(base.getTime())) return null;
  return Math.round((base.getTime() - d.getTime()) / 86400000);
}

function staleText(dateText: string | null | undefined, baseDate: string | null): string {
  if (!dateText) return '数据日期暂无';
  const days = daysAgo(dateText, baseDate);
  if (days === null) return `数据日期 ${String(dateText).slice(0, 10)}`;
  if (days <= 0) return `数据日期 ${String(dateText).slice(0, 10)}（今天）`;
  if (days === 1) return `数据日期 ${String(dateText).slice(0, 10)}（昨天）`;
  return `数据日期 ${String(dateText).slice(0, 10)}（${days} 天前）`;
}

const TH = 'border-b border-border/50 px-2 py-2 text-center font-medium whitespace-nowrap';
const TD = 'border-b border-border/30 px-2 py-2 text-center whitespace-nowrap';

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
    if (!data) return { codes: [] as string[], itemNames: [] as string[], cell: new Map<string, OverviewData['completeness']['items'][number]>() };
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
  const realCash = realAccount?.available_cash ?? realAccount?.cash ?? null;
  const realProfit = realAccount?.profit ?? (data && data.holdings.length ? holdingsProfit : null);
  const positionPct = realAccount?.position_pct ?? (realTotal && realMv != null ? (realMv / realTotal) * 100 : null);
  const missingItems = data?.completeness.items.filter((i) => i.status === 'missing') ?? [];
  const claudeByCode = new Map((data?.ledger.recent ?? []).map((r) => [r.code, r.claude_view]));

  // 中文名总表：自选 > 持仓 > 报告 > 公告自带，公告/完整度/对照都从这里带中文名。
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
    return map;
  }, [data]);
  const nameOf = useCallback(
    (code: string | null | undefined, fallback?: string | null) => (
      code ? (nameByCode.get(code) ?? displayName(fallback, code)) : (fallback ?? '未知股票')
    ),
    [nameByCode],
  );

  // 自选股动态行：后端 watchlist 优先；旧后端没有就用报告+持仓拼（距买点从带「买」的触发点推）。
  const watchRows: WatchlistRow[] = useMemo(() => {
    if (!data) return [];
    if (data.watchlist && data.watchlist.length > 0) return data.watchlist;
    const codes = [...new Set([
      ...data.reports_summary.map((r) => r.code),
      ...data.holdings.map((h) => h.code),
      ...data.announcements.map((a) => a.code).filter((c): c is string => Boolean(c)),
    ])];
    return codes.map((code) => {
      const report = data.reports_summary.find((r) => r.code === code);
      const holding = data.holdings.find((h) => h.code === code);
      const buy = (holding?.triggers as TriggerLike[] | undefined)?.find(
        (t) => t.label.includes('买') || (t.action ?? '').includes('买'),
      );
      return {
        code,
        name: nameByCode.get(code) ?? null,
        close: report?.close ?? holding?.current_price ?? null,
        change_pct: report?.change_pct ?? null,
        price_date: null,
        buy_label: buy?.label ?? null,
        buy_price_low: buy?.price_low ?? null,
        buy_price_high: buy?.price_high ?? null,
        buy_distance: buy?.distance ?? null,
        buy_distance_pct: buy?.distance_pct ?? null,
        buy_inside: Boolean(buy && (buy.inside || buy.distance === 0)),
      };
    });
  }, [data, nameByCode]);

  const latestAnnouncementByCode = useMemo(() => {
    const map = new Map<string, OverviewData['announcements'][number]>();
    data?.announcements.forEach((a) => {
      if (a.code && !map.has(a.code)) map.set(a.code, a);
    });
    return map;
  }, [data]);

  // ② 一句话结论：只根据计划触发点说话，不编造买卖建议。
  const todayConclusion = useMemo(() => {
    if (!data || data.holdings.length === 0) {
      return '暂无真实持仓数据，今天要不要动先看下面的自选股动态。';
    }
    const inside: string[] = [];
    let nearest: { name: string; label: string; distance: number; pct: number | null } | null = null;
    let hasTrigger = false;
    data.holdings.forEach((h) => {
      const name = nameOf(h.code, h.name);
      (h.triggers as TriggerLike[]).forEach((t) => {
        hasTrigger = true;
        if (t.inside || t.distance === 0) inside.push(`${name}「${t.label}」`);
      });
      const n = h.nearest_trigger;
      if (n && n.distance !== null && n.distance !== undefined && n.distance !== 0) {
        if (!nearest || Math.abs(n.distance) < Math.abs(nearest.distance)) {
          nearest = { name, label: n.label, distance: n.distance, pct: n.distance_pct ?? null };
        }
      }
    });
    if (inside.length > 0) {
      return `要留意：${inside.join('、')}现价已进计划区间，按计划动作确认，不要临时改主意。`;
    }
    if (!hasTrigger) return '还没设计划触发点，今天没有到价动作；先在持仓计划里把触发点设好。';
    if (nearest) {
      const n = nearest as { name: string; label: string; distance: number; pct: number | null };
      const pct = n.pct !== null ? `（约 ${fmtNum(Math.abs(n.pct))}%）` : '';
      return `今天不用动：还没到任何触发点，最近的是${n.name}「${n.label}」，还差 ${fmtNum(Math.abs(n.distance))} 元${pct}。`;
    }
    return '现价暂时拿不到，触发点距离算不出来，今天先不按价格做动作。';
  }, [data, nameOf]);

  return (
    <AppPage>
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader
          title="总览"
          description="依次看四件事：我的钱怎样、今天要不要动、自选股动态、方法行不行。"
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
            <p className="text-sm text-secondary-text" role="status">
              数据日期 {data.date ?? '暂无'} · 数据健康：{data.completeness.items.length === 0
                ? '还没有完整度记录，今天的结论先谨慎看。'
                : missingItems.length === 0
                  ? '没事，关键数据都齐全。'
                  : `有 ${missingItems.length} 项数据缺失（${[...new Set(missingItems.map((i) => i.item))].join('、')}），相关结论要打个折扣。`}
              <Link to="/data" className="ml-2 inline-flex min-h-10 items-center text-cyan hover:underline">看数据健康</Link>
            </p>

            {/* ① 我的钱怎样 */}
            <SectionCard
              title="① 我的钱怎样"
              subtitle="真实持仓（真钱，不含模拟盘）：一行看完股数、成本、现价、市值、浮盈和距触发点"
              actions={(
                <span className="flex items-center gap-2">
                  <Badge variant="info">真钱</Badge>
                  <Link to="/portfolio" className="inline-flex min-h-10 items-center text-sm text-cyan hover:underline">去持仓页</Link>
                </span>
              )}
            >
              <h3 className="sr-only">真实持仓</h3>
              {realTotal === null && realMv === null ? (
                <p className="text-sm text-secondary-text">真实账户汇总暂时拿不到，下表有每只股的市值和浮盈；汇总接口好了这里会自动显示总资产。</p>
              ) : (
                <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-5">
                  <div><p className="text-xs text-secondary-text">总资产</p><p className="num text-xl font-bold text-foreground">{yuan(realTotal)}</p></div>
                  <div><p className="text-xs text-secondary-text">股票市值</p><p className="num text-xl font-semibold text-foreground">{yuan(realMv)}</p></div>
                  <div><p className="text-xs text-secondary-text">可用现金</p><p className="num text-xl font-semibold text-foreground">{yuan(realCash)}</p></div>
                  <div>
                    <p className="text-xs text-secondary-text">持仓浮盈</p>
                    <p className={cn('num text-xl font-semibold', toneClass(realProfit))}>{signedYuan(realProfit)}</p>
                    {realAccount?.today_profit != null ? (
                      <p className="text-xs text-secondary-text">今日 <span className={toneClass(realAccount.today_profit)}>{signedYuan(realAccount.today_profit)}</span></p>
                    ) : null}
                  </div>
                  <div><p className="text-xs text-secondary-text">仓位</p><p className="num text-xl font-semibold text-foreground">{positionPct === null ? '暂无数据' : `${fmtNum(positionPct, 1)}%`}</p></div>
                </div>
              )}
              {data.holdings.length === 0 ? (
                <EmptyLine text="暂无真实持仓数据。录入真实持仓后，这里一行一只股显示现价、浮盈和距触发点的距离。" />
              ) : (
                <>
                  <p className="table-scroll-hint mt-3">表格可左右滑动查看 →</p>
                  <div className="table-scroll mt-1">
                    <table className="num w-full min-w-[880px] text-sm">
                      <thead>
                        <tr className="text-xs text-secondary-text">
                          <th className={TH}>股票</th>
                          <th className={TH}>股数</th>
                          <th className={TH}>成本价（元）</th>
                          <th className={TH}>现价（元）</th>
                          <th className={TH}>市值（元）</th>
                          <th className={TH}>浮盈（元）</th>
                          <th className={TH}>浮盈率</th>
                          <th className={TH}>核心 / 活动（股）</th>
                          <th className={TH}>距触发点</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.holdings.map((h) => (
                          <tr key={h.code} className="text-foreground">
                            <td className={TD}>
                              <span className="font-medium">{nameOf(h.code, h.name)}</span>
                              <span className="ml-1.5 text-xs text-secondary-text">{h.code}</span>
                            </td>
                            <td className={TD}>{h.shares === null ? '暂无' : fmtNum(h.shares, 0)}</td>
                            <td className={TD}>{h.cost_price === null ? '暂无' : fmtNum(h.cost_price, 3)}</td>
                            <td className={TD}>{h.current_price === null ? '暂无' : fmtNum(h.current_price, 3)}</td>
                            <td className={TD}>{h.market_value === null ? '暂无' : fmtNum(h.market_value)}</td>
                            <td className={cn(TD, toneClass(h.profit))}>{h.profit === null ? '暂无' : fmtSigned(h.profit)}</td>
                            <td className={cn(TD, toneClass(h.profit_pct))}>{h.profit_pct === null ? '暂无' : fmtPct(h.profit_pct)}</td>
                            <td className={TD}>{fmtNum(h.core_shares, 0)} / {fmtNum(h.active_shares, 0)}</td>
                            <td className={cn(TD, 'whitespace-normal text-left text-xs leading-5')}>
                              {nearestTriggerText(h)}
                              {h.note ? <span className="block text-secondary-text">{h.note}</span> : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </SectionCard>

            {/* ② 今天要不要动 */}
            <SectionCard
              title="② 今天要不要动"
              subtitle="一句话结论 + 计划触发点状态；今日结论 · DSA vs Muse 附在下面"
              actions={<Link to="/settings?section=security" className="inline-flex min-h-10 items-center text-sm text-cyan hover:underline">编辑计划</Link>}
            >
              <p className="rounded-xl border border-border/50 bg-card/50 px-3 py-2.5 text-base font-medium leading-7 text-foreground">
                {todayConclusion}
              </p>
              {data.holdings.some((h) => h.triggers.length > 0) ? (
                <ul className="mt-2 divide-y divide-border/40">
                  {data.holdings.flatMap((h) => h.triggers.map((t, idx) => {
                    const status = triggerStatus(t as TriggerLike);
                    return (
                      <li key={`${h.code}-${t.label}-${idx}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                        <Badge variant={status.variant}>{status.label}</Badge>
                        <span className="font-medium text-foreground">{nameOf(h.code, h.name)}</span>
                        <span className="text-secondary-text">{t.label}</span>
                        <span className="num text-foreground">
                          {t.price_low === null ? '价格暂无' : `${fmtNum(t.price_low)}${t.price_high !== null && t.price_high !== t.price_low ? ` – ${fmtNum(t.price_high)}` : ''} 元`}
                        </span>
                        {(t as TriggerLike).action ? <span className="text-secondary-text">{(t as TriggerLike).action}{(t as TriggerLike).shares ? ` ${(t as TriggerLike).shares} 股` : ''}</span> : null}
                        <span className={cn('ml-auto', status.variant === 'danger' ? 'font-medium text-danger' : status.variant === 'warning' ? 'font-medium text-warning' : 'text-secondary-text')}>
                          {triggerDistanceText(t as TriggerLike)}
                        </span>
                      </li>
                    );
                  }))}
                </ul>
              ) : (
                <EmptyLine text="还没设计划触发点，可在「设置 → 安全与 API → 持仓计划」里添加，设好后这里会标色提醒。" />
              )}
              {data.reports_summary.length > 0 ? (
                <ul className="mt-2 divide-y divide-border/40 border-t border-border/40">
                  {data.reports_summary.map((r) => (
                    <li key={r.code} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                      <span className="font-medium text-foreground">{nameOf(r.code, r.name)}</span>
                      <span className="text-xs text-secondary-text">{r.code}</span>
                      <span className="text-secondary-text">DSA {r.verdict || '暂无结论'}</span>
                      <span className="text-secondary-text">Muse {claudeByCode.get(r.code) ?? '暂无记录'}</span>
                      <span className="text-secondary-text">评分 {r.score === null ? '暂无' : fmtNum(r.score, 0)}</span>
                      <span className="num ml-auto text-foreground">{r.close === null ? '收盘暂无' : `收盘 ${fmtNum(r.close)} 元`}</span>
                      <span className={cn('num', toneClass(r.change_pct))}>{r.change_pct === null ? '涨跌暂无' : fmtPct(r.change_pct)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-secondary-text">今日报告结论暂无（分析还没跑或没落库）。</p>
              )}
            </SectionCard>

            {/* ③ 自选股动态 */}
            <SectionCard title="③ 自选股动态" subtitle="中文名、涨跌、距买点、最新公告；公告都带中文名">
              {watchRows.length === 0 ? (
                <EmptyLine text="自选股暂无数据。加了自选股后，这里显示每只的涨跌、距买点和公告。" />
              ) : (
                <>
                  <p className="table-scroll-hint">表格可左右滑动查看 →</p>
                  <div className="table-scroll">
                    <table className="num w-full min-w-[760px] text-sm">
                      <thead>
                        <tr className="text-xs text-secondary-text">
                          <th className={TH}>股票</th>
                          <th className={TH}>最新价（元）</th>
                          <th className={TH}>涨跌</th>
                          <th className={TH}>价格日期</th>
                          <th className={TH}>距买点</th>
                          <th className={TH}>最新公告</th>
                        </tr>
                      </thead>
                      <tbody>
                        {watchRows.map((r) => {
                          const ann = latestAnnouncementByCode.get(r.code);
                          return (
                            <tr key={r.code} className="text-foreground">
                              <td className={TD}>
                                <span className="font-medium">{nameOf(r.code, r.name)}</span>
                                <span className="ml-1.5 text-xs text-secondary-text">{r.code}</span>
                              </td>
                              <td className={TD}>{r.close === null ? '暂无' : fmtNum(r.close, 3)}</td>
                              <td className={cn(TD, toneClass(r.change_pct))}>{r.change_pct === null ? '暂无' : fmtPct(r.change_pct)}</td>
                              <td className={TD}>{r.price_date ?? '暂无'}</td>
                              <td className={cn(TD, 'whitespace-normal text-xs leading-5')}>
                                {!r.buy_label ? '未设买点'
                                  : r.buy_inside ? `已到买点「${r.buy_label}」区间`
                                    : r.buy_distance === null ? `买点「${r.buy_label}」，现价暂无算不出距离`
                                      : `距买点「${r.buy_label}」还差 ${fmtNum(Math.abs(r.buy_distance))} 元${r.buy_distance_pct !== null ? `（约 ${fmtNum(Math.abs(r.buy_distance_pct))}%）` : ''}`}
                              </td>
                              <td className={cn(TD, 'max-w-[22rem] whitespace-normal text-left text-xs leading-5')}>
                                {ann ? (
                                  ann.url ? (
                                    <a href={ann.url} target="_blank" rel="noreferrer" className="hover:text-cyan hover:underline">
                                      {ann.title}
                                    </a>
                                  ) : ann.title
                                ) : '近 3 天无公告'}
                                {ann?.published_at ? <span className="block text-secondary-text">{fmtDateTimeZh(ann.published_at)}</span> : null}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {data.announcements.length > 0 ? (
                <details className="mt-2">
                  <summary className="flex min-h-10 cursor-pointer items-center text-sm text-secondary-text hover:text-foreground">
                    全部公告（{data.announcements.length} 条，带中文名）
                  </summary>
                  <ul className="divide-y divide-border/40">
                    {data.announcements.map((a, idx) => {
                      const keywords = Array.isArray(a.keywords) ? a.keywords.join('、') : a.keywords;
                      return (
                        <li key={`${a.code ?? ''}-${a.title}-${idx}`} className="py-2 text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            {a.priority ? (
                              <Badge variant={a.priority === 'high' ? 'danger' : 'default'}>{a.priority === 'high' ? '重要' : a.priority === 'medium' ? '一般' : '普通'}</Badge>
                            ) : null}
                            <span className="font-medium text-foreground">{nameOf(a.code, a.name)}</span>
                            {a.code ? <span className="text-xs text-secondary-text">{a.code}</span> : null}
                            <span className="num text-xs text-secondary-text">{fmtDateTimeZh(a.published_at)}</span>
                          </div>
                          {a.url ? (
                            <a href={a.url} target="_blank" rel="noreferrer" className="mt-0.5 block py-1 leading-6 text-foreground hover:text-cyan hover:underline">{a.title}</a>
                          ) : (
                            <p className="mt-0.5 leading-6 text-foreground">{a.title}</p>
                          )}
                          {keywords ? <p className="mt-0.5 text-xs text-secondary-text">关键词：{keywords}</p> : null}
                        </li>
                      );
                    })}
                  </ul>
                </details>
              ) : (
                <p className="mt-1 text-sm text-secondary-text">公告：近 3 天自选股无新公告。</p>
              )}
            </SectionCard>

            {/* ④ 方法行不行 */}
            <SectionCard
              title="④ 方法行不行"
              subtitle="模拟盘 + 判断对照小条；模拟的钱和真钱永远分开、永不相加"
              actions={(
                <span className="flex items-center gap-2">
                  <Badge variant="history">模拟 · 不是真钱</Badge>
                  <Link to="/sim" className="inline-flex min-h-10 items-center text-sm text-cyan hover:underline">去模拟盘</Link>
                  <Link to="/ai-compare" className="inline-flex min-h-10 items-center text-sm text-cyan hover:underline">去 AI 对照</Link>
                </span>
              )}
            >
              <div className="flex flex-col gap-1.5 text-sm leading-6 text-secondary-text">
                {simSummary ? (
                  <p>
                    模拟盘{(simSummary.accounts_count ?? simSummary.count) != null ? ` ${simSummary.accounts_count ?? simSummary.count} 个方法账户` : ''}：
                    本金 {yuan(simSummary.principal)}，现值 {yuan(simSummary.equity ?? simSummary.total_equity)}，
                    累计赚亏 <span className={cn('font-medium', toneClass(simSummary.pnl ?? simSummary.profit))}>{signedYuan(simSummary.pnl ?? simSummary.profit)}</span>
                    {(simSummary.pnl_pct ?? simSummary.profit_pct) != null ? `（${fmtPct(simSummary.pnl_pct ?? simSummary.profit_pct)}）` : ''}
                    {simSummary.today_pnl != null ? <>，今日 <span className={toneClass(simSummary.today_pnl)}>{signedYuan(simSummary.today_pnl)}</span></> : null}
                    {simSummary.error ? <span className="text-warning">（模拟账本暂时连不上，数字可能不完整）</span> : null}
                  </p>
                ) : (
                  <p>模拟盘汇总暂时拿不到，点「去模拟盘」看每个账户。</p>
                )}
                <p>
                  判断对照（看次日方向，观望按 ±1.5% 以内算对）：
                  系统命中率 <span className="num font-medium text-foreground">{fmtRate(data.ledger.summary.dsa_hit_rate)}</span>
                  （{data.ledger.summary.dsa_hits}/{data.ledger.summary.dsa_total}），
                  Muse 命中率 <span className="num font-medium text-foreground">{fmtRate(data.ledger.summary.claude_hit_rate)}</span>
                  （{data.ledger.summary.claude_hits}/{data.ledger.summary.claude_total}），
                  共 {data.ledger.summary.total} 条记录。
                </p>
              </div>
              {data.ledger.recent.length > 0 ? (
                <details className="mt-1">
                  <summary className="flex min-h-10 cursor-pointer items-center text-sm text-secondary-text hover:text-foreground">
                    最近对照明细（{data.ledger.recent.length} 条）
                  </summary>
                  <p className="table-scroll-hint">表格可左右滑动查看 →</p>
                  <div className="table-scroll">
                    <table className="num w-full min-w-[720px] text-sm">
                      <thead>
                        <tr className="text-xs text-secondary-text">
                          <th className={TH}>日期</th>
                          <th className={TH}>股票</th>
                          <th className={TH}>系统结论</th>
                          <th className={TH}>Muse 判断</th>
                          <th className={TH}>收盘（元）</th>
                          <th className={TH}>次日涨跌</th>
                          <th className={TH}>系统</th>
                          <th className={TH}>Muse</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.ledger.recent.map((row, idx) => (
                          <tr key={`${row.date}-${row.code}-${idx}`} className="text-foreground">
                            <td className={TD}>{row.date}</td>
                            <td className={TD}>{nameOf(row.code, row.name)} <span className="text-xs text-secondary-text">{row.code}</span></td>
                            <td className={TD}>{row.dsa_verdict ?? '暂无'}{row.dsa_score !== null ? `（${fmtNum(row.dsa_score, 0)}）` : ''}</td>
                            <td className={TD}>{row.claude_view ?? '暂无'}</td>
                            <td className={TD}>{row.close === null ? '暂无' : fmtNum(row.close)}</td>
                            <td className={cn(TD, toneClass(row.next_change_pct))}>{row.next_change_pct === null ? '待结算' : fmtPct(row.next_change_pct)}</td>
                            <td className={TD}>{hitBadge(row.hit_dsa)}</td>
                            <td className={TD}>{hitBadge(row.hit_claude)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ) : (
                <p className="mt-1 text-sm text-secondary-text">暂无判断对照记录。</p>
              )}
            </SectionCard>

            {/* 附带信息：商品 / 同行（过期标时间） */}
            <div className="grid items-start gap-4 xl:grid-cols-2">
              <SectionCard title="商品价格" subtitle="钨精矿、APT（仲钨酸铵）、镨钕；过期会标数据日期">
                {data.commodities.length === 0 ? (
                  <EmptyLine text="商品价格暂无数据（还没喂入）。" />
                ) : (
                  <ul className="divide-y divide-border/40">
                    {data.commodities.map((c) => (
                      <li key={c.symbol} className="py-2 text-sm">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="font-medium text-foreground">{c.name ?? c.symbol}</span>
                          {c.stale ? <Badge variant="warning">已过期</Badge> : null}
                          <span className="num ml-auto text-foreground">
                            {c.price === null ? '暂无价格（还没喂入）' : `${fmtNum(c.price)} ${c.unit ?? ''}`.trim()}
                          </span>
                          <span className={cn('num', toneClass(c.week_change_pct))}>
                            {c.week_change_pct === null ? '周涨跌暂无（历史不够）' : `周 ${fmtPct(c.week_change_pct)}`}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-secondary-text">
                          {staleText(c.date, data.date)}{c.source ? ` · 来源 ${c.source}` : ' · 来源暂无'}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>

              <SectionCard title="同行对比" subtitle="个股涨跌相对同行中位数的强弱；过期会标数据日期">
                {data.peers.length === 0 ? (
                  <EmptyLine text="同行对比暂无数据（同行组还没配或价格没更新到）。" />
                ) : (
                  <div className="flex flex-col gap-3">
                    {data.peers.map((group) => (
                      <div key={group.code} className="rounded-xl border border-border/50 bg-card/50 p-3 text-sm">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="font-medium text-foreground">{nameOf(group.code)}</span>
                          <span className="text-xs text-secondary-text">{group.code}</span>
                          {group.stale ? <Badge variant="warning">已过期</Badge> : null}
                          <span className="text-secondary-text">
                            同行中位 {group.median_change_pct === null ? '暂无（同行价格没更新到）' : <span className={toneClass(group.median_change_pct)}>{fmtPct(group.median_change_pct)}</span>}
                          </span>
                          <span className="text-secondary-text">
                            相对强弱 {group.relative_strength === null ? '暂算不出来' : <span className={toneClass(group.relative_strength)}>{fmtPct(group.relative_strength)}</span>}
                          </span>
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
                        ) : (
                          <p className="mt-1 text-xs text-secondary-text">同行名单暂无。</p>
                        )}
                        <p className="mt-1 text-xs text-secondary-text">{staleText(group.date, data.date)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>
            </div>

            {/* 数据健康 + 新闻：没事时压缩成一行 */}
            {completenessMatrix.codes.length === 0 || completenessMatrix.itemNames.length === 0 ? (
              <SectionCard title="数据是否齐全">
                <EmptyLine text="暂无数据完整度记录，今天的结论先谨慎看。" />
              </SectionCard>
            ) : missingItems.length === 0 ? (
              <SectionCard title="数据是否齐全">
                <p className="py-1 text-sm text-secondary-text">
                  没事，{completenessMatrix.codes.map((c) => nameOf(c)).join('、')}的关键数据都齐全
                  {data.completeness.date ? `（${data.completeness.date}）` : ''}。
                </p>
              </SectionCard>
            ) : (
              <SectionCard title="数据是否齐全" subtitle={`每只票逐项数据状态${data.completeness.date ? `（${data.completeness.date}）` : ''}：实测 / 外部补齐 / 估算 / 缺失`}>
                <p className="table-scroll-hint">表格可左右滑动查看 →</p>
                <div className="table-scroll">
                  <table className="w-full min-w-[560px] text-sm">
                    <thead>
                      <tr className="text-xs text-secondary-text">
                        <th className={TH}>股票</th>
                        {completenessMatrix.itemNames.map((item) => (
                          <th key={item} className={TH}>{item}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {completenessMatrix.codes.map((code) => (
                        <tr key={code}>
                          <td className={cn(TD, 'font-medium text-foreground')}>
                            {nameOf(code)} <span className="text-xs text-secondary-text">{code}</span>
                          </td>
                          {completenessMatrix.itemNames.map((item) => {
                            const cell = completenessMatrix.cell.get(`${code}|${item}`);
                            if (!cell) return <td key={item} className={cn(TD, 'text-secondary-text')}>暂无记录</td>;
                            const meta = COMPLETENESS_LABEL[cell.status] ?? { label: '状态未知', className: 'border-border/60 bg-card text-secondary-text' };
                            const detail = [cell.source, cell.detail].filter(Boolean).join(' · ');
                            return (
                              <td key={item} className={TD}>
                                <span className={cn('inline-flex rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap', meta.className)}>
                                  {meta.label}
                                </span>
                                {detail ? <span className="mt-0.5 block text-xs whitespace-normal text-secondary-text">{detail}</span> : null}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SectionCard>
            )}

            <SectionCard title="热点新闻状态" subtitle="各新闻源今天拉到了多少条">
              {data.newsnow.sources.length === 0 ? (
                <EmptyLine text="新闻源状态暂无数据。" />
              ) : (
                <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
                  {data.newsnow.sources.map((s) => (
                    <li key={s.id} className="flex items-center gap-2">
                      <span className="font-medium text-foreground">{s.name ?? s.id}</span>
                      {s.error
                        ? <span className="text-danger">拉取失败</span>
                        : <span className="text-secondary-text">{s.count === null ? '条数暂无' : `${fmtNum(s.count, 0)} 条`}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </>
        ) : null}
      </div>
    </AppPage>
  );
};

export default OverviewPage;
