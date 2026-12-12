import type React from 'react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { historyApi } from '../../api/history';
import type { HistoryItem } from '../../types/analysis';
import { cn } from '../../utils/cn';

/**
 * fork34 最新报告入口：总览/持仓页直接列最近的分析报告，
 * 点开进报告页看原样详情；不再靠邮件或问股历史找报告。
 */
export const LatestReports: React.FC<{ codes?: string[]; limit?: number }> = ({ codes, limit = 3 }) => {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const codesKey = (codes ?? []).join(',');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const wanted = codesKey ? codesKey.split(',').filter(Boolean) : [];
        let rows: HistoryItem[] = [];
        if (wanted.length > 0) {
          const perCode = await Promise.all(
            wanted.slice(0, 8).map(async (code) => {
              try {
                const res = await historyApi.getList({ stockCode: code, limit: 1 });
                return res.items[0] ?? null;
              } catch {
                return null;
              }
            }),
          );
          rows = perCode.filter((item): item is HistoryItem => item !== null);
          rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        } else {
          const res = await historyApi.getList({ limit });
          rows = res.items;
        }
        if (!cancelled) {
          setItems(rows.slice(0, limit));
          setLoaded(true);
        }
      } catch {
        if (!cancelled) setLoaded(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [codesKey, limit]);

  if (!loaded) return null;

  return (
    <div className="w-full rounded-2xl border border-border/50 bg-card/50 p-4" data-testid="latest-reports">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <p className="text-base font-semibold text-foreground">最新报告</p>
        <Link to="/reports" className="ml-auto inline-flex min-h-9 items-center text-sm text-cyan hover:underline">
          全部报告
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="mt-1 text-sm text-secondary-text">还没有分析报告。点「分析」跑完后，报告会出现在这里。</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border/40 bg-base/40 px-3 py-2">
              <span className="font-medium text-foreground">{item.stockName || item.stockCode}</span>
              <span className="text-xs text-secondary-text">{item.stockCode}</span>
              <span className="text-sm text-secondary-text">
                {item.reportType === 'market_review' ? '大盘复盘' : (item.operationAdvice || item.trendPrediction || '已生成报告')}
                {typeof item.sentimentScore === 'number' ? ` · 评分 ${item.sentimentScore}` : ''}
              </span>
              <span className="num text-xs text-secondary-text">{String(item.createdAt).slice(0, 16).replace('T', ' ')}</span>
              <Link
                to={`/reports?id=${item.id}`}
                className={cn('ml-auto inline-flex min-h-9 items-center rounded-lg bg-cyan px-3 text-sm font-medium text-white hover:opacity-90')}
              >
                看报告
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
