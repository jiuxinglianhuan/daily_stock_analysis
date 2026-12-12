import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { fork3Api, type Fork3WatchlistRow } from '../../api/fork3';
import { analysisApi, DuplicateTaskError } from '../../api/analysis';
import { historyApi } from '../../api/history';
import { stocksApi } from '../../api/stocks';
import type { HistoryItem } from '../../types/analysis';
import { AppPage, Badge, Button, EmptyState, InlineAlert, Loading, PageHeader } from '../../components/common';
import { AnalysisProgress } from '../../components/fork31/AnalysisProgress';
import { LatestReports } from '../../components/fork31/LatestReports';
import { StockSearchField } from '../../components/fork31/StockSearchField';
import { cn } from '../../utils/cn';
import { errorMessage, fmtNum, fmtPct, toneClass } from './format';

/**
 * fork34 自选股分析页：恢复原 DSA 首页的自选股分析区。
 * 自选股列表（中文名/代码/现价/涨跌）→ 每只「分析」或「全部分析」
 * → 顶部进度条看阶段 → 报告列表点开原样详情。
 */
type RowState = {
  row: Fork3WatchlistRow;
  price: number | null;
  changePct: number | null;
  held: boolean;
  latestReport: HistoryItem | null;
  enriched: boolean;
};

function todayKey(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
}

const WatchlistAnalysisPage: React.FC = () => {
  const [rows, setRows] = useState<RowState[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState<Record<string, boolean>>({});
  const [analyzingAll, setAnalyzingAll] = useState(false);
  const [addValue, setAddValue] = useState('');
  const [addName, setAddName] = useState<string | null>(null);
  const [reportsKey, setReportsKey] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const overview = await fork3Api.getOverview();
      const watchlist = Array.isArray(overview.watchlist) ? overview.watchlist : [];
      const heldCodes = new Set((overview.holdings ?? []).map((h) => h.code));
      // 先用总览数据把列表亮出来（现价/涨跌先用最近收盘），
      // 实时行情与最新报告再逐只补齐，不让用户对着空白等。
      if (mountedRef.current) {
        setRows(watchlist.map((row) => ({
          row, price: row.close, changePct: row.change_pct,
          held: heldCodes.has(row.code), latestReport: null, enriched: false,
        })));
        setLoading(false);
      }
      const states = await Promise.all(watchlist.map(async (row): Promise<RowState> => {
        let price = row.close;
        let changePct = row.change_pct;
        try {
          const quote = await stocksApi.getQuote(row.code);
          if (typeof quote.currentPrice === 'number' && quote.currentPrice > 0) price = quote.currentPrice;
          if (typeof quote.changePercent === 'number') changePct = quote.changePercent;
        } catch {
          // 行情接口暂时拿不到就用最近收盘，不阻塞列表
        }
        let latestReport: HistoryItem | null = null;
        try {
          const res = await historyApi.getList({ stockCode: row.code, limit: 1 });
          latestReport = res.items[0] ?? null;
        } catch {
          latestReport = null;
        }
        return { row, price, changePct, held: heldCodes.has(row.code), latestReport, enriched: true };
      }));
      if (mountedRef.current) setRows(states);
    } catch (err) {
      if (mountedRef.current) setError(errorMessage(err));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const scrollToProgress = () => {
    window.setTimeout(() => {
      document.querySelector('[data-testid="analysis-progress"]')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }, 600);
  };

  const analyzeOne = async (code: string, name: string) => {
    setAnalyzing((prev) => ({ ...prev, [code]: true }));
    setNotice(null);
    setError(null);
    try {
      await analysisApi.analyzeAsync({ stockCode: code, stockName: name !== code ? name : undefined });
      if (mountedRef.current) setNotice(`已提交 ${name} 分析，进度看上方进度条，完成后可直接看报告。`);
      scrollToProgress();
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof DuplicateTaskError) {
        setNotice(`${name} 正在分析中，进度看上方进度条。`);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      if (mountedRef.current) setAnalyzing((prev) => ({ ...prev, [code]: false }));
    }
  };

  const analyzeAll = async () => {
    if (rows.length === 0) return;
    setAnalyzingAll(true);
    setNotice(null);
    setError(null);
    try {
      const result = await analysisApi.analyzeAsync({ stockCodes: rows.map((r) => r.row.code) });
      const accepted = 'accepted' in result ? result.accepted.length : 1;
      const duplicates = 'duplicates' in result ? result.duplicates.length : 0;
      if (mountedRef.current) {
        setNotice(`已提交 ${accepted} 只分析${duplicates ? `，${duplicates} 只正在分析中跳过` : ''}，进度看上方进度条。`);
        scrollToProgress();
      }
    } catch (err) {
      if (mountedRef.current) setError(errorMessage(err));
    } finally {
      if (mountedRef.current) setAnalyzingAll(false);
    }
  };

  const saveCodes = async (codes: string[], message: string) => {
    try {
      await fork3Api.saveWatchlistCodes(codes);
      if (!mountedRef.current) return;
      setNotice(message);
      await load();
    } catch (err) {
      if (mountedRef.current) setError(errorMessage(err));
    }
  };

  const addStock = async (code: string, name?: string) => {
    const codes = rows.map((r) => r.row.code);
    if (codes.includes(code)) {
      setNotice(`${name || code} 已经在自选股里了。`);
      return;
    }
    setAddValue('');
    setAddName(null);
    await saveCodes([...codes, code], `已把 ${name || code} 加进自选股。`);
  };

  const removeStock = async (code: string, name: string) => {
    await saveCodes(rows.map((r) => r.row.code).filter((c) => c !== code), `已把 ${name} 移出自选股。`);
  };

  const analyzedTodayCount = useMemo(
    () => rows.filter((r) => r.latestReport && String(r.latestReport.createdAt).slice(0, 10) === todayKey()).length,
    [rows],
  );

  return (
    <AppPage>
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader
          title="自选股分析"
          description="自选股都在这里：点「分析」跑单只，或「全部分析」一键跑完；进度在上方，跑完的报告在下方点开看。"
          actions={(
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-secondary-text">共 {rows.length} 只 · 今日已分析 {analyzedTodayCount} 只</span>
              <Button onClick={() => void analyzeAll()} disabled={analyzingAll || rows.length === 0}>
                {analyzingAll ? '提交中…' : '全部分析'}
              </Button>
              <Button variant="secondary" onClick={() => void load()} disabled={loading}>{loading ? '刷新中…' : '刷新'}</Button>
            </div>
          )}
        />

        <AnalysisProgress onFinished={() => { void load(); setReportsKey((k) => k + 1); }} />

        {notice ? <InlineAlert variant="success" title="分析任务" message={notice} /> : null}
        {error ? <InlineAlert variant="warning" title="出了点问题" message={error} /> : null}

        <div className="w-full rounded-2xl border border-border/50 bg-card/50 p-4">
          <p className="text-base font-semibold text-foreground">自选股列表</p>
          {loading && rows.length === 0 ? <Loading label="正在加载自选股…" /> : null}
          {!loading && rows.length === 0 ? (
            <EmptyState title="自选股是空的" description="在下方搜索添加股票（代码、中文名、拼音首字母都行），加好后这里就能点分析。" />
          ) : null}
          {rows.length > 0 ? (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-sm">
                <thead>
                  <tr className="text-left text-xs text-secondary-text">
                    <th className="border border-border/30 px-2 py-2 font-medium">股票</th>
                    <th className="border border-border/30 px-2 py-2 font-medium">现价</th>
                    <th className="border border-border/30 px-2 py-2 font-medium">涨跌</th>
                    <th className="border border-border/30 px-2 py-2 font-medium">最新结论</th>
                    <th className="border border-border/30 px-2 py-2 font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ row, price, changePct, held, latestReport, enriched }) => {
                    const name = row.name && row.name.trim() && row.name.trim() !== row.code ? row.name.trim() : row.code;
                    const analyzedToday = latestReport && String(latestReport.createdAt).slice(0, 10) === todayKey();
                    return (
                      <tr key={row.code}>
                        <td className="border border-border/30 px-2 py-2">
                          <span className="font-medium text-foreground">{name}</span>
                          <span className="ml-2 text-xs text-secondary-text">{row.code}</span>
                          {held ? <Badge variant="info" className="ml-2">持仓</Badge> : null}
                          {analyzedToday ? <Badge variant="success" className="ml-1">今日已分析</Badge> : null}
                        </td>
                        <td className="num border border-border/30 px-2 py-2 text-foreground">{price === null ? '暂无' : `${fmtNum(price, 3)} 元`}</td>
                        <td className={cn('num border border-border/30 px-2 py-2', toneClass(changePct))}>{changePct === null ? '暂无' : fmtPct(changePct)}</td>
                        <td className="border border-border/30 px-2 py-2 text-secondary-text">
                          {latestReport
                            ? `${latestReport.operationAdvice || latestReport.trendPrediction || '已生成报告'}${typeof latestReport.sentimentScore === 'number' ? ` · 评分 ${latestReport.sentimentScore}` : ''} · ${String(latestReport.createdAt).slice(0, 10)}`
                            : enriched ? '还没分析过' : '结论加载中…'}
                        </td>
                        <td className="border border-border/30 px-2 py-2">
                          <div className="flex flex-wrap gap-1.5">
                            <Button size="xsm" onClick={() => void analyzeOne(row.code, name)} disabled={analyzing[row.code]}>
                              {analyzing[row.code] ? '提交中…' : '分析'}
                            </Button>
                            {latestReport ? (
                              <Link to={`/reports?id=${latestReport.id}`} className="btn-secondary inline-flex min-h-8 items-center px-2.5 text-xs">看报告</Link>
                            ) : null}
                            <Button variant="ghost" size="xsm" onClick={() => void removeStock(row.code, name)}>移出</Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          <div className="mt-4 max-w-md">
            <StockSearchField
              label="添加自选股"
              value={addValue}
              name={addName}
              onChange={setAddValue}
              onSelect={(code, name) => { setAddName(name ?? null); void addStock(code, name); }}
            />
          </div>
        </div>

        <LatestReports key={reportsKey} limit={8} />
      </div>
    </AppPage>
  );
};

export default WatchlistAnalysisPage;
