import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UiLanguageProvider, useUiLanguage } from '../../contexts/UiLanguageContext';
import DataCenterPage from '../DataCenterPage';

const { getOverview } = vi.hoisted(() => ({ getOverview: vi.fn() }));

vi.mock('../../api/dataCapability', () => ({
  dataCapabilityApi: { getOverview: () => getOverview() },
}));

const { getFork3Overview } = vi.hoisted(() => ({ getFork3Overview: vi.fn() }));

vi.mock('../../api/fork3', () => ({
  fork3Api: { getOverview: () => getFork3Overview() },
}));

const overview = {
  asOf: '2026-08-29T09:30:00+08:00',
  providers: [
    {
      name: 'akshare',
      label: 'AkShare',
      enabled: true,
      configured: true,
      status: 'partial',
      priority: 0,
      markets: ['CN'],
      datasets: ['quote.snapshot', 'financial.snapshot'],
      datasetMarkets: {
        'quote.snapshot': ['CN'],
        'financial.snapshot': ['CN'],
      },
      warnings: ['runtime_probe_unknown'],
      lastError: null,
      cooldown: false,
    },
  ],
  datasets: [
    {
      dataset: 'screening.snapshot',
      status: 'unknown',
      source: 'em_datacenter',
      stale: null,
      lastSuccess: null,
      lastError: null,
      fallbackFrom: [],
      coverage: null,
      warnings: ['screening_health_unknown'],
    },
    {
      dataset: 'quote.snapshot',
      status: 'ok',
      source: 'akshare',
      stale: false,
      lastSuccess: '2026-08-29T09:29:00+08:00',
      lastError: null,
      fallbackFrom: [],
      coverage: null,
      warnings: [],
    },
    {
      dataset: 'quote.realtime',
      status: 'ok',
      source: null,
      stale: null,
      lastSuccess: null,
      lastError: null,
      fallbackFrom: [],
      coverage: {
        markets: {
          cn: { status: 'ok', source: 'tencent', fallback_from: [], warnings: [] },
          us: { status: 'ok', source: 'yfinance', fallback_from: [], warnings: [] },
        },
      },
      warnings: [],
    },
    {
      dataset: 'daily.quality',
      status: 'partial',
      source: 'efinance',
      stale: null,
      lastSuccess: null,
      lastError: null,
      fallbackFrom: [],
      coverage: {
        markets: {
          cn: { status: 'ok', source: 'efinance', fallback_from: [], warnings: [] },
          hk: { status: 'unavailable', source: null, fallback_from: [], warnings: [] },
          us: { status: 'unavailable', source: null, fallback_from: [], warnings: [] },
        },
      },
      warnings: [],
    },
  ],
  priorities: [
    { scenario: 'cn.quote', providers: ['tencent', 'akshare'], source: 'runtime', warnings: [] },
  ],
  warnings: ['screening_health_unknown'],
};

function LanguageSwitch() {
  const { language, setLanguage } = useUiLanguage();
  return <button onClick={() => setLanguage(language === 'zh' ? 'en' : 'zh')}>switch language</button>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  getOverview.mockResolvedValue(overview);
  getFork3Overview.mockResolvedValue({
    date: '2026-08-29',
    completeness: {
      date: '2026-08-29',
      codes: ['000831'],
      items: [
        { code: '000831', item: 'quote', status: 'measured', source: 'fetcher', detail: '' },
        { code: '000831', item: 'commodity', status: 'missing', source: '', detail: '' },
        { code: '000831', item: 'peers', status: 'feed', source: '外部补齐', detail: '' },
      ],
    },
  });
});

describe('DataCenterPage', () => {
  it('renders the canonical overview without requesting or exposing configuration values', async () => {
    render(<MemoryRouter><DataCenterPage /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: '数据健康' })).toBeInTheDocument();
    expect(getOverview).toHaveBeenCalledTimes(1);
    expect(screen.getByText('AkShare')).toBeInTheDocument();
    expect(screen.getByText('screening.snapshot')).toBeInTheDocument();
    expect(screen.getByText('A股：tencent；美股：yfinance')).toBeInTheDocument();
    expect(screen.getByText('A股：efinance')).toBeInTheDocument();
    expect(screen.getAllByText('选股数据的健康状态还没检测', { exact: false }).length).toBeGreaterThan(0);
    expect(screen.queryByText('screening_health_unknown', { exact: false })).not.toBeInTheDocument();
    expect(screen.getByText('tencent → akshare')).toBeInTheDocument();
    expect(screen.queryByText(/API[_ ]?KEY/i)).not.toBeInTheDocument();
  });

  it('shows the completeness checklist in the same terms as the top bar, with who fills gaps', async () => {
    render(<MemoryRouter><DataCenterPage /></MemoryRouter>);

    expect(await screen.findByText(/顶栏显示「数据有缺失」：共缺 1 项/)).toBeInTheDocument();
    expect(screen.getByText('商品价格（钨/稀土）')).toBeInTheDocument();
    expect(screen.getByText(/Muse 每日补（钨精矿\/APT\/镨钕）/)).toBeInTheDocument();
    expect(screen.getByText('Muse 已补齐')).toBeInTheDocument();
    // 后端没记录拿到时间时明说，不拿检查时间冒充
    expect(screen.getAllByText(/后端未记录拿到时间/).length).toBeGreaterThan(0);
    expect(screen.getByText(/这是本次检查的时刻，不是数据拿到的时间/)).toBeInTheDocument();
  });

  it('keeps cold-start quality unknown instead of presenting it as healthy', async () => {
    render(<MemoryRouter><DataCenterPage /></MemoryRouter>);

    const row = (await screen.findByText('screening.snapshot')).closest('tr');
    expect(row).toHaveTextContent('未检测');
    expect(row).not.toHaveTextContent('ok');
  });

  it('shows empty and error states and can retry the endpoint', async () => {
    getOverview.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
      asOf: '2026-08-29T09:30:00+08:00',
      providers: [],
      datasets: [],
      priorities: [],
      warnings: [],
    });

    render(<MemoryRouter><DataCenterPage /></MemoryRouter>);

    expect(await screen.findByText('数据概览加载失败')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('暂无能力数据')).toBeInTheDocument();
    await waitFor(() => expect(getOverview).toHaveBeenCalledTimes(2));
  });

  it('ignores an older request that finishes after a language-triggered reload', async () => {
    const first = deferred<typeof overview>();
    const second = deferred<typeof overview>();
    getOverview.mockReset().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    render(
      <UiLanguageProvider>
        <LanguageSwitch />
        <MemoryRouter><DataCenterPage /></MemoryRouter>
      </UiLanguageProvider>,
    );

    await waitFor(() => expect(getOverview).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'switch language' }));
    await waitFor(() => expect(getOverview).toHaveBeenCalledTimes(2));

    second.resolve(overview);
    expect(await screen.findByText('AkShare')).toBeInTheDocument();
    first.reject(new Error('stale failure'));

    await waitFor(() => expect(screen.queryByText('Failed to load data overview')).not.toBeInTheDocument());
    expect(screen.getByText('AkShare')).toBeInTheDocument();
  });
});
