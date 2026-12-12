import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Database, RefreshCw, Settings2, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { dataCapabilityApi } from '../api/dataCapability';
import { fork3Api, type Fork3Completeness } from '../api/fork3';
import { AppPage, Badge, Button, Card, EmptyState, InlineAlert, Loading, PageHeader } from '../components/common';
import { useUiLanguage } from '../contexts/UiLanguageContext';
import type { DataCapabilityOverview, DatasetQualityStatus, ProviderCapabilityStatus } from '../types/dataCapability';
import { formatDateTime } from '../utils/format';

type Status = DatasetQualityStatus | ProviderCapabilityStatus;

// 英文状态/代码全部译成大白话，原始代码只留在展开详情里供排查。
const STATUS_LABELS: Record<string, string> = {
  ok: '正常',
  partial: '部分可用',
  degraded: '勉强能用',
  stale: '已过期',
  unavailable: '不可用',
  unconfigured: '还没配置',
  unknown: '未检测',
  runtime_probe_not_performed: '未检测',
  runtime_probe_unknown: '未检测',
};

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? '状态不明';
}

// 每个数据集一个不重名的中文标签（旧版 kline.daily 与 index.daily 都叫「日线行情」会混）。
const DATASET_LABELS: Record<string, string> = {
  'quote.realtime': '实时行情',
  'quote.snapshot': '行情快照',
  'kline.daily': '个股日线',
  'index.daily': '指数日线',
  'daily.quality': '日线数据质量',
  'market.overview': '大盘概览',
  'financial.snapshot': '财务数据',
  'news.events': '新闻事件',
  'strategy.screening': '选股数据',
  'screening.snapshot': '选股快照',
  'alert.monitor': '告警盯盘',
  'portfolio.account': '持仓账户',
};

function datasetLabel(dataset: string): string {
  return DATASET_LABELS[dataset] ?? `其他数据（${dataset}）`;
}

/** 这一项不正常时，对每天分析有什么影响（一句话大白话）。 */
function datasetImpact(dataset: string, status: string): string {
  if (status === 'ok') return '正常，不影响分析。';
  const staleNote = status === 'stale' ? '数据是旧的，' : status === 'unknown' ? '还没检测过能不能用，' : '';
  if (dataset.includes('quote')) return `${staleNote}股价涨跌可能不准或延迟，判断买卖点时要打个折扣。`;
  if (dataset.includes('financial')) return `${staleNote}市盈率等财务指标可能缺失，估值判断会不完整。`;
  if (dataset.includes('news')) return `${staleNote}新闻面可能看不到，消息面判断会缺一块。`;
  if (dataset.includes('screening')) return `${staleNote}选股候选可能不全，方法库的今日候选可能漏股。`;
  if (dataset.includes('alert')) return `${staleNote}价格告警可能不会按时推送。`;
  if (dataset.includes('portfolio')) return `${staleNote}持仓盈亏可能算不出来。`;
  if (dataset.includes('daily') || dataset.includes('kline') || dataset.includes('index')) return `${staleNote}均线等技术指标可能算不准。`;
  return `${staleNote}这一项数据不完整，相关分析结论要谨慎看。`;
}

/** 谁负责补、什么时候补。DSA 自动取的写清下次分析重试；本地/配置类写清要谁动手。 */
function datasetOwner(dataset: string, status: string): string {
  if (status === 'ok') return '已齐，不用补。';
  if (dataset === 'alert.monitor') return '要你在部署配置里开启后台盯盘任务，开启后 DSA 自动盯；没开启前告警不会主动推送。';
  if (dataset === 'portfolio.account') return '本地持仓数据：你在持仓页录入/同步后就有，不用等外部数据。';
  if (dataset === 'strategy.screening' || dataset === 'screening.snapshot') return 'DSA 自动跑选股时补；一直缺的话由 Muse 检查选股数据源。';
  return 'DSA 下次分析时自动重试取数；连续取不到由 Muse 补数据或换数据源。';
}

const WARNING_LABELS: Record<string, string> = {
  runtime_probe_unknown: '还没有实际检测过这个数据来源能不能用',
  runtime_probe_not_performed: '还没有实际检测过这个数据来源能不能用',
  screening_health_unknown: '选股数据的健康状态还没检测',
  screening_disabled: '选股功能还没开启',
  screening_engine_unavailable: '选股引擎暂时不可用',
  realtime_quote_disabled: '实时行情功能还没开启',
  fundamental_pipeline_disabled: '财务数据功能还没开启',
  agent_event_monitor_disabled: '后台盯盘任务还没开启',
  agent_event_monitor_not_running: '后台盯盘任务没在运行',
  priority_empty: '还没有配置数据来源顺序',
  request_available_priority_empty: '没有可用的数据来源',
};

function warningLabel(warning: string): string {
  // 形如 cn:runtime_probe_unknown / source_status:tencent:unknown 的带前缀代码先剥前缀再译。
  const bare = warning.split(':').pop() ?? warning;
  return WARNING_LABELS[warning] ?? WARNING_LABELS[bare] ?? '有一项系统提醒，原始代码见下方展开详情';
}

function dedupedWarningText(warnings: string[]): string {
  return [...new Set(warnings.map(warningLabel))].join('；');
}

const MARKET_LABELS: Record<string, string> = {
  cn: 'A股', CN: 'A股', hk: '港股', HK: '港股', us: '美股', US: '美股',
  'cn.index.exchange': 'A股指数', 'cn.index.csi': '中证指数', 'us.index': '美股指数',
  jp: '日股', kr: '韩股', tw: '台股', au: '澳股',
};

function marketLabel(market: string): string {
  return MARKET_LABELS[market] ?? market;
}

function statusVariant(status: Status): 'success' | 'warning' | 'danger' | 'default' {
  if (status === 'ok') return 'success';
  if (status === 'partial' || status === 'degraded' || status === 'stale' || status === 'unknown') return 'warning';
  if (status === 'unavailable') return 'danger';
  return 'default';
}

function formatDatasetMarkets(datasetMarkets: Record<string, string[]>): string {
  const parts = Object.entries(datasetMarkets)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([dataset, markets]) => `${datasetLabel(dataset)} [${markets.map(marketLabel).join('、') || '--'}]`);
  return [...new Set(parts)].join(' · ');
}

function formatDatasetSources(dataset: DataCapabilityOverview['datasets'][number]): string {
  const markets = dataset.coverage?.markets;
  if (markets && typeof markets === 'object' && !Array.isArray(markets)) {
    const sources = Object.entries(markets)
      .sort(([left], [right]) => left.localeCompare(right))
      .flatMap(([market, value]) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
        const source = (value as Record<string, unknown>).source;
        return typeof source === 'string' && source.trim() ? [`${marketLabel(market)}：${source.trim()}`] : [];
      });
    if (sources.length) return [...new Set(sources)].join('；');
  }
  return dataset.source || '未记录来源';
}

// ---- 与顶栏同一口径：fork3 数据完整度（顶栏「数据正常/有缺失」就是看这里的 missing）----
const COMPLETENESS_LABELS: Record<string, string> = {
  quote: '行情',
  news: '新闻',
  announcement: '公告',
  chip: '筹码分布',
  financials: '财务数据',
  technical: '技术指标',
  sector: '板块强弱',
  breadth: '市场广度',
  commodity: '商品价格（钨/稀土）',
  peers: '同行对比',
};

/** 缺失/估算时谁补、何时补（与方案分工一致：DSA 自动取，Muse 补商品/同行/核实数据）。 */
const COMPLETENESS_OWNER: Record<string, string> = {
  quote: 'DSA 下次分析时自动取；取不到由 Muse 核查行情源。',
  news: 'DSA 下次分析时自动搜（含 NewsNow 热点）；仍缺由 Muse 补。',
  announcement: 'DSA 公告监控自动取；重要公告由 Muse 核实后补。',
  chip: 'Muse 每日补数据时补实测值，补到前先按估算看。',
  financials: 'DSA 下次分析时自动取；取不到由 Muse 补。',
  technical: 'DSA 下次分析时按日线自动算。',
  sector: 'DSA 下次分析时自动取；取不到由 Muse 补。',
  breadth: 'DSA 下次分析时自动取；取不到由 Muse 补。',
  commodity: 'Muse 每日补（钨精矿/APT/镨钕），DSA 自己拿不到。',
  peers: 'Muse 每日补同行强弱；DSA 只能算个股自身。',
};

interface CompletenessRow {
  item: string;
  label: string;
  fixHint: string;
  okCount: number;
  feedCount: number;
  estimateCount: number;
  missingCount: number;
  sources: string[];
}

function summarizeCompleteness(completeness: Fork3Completeness | null): CompletenessRow[] {
  if (!completeness) return [];
  const byItem = new Map<string, CompletenessRow>();
  for (const entry of completeness.items ?? []) {
    const row = byItem.get(entry.item) ?? {
      item: entry.item,
      label: entry.label ?? COMPLETENESS_LABELS[entry.item] ?? `其他（${entry.item}）`,
      fixHint: entry.fix_hint ?? COMPLETENESS_OWNER[entry.item] ?? '由 Muse 检查后补齐。',
      okCount: 0, feedCount: 0, estimateCount: 0, missingCount: 0, sources: [],
    };
    if (entry.fix_hint && !row.fixHint) row.fixHint = entry.fix_hint;
    if (entry.status === 'measured') row.okCount += 1;
    else if (entry.status === 'feed') row.feedCount += 1;
    else if (entry.status === 'estimate') row.estimateCount += 1;
    else row.missingCount += 1;
    if (entry.source && !row.sources.includes(entry.source)) row.sources.push(entry.source);
    byItem.set(entry.item, row);
  }
  // 缺失的排前面，一眼看到要补什么。
  return [...byItem.values()].sort((a, b) => b.missingCount - a.missingCount || a.label.localeCompare(b.label));
}

function completenessBadge(row: CompletenessRow): { text: string; variant: 'success' | 'warning' | 'danger' } {
  if (row.missingCount > 0) return { text: `缺 ${row.missingCount} 只`, variant: 'danger' };
  if (row.estimateCount > 0) return { text: '估算值', variant: 'warning' };
  if (row.feedCount > 0 && row.okCount === 0) return { text: 'Muse 已补齐', variant: 'success' };
  return { text: '齐全', variant: 'success' };
}

const DataCenterPage: React.FC = () => {
  const { t } = useUiLanguage();
  const [overview, setOverview] = useState<DataCapabilityOverview | null>(null);
  const [completeness, setCompleteness] = useState<Fork3Completeness | null>(null);
  const [completenessFailed, setCompletenessFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestGeneration = useRef(0);

  useEffect(() => {
    document.title = `${t('dataCenter.title')} - DSA`;
  }, [t]);

  const load = useCallback(async () => {
    const generation = ++requestGeneration.current;
    setLoading(true);
    setError('');
    // 与顶栏读同一份完整度，口径天然一致；读不到只降级这一块，不拖垮整页。
    void fork3Api.getOverview()
      .then((fork3Overview) => {
        if (generation !== requestGeneration.current) return;
        setCompleteness(fork3Overview?.completeness ?? null);
        setCompletenessFailed(false);
      })
      .catch(() => {
        if (generation !== requestGeneration.current) return;
        setCompleteness(null);
        setCompletenessFailed(true);
      });
    try {
      const nextOverview = await dataCapabilityApi.getOverview();
      if (generation !== requestGeneration.current) return;
      setOverview(nextOverview);
    } catch {
      if (generation !== requestGeneration.current) return;
      setOverview(null);
      setError(t('dataCenter.loadError'));
    } finally {
      if (generation === requestGeneration.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
    return () => {
      requestGeneration.current += 1;
    };
  }, [load]);

  const summary = useMemo(() => {
    const datasets = overview?.datasets ?? [];
    return {
      healthy: datasets.filter((item) => item.status === 'ok').length,
      attention: datasets.filter((item) => item.status !== 'ok').length,
    };
  }, [overview]);

  const completenessRows = useMemo(() => summarizeCompleteness(completeness), [completeness]);
  const missingTotal = completenessRows.reduce((sum, row) => sum + row.missingCount, 0);
  // 顶栏判定逻辑（Shell）：无完整度记录=只报日期；有 missing=有缺失；否则正常。这里原样复述。
  const topBarVerdict = completenessFailed
    ? '完整度暂时读不到，顶栏状态可能与这里对不上，点右上角刷新再看。'
    : !completeness || (completeness.items ?? []).length === 0
      ? '还没有完整度记录（顶栏这时只显示数据日期）：等下一次分析跑完，这里会逐项列出。'
      : missingTotal > 0
        ? `顶栏显示「数据有缺失」：共缺 ${missingTotal} 项（按股票计），下面清单写了谁补、何时补。`
        : '顶栏显示「数据正常」：关键数据都齐全，下面逐项可核对。';

  return (
    <AppPage className="space-y-5">
      <PageHeader eyebrow="数据健康" title={t('dataCenter.title')} description="这里看每天分析用的数据齐不齐、新不新。数据不齐的时候，AI 的判断要打个折扣。" />

      <div className="flex justify-end gap-2">
        <Link
          to="/settings"
          className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-transparent px-3 text-sm font-medium text-secondary-text transition-all hover:bg-hover hover:text-foreground"
        >
          <Settings2 className="h-4 w-4" />{t('dataCenter.openSettings')}
        </Link>
        <Button size="sm" variant="secondary" isLoading={loading} loadingText={t('dataCenter.refreshing')} onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" />{t('dataCenter.refresh')}
        </Button>
      </div>

      {error ? (
        <InlineAlert
          variant="danger"
          title={t('dataCenter.loadErrorTitle')}
          message={error}
          action={<Button size="sm" variant="secondary" onClick={() => void load()}>{t('common.retry')}</Button>}
        />
      ) : null}

      {loading && !overview ? <Loading label={t('dataCenter.loading')} /> : null}

      {!loading && !error && overview && overview.providers.length === 0 && overview.datasets.length === 0 ? (
        <EmptyState icon={<Database className="h-6 w-6" />} title={t('dataCenter.emptyTitle')} description="暂时还没有数据健康记录。等下一次分析跑完，这里就会有结果；也可以点右上角刷新再看。" />
      ) : null}

      {overview ? (
        <>
          {overview.warnings.length > 0 ? (
            <InlineAlert variant="warning" title={t('dataCenter.partialTitle')} message={dedupedWarningText(overview.warnings)} />
          ) : null}

          <Card
            title={`每日数据清单${completeness?.date ? `（${completeness.date}）` : ''}`}
            subtitle={topBarVerdict}
            variant="bordered"
            padding="md"
          >
            {completenessRows.length === 0 ? (
              <p className="text-sm text-secondary-text">暂无逐项记录，不代表数据齐全；下一次分析跑完后这里会出现清单。</p>
            ) : (
              <ul className="divide-y divide-border/40 text-sm">
                {completenessRows.map((row) => {
                  const badge = completenessBadge(row);
                  const needsFill = row.missingCount > 0 || row.estimateCount > 0;
                  return (
                    <li key={row.item} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
                      <span className="min-w-28 font-medium text-foreground">{row.label}</span>
                      <Badge variant={badge.variant} className="shrink-0 whitespace-nowrap">{badge.text}</Badge>
                      <span className="text-secondary-text">
                        {row.okCount > 0 ? `DSA 实测 ${row.okCount} 只` : ''}
                        {row.feedCount > 0 ? `${row.okCount > 0 ? ' · ' : ''}Muse 补齐 ${row.feedCount} 只` : ''}
                        {row.estimateCount > 0 ? `${row.okCount + row.feedCount > 0 ? ' · ' : ''}估算 ${row.estimateCount} 只` : ''}
                        {row.sources.length > 0 ? `（来源：${row.sources.join('、')}）` : ''}
                      </span>
                      {needsFill ? (
                        <span className="w-full text-xs leading-5 text-warning">
                          怎么修：{row.fixHint}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card
            title={`数据源清单：${summary.healthy} 项正常、${summary.attention} 项缺失/过期/未检测`}
            subtitle={`检查时间 ${formatDateTime(overview.asOf)}（这是本次检查的时刻，不是数据拿到的时间）；每一项都写了最近拿到时间、缺了谁补。`}
            variant="bordered"
            padding="md"
          >
            {overview.datasets.length === 0 ? (
              <EmptyState title="还没有数据源的记录" description="等下一次分析跑完，这里会逐项列出来。" />
            ) : (<>
              <p className="table-scroll-hint">表格可左右滑动查看 →</p>
              <div className="table-scroll">
                <table className="w-full min-w-[820px] text-left text-sm">
                  <thead className="border-b border-border/60 text-xs uppercase text-muted-text">
                    <tr>
                      <th className="px-3 py-2 font-medium">数据</th>
                      <th className="whitespace-nowrap px-3 py-2 font-medium">状态</th>
                      <th className="px-3 py-2 font-medium">来自哪个来源</th>
                      <th className="px-3 py-2 font-medium">最近一次拿到</th>
                      <th className="px-3 py-2 font-medium">缺了谁补 / 何时补</th>
                      <th className="px-3 py-2 font-medium">对分析的影响</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {overview.datasets.map((dataset) => (
                      <tr key={dataset.dataset}>
                        <td className="px-3 py-3 text-foreground">{datasetLabel(dataset.dataset)}<div className="font-mono text-xs text-muted-text">{dataset.dataset}</div></td>
                        <td className="px-3 py-3"><Badge variant={statusVariant(dataset.status)} className="shrink-0 whitespace-nowrap">{statusLabel(dataset.status)}</Badge></td>
                        <td className="px-3 py-3 text-secondary-text">{formatDatasetSources(dataset)}</td>
                        <td className="px-3 py-3 text-secondary-text">
                          {dataset.lastSuccess
                            ? formatDateTime(dataset.lastSuccess)
                            : '后端未记录拿到时间（不能当作刚拿到）'}
                        </td>
                        <td className="px-3 py-3 text-secondary-text">{datasetOwner(dataset.dataset, dataset.status)}</td>
                        <td className="px-3 py-3 text-secondary-text">{datasetImpact(dataset.dataset, dataset.status)}{dataset.warnings.length > 0 ? `（${dedupedWarningText(dataset.warnings)}）` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </Card>

          <Card title="数据来源" subtitle="数据来自哪些地方、各自能不能用（平时不用看）" variant="bordered" padding="md">
            <details>
              <summary className="cursor-pointer text-sm font-medium text-secondary-text hover:text-foreground">
                展开详情：每个数据来源的技术状态
              </summary>
            <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {overview.providers.map((provider) => (
                <div key={provider.name} className="rounded-xl border border-border/70 bg-surface/60 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-foreground">{provider.label || provider.name}</div>
                      <div className="mt-1 font-mono text-xs text-muted-text">{provider.name}</div>
                    </div>
                    <Badge variant={statusVariant(provider.status)} className="shrink-0 whitespace-nowrap">{statusLabel(provider.status)}</Badge>
                  </div>
                  <div className="mt-3 text-xs leading-5 text-secondary-text">
                    <div>覆盖市场：{[...new Set(provider.markets.map(marketLabel))].join('、') || '--'}</div>
                    <div>提供数据：{formatDatasetMarkets(provider.datasetMarkets) || '--'}</div>
                  </div>
                  {provider.warnings.length > 0 ? <div className="mt-2 text-xs text-warning">{dedupedWarningText(provider.warnings)}</div> : null}
                </div>
              ))}
            </div>
            </details>
          </Card>

          <Card title="数据来源的先后顺序" subtitle="同一个数据有多个来源时，先用哪个、后备是哪个" variant="bordered" padding="md">
            {overview.priorities.length === 0 ? (
              <EmptyState icon={<TriangleAlert className="h-6 w-6" />} title="还没有配置来源顺序" description="不影响使用，系统会用默认顺序取数据。" />
            ) : (
              <details>
                <summary className="cursor-pointer text-sm font-medium text-secondary-text hover:text-foreground">
                  展开详情：来源先后顺序（平时不用看）
                </summary>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {overview.priorities.map((priority) => (
                  <div key={priority.scenario} className="rounded-xl border border-border/70 bg-surface/60 p-3">
                    <div className="font-mono text-sm font-semibold text-foreground">{priority.scenario}</div>
                    <div className="mt-2 text-sm text-secondary-text">{priority.providers.join(' → ') || '--'}</div>
                    <div className="mt-1 text-xs text-muted-text">{priority.source === 'runtime' ? '运行时自动决定' : priority.source}</div>
                  </div>
                ))}
              </div>
              </details>
            )}
          </Card>
        </>
      ) : null}
    </AppPage>
  );
};

export default DataCenterPage;
