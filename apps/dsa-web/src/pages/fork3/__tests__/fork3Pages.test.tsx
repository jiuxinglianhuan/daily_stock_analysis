import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UiLanguageProvider } from '../../../contexts/UiLanguageContext';
import OverviewPage from '../OverviewPage';
import SecurityPage from '../SecurityPage';
import SimMethodsPage from '../SimMethodsPage';

const api = vi.hoisted(() => ({
  getOverview: vi.fn(),
  getSimOverview: vi.fn(),
  getSimMethods: vi.fn(),
  listApiKeys: vi.fn(),
  createApiKey: vi.fn(),
  revokeApiKey: vi.fn(),
  getTotpStatus: vi.fn(),
  setupTotp: vi.fn(),
  enableTotp: vi.fn(),
  disableTotp: vi.fn(),
  getHoldingPlans: vi.fn(),
  saveHoldingPlan: vi.fn(),
  getHomeSetting: vi.fn(),
  saveHomeSetting: vi.fn(),
}));

vi.mock('../../../api/fork3', () => ({ fork3Api: api }));

function wrap(node: React.ReactNode) {
  return render(
    <UiLanguageProvider>
      <MemoryRouter>{node}</MemoryRouter>
    </UiLanguageProvider>,
  );
}

const overviewFixture = {
  date: '2026-12-11',
  reports_summary: [{ code: '000001', name: '示例股', verdict: '观望', score: 60, close: 10, change_pct: 1.2 }],
  holdings: [{
    code: '000001', name: '示例股', shares: 100, cost_price: 9, current_price: 10,
    market_value: 1000, profit: 100, profit_pct: 11.1, core_shares: 60, active_shares: 40,
    note: '示例计划',
    triggers: [{ label: '卖区', price_low: 11, price_high: 12, distance: 1, distance_pct: 10 }],
    nearest_trigger: { label: '卖区', distance: 1, distance_pct: 10 },
  }],
  ledger: {
    summary: { total: 2, dsa_hits: 1, dsa_total: 2, claude_hits: 2, claude_total: 2, dsa_hit_rate: 0.5, claude_hit_rate: 1 },
    recent: [{
      date: '2026-12-10', code: '000001', dsa_verdict: '观望', dsa_score: 60,
      claude_view: '偏多', close: 10, next_change_pct: 1.2, hit_dsa: false, hit_claude: true,
    }],
  },
  completeness: {
    date: '2026-12-11', codes: ['000001'],
    items: [
      { code: '000001', item: '行情', status: 'measured', source: '腾讯', detail: null },
      { code: '000001', item: '筹码', status: 'missing', source: null, detail: null },
    ],
  },
  announcements: [{ code: '000001', title: '示例公告', url: 'https://example.com/a', published_at: '2026-12-11', priority: 'high', keywords: ['重组'] }],
  commodities: [{ symbol: 'apt', name: 'APT', price: 100, unit: '万元/吨', date: '2026-12-11', source: '示例源', week_change_pct: 2, stale: false }],
  peers: [{ code: '000001', peers: [{ code: '000002', name: '同行股', change_pct: 0.5 }], median_change_pct: 0.5, relative_strength: 0.7 }],
  newsnow: { sources: [{ id: 'cls-hot', name: '财联社', count: 20, error: null }] },
};

describe('fork3 pages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('overview renders reports, holdings, ledger, completeness and announcements', async () => {
    api.getOverview.mockResolvedValue(overviewFixture);
    wrap(<OverviewPage />);
    expect(await screen.findByText('今日结论 · DSA vs Muse')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '真实持仓' })).toBeInTheDocument();
    expect(screen.getByText('真钱')).toBeInTheDocument();
    expect(screen.getByText('模拟 · 不是真钱')).toBeInTheDocument();
    expect(screen.getAllByText(/最近触发点/).length).toBeGreaterThan(0);
    expect(screen.getByText('50.0%')).toBeInTheDocument();
    expect(screen.getByText('实测')).toBeInTheDocument();
    expect(screen.getByText('缺失')).toBeInTheDocument();
    expect(screen.getByText('示例公告')).toBeInTheDocument();
    expect(screen.getByText('财联社')).toBeInTheDocument();
  });

  it('overview shows error state with retry', async () => {
    api.getOverview.mockRejectedValue(new Error('boom'));
    wrap(<OverviewPage />);
    expect(await screen.findByText('总览没加载出来')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });


  it('overview refresh shows refreshing state, timestamp, and Chinese failure', async () => {
    let resolveRefresh!: (value: typeof overviewFixture) => void;
    api.getOverview
      .mockResolvedValueOnce(overviewFixture)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRefresh = resolve; }))
      .mockRejectedValueOnce(new Error('Network Error'));
    wrap(<OverviewPage />);
    expect(await screen.findByText(/已刷新 \d{2}:\d{2}:\d{2}/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    expect(await screen.findByRole('button', { name: '刷新中…' })).toBeDisabled();
    expect(screen.getByText('正在刷新…')).toBeInTheDocument();

    resolveRefresh(overviewFixture);
    expect(await screen.findByRole('button', { name: '刷新' })).toBeEnabled();
    expect(screen.getByText(/已刷新 \d{2}:\d{2}:\d{2}/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    expect(await screen.findByText('刷新失败，仍显示上次数据')).toBeInTheDocument();
    expect(screen.getByText(/没连上服务器/)).toBeInTheDocument();
  });

  it('sim page degrades on ledger error and shows gate + candidates', async () => {
    api.getSimOverview.mockResolvedValue({
      accounts: [{ id: 1, name: '方法A', equity: 110, principal: 100, profit: 10, profit_pct: 10, positions_count: 2 }],
      total: { equity: 110, principal: 100, profit: 10, profit_pct: 10 },
      error: '账本连接失败',
    });
    api.getSimMethods.mockResolvedValue({
      date: '2026-12-11',
      gate: { index_name: '沪深300', close: 4000, ma60: 3900, ma40: 3950, gate_open: true, note: null },
      candidates: [{ method: 'B4', code: '000001', name: '示例股', note: null }],
      b4b5: { fill_rate: 0.8, win_rate: 0.6, closed_trades: 10 },
      raw: null,
    });
    wrap(<SimMethodsPage />);
    expect(await screen.findByText('模拟盘账本暂时连不上')).toBeInTheDocument();
    expect(screen.getByText('方法A')).toBeInTheDocument();
    expect(screen.getByText(/门开/)).toBeInTheDocument();
    expect(screen.getByText('80.0%')).toBeInTheDocument();
  });

  it('security page creates key once, binds totp and saves plan/home', async () => {
    api.listApiKeys.mockResolvedValue({ keys: [] });
    api.createApiKey.mockResolvedValue({ id: 1, name: 'muse', prefix: 'dsa_x', scope: 'read', api_key: 'dsa_secret_once' });
    api.getTotpStatus.mockResolvedValue({ enabled: false, pending: false });
    api.setupTotp.mockResolvedValue({ secret: 'ABC123', otpauth_url: 'otpauth://totp/DSA?secret=ABC123' });
    api.enableTotp.mockResolvedValue({ ok: true, backup_codes: ['code-1', 'code-2'] });
    api.getHomeSetting.mockResolvedValue({ default_home: 'overview' });
    api.saveHomeSetting.mockResolvedValue({ ok: true });
    api.getHoldingPlans.mockResolvedValue({
      plans: [{ code: '000001', core_shares: 60, active_shares: 40, triggers: [{ label: '卖区', price_low: 11, price_high: 12 }], note: '' }],
    });
    api.saveHoldingPlan.mockResolvedValue({ ok: true });

    wrap(<SecurityPage />);
    expect(await screen.findByText('还没有 API 密钥')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('备注名称'), { target: { value: 'muse' } });
    fireEvent.click(screen.getByRole('button', { name: '生成密钥' }));
    expect(await screen.findByText('dsa_secret_once')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '开始绑定 Authenticator' }));
    expect(await screen.findByText('ABC123')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('6 位验证码'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: '确认启用' }));
    expect(await screen.findByText('code-1')).toBeInTheDocument();
    expect(api.enableTotp).toHaveBeenCalledWith('123456');

    fireEvent.click(screen.getByRole('button', { name: '原首页' }));
    await waitFor(() => expect(api.saveHomeSetting).toHaveBeenCalledWith('home'));

    fireEvent.click(screen.getByRole('button', { name: '保存计划' }));
    await waitFor(() => expect(api.saveHoldingPlan).toHaveBeenCalledWith(expect.objectContaining({
      code: '000001', core_shares: 60, active_shares: 40,
      triggers: [{ label: '卖区', price_low: 11, price_high: 12 }],
    })));
  });
});
