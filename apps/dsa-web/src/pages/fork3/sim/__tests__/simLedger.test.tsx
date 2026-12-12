import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UiLanguageProvider } from '../../../../contexts/UiLanguageContext';
import SimMethodsPage from '../../SimMethodsPage';

const api = vi.hoisted(() => ({
  getSimOverview: vi.fn(), getSimMethods: vi.fn(), getSimTrades: vi.fn(), getSimWatchlist: vi.fn(),
  createSimTrade: vi.fn(), getSimSettings: vi.fn(), saveSimSettings: vi.fn(), addSimFeeRate: vi.fn(),
  activateSimFeeRate: vi.fn(), deleteSimFeeRate: vi.fn(), saveSimPassword: vi.fn(),
  listSimApiKeys: vi.fn(), createSimApiKey: vi.fn(), revokeSimApiKey: vi.fn(),
  createSimAccount: vi.fn(), updateSimAccount: vi.fn(), deleteSimAccount: vi.fn(),
  updateSimTrade: vi.fn(), deleteSimTrade: vi.fn(), deleteSimWatchItem: vi.fn(),
  getSimKline: vi.fn(), getSimMinute: vi.fn(), getSimQuote: vi.fn(),
}));
vi.mock('../../../../api/fork3', () => ({ fork3Api: api }));
vi.mock('../../../BacktestPage', () => ({ default: () => <div>回测页占位</div> }));

const simFixture = {
  accounts: [
    {
      id: 1, name: '主模拟盘账户', account_name: 'demo-main', display: '主模拟盘账户', group: '主模拟盘',
      status: '持有中', today_change: 400, trade_count: 1, closed_count: 0, win_count: 0, win_rate: null, realized_pnl: 0,
      trades: [{ id: 9, date: '2026-12-10', code: '000001', name: '示例股', side: 'BUY', price: 9, shares: 2000, amount: 18000 }],
      closed_trades: [],
      principal: 100000, equity: 110000, cash: 90000, market_value: 20000,
      pnl: 10000, pnl_pct: 10, positions_count: 1,
      positions: [{ code: '000001', name: '示例股', shares: 2000, cost_price: 9, current_price: 10, market_value: 20000, profit: 2000, profit_pct: 11.11, today_pct: 2, sellable: true }],
    },
    {
      id: 2, name: 'B4 打板', account_name: 'b4', display: 'B4 打板', group: '短线', status: '未开跑',
      today_change: 0, trade_count: 0, closed_count: 0, win_count: 0, win_rate: null, realized_pnl: 0,
      trades: [], closed_trades: [],
      principal: 30000, equity: 30000, cash: 30000, market_value: 0,
      pnl: 0, pnl_pct: 0, positions_count: 0, positions: [],
    },
    {
      id: 3, name: '短线C', account_name: 'c', display: '短线C', group: '短线', status: '空仓',
      today_change: 0, trade_count: 2, closed_count: 1, win_count: 1, win_rate: 100, realized_pnl: 500,
      trades: [], closed_trades: [{ date: '2026-12-11', code: '000002', name: '平仓股', shares: 1000, price: 10.5, pnl: 500, pnl_pct: 5 }],
      principal: 30000, equity: 30500, cash: 30500, market_value: 0,
      pnl: 500, pnl_pct: 1.67, positions_count: 0, positions: [],
    },
  ],
  total: { principal: 160000, equity: 170500, cash: 150500, market_value: 20000, pnl: 10500, pnl_pct: 6.56, accounts: 3, today_change: 400 },
  snapshots: {
    total: [{ date: '2026-12-10', equity: 170100 }, { date: '2026-12-11', equity: 170500 }],
    accounts: { 'demo-main': [{ date: '2026-12-10', equity: 109000 }, { date: '2026-12-11', equity: 110000 }] },
  },
  error: null,
};

const methodsFixture = {
  date: '2026-12-11',
  gate: { index_name: '沪深300', close: 4000, ma60: 3900, ma40: 3950, gate_open: true, note: null },
  candidates: [{ method: 'B4', code: '000002', name: '候选股', note: '示例理由' }],
  b4b5: { fill_rate: 0.8, win_rate: 0.6, closed_trades: 10 },
  raw: null,
};

const settingsFixture = {
  quote_source: 'tencent', actual_source: 'tencent', buy_fee_rate: 0.00026, sell_fee_rate: 0.00076,
  refresh_seconds: 60, has_password: false,
  fee_rates: [
    { id: 1, effective_date: '2026-12-10', buy_rate: 0.00026, sell_rate: 0.00076, note: '当前费率（佣金万二）', is_current: true, status: '当前生效' },
    { id: 2, effective_date: '2026-11-01', buy_rate: 0.0003, sell_rate: 0.0008, note: '旧费率', is_current: false, status: '历史' },
  ],
  version: '3.2.1',
  changelog: [{ version: '3.2.1', date: '2026-12-11', items: ['手机端适配'] }],
};

function wrap(path = '/sim') {
  return render(
    <UiLanguageProvider>
      <MemoryRouter initialEntries={[path]}><SimMethodsPage /></MemoryRouter>
    </UiLanguageProvider>,
  );
}

describe('sim ledger layout (fork34)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api.getSimOverview.mockResolvedValue(simFixture);
    api.getSimMethods.mockResolvedValue(methodsFixture);
    api.getSimTrades.mockResolvedValue({ trades: [{ id: 9, account: 'demo-main', trade_date: '2026-12-10', code: '000001', name: '示例股', side: 'BUY', price: 9, shares: 2000 }], error: null });
    api.getSimWatchlist.mockResolvedValue({
      date: '2026-12-11', dates: ['2026-12-11'],
      items: [{
        id: 7, date: '2026-12-11', code: '000003', name: '关注股', score: 85, level: '可买',
        buy_low: 6.8, buy_high: 7, sell_plan: '明天冲高卖', stop_loss: '跌破 6.6 走', risk: '换手过高',
        reason: '## 理由\n- 放量突破\n- 板块走强', price: 6.9, pct: 1.2, created_at: '2026-12-11 14:30:00',
        open: 6.7, high: 7.1, low: 6.6, prev_close: 6.8, turnover: 3.5, amount: 120000000,
        mktcap: 5000000000, circ_mktcap: 4000000000, pe: 20, pb: 2,
      }],
      error: null,
    });
    api.createSimTrade.mockResolvedValue({ ok: true, error: null });
    api.getSimSettings.mockResolvedValue(settingsFixture);
    api.saveSimSettings.mockResolvedValue(settingsFixture);
    api.addSimFeeRate.mockResolvedValue({ ok: true });
    api.activateSimFeeRate.mockResolvedValue({ ok: true });
    api.deleteSimFeeRate.mockResolvedValue({ ok: true });
    api.saveSimPassword.mockResolvedValue({ ok: true });
    api.listSimApiKeys.mockResolvedValue({ keys: [{ id: 1, name: 'muse', prefix: 'asl_abcd…', created_at: '2026-12-10 10:00:00', last_used: '', revoked: false }] });
    api.createSimApiKey.mockResolvedValue({ id: 2, name: 'test', key: 'asl_secret123', prefix: 'asl_secret…' });
    api.revokeSimApiKey.mockResolvedValue({ ok: true });
    api.createSimAccount.mockResolvedValue({ ok: true });
    api.updateSimAccount.mockResolvedValue({ ok: true });
    api.deleteSimAccount.mockResolvedValue({ ok: true });
    api.updateSimTrade.mockResolvedValue({ ok: true });
    api.deleteSimTrade.mockResolvedValue({ ok: true });
    api.deleteSimWatchItem.mockResolvedValue({ ok: true });
    api.getSimKline.mockResolvedValue({
      kline: [
        { date: '2026-12-09', open: 6.5, close: 6.6, high: 6.7, low: 6.4, volume: 1000 },
        { date: '2026-12-10', open: 6.6, close: 6.8, high: 6.9, low: 6.5, volume: 1200 },
        { date: '2026-12-11', open: 6.7, close: 6.9, high: 7.1, low: 6.6, volume: 1500 },
      ],
    });
    api.getSimMinute.mockResolvedValue({
      minute: [
        { time: '09:30', price: 6.7, volume: 100 },
        { time: '10:00', price: 6.85, volume: 200 },
        { time: '10:30', price: 6.9, volume: 150 },
      ],
    });
    api.getSimQuote.mockImplementation(async (codes: string) => ({
      [codes]: { name: codes === '000003' ? '关注股' : '示例股', price: 10, pct: 1.5, prev_close: 9.85 },
    }));
  });

  it('overview: seven tabs (no backtest tab), five cards, curve, groups, ranking only traded, mix, top5, backtest entry', async () => {
    wrap();
    for (const label of ['总览', '关注列表', '账户', '持仓', '交易记录', '设置', '关于']) {
      expect(await screen.findByRole('tab', { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole('tab', { name: '回测' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '＋ 买入' })).toBeInTheDocument();
    expect(await screen.findByText('原始本金（3 个账户）')).toBeInTheDocument();
    expect(screen.getAllByText('现在资产').length).toBeGreaterThan(0);
    expect(screen.getByText(/累计赚/)).toBeInTheDocument();
    expect(screen.getByText('现金 / 持仓市值')).toBeInTheDocument();
    expect(screen.getByText('今日变化（持仓涨跌）')).toBeInTheDocument();
    expect(screen.getByText(/\+400\.00/)).toBeInTheDocument();
    expect(screen.getByText('总资产曲线')).toBeInTheDocument();
    expect(screen.getByText('主模拟盘（1 户）')).toBeInTheDocument();
    expect(screen.getByText('短线（2 户）')).toBeInTheDocument();
    expect(screen.getByText(/方法排行榜/)).toBeInTheDocument();
    // 排行榜只列已交易户：B4 未开跑不进榜，只在小字说明里
    expect(screen.queryByRole('button', { name: /B4 打板/ })).not.toBeInTheDocument();
    expect(screen.getByText(/另有 1 户未开跑/)).toBeInTheDocument();
    expect(screen.getByText('资产构成')).toBeInTheDocument();
    expect(screen.getByText('最大的 5 只持仓')).toBeInTheDocument();
    expect(screen.getAllByText('示例股').length).toBeGreaterThan(0);
    // 回测入口在总览页内
    fireEvent.click(screen.getByRole('button', { name: '去回测看看' }));
    expect(await screen.findByText('回测页占位')).toBeInTheDocument();
  });

  it('ranking click opens account detail: conclusion, five cards, curve, holdings, trades, edit form', async () => {
    wrap();
    fireEvent.click(await screen.findByRole('button', { name: /主模拟盘账户/ }));
    expect(await screen.findByText('一句话结论')).toBeInTheDocument();
    expect(screen.getByText(/还没有已平仓/)).toBeInTheDocument();
    expect(screen.getByText('这个账户的资产曲线')).toBeInTheDocument();
    expect(screen.getByText('编辑这个账户')).toBeInTheDocument();
    expect(screen.getByText('手工记一笔')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除这个账户' })).toBeInTheDocument();
    // 交易流水编辑走 updateSimTrade
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    const dialog = await screen.findByRole('dialog', { name: '编辑交易' });
    fireEvent.change(within(dialog).getByLabelText('价格（元）'), { target: { value: '9.5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存修改' }));
    expect(api.updateSimTrade).toHaveBeenCalledWith(9, expect.objectContaining({ price: 9.5, shares: 2000, side: 'BUY' }));
  });

  it('accounts: table rows, 未开跑 shows principal, filter, add account, delete', async () => {
    wrap('/sim?view=accounts');
    expect(await screen.findByText('账户（3 个）')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '已平仓胜率' })).toBeInTheDocument();
    expect(screen.getByText('100.0%（1/1）')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '未开跑' }));
    expect(screen.getByText('B4 打板')).toBeInTheDocument();
    // 未开跑现在资产显示本金 30,000.00，不显示 0
    expect(screen.getAllByText('30,000.00').length).toBeGreaterThan(0);
    expect(screen.queryByText('主模拟盘账户')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    expect(api.deleteSimAccount).toHaveBeenCalledWith('b4');
    fireEvent.click(screen.getByRole('button', { name: '全部' }));
    fireEvent.click(screen.getByRole('button', { name: '＋ 新增账户' }));
    fireEvent.change(screen.getByPlaceholderText('如 新方法X'), { target: { value: '新方法X' } });
    fireEvent.click(screen.getByRole('button', { name: '建账户' }));
    expect(api.createSimAccount).toHaveBeenCalledWith({ display: '新方法X', group: '短线', initial_capital: 30000 });
  });

  it('holdings: table with today_pct, sell modal writes via API; closed tab shows win rate', async () => {
    wrap('/sim?view=holdings');
    expect(await screen.findByText('示例股')).toBeInTheDocument();
    expect(screen.getByText('+2.00%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '卖出' }));
    expect(await screen.findByRole('dialog', { name: '卖出股票' })).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: '确认卖出' });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(api.createSimTrade).toHaveBeenCalledWith(expect.objectContaining({
      account: 'demo-main', side: 'SELL', code: '000001', price: 10, shares: 2000,
    }));
    fireEvent.click(screen.getByRole('tab', { name: '已平仓' }));
    expect(await screen.findByText('100% 胜率')).toBeInTheDocument();
    expect(screen.getByText('平仓股')).toBeInTheDocument();
    expect(screen.getByText(/\+500\.00 元（\+5\.00%）/)).toBeInTheDocument();
  });

  it('watch: cards, detail with metrics/reason/kline/minute/plans, delete, method candidates', async () => {
    wrap('/sim?view=watch');
    expect(await screen.findByText('关注股')).toBeInTheDocument();
    expect(screen.getByText(/买入参考/)).toBeInTheDocument();
    expect(screen.getByText(/明天计划：明天冲高卖/)).toBeInTheDocument();
    expect(screen.getByText(/交易日约 14:30 更新/)).toBeInTheDocument();
    expect(screen.getByText('候选股')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /关注股/ }));
    expect(await screen.findByText('为什么选它')).toBeInTheDocument();
    expect(screen.getByText('理由')).toBeInTheDocument();
    expect(screen.getByText(/放量突破/)).toBeInTheDocument();
    expect(screen.getByText('6.70 / 7.10 / 6.60')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: '日K图' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '今日分时图' })).toBeInTheDocument();
    expect(screen.getByText('买入计划')).toBeInTheDocument();
    expect(screen.getByText('明天卖出计划')).toBeInTheDocument();
    expect(screen.getByText('跌破 6.6 走')).toBeInTheDocument();
    expect(api.getSimKline).toHaveBeenCalledWith('000003');
    fireEvent.click(screen.getByRole('button', { name: '从关注列表删除' }));
    expect(api.deleteSimWatchItem).toHaveBeenCalledWith(7);
    expect(await screen.findByText(/超短线候选，今天进明天出/)).toBeInTheDocument();
  });

  it('trades: table + manual form with quote lookup writes via API', async () => {
    wrap('/sim?view=trades');
    expect(await screen.findByText('交易记录（1 笔）')).toBeInTheDocument();
    expect(api.getSimTrades).toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText('如 000001'), { target: { value: '000001' } });
    expect(await screen.findByText(/现价 10\.00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '填现价' }));
    fireEvent.change(screen.getByPlaceholderText('100'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: '记账' }));
    expect(api.createSimTrade).toHaveBeenCalledWith(expect.objectContaining({
      account: 'demo-main', side: 'BUY', code: '000001', price: 10, shares: 100,
    }));
  });

  it('settings: source save, fee history activate/add, password, api keys', async () => {
    wrap('/sim?view=settings');
    expect(await screen.findByText('行情源')).toBeInTheDocument();
    expect(screen.getByText(/现在实际在用：腾讯/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '新浪' }));
    fireEvent.click(screen.getByRole('button', { name: '保存并生效' }));
    expect(api.saveSimSettings).toHaveBeenCalledWith({ quote_source: 'sina' });
    expect(screen.getByText('0.026%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '设为当前' }));
    expect(api.activateSimFeeRate).toHaveBeenCalledWith(2);
    fireEvent.change(screen.getByPlaceholderText('如 申请调低到万一'), { target: { value: '调低' } });
    fireEvent.click(screen.getByRole('button', { name: '保存这档' }));
    expect(api.addSimFeeRate).toHaveBeenCalledWith(expect.objectContaining({ buy_rate: 0.00026, sell_rate: 0.00076, note: '调低' }));
    fireEvent.change(screen.getByLabelText('设置密码'), { target: { value: 'abcd1234' } });
    fireEvent.click(screen.getByRole('button', { name: '设置密码' }));
    expect(api.saveSimPassword).toHaveBeenCalledWith('abcd1234');
    expect(screen.getByText('muse')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('如 Muse同步'), { target: { value: 'test' } });
    fireEvent.click(screen.getByRole('button', { name: '生成新密钥' }));
    expect(await screen.findByText('asl_secret123')).toBeInTheDocument();
    expect(screen.getByText(/只显示这一次/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '吊销' }));
    expect(api.revokeSimApiKey).toHaveBeenCalledWith(1);
    expect(screen.getByRole('button', { name: '下载数据库备份' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导出全部交易 CSV' })).toBeInTheDocument();
  });

  it('about: version tag, intro, features, data source, changelog', async () => {
    wrap('/sim?view=about');
    expect(await screen.findByText('版本 3.2.1')).toBeInTheDocument();
    expect(screen.getByText('A股模拟盘账本')).toBeInTheDocument();
    expect(screen.getByText(/数据来自自研账本/)).toBeInTheDocument();
    expect(screen.getByText('主要功能')).toBeInTheDocument();
    expect(screen.getByText('数据来源')).toBeInTheDocument();
    expect(screen.getByText(/手机端适配/)).toBeInTheDocument();
  });
});
