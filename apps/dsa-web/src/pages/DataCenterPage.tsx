import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Database, RefreshCw, Settings2, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { dataCapabilityApi } from '../api/dataCapability';
import { AppPage, Badge, Button, Card, EmptyState, InlineAlert, Loading, PageHeader } from '../components/common';
import { useUiLanguage } from '../contexts/UiLanguageContext';
import type { DataCapabilityOverview, DatasetQualityStatus, ProviderCapabilityStatus } from '../types/dataCapability';
import { formatDateTime } from '../utils/format';

type Status = DatasetQualityStatus | ProviderCapabilityStatus;

// fork3.1：英文状态/代码全部译成大白话，原始代码只留在「展开详情」里供排查。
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

const DATASET_LABELS: Record<string, string> = {
  'quote.snapshot': '行情快照',
  'quote.realtime': '实时行情',
  'daily.quality': '日线数据质量',
  'financial.snapshot': '财务数据',
  'screening.snapshot': '选股数据',
};

function datasetLabel(dataset: string): string {
  if (DATASET_LABELS[dataset]) return DATASET_LABELS[dataset];
  if (dataset.includes('quote')) return '行情数据';
  if (dataset.includes('financial')) return '财务数据';
  if (dataset.includes('news')) return '新闻数据';
  if (dataset.includes('screening')) return '选股数据';
  if (dataset.includes('daily') || dataset.includes('kline')) return '日线行情';
  return '其他数据';
}

/** 这一项不正常时，对每天分析有什么影响（一句话大白话）。 */
function datasetImpact(dataset: string, status: string): string {
  if (status === 'ok') return '正常，不影响分析。';
  const staleNote = status === 'stale' ? '数据是旧的，' : status === 'unknown' ? '还没检测过能不能用，' : '';
  if (dataset.includes('quote')) return `${staleNote}股价涨跌可能不准或延迟，判断买卖点时要打个折扣。`;
  if (dataset.includes('financial')) return `${staleNote}市盈率等财务指标可能缺失，估值判断会不完整。`;
  if (dataset.includes('news')) return `${staleNote}新闻面可能看不到，消息面判断会缺一块。`;
  if (dataset.includes('screening')) return `${staleNote}选股候选可能不全，方法库的今日候选可能漏股。`;
  if (dataset.includes('daily') || dataset.includes('kline')) return `${staleNote}均线等技术指标可能算不准。`;
  return `${staleNote}这一项数据不完整，相关分析结论要谨慎看。`;
}

const WARNING_LABELS: Record<string, string> = {
  runtime_probe_unknown: '还没有实际检测过这个数据来源能不能用',
  runtime_probe_not_performed: '还没有实际检测过这个数据来源能不能用',
  screening_health_unknown: '选股数据的健康状态还没检测',
};

function warningLabel(warning: string): string {
  return WARNING_LABELS[warning] ?? '有一项系统提醒，原始代码见下方展开详情';
}

const MARKET_LABELS: Record<string, string> = {
  cn: 'A股', CN: 'A股', hk: '港股', HK: '港股', us: '美股', US: '美股',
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
  return Object.entries(datasetMarkets)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([dataset, markets]) => `${datasetLabel(dataset)} [${markets.map(marketLabel).join('、') || '--'}]`)
    .join(' · ');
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
    if (sources.length) return sources.join('；');
  }
  return dataset.source || '--';
}

function SummaryTile({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="rounded-xl border border-border/75 bg-card/85 px-4 py-3">
      <div className="text-xs text-secondary-text">{label}</div>
      <div className="mt-2 text-2xl font-semibold text-foreground">{value}</div>
      <div className="mt-1 text-xs text-muted-text">{note}</div>
    </div>
  );
}

const DataCenterPage: React.FC = () => {
  const { t } = useUiLanguage();
  const [overview, setOverview] = useState<DataCapabilityOverview | null>(null);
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
    const providers = overview?.providers ?? [];
    const datasets = overview?.datasets ?? [];
    return {
      configured: providers.filter((item) => item.configured).length,
      healthy: datasets.filter((item) => item.status === 'ok').length,
      attention: datasets.filter((item) => item.status !== 'ok').length,
      attentionItems: datasets.filter((item) => item.status !== 'ok'),
    };
  }, [overview]);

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
            <InlineAlert variant="warning" title={t('dataCenter.partialTitle')} message={overview.warnings.map(warningLabel).join('；')} />
          ) : null}

          <Card
            title={`数据健康：${summary.healthy} 项正常、${summary.attention} 项缺失/过期/未检测`}
            subtitle={summary.attention === 0
              ? '数据都齐全，今天的分析可以正常看。'
              : '下面每一项都写了对分析有什么影响；不影响大局的可以先不管。'}
            variant="bordered"
            padding="md"
          >
            {summary.attentionItems.length === 0 ? (
              <p className="text-sm text-secondary-text">没事，全部数据正常。</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {summary.attentionItems.map((item) => (
                  <li key={item.dataset} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="font-medium text-foreground">{datasetLabel(item.dataset)}</span>
                    <Badge variant={statusVariant(item.status)}>{statusLabel(item.status)}</Badge>
                    <span className="text-secondary-text">{datasetImpact(item.dataset, item.status)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <div className="grid gap-3 md:grid-cols-3">
            <SummaryTile label="已接通的数据来源" value={summary.configured} note={`一共 ${overview.providers.length} 个数据来源`} />
            <SummaryTile label="正常的数据" value={summary.healthy} note={`一共 ${overview.datasets.length} 项数据`} />
            <SummaryTile label="需要留意的" value={summary.attention} note="包含未检测、部分可用、已过期或不可用" />
          </div>

          <Card title="数据来源" subtitle={`数据来自哪些地方、各自能不能用 · 更新于 ${formatDateTime(overview.asOf)}`} variant="bordered" padding="md">
            <details>
              <summary className="cursor-pointer text-sm font-medium text-secondary-text hover:text-foreground">
                展开详情：每个数据来源的技术状态（平时不用看）
              </summary>
            <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {overview.providers.map((provider) => (
                <div key={provider.name} className="rounded-xl border border-border/70 bg-surface/60 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-foreground">{provider.label || provider.name}</div>
                      <div className="mt-1 font-mono text-xs text-muted-text">{provider.name}</div>
                    </div>
                    <Badge variant={statusVariant(provider.status)}>{statusLabel(provider.status)}</Badge>
                  </div>
                  <div className="mt-3 text-xs leading-5 text-secondary-text">
                    <div>覆盖市场：{provider.markets.map(marketLabel).join('、') || '--'}</div>
                    <div>提供数据：{formatDatasetMarkets(provider.datasetMarkets) || '--'}</div>
                  </div>
                  {provider.warnings.length > 0 ? <div className="mt-2 text-xs text-warning">{provider.warnings.map(warningLabel).join('；')}</div> : null}
                </div>
              ))}
            </div>
            </details>
          </Card>

          <Card title="每一项数据的新鲜程度" subtitle="哪项数据是新的、哪项过期或还没检测" variant="bordered" padding="md">
            {overview.datasets.length === 0 ? (
              <EmptyState title="还没有数据新鲜程度的记录" description="等下一次分析跑完，这里会逐项列出来。" />
            ) : (<>
              <p className="table-scroll-hint">表格可左右滑动查看 →</p>
              <div className="table-scroll">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="border-b border-border/60 text-xs uppercase text-muted-text">
                    <tr>
                      <th className="px-3 py-2 font-medium">数据</th>
                      <th className="px-3 py-2 font-medium">状态</th>
                      <th className="px-3 py-2 font-medium">来自哪个来源</th>
                      <th className="px-3 py-2 font-medium">最近一次拿到</th>
                      <th className="px-3 py-2 font-medium">对分析的影响</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {overview.datasets.map((dataset) => (
                      <tr key={dataset.dataset}>
                        <td className="px-3 py-3 text-foreground">{datasetLabel(dataset.dataset)}<div className="font-mono text-xs text-muted-text">{dataset.dataset}</div></td>
                        <td className="px-3 py-3"><Badge variant={statusVariant(dataset.status)}>{statusLabel(dataset.status)}</Badge></td>
                        <td className="px-3 py-3 text-secondary-text">{formatDatasetSources(dataset)}</td>
                        <td className="px-3 py-3 text-secondary-text">{dataset.lastSuccess ? formatDateTime(dataset.lastSuccess) : '--'}</td>
                        <td className="px-3 py-3 text-secondary-text">{datasetImpact(dataset.dataset, dataset.status)}{dataset.warnings.length > 0 ? `（${dataset.warnings.map(warningLabel).join('；')}）` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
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
