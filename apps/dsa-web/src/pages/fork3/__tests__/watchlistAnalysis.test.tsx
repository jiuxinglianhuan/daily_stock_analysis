import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UiLanguageProvider } from '../../../contexts/UiLanguageContext';
import WatchlistAnalysisPage from '../WatchlistAnalysisPage';

const fork3 = vi.hoisted(() => ({ getOverview: vi.fn(), getAnalysisProgress: vi.fn(), saveWatchlistCodes: vi.fn() }));
const analysis = vi.hoisted(() => ({ analyzeAsync: vi.fn() }));
const history = vi.hoisted(() => ({ getList: vi.fn() }));
const stocks = vi.hoisted(() => ({ getQuote: vi.fn() }));

vi.mock('../../../api/fork3', () => ({ fork3Api: fork3 }));
vi.mock('../../../api/analysis', () => ({
  analysisApi: analysis,
  DuplicateTaskError: class DuplicateTaskError extends Error {},
}));
vi.mock('../../../api/history', () => ({ historyApi: history }));
vi.mock('../../../api/stocks', () => ({ stocksApi: stocks }));
vi.mock('../../../components/fork31/StockSearchField', () => ({
  StockSearchField: () => <div data-testid="stock-search" />,
}));

const row = (code: string, name: string) => ({
  code, name, close: 36.07, change_pct: -2.88, price_date: '2026-12-11',
  buy_label: null, buy_price_low: null, buy_price_high: null,
  buy_distance: null, buy_distance_pct: null, buy_inside: false,
});

describe('fork34 watchlist analysis page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fork3.getOverview.mockResolvedValue({
      watchlist: [row('000657', '中钨高新'), row('000831', '中国稀土')],
      holdings: [{ code: '000657' }],
    });
    fork3.getAnalysisProgress.mockResolvedValue({
      running: false, stage: 'queued', stage_label: '排队', progress: 0,
      current_code: null, current_name: null, message: null, total: 0,
      completed_count: 0, failed_count: 0, active_count: 0,
      finished_at: null, latest_report: null, error: null, stages: [], tasks: [],
    });
    stocks.getQuote.mockResolvedValue({ stockCode: '000657', stockName: '中钨高新', currentPrice: 36.5, changePercent: -1.2 });
    history.getList.mockImplementation(async (params: { stockCode?: string }) => ({
      total: 1, page: 1, limit: 1,
      items: params.stockCode === '000657'
        ? [{ id: 57, queryId: 'q57', stockCode: '000657', stockName: '中钨高新', operationAdvice: '观望', sentimentScore: 45, createdAt: '2026-12-12 18:05:00' }]
        : [],
    }));
    analysis.analyzeAsync.mockResolvedValue({ taskId: 't1', status: 'pending' });
  });

  it('lists watchlist with price, verdict, analyze buttons and report links', async () => {
    render(
      <UiLanguageProvider>
        <MemoryRouter><WatchlistAnalysisPage /></MemoryRouter>
      </UiLanguageProvider>,
    );

    expect(await screen.findByText('中钨高新')).toBeInTheDocument();
    expect(screen.getByText('中国稀土')).toBeInTheDocument();
    expect(screen.getByText('持仓')).toBeInTheDocument();
    expect(screen.getByText(/观望 · 评分 45/)).toBeInTheDocument();
    expect(screen.getByText('还没分析过')).toBeInTheDocument();
    const reportLink = screen.getAllByRole('link', { name: '看报告' })[0];
    expect(reportLink).toHaveAttribute('href', '/reports?id=57');

    fireEvent.click(screen.getAllByRole('button', { name: '分析' })[0]);
    await waitFor(() => expect(analysis.analyzeAsync).toHaveBeenCalledWith({ stockCode: '000657', stockName: '中钨高新' }));
    expect(await screen.findByText(/已提交 中钨高新 分析/)).toBeInTheDocument();
  });

  it('analyze all submits every watchlist code in one batch', async () => {
    analysis.analyzeAsync.mockResolvedValue({ accepted: [{ taskId: 'a' }, { taskId: 'b' }], duplicates: [] });
    render(
      <UiLanguageProvider>
        <MemoryRouter><WatchlistAnalysisPage /></MemoryRouter>
      </UiLanguageProvider>,
    );

    await screen.findByText('中钨高新');
    fireEvent.click(screen.getByRole('button', { name: '全部分析' }));
    await waitFor(() => expect(analysis.analyzeAsync).toHaveBeenCalledWith({ stockCodes: ['000657', '000831'] }));
    expect(await screen.findByText(/已提交 2 只分析/)).toBeInTheDocument();
  });
});
