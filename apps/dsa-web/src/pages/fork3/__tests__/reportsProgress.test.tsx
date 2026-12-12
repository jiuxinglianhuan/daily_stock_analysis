import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UiLanguageProvider } from '../../../contexts/UiLanguageContext';
import ReportsPage from '../ReportsPage';
import { AnalysisProgress } from '../../../components/fork31/AnalysisProgress';
import { LatestReports } from '../../../components/fork31/LatestReports';

const history = vi.hoisted(() => ({ getList: vi.fn(), getDetail: vi.fn() }));
const fork3 = vi.hoisted(() => ({ getAnalysisProgress: vi.fn() }));

vi.mock('../../../api/history', () => ({ historyApi: history }));
vi.mock('../../../api/fork3', () => ({ fork3Api: fork3 }));
vi.mock('../../../components/report/ReportSummary', () => ({
  ReportSummary: ({ data }: { data: { meta: { id: number; stockName?: string } } }) => (
    <div data-testid="report-detail">报告原文 #{data.meta.id} {data.meta.stockName}</div>
  ),
}));

function wrap(node: React.ReactNode, route = '/reports') {
  return render(
    <UiLanguageProvider>
      <MemoryRouter initialEntries={[route]}>{node}</MemoryRouter>
    </UiLanguageProvider>,
  );
}

const item = (id: number, code: string, name: string, createdAt: string) => ({
  id, queryId: `q${id}`, stockCode: code, stockName: name, reportType: 'detailed',
  operationAdvice: '持有', sentimentScore: 62, changePct: 1.5, createdAt,
});

describe('fork34 reports & progress', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reports page lists by date and opens original detail on click', async () => {
    history.getList.mockResolvedValue({
      total: 2, page: 1, limit: 30,
      items: [item(57, '000657', '中钨高新', '2026-12-12 18:05:00'), item(56, '000831', '中国稀土', '2026-12-11 18:04:00')],
    });
    history.getDetail.mockResolvedValue({ meta: { id: 57, stockName: '中钨高新' }, summary: {} });

    wrap(<ReportsPage />);

    expect(await screen.findByText('2026-12-12')).toBeInTheDocument();
    expect(screen.getByText('2026-12-11')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /中钨高新/ }));
    expect(await screen.findByTestId('report-detail')).toHaveTextContent('报告原文 #57 中钨高新');
    expect(history.getDetail).toHaveBeenCalledWith(57);
  });

  it('reports page deep-links ?id= straight to the detail', async () => {
    history.getList.mockResolvedValue({ total: 1, page: 1, limit: 30, items: [item(57, '000657', '中钨高新', '2026-12-12 18:05:00')] });
    history.getDetail.mockResolvedValue({ meta: { id: 57, stockName: '中钨高新' }, summary: {} });

    wrap(<ReportsPage />, '/reports?id=57');

    expect(await screen.findByTestId('report-detail')).toBeInTheDocument();
  });

  it('analysis progress shows stage bar while running and report button when done', async () => {
    const stages = [
      { key: 'queued', label: '排队' }, { key: 'data', label: '取数据' },
      { key: 'news', label: '新闻公告' }, { key: 'indicators', label: '指标' },
      { key: 'ai', label: 'AI分析' }, { key: 'report', label: '生成报告' },
      { key: 'done', label: '完成' },
    ];
    fork3.getAnalysisProgress
      .mockResolvedValueOnce({
        running: true, stage: 'news', stage_label: '新闻公告', progress: 46,
        current_code: '000657', current_name: '中钨高新', message: '中钨高新：正在检索新闻与舆情',
        total: 2, completed_count: 0, failed_count: 0, active_count: 2,
        finished_at: null, latest_report: null, error: null, stages,
        tasks: [{
          task_id: 't1', code: '000657', name: '中钨高新', status: 'processing',
          stage: 'news', stage_label: '新闻公告', progress: 46,
          message: '中钨高新：正在检索新闻与舆情', error: null, report_id: null,
          source: 'portfolio', created_at: null, started_at: null, completed_at: null,
        }],
      })
      .mockResolvedValue({
        running: false, stage: 'done', stage_label: '完成', progress: 100,
        current_code: null, current_name: null, message: null,
        total: 2, completed_count: 2, failed_count: 0, active_count: 0,
        finished_at: '2026-12-12T18:06:00', latest_report: { report_id: 57, code: '000657', name: '中钨高新' },
        error: null, stages, tasks: [],
      });

    const onFinished = vi.fn();
    wrap(<AnalysisProgress onFinished={onFinished} />, '/');

    expect(await screen.findByTestId('analysis-progress')).toBeInTheDocument();
    expect(screen.getByText(/正在分析 中钨高新/)).toBeInTheDocument();
    expect(screen.getByText(/已完成 0\/2/)).toBeInTheDocument();

    await waitFor(() => expect(onFinished).toHaveBeenCalled(), { timeout: 6000 });
    const link = await screen.findByRole('link', { name: /看报告（中钨高新）/ });
    expect(link).toHaveAttribute('href', '/reports?id=57');
  }, 15000);

  it('latest reports entry links straight to the newest report', async () => {
    history.getList.mockResolvedValue({
      total: 1, page: 1, limit: 3,
      items: [item(57, '000657', '中钨高新', '2026-12-12 18:05:00')],
    });

    wrap(<LatestReports limit={3} />, '/');

    const link = await screen.findByRole('link', { name: '看报告' });
    expect(link).toHaveAttribute('href', '/reports?id=57');
    expect(screen.getByText(/评分 62/)).toBeInTheDocument();
  });
});
