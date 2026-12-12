import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UiLanguageProvider } from '../../../../contexts/UiLanguageContext';
import SimMethodsPage from '../../SimMethodsPage';

const api = vi.hoisted(() => ({ getSimOverview: vi.fn(), getSimMethods: vi.fn(), getSimTrades: vi.fn(), getSimWatchlist: vi.fn(), createSimTrade: vi.fn() }));
vi.mock('../../../../api/fork3', () => ({ fork3Api: api }));

const simFixture = {
  accounts: [
    {
      id: 1, name: '主模拟盘账户', account_name: 'demo-main', display: '主模拟盘账户', group: '主模拟盘',
      today_change: 400, trade_count: 1, closed_count: 0, win_count: 0, win_rate: null, realized_pnl: 0,
      trades: [{ id: 9, date: '2026-12-10', code: '000001', name: '示例股', side: 'BUY', price: 9, shares: 2000, amount: 18000 }],
      closed_trades: [],
      principal: 100000, equity: 110000, cash: 90000, market_value: 20000,
      pnl: 10000, pnl_pct: 10, positions_count: 1,
      positions: [{ code: '000001', name: '示例股', shares: 2000, cost_price: 9, current_price: 10, market_value: 20000, profit: 2000, profit_pct: 11.11 }],
    },
    {
      id: 2, name: 'B4', display: 'B4 打板', group: '短线',
      principal: 30000, equity: 28500, cash: 28500, market_value: 0,
      pnl: -1500, pnl_pct: -5, positions_count: 0, positions: [],
    },
  ],
  total: { principal: 130000, equity: 138500, cash: 118500, market_value: 20000, pnl: 8500, pnl_pct: 6.54, accounts: 2, today_change: 400 },
  snapshots: { total: [{ date: '2026-12-10', equity: 138100 }, { date: '2026-12-11', equity: 138500 }], accounts: {} },
  error: null,
};

const methodsFixture = {
  date: '2026-12-11',
  gate: { index_name: '沪深300', close: 4000, ma60: 3900, ma40: 3950, gate_open: true, note: null },
  candidates: [{ method: 'B4', code: '000002', name: '候选股', note: '示例理由' }],
  b4b5: { fill_rate: 0.8, win_rate: 0.6, closed_trades: 10 },
  raw: null,
};

function wrap(path = '/sim') {
  return render(
    <UiLanguageProvider>
      <MemoryRouter initialEntries={[path]}><SimMethodsPage /></MemoryRouter>
    </UiLanguageProvider>,
  );
}

describe('sim ledger layout (fork33)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getSimOverview.mockResolvedValue(simFixture);
    api.getSimMethods.mockResolvedValue(methodsFixture);
    api.getSimTrades.mockResolvedValue({ trades: [{ id: 9, account: 'demo-main', trade_date: '2026-12-10', code: '000001', name: '示例股', side: 'BUY', price: 9, shares: 2000 }], error: null });
    api.getSimWatchlist.mockResolvedValue({ date: '2026-12-11', dates: ['2026-12-11'], items: [{ code: '000003', name: '关注股', score: 85, level: '可买', buy_low: 6.8, buy_high: 7, sell_plan: '明天冲高卖', stop_loss: '跌破 6.6 走', reason: '示例关注理由', price: 6.9, pct: 1.2 }], error: null });
    api.createSimTrade.mockResolvedValue({ ok: true, error: null });
  });

  it('overview: ledger top tabs, five cards with today_change + snapshots, groups, ranking', async () => {
    wrap();
    for (const label of ['总览', '关注列表', '账户', '持仓', '交易记录', '设置', '关于', '回测']) {
      expect(await screen.findByRole('tab', { name: label })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: '＋ 买入' })).toBeInTheDocument();
    expect(await screen.findByText('原始本金（2 个账户）')).toBeInTheDocument();
    expect(screen.getByText('现在资产')).toBeInTheDocument();
    expect(screen.getByText(/累计赚/)).toBeInTheDocument();
    expect(screen.getByText('现金 / 持仓市值')).toBeInTheDocument();
    expect(screen.getByText('今日变化（持仓涨跌）')).toBeInTheDocument();
    // 今日变化与曲线快照已透传：显示真实数字，不再标缺口
    expect(screen.getByText(/\+400\.00/)).toBeInTheDocument();
    expect(screen.queryByText(/today_change/)).not.toBeInTheDocument();
    expect(screen.queryByText(/snapshots/)).not.toBeInTheDocument();
    expect(screen.getByText('总资产曲线')).toBeInTheDocument();
    expect(screen.getByText('主模拟盘（1 户）')).toBeInTheDocument();
    expect(screen.getByText('短线（1 户）')).toBeInTheDocument();
    expect(screen.getByText(/方法排行榜/)).toBeInTheDocument();
    // 排行榜先元后%，点行进账户详情
    fireEvent.click(screen.getByRole('button', { name: /B4 打板/ }));
    expect(await screen.findByText('一句话结论')).toBeInTheDocument();
    expect(screen.getByText(/亏 -1,500\.00 元（-5\.00%）/)).toBeInTheDocument();
  });

  it('holdings show Chinese name + sell entry; sell modal writes via sim trades API', async () => {
    wrap('/sim?view=holdings');
    expect(await screen.findByText('示例股')).toBeInTheDocument();
    expect(screen.getByText('主模拟盘账户')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '卖出' }));
    expect(await screen.findByRole('dialog', { name: '卖出股票' })).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: '确认卖出' });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(await screen.findByText('示例股')).toBeInTheDocument();
    expect(api.createSimTrade).toHaveBeenCalledWith(expect.objectContaining({
      account: 'demo-main', side: 'SELL', code: '000001', price: 10, shares: 2000,
    }));
  });

  it('watch shows watchlist detail + method candidates; trades list; settings/about gaps', async () => {
    wrap('/sim?view=watch');
    expect(await screen.findByText('关注股')).toBeInTheDocument();
    expect(screen.getByText(/示例关注理由/)).toBeInTheDocument();
    expect(screen.getByText(/卖出计划：明天冲高卖/)).toBeInTheDocument();
    expect(await screen.findByText('候选股')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '交易记录' }));
    expect(await screen.findByText(/交易记录（1 笔）/)).toBeInTheDocument();
    expect(api.getSimTrades).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: '设置' }));
    expect(await screen.findByText(/不放假开关/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '关于' }));
    expect(await screen.findByText(/28 户与账本对平之前/)).toBeInTheDocument();
  });
});
