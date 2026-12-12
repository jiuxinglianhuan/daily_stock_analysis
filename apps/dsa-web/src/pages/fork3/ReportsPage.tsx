import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { historyApi } from '../../api/history';
import type { AnalysisReport, HistoryItem } from '../../types/analysis';
import { AppPage, Badge, Button, EmptyState, InlineAlert, Loading, PageHeader } from '../../components/common';
import { ReportSummary } from '../../components/report/ReportSummary';
import { cn } from '../../utils/cn';
import { errorMessage } from './format';

/**
 * fork34 报告页：分析报告的专门入口（此前报告只能在问股历史/AI 对照里找）。
 * 左侧按日期列报告（股票/结论/评分），点开右侧显示原 DSA 报告详情原样。
 */
const PAGE_SIZE = 30;

function dateKey(createdAt: string): string {
  return String(createdAt).slice(0, 10);
}

function timeText(createdAt: string): string {
  return String(createdAt).slice(11, 16);
}

function verdictText(item: HistoryItem): string {
  if (item.reportType === 'market_review') return '大盘复盘';
  return item.actionLabel || item.operationAdvice || item.trendPrediction || '已生成报告';
}

const ReportsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = Number(searchParams.get('id') || 0) || null;
  const codeFilter = (searchParams.get('code') || '').trim();

  const [items, setItems] = useState<HistoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AnalysisReport | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const loadList = useCallback(async (targetPage: number, append: boolean) => {
    if (append) setLoadingMore(true); else setLoading(true);
    setError(null);
    try {
      const res = await historyApi.getList({
        stockCode: codeFilter || undefined,
        page: targetPage,
        limit: PAGE_SIZE,
      });
      setTotal(res.total);
      setPage(targetPage);
      setItems((prev) => {
        if (!append) return res.items;
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...res.items.filter((i) => !seen.has(i.id))];
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [codeFilter]);

  useEffect(() => {
    void loadList(1, false);
  }, [loadList]);

  const loadDetail = useCallback(async (id: number) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const report = await historyApi.getDetail(id);
      setDetail(report);
    } catch (err) {
      setDetail(null);
      setDetailError(errorMessage(err));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
      // 窄屏时详情在列表下方，选中后滚到详情，免得用户自己找
      if (window.innerWidth < 1024) {
        window.setTimeout(() => {
          document.querySelector('[data-report-detail]')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        }, 300);
      }
    }
    else setDetail(null);
  }, [selectedId, loadDetail]);

  const grouped = useMemo(() => {
    const groups = new Map<string, HistoryItem[]>();
    for (const item of items) {
      const key = dateKey(item.createdAt);
      const list = groups.get(key) ?? [];
      list.push(item);
      groups.set(key, list);
    }
    return [...groups.entries()];
  }, [items]);

  const select = (id: number) => {
    const next = new URLSearchParams(searchParams);
    next.set('id', String(id));
    setSearchParams(next);
  };

  return (
    <AppPage>
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader
          title="分析报告"
          description="每次分析的报告都在这里：左边按日期选一份，右边看报告原文。持仓和自选股的最新报告在总览、持仓页也有入口。"
          actions={(
            <div className="flex flex-wrap items-center gap-2">
              {codeFilter ? (
                <>
                  <Badge variant="info">只看 {codeFilter}</Badge>
                  <Button variant="secondary" onClick={() => setSearchParams({})}>看全部</Button>
                </>
              ) : null}
              <Button onClick={() => void loadList(1, false)} disabled={loading}>{loading ? '刷新中…' : '刷新'}</Button>
            </div>
          )}
        />

        {error ? <InlineAlert variant="warning" title="报告列表没加载出来" message={error} /> : null}

        <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
          <div className="min-w-0 rounded-2xl border border-border/50 bg-card/50 p-3">
            {loading && items.length === 0 ? <Loading label="正在加载报告列表…" /> : null}
            {!loading && items.length === 0 ? (
              <EmptyState
                title="还没有报告"
                description="跑一次分析（持仓页点「分析」，或等每天 18:00 自动分析）后，报告会出现在这里。"
                action={<Link to="/portfolio" className="inline-flex min-h-10 items-center rounded-lg bg-cyan px-3 text-sm font-medium text-white hover:opacity-90">去持仓页分析</Link>}
              />
            ) : null}
            <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto pr-1">
              {grouped.map(([day, dayItems]) => (
                <div key={day}>
                  <p className="px-1 text-xs font-medium text-secondary-text">{day}</p>
                  <ul className="mt-1 flex flex-col gap-1.5">
                    {dayItems.map((item) => {
                      const active = item.id === selectedId;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => select(item.id)}
                            aria-current={active ? 'true' : undefined}
                            className={cn(
                              'w-full rounded-xl border px-3 py-2 text-left transition-colors',
                              active
                                ? 'border-cyan/60 bg-cyan/10'
                                : 'border-border/40 bg-base/40 hover:border-cyan/40',
                            )}
                          >
                            <span className="flex flex-wrap items-baseline gap-x-2">
                              <span className="font-medium text-foreground">{item.stockName || item.stockCode}</span>
                              <span className="text-xs text-secondary-text">{item.stockCode}</span>
                              <span className="num ml-auto text-xs text-secondary-text">{timeText(item.createdAt)}</span>
                            </span>
                            <span className="mt-0.5 block truncate text-sm text-secondary-text">
                              {verdictText(item)}
                              {typeof item.sentimentScore === 'number' ? ` · 评分 ${item.sentimentScore}` : ''}
                              {typeof item.changePct === 'number' ? ` · 当日 ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(2)}%` : ''}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
            {items.length < total ? (
              <Button variant="secondary" className="mt-3 w-full" onClick={() => void loadList(page + 1, true)} disabled={loadingMore}>
                {loadingMore ? '加载中…' : `加载更多（已显示 ${items.length}/${total}）`}
              </Button>
            ) : null}
          </div>

          <div className="min-w-0" data-report-detail>
            {!selectedId ? (
              <EmptyState
                title="选一份报告看详情"
                description="点左边任意一份报告，这里显示报告原文（结论、入场/止损/目标、理由、新闻都在里面）。"
              />
            ) : detailLoading ? (
              <Loading label="正在打开报告…" />
            ) : detailError ? (
              <EmptyState
                title="这份报告没打开"
                description={detailError}
                action={<Button onClick={() => void loadDetail(selectedId)}>重试</Button>}
              />
            ) : detail ? (
              <ReportSummary data={detail} isHistory />
            ) : null}
          </div>
        </div>
      </div>
    </AppPage>
  );
};

export default ReportsPage;
