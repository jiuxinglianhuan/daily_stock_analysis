import type React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decisionSignalsApi } from '../../api/decisionSignals';
import { createApiError, createParsedApiError } from '../../api/error';
import { UiLanguageProvider } from '../../contexts/UiLanguageContext';
import type { DecisionSignalItem } from '../../types/decisionSignals';
import { UI_LANGUAGE_STORAGE_KEY } from '../../utils/uiLanguage';
import { MemoryRouter } from 'react-router-dom';
import PortfolioPage from '../PortfolioPage';

const {
  getAccounts,
  getSnapshot,
  getRisk,
  refreshFx,
  listImportBrokers,
  listTrades,
  listCashLedger,
  listCorporateActions,
  createTrade,
  deleteTrade,
  createCashLedger,
  deleteCashLedger,
  createCorporateAction,
  deleteCorporateAction,
  parseCsvImport,
  commitCsvImport,
  createAccount,
  deleteAccount,
  analyzePosition,
  listDecisionSignals,
  getLatestDecisionSignals,
  getQuote,
  getTradingDay,
} = vi.hoisted(() => ({
  getAccounts: vi.fn(),
  getSnapshot: vi.fn(),
  getRisk: vi.fn(),
  refreshFx: vi.fn(),
  listImportBrokers: vi.fn(),
  listTrades: vi.fn(),
  listCashLedger: vi.fn(),
  listCorporateActions: vi.fn(),
  createTrade: vi.fn(),
  deleteTrade: vi.fn(),
  createCashLedger: vi.fn(),
  deleteCashLedger: vi.fn(),
  createCorporateAction: vi.fn(),
  deleteCorporateAction: vi.fn(),
  parseCsvImport: vi.fn(),
  commitCsvImport: vi.fn(),
  createAccount: vi.fn(),
  deleteAccount: vi.fn(),
  analyzePosition: vi.fn(),
  listDecisionSignals: vi.fn(),
  getLatestDecisionSignals: vi.fn(),
  getQuote: vi.fn(),
  getTradingDay: vi.fn(),
}));

vi.mock('../../api/decisionSignals', () => ({
  decisionSignalsApi: {
    list: listDecisionSignals,
    getLatest: getLatestDecisionSignals,
  },
}));

vi.mock('../../api/stocks', () => ({
  stocksApi: {
    getQuote,
    getTradingDay,
  },
}));

vi.mock('../../api/portfolio', () => ({
  portfolioApi: {
    getAccounts,
    getSnapshot,
    getRisk,
    refreshFx,
    listImportBrokers,
    listTrades,
    listCashLedger,
    listCorporateActions,
    createTrade,
    deleteTrade,
    createCashLedger,
    deleteCashLedger,
    createCorporateAction,
    deleteCorporateAction,
    parseCsvImport,
    commitCsvImport,
    createAccount,
    deleteAccount,
    analyzePosition,
  },
}));

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PieChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Pie: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Tooltip: () => null,
  Legend: () => null,
  Cell: () => null,
}));

type AccountItem = {
  id: number;
  name: string;
  kind?: string;
  market?: 'cn' | 'hk' | 'us' | 'jp' | 'kr' | 'tw';
  baseCurrency?: string;
};

function makeAccounts(items: AccountItem[] = [{ id: 1, name: 'Main' }]) {
  return {
    accounts: items.map((item) => ({
      id: item.id,
      name: item.name,
      kind: item.kind ?? null,
      broker: 'Demo',
      market: item.market ?? 'us',
      baseCurrency: item.baseCurrency ?? 'CNY',
      isActive: true,
      ownerId: null,
      createdAt: '2026-03-19T00:00:00Z',
      updatedAt: '2026-03-19T00:00:00Z',
    })),
  };
}

function makeSnapshot(options: {
  accountId?: number;
  fxStale?: boolean;
  accountCount?: number;
  dataQuality?: string;
  limitations?: string[];
  positions?: Array<Record<string, unknown>>;
} = {}) {
  const accountId = options.accountId ?? 1;
  return {
    asOf: '2026-03-19',
    costMethod: 'fifo' as const,
    currency: 'CNY',
    accountCount: options.accountCount ?? 1,
    totalCash: 1000,
    totalMarketValue: 2000,
    totalEquity: 3000,
    realizedPnl: 0,
    unrealizedPnl: 0,
    feeTotal: 0,
    taxTotal: 0,
    fxStale: options.fxStale ?? true,
    dataQuality: options.dataQuality ?? 'ok',
    limitations: options.limitations ?? [],
    accounts: [
      {
        accountId,
        accountName: `Account ${accountId}`,
        ownerId: null,
        broker: 'Demo',
        market: 'us',
        baseCurrency: 'CNY',
        asOf: '2026-03-19',
        costMethod: 'fifo' as const,
        totalCash: 1000,
        totalMarketValue: 2000,
        totalEquity: 3000,
        realizedPnl: 0,
        unrealizedPnl: 0,
        feeTotal: 0,
        taxTotal: 0,
        fxStale: options.fxStale ?? true,
        positions: options.positions ?? [],
      },
    ],
  };
}

function makePosition(overrides: Record<string, unknown> = {}) {
  return {
    symbol: '600519',
    market: 'cn',
    currency: 'CNY',
    quantity: 1,
    avgCost: 1500,
    totalCost: 1500,
    lastPrice: 1600,
    marketValueBase: 1600,
    unrealizedPnlBase: 100,
    unrealizedPnlPct: 6.67,
    valuationCurrency: 'CNY',
    priceSource: 'history_close',
    priceDate: '2026-06-17',
    priceStale: false,
    priceAvailable: true,
    ...overrides,
  };
}

function makeRisk(overrides: Record<string, unknown> = {}) {
  return {
    asOf: '2026-03-19',
    accountId: null,
    costMethod: 'fifo' as const,
    currency: 'CNY',
    thresholds: {},
    concentration: {
      totalMarketValue: 0,
      topWeightPct: 0,
      alert: false,
      topPositions: [],
    },
    sectorConcentration: {
      totalMarketValue: 0,
      topWeightPct: 0,
      alert: false,
      topSectors: [],
      coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 },
      errors: [],
    },
    drawdown: {
      seriesPoints: 0,
      maxDrawdownPct: 0,
      currentDrawdownPct: 0,
      alert: false,
      fxStale: false,
    },
    stopLoss: {
      nearAlert: false,
      triggeredCount: 0,
      nearCount: 0,
      items: [],
    },
    decisionSignalRisk: {
      available: true,
      total: 0,
      actions: { sell: 0, reduce: 0, alert: 0 },
      items: [],
    },
    ...overrides,
  };
}

function makeDecisionSignal(overrides: Partial<DecisionSignalItem> = {}): DecisionSignalItem {
  return {
    id: 100,
    stockCode: '600519',
    stockName: '贵州茅台',
    market: 'cn',
    sourceType: 'analysis',
    sourceReportId: 1,
    traceId: null,
    marketPhase: 'intraday',
    triggerSource: 'portfolio',
    action: 'hold',
    actionLabel: null,
    confidence: 0.7,
    score: 80,
    horizon: '3d',
    entryLow: null,
    entryHigh: null,
    stopLoss: null,
    targetPrice: null,
    invalidation: null,
    watchConditions: '观察量能',
    reason: '趋势延续',
    riskSummary: '短线回撤风险',
    catalystSummary: null,
    evidence: undefined,
    dataQualitySummary: undefined,
    planQuality: 'partial',
    status: 'active',
    expiresAt: null,
    createdAt: '2026-06-17T08:00:00',
    updatedAt: '2026-06-17T08:00:00',
    metadata: undefined,
    ...overrides,
  };
}

function deferredPromise<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitForInitialLoad() {
  await waitFor(() => expect(getAccounts).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(getSnapshot).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(getRisk).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(listTrades).toHaveBeenCalledTimes(1));
}

describe('PortfolioPage FX refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();

    getAccounts.mockResolvedValue(makeAccounts());
    getSnapshot.mockImplementation(async ({ accountId }: { accountId?: number } = {}) => makeSnapshot({ accountId, fxStale: true }));
    getRisk.mockResolvedValue(makeRisk());
    refreshFx.mockResolvedValue({
      asOf: '2026-03-19',
      accountCount: 1,
      refreshEnabled: true,
      disabledReason: null,
      pairCount: 1,
      updatedCount: 1,
      staleCount: 0,
      errorCount: 0,
    });
    listImportBrokers.mockResolvedValue({
      brokers: [{ broker: 'huatai', aliases: [], displayName: '华泰' }],
    });
    listTrades.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    listCashLedger.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    listCorporateActions.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    createTrade.mockResolvedValue({ id: 1 });
    deleteTrade.mockResolvedValue({ deleted: 1 });
    createCashLedger.mockResolvedValue({ id: 1 });
    deleteCashLedger.mockResolvedValue({ deleted: 1 });
    createCorporateAction.mockResolvedValue({ id: 1 });
    deleteCorporateAction.mockResolvedValue({ deleted: 1 });
    parseCsvImport.mockResolvedValue({ broker: 'huatai', recordCount: 0, skippedCount: 0, errorCount: 0, records: [], errors: [] });
    commitCsvImport.mockResolvedValue({
      accountId: 1,
      recordCount: 0,
      insertedCount: 0,
      duplicateCount: 0,
      failedCount: 0,
      dryRun: true,
      errors: [],
    });
    createAccount.mockResolvedValue({ id: 1 });
    deleteAccount.mockResolvedValue({ deleted: 1 });
    analyzePosition.mockResolvedValue({
      taskId: 'task-portfolio-1',
      traceId: 'task-portfolio-1',
      status: 'pending',
      message: '分析任务已加入队列: HK00700',
      analysisPhase: 'auto',
    });
    getLatestDecisionSignals.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 1 });
    getQuote.mockResolvedValue({ stockCode: '000657', stockName: '中钨高新', currentPrice: 35.6 });
    getTradingDay.mockResolvedValue({ date: '2026-12-11', market: 'cn', isTradingDay: true });
  });

  function renderEnglishPage() {
    window.localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, 'en');
    render(
      <UiLanguageProvider>
        <MemoryRouter><PortfolioPage /></MemoryRouter>
      </UiLanguageProvider>,
    );
  }

  it('creates an Australian account in English with AUD as the default currency', async () => {
    renderEnglishPage();
    await waitForInitialLoad();

    fireEvent.click(screen.getByRole('button', { name: 'New account' }));
    fireEvent.change(screen.getByPlaceholderText('Account name (required)'), { target: { value: 'CMC' } });
    fireEvent.change(screen.getByDisplayValue('Market: A-shares (cn)'), { target: { value: 'au' } });
    // fork34：币种不让填，跟市场自动（au → AUD）
    expect(screen.queryByPlaceholderText('Base currency (e.g. AUD/USD/CNY)')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(createAccount).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'CMC', market: 'au', baseCurrency: 'AUD' }),
    ));
  });

  it('uses fast portfolio valuation for page snapshot and risk loads', async () => {
    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    expect(getSnapshot).toHaveBeenCalledWith({ accountId: undefined, costMethod: 'avg', includeRealtime: false });
    expect(getRisk).toHaveBeenCalledWith({ accountId: undefined, costMethod: 'avg', includeRealtime: false });
  });


  it('renders portfolio risk flags and exposure dashboard from snapshot and risk data', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({
      fxStale: false,
      positions: [
        makePosition({
          symbol: '600519',
          market: 'cn',
          currency: 'CNY',
          valuationCurrency: 'CNY',
          marketValueBase: 6000,
        }),
        makePosition({
          symbol: 'HK00700',
          market: 'hk',
          currency: 'HKD',
          valuationCurrency: 'CNY',
          marketValueBase: 4000,
          priceStale: true,
        }),
      ],
    }));
    getRisk.mockResolvedValueOnce(makeRisk({
      concentration: {
        totalMarketValue: 10000,
        topWeightPct: 60,
        alert: true,
        topPositions: [{ symbol: '600519', marketValueBase: 6000, weightPct: 60, isAlert: true }],
      },
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 70,
        alert: true,
        topSectors: [{ sector: '白酒', marketValueBase: 7000, weightPct: 70, symbolCount: 2, isAlert: true }],
        coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 },
        errors: [],
      },
      drawdown: {
        seriesPoints: 10,
        maxDrawdownPct: 18.5,
        currentDrawdownPct: 12.5,
        alert: true,
        fxStale: false,
      },
      stopLoss: {
        nearAlert: true,
        triggeredCount: 1,
        nearCount: 2,
        items: [],
      },
      decisionSignalRisk: {
        available: true,
        total: 1,
        actions: { sell: 0, reduce: 1, alert: 0 },
        items: [],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    const dashboard = screen.getByText('仓位概览').closest('section');
    expect(dashboard).not.toBeNull();
    const dashboardScope = within(dashboard as HTMLElement);

    expect(dashboardScope.getByText('仓位提示')).toBeInTheDocument();
    expect(dashboardScope.getAllByText('请留意').length).toBeGreaterThanOrEqual(5);
    expect(dashboardScope.getByText('最大一只股票占比')).toBeInTheDocument();
    expect(dashboardScope.getByText('最大持仓：600519')).toBeInTheDocument();
    expect(dashboardScope.getByText('最大一个行业占比')).toBeInTheDocument();
    expect(dashboardScope.getByText('最大行业：白酒')).toBeInTheDocument();
    expect(dashboardScope.getByText('最多跌过 18.50%')).toBeInTheDocument();
    expect(dashboardScope.getByText('已跌破止损 1 只 · 接近止损 2 只')).toBeInTheDocument();
    expect(dashboardScope.getByText('没拿到价格 0 只 · 价格偏旧 1 只')).toBeInTheDocument();
    expect(dashboardScope.queryByText('市场暴露')).not.toBeInTheDocument();
    expect(dashboardScope.queryByText('币种暴露')).not.toBeInTheDocument();
    expect(dashboardScope.queryByRole('button', { name: '刷新汇率' })).not.toBeInTheDocument();
  });










  it('marks server-derived risk flags unavailable when risk loading fails', async () => {
    getRisk.mockRejectedValueOnce(
      createApiError(
        createParsedApiError({
          title: '风险失败',
          message: '风险接口暂不可用',
        }),
      ),
    );

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    expect(await screen.findByText('风险模块降级')).toBeInTheDocument();
    const dashboard = screen.getByText('仓位概览').closest('section');
    expect(dashboard).not.toBeNull();
    const dashboardScope = within(dashboard as HTMLElement);
    expect(dashboardScope.getAllByText('暂无数据').length).toBeGreaterThanOrEqual(5);

    const concentrationCard = screen.getByText('各只股票占比').closest('div.rounded-2xl');
    expect(concentrationCard).not.toBeNull();
    const concentrationScope = within(concentrationCard as HTMLElement);
    expect(concentrationScope.getByText('一个行业会不会太集中：暂无数据，判断不了')).toBeInTheDocument();
    expect(concentrationScope.getByText('最大一份占多少：暂无数据')).toBeInTheDocument();

    const drawdownCard = screen.getByText('回撤明细').closest('div.rounded-2xl');
    expect(drawdownCard).not.toBeNull();
    const drawdownScope = within(drawdownCard as HTMLElement);
    expect(drawdownScope.getByText('现在离高点：暂无数据')).toBeInTheDocument();
    expect(drawdownScope.getByText('要不要留意：暂无数据，判断不了')).toBeInTheDocument();

    const stopLossCard = screen.getByText('止损明细').closest('div.rounded-2xl');
    expect(stopLossCard).not.toBeNull();
    const stopLossScope = within(stopLossCard as HTMLElement);
    expect(stopLossScope.getByText('已跌破止损：暂无数据')).toBeInTheDocument();
    expect(stopLossScope.getByText('接近止损：暂无数据')).toBeInTheDocument();
    expect(stopLossScope.getByText('要不要留意：暂无数据，判断不了')).toBeInTheDocument();

    const aiRiskCard = screen.getByText('AI 提醒明细').closest('div.rounded-2xl');
    expect(aiRiskCard).not.toBeNull();
    expect(within(aiRiskCard as HTMLElement).getByText('信号风险暂不可用')).toBeInTheDocument();
  });

  it('treats empty server risk blocks as unavailable instead of normal', async () => {
    getRisk.mockResolvedValueOnce({
      ...makeRisk(),
      concentration: {},
      sectorConcentration: {},
      drawdown: {},
      stopLoss: {},
      decisionSignalRisk: {} as never,
    });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    const dashboard = screen.getByText('仓位概览').closest('section');
    expect(dashboard).not.toBeNull();
    const dashboardScope = within(dashboard as HTMLElement);
    expect(dashboardScope.getAllByText('暂无数据').length).toBeGreaterThanOrEqual(5);
    expect(dashboardScope.queryAllByText('--')).toHaveLength(0);
  });

  it('treats zero-point drawdown as unavailable even when numeric fields are zero', async () => {
    getRisk.mockResolvedValueOnce(makeRisk({
      drawdown: {
        seriesPoints: 0,
        maxDrawdownPct: 0,
        currentDrawdownPct: 0,
        alert: false,
        fxStale: false,
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const drawdownFlag = screen.getByText('从高点跌了多少').closest('div.rounded-xl');
    expect(drawdownFlag).not.toBeNull();
    expect(within(drawdownFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(within(drawdownFlag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
  });

  it('treats one-point drawdown as unavailable because no decline can be measured', async () => {
    getRisk.mockResolvedValueOnce(makeRisk({
      drawdown: {
        seriesPoints: 1,
        maxDrawdownPct: 0,
        currentDrawdownPct: 0,
        alert: false,
        fxStale: false,
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const drawdownFlag = screen.getByText('从高点跌了多少').closest('div.rounded-xl');
    expect(drawdownFlag).not.toBeNull();
    expect(within(drawdownFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(within(drawdownFlag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
  });

  it('treats stale-FX drawdown as unavailable instead of normal', async () => {
    getRisk.mockResolvedValueOnce(makeRisk({
      drawdown: {
        seriesPoints: 10,
        maxDrawdownPct: 0,
        currentDrawdownPct: 0,
        alert: false,
        fxStale: true,
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const drawdownFlag = screen.getByText('从高点跌了多少').closest('div.rounded-xl');
    expect(drawdownFlag).not.toBeNull();
    expect(within(drawdownFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(within(drawdownFlag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
  });

  it('treats stale-FX concentration summaries as unavailable instead of authoritative', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: true }));
    getRisk.mockResolvedValueOnce(makeRisk({
      concentration: {
        totalMarketValue: 10000,
        topWeightPct: 60,
        alert: true,
        topPositions: [{ symbol: '600519', marketValueBase: 6000, weightPct: 60, isAlert: true }],
      },
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 70,
        alert: true,
        topSectors: [{ sector: '白酒', marketValueBase: 7000, weightPct: 70, symbolCount: 2, isAlert: true }],
        coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 },
        errors: [],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    for (const label of ['最大一只股票占比', '最大一个行业占比']) {
      const flag = screen.getByText(label).closest('div.rounded-xl');
      expect(flag).not.toBeNull();
      expect(within(flag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
      expect(within(flag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
    }
    expect(screen.queryByText('最大行业：白酒')).not.toBeInTheDocument();
    expect(screen.queryByText('60.00%')).not.toBeInTheDocument();
  });

  it.each<{
    priceAvailable?: boolean;
    priceSource: string;
    lastPrice: number;
    separateAccount?: boolean;
  }>([
    { priceAvailable: false, priceSource: 'missing', lastPrice: 0 },
    { priceAvailable: undefined, priceSource: 'missing', lastPrice: 0 },
    { priceAvailable: undefined, priceSource: 'history_close', lastPrice: 1600 },
    { priceAvailable: false, priceSource: 'history_close', lastPrice: 1600 },
    { priceAvailable: true, priceSource: 'missing', lastPrice: 1600 },
    { priceAvailable: true, priceSource: 'history_close', lastPrice: 0 },
    { priceAvailable: true, priceSource: 'history_close', lastPrice: -1 },
    { priceAvailable: true, priceSource: 'history_close', lastPrice: NaN },
    { priceAvailable: true, priceSource: 'history_close', lastPrice: Infinity },
    { priceAvailable: false, priceSource: 'missing', lastPrice: 0, separateAccount: true },
  ])('hides concentration and exposure conclusions for an unusable quote: %j', async ({ separateAccount = false, ...quote }) => {
    const snapshot = makeSnapshot({
      fxStale: false,
      positions: [
        makePosition({
          symbol: '600519',
          market: 'cn',
          currency: 'CNY',
          valuationCurrency: 'CNY',
          marketValueBase: 6000,
          priceAvailable: true,
        }),
        makePosition({
          symbol: 'AAPL',
          market: 'us',
          currency: 'USD',
          valuationCurrency: 'CNY',
          marketValueBase: 0,
          priceDate: null,
          priceStale: true,
          ...quote,
        }),
      ],
    });
    snapshot.totalMarketValue = 6000;
    snapshot.accounts[0].totalMarketValue = 6000;
    if (separateAccount) {
      const unpricedPosition = snapshot.accounts[0].positions.pop()!;
      snapshot.accounts.push({
        ...snapshot.accounts[0],
        accountId: 2,
        accountName: 'Account 2',
        totalMarketValue: 0,
        positions: [unpricedPosition],
      });
      snapshot.accountCount = 2;
    }
    getSnapshot.mockResolvedValueOnce(snapshot);
    getRisk.mockResolvedValueOnce(makeRisk({
      concentration: {
        totalMarketValue: 6000,
        topWeightPct: 100,
        alert: true,
        topPositions: [{ symbol: '600519', marketValueBase: 6000, weightPct: 100, isAlert: true }],
      },
      sectorConcentration: {
        totalMarketValue: 6000,
        topWeightPct: 100,
        alert: true,
        topSectors: [{ sector: '白酒', marketValueBase: 6000, weightPct: 100, symbolCount: 1, isAlert: true }],
        coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 },
        errors: [],
      },
      stopLoss: {
        nearAlert: true,
        triggeredCount: 1,
        nearCount: 1,
        items: [],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    for (const label of ['最大一只股票占比', '最大一个行业占比']) {
      const flag = screen.getByText(label).closest('div.rounded-xl');
      expect(flag).not.toBeNull();
      expect(within(flag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
      expect(within(flag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
    }
    expect(screen.queryByText('暴露不可用')).not.toBeInTheDocument();
    expect(screen.queryByText('US')).not.toBeInTheDocument();
    expect(screen.queryByText('100.00%')).not.toBeInTheDocument();
    const concentrationCard = screen.getByText('各只股票占比').closest('div.rounded-2xl');
    expect(concentrationCard).not.toBeNull();
    const concentrationScope = within(concentrationCard as HTMLElement);
    expect(concentrationScope.getByText('暂无集中度数据')).toBeInTheDocument();
    expect(concentrationScope.getByText('一个行业会不会太集中：暂无数据，判断不了')).toBeInTheDocument();
    expect(concentrationScope.getByText('最大一份占多少：暂无数据')).toBeInTheDocument();
    const priceFlag = screen.getByText('价格更新到哪天').closest('div.rounded-xl');
    expect(priceFlag).not.toBeNull();
    expect(within(priceFlag as HTMLElement).getByText('没拿到价格 1 只 · 价格偏旧 0 只')).toBeInTheDocument();
    expect(within(priceFlag as HTMLElement).getByText('请留意')).toBeInTheDocument();
    const stopLossFlag = screen.getByText('止损提醒').closest('div.rounded-xl');
    expect(stopLossFlag).not.toBeNull();
    expect(within(stopLossFlag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
    const stopLossCard = screen.getByText('止损明细').closest('div.rounded-2xl');
    expect(stopLossCard).not.toBeNull();
    const stopLossScope = within(stopLossCard as HTMLElement);
    expect(stopLossScope.getByText('已跌破止损：暂无数据')).toBeInTheDocument();
    expect(stopLossScope.getByText('接近止损：暂无数据')).toBeInTheDocument();
    expect(stopLossScope.getByText('要不要留意：暂无数据，判断不了')).toBeInTheDocument();
  });

  it.each([false, true])('keeps genuine 100%% concentration available with a usable quote (stale: %s)', async (priceStale) => {
    const snapshot = makeSnapshot({
      fxStale: false,
      positions: [makePosition({ priceStale })],
    });
    snapshot.totalMarketValue = 1600;
    snapshot.accounts[0].totalMarketValue = 1600;
    getSnapshot.mockResolvedValueOnce(snapshot);
    getRisk.mockResolvedValueOnce(makeRisk({
      concentration: {
        totalMarketValue: 1600,
        topWeightPct: 100,
        alert: true,
        topPositions: [{ symbol: '600519', marketValueBase: 1600, weightPct: 100, isAlert: true }],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const flag = screen.getAllByText('仓位提示').map((el) => el.closest('div.rounded-xl')).find(Boolean);
    expect(flag).not.toBeNull();
    const flagScope = within(flag as HTMLElement);
    expect(flagScope.getByText('100.00%')).toBeInTheDocument();
    expect(flagScope.getByText('目前只持有一只股票，涨跌全看它')).toBeInTheDocument();
    expect(flagScope.getByText('提示')).toBeInTheDocument();
    expect(screen.getByText('最大一份占多少：100.00%')).toBeInTheDocument();
    expect(screen.queryByText('暂无集中度数据')).not.toBeInTheDocument();
  });

  it('uses nested account FX quality when the aggregate flag is incorrectly fresh', async () => {
    const snapshot = makeSnapshot({
      fxStale: false,
      positions: [makePosition({ marketValueBase: 6000 })],
    });
    snapshot.accounts[0].fxStale = true;
    getSnapshot.mockResolvedValueOnce(snapshot);
    getRisk.mockResolvedValueOnce(makeRisk({
      concentration: {
        totalMarketValue: 6000,
        topWeightPct: 100,
        alert: true,
        topPositions: [{ symbol: '600519', marketValueBase: 6000, weightPct: 100, isAlert: true }],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const concentrationFlag = screen.getAllByText('仓位提示').map((el) => el.closest('div.rounded-xl')).find(Boolean);
    expect(concentrationFlag).not.toBeNull();
    expect(within(concentrationFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(within(concentrationFlag as HTMLElement).getByText('提示')).toBeInTheDocument();
    expect(screen.queryByText('暴露不可用')).not.toBeInTheDocument();
  });

  it('marks price quality unavailable when the portfolio snapshot fails', async () => {
    getSnapshot.mockRejectedValueOnce(new Error('snapshot unavailable'));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await screen.findByText('snapshot unavailable');
    const priceFlag = (await screen.findByText('价格更新到哪天')).closest('div.rounded-xl');
    expect(priceFlag).not.toBeNull();
    expect(within(priceFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(within(priceFlag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
    const dashboard = screen.getByText('仓位概览').closest('section');
    expect(within(dashboard as HTMLElement).getByText('股票市值：暂无数据')).toBeInTheDocument();
    expect(within(dashboard as HTMLElement).queryByText(/CNY/)).not.toBeInTheDocument();
    expect(within(dashboard as HTMLElement).getByText('持仓只数: 暂无')).toBeInTheDocument();
    expect(screen.getByText('共 暂无 项')).toBeInTheDocument();
    expect(screen.queryByText(/账户数:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/币种:/)).not.toBeInTheDocument();
    expect(screen.getByText('持仓数据暂时拿不到')).toBeInTheDocument();
    expect(screen.queryByText('当前无持仓数据')).not.toBeInTheDocument();
    expect(screen.queryByText('最新')).not.toBeInTheDocument();
    expect(screen.getByText('暂无集中度数据')).toBeInTheDocument();
  });

  it('treats partial server risk blocks as unavailable instead of normal', async () => {
    getRisk.mockResolvedValueOnce({
      ...makeRisk(),
      concentration: {
        totalMarketValue: 10000,
        topWeightPct: 60,
        topPositions: [{ symbol: '600519', marketValueBase: 6000, weightPct: 60, isAlert: true }],
      } as never,
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 70,
        topSectors: [{ sector: '白酒', marketValueBase: 7000, weightPct: 70, symbolCount: 2, isAlert: true }],
        coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 },
        errors: [],
      } as never,
      drawdown: {
        seriesPoints: 10,
        maxDrawdownPct: 18.5,
        currentDrawdownPct: 12.5,
        fxStale: false,
      } as never,
      stopLoss: {
        triggeredCount: 1,
        nearCount: 2,
        items: [],
      } as never,
      decisionSignalRisk: {
        total: 1,
        actions: { sell: 0, reduce: 1, alert: 0 },
        items: [],
      } as never,
    });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    for (const label of ['最大一只股票占比', '最大一个行业占比', '从高点跌了多少', '止损提醒', 'AI 有没有提醒']) {
      const card = screen.getByText(label).closest('div.rounded-xl');
      expect(card).not.toBeNull();
      const cardScope = within(card as HTMLElement);
      expect(cardScope.getAllByText('暂无数据').length).toBeGreaterThanOrEqual(1);
      expect(cardScope.queryByText('--')).not.toBeInTheDocument();
    }

    const concentrationCard = screen.getByText('各只股票占比').closest('div.rounded-2xl');
    expect(concentrationCard).not.toBeNull();
    const concentrationScope = within(concentrationCard as HTMLElement);
    expect(concentrationScope.getByText('一个行业会不会太集中：暂无数据，判断不了')).toBeInTheDocument();
    expect(concentrationScope.getByText('最大一份占多少：暂无数据')).toBeInTheDocument();
    expect(concentrationScope.queryByText('600519')).not.toBeInTheDocument();

    const drawdownCard = screen.getByText('回撤明细').closest('div.rounded-2xl');
    expect(drawdownCard).not.toBeNull();
    const drawdownScope = within(drawdownCard as HTMLElement);
    expect(drawdownScope.getByText('现在离高点：暂无数据')).toBeInTheDocument();
    expect(drawdownScope.getByText('要不要留意：暂无数据，判断不了')).toBeInTheDocument();

    const stopLossCard = screen.getByText('止损明细').closest('div.rounded-2xl');
    expect(stopLossCard).not.toBeNull();
    const stopLossScope = within(stopLossCard as HTMLElement);
    expect(stopLossScope.getByText('已跌破止损：暂无数据')).toBeInTheDocument();
    expect(stopLossScope.getByText('接近止损：暂无数据')).toBeInTheDocument();
    expect(stopLossScope.getByText('要不要留意：暂无数据，判断不了')).toBeInTheDocument();

    const aiRiskCard = screen.getByText('AI 提醒明细').closest('div.rounded-2xl');
    expect(aiRiskCard).not.toBeNull();
    expect(within(aiRiskCard as HTMLElement).getByText('信号风险暂不可用')).toBeInTheDocument();
  });

  it('treats an all-UNCLASSIFIED sector result as unavailable and falls back to positions', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      concentration: {
        totalMarketValue: 10000,
        topWeightPct: 60,
        alert: true,
        topPositions: [{ symbol: 'AAPL', marketValueBase: 6000, weightPct: 60, isAlert: true }],
      },
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 100,
        alert: true,
        topSectors: [{
          sector: 'UNCLASSIFIED',
          marketValueBase: 10000,
          weightPct: 100,
          symbolCount: 2,
          isAlert: true,
        }],
        coverage: { classifiedCount: 0, unclassifiedCount: 2, failedCount: 0 },
        errors: [],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    const sectorFlag = screen.getByText('最大一个行业占比').closest('div.rounded-xl');
    expect(sectorFlag).not.toBeNull();
    expect(within(sectorFlag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
    expect(within(sectorFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();

    const concentrationCard = screen.getByText('各只股票占比').closest('div.rounded-2xl');
    expect(concentrationCard).not.toBeNull();
    const concentrationScope = within(concentrationCard as HTMLElement);
    expect(concentrationScope.getByText('一个行业会不会太集中：暂无数据，判断不了')).toBeInTheDocument();
    expect(concentrationScope.getByText('最大一份占多少：60.00%')).toBeInTheDocument();
    expect(screen.queryByText('UNCLASSIFIED')).not.toBeInTheDocument();
  });

  it('treats partially covered sector risk as unavailable instead of presenting a subset as complete', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 60,
        alert: true,
        topSectors: [
          {
            sector: 'UNCLASSIFIED',
            marketValueBase: 6000,
            weightPct: 60,
            symbolCount: 2,
            isAlert: true,
          },
          {
            sector: 'Technology',
            marketValueBase: 4000,
            weightPct: 40,
            symbolCount: 1,
            isAlert: false,
          },
        ],
        coverage: { classifiedCount: 1, unclassifiedCount: 2, failedCount: 0 },
        errors: [],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    expect(screen.queryByText('最大行业：Technology')).not.toBeInTheDocument();
    expect(screen.queryByText('40.00%')).not.toBeInTheDocument();
    const concentrationCard = screen.getByText('各只股票占比').closest('div.rounded-2xl');
    expect(concentrationCard).not.toBeNull();
    const concentrationScope = within(concentrationCard as HTMLElement);
    expect(concentrationScope.getByText('一个行业会不会太集中：暂无数据，判断不了')).toBeInTheDocument();
    expect(concentrationScope.getByText('最大一份占多少：暂无数据')).toBeInTheDocument();
    expect(screen.queryByText('UNCLASSIFIED')).not.toBeInTheDocument();
  });

  it.each([
    { classifiedCount: 0, unclassifiedCount: 0, failedCount: 0, errors: [] },
    { classifiedCount: undefined, unclassifiedCount: 0, failedCount: 0, errors: [] },
    { classifiedCount: 1, unclassifiedCount: 1, failedCount: 0, errors: [] },
    { classifiedCount: 1, unclassifiedCount: 0, failedCount: 1, errors: [] },
    { classifiedCount: 1, unclassifiedCount: 0, failedCount: 0, errors: ['classification failed'] },
  ])('marks sector risk unavailable for incomplete classification evidence: %j', async ({ errors, ...coverage }) => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 100,
        alert: true,
        topSectors: [{ sector: 'Technology', marketValueBase: 10000, weightPct: 100, symbolCount: 1, isAlert: true }],
        coverage,
        errors,
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);
    await waitForInitialLoad();
    const flag = screen.getByText('最大一个行业占比').closest('div.rounded-xl');
    expect(within(flag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(within(flag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
    expect(screen.getByText('一个行业会不会太集中：暂无数据，判断不了')).toBeInTheDocument();
    expect(screen.queryByText('最大行业：Technology')).not.toBeInTheDocument();
  });

  it('requires explicit sector coverage counters before declaring sector risk available', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 70,
        alert: false,
        topSectors: [{ sector: '白酒', marketValueBase: 7000, weightPct: 70, symbolCount: 2, isAlert: false }],
        coverage: {},
        errors: [],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const sectorFlag = screen.getByText('最大一个行业占比').closest('div.rounded-xl');
    expect(sectorFlag).not.toBeNull();
    expect(within(sectorFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(within(sectorFlag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
    expect(screen.queryByText('最大行业：白酒')).not.toBeInTheDocument();
  });

  it('requires an explicit sector error array before declaring sector risk available', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 70,
        alert: false,
        topSectors: [{ sector: '白酒', marketValueBase: 7000, weightPct: 70, symbolCount: 2, isAlert: false }],
        coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 },
      } as never,
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const sectorFlag = screen.getByText('最大一个行业占比').closest('div.rounded-xl');
    expect(sectorFlag).not.toBeNull();
    expect(within(sectorFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(screen.queryByText('最大行业：白酒')).not.toBeInTheDocument();
  });

  it('rejects numeric-string sector weights without crashing the page', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 70,
        alert: false,
        topSectors: [{
          sector: '白酒',
          marketValueBase: 7000,
          weightPct: '70',
          symbolCount: 2,
          isAlert: false,
        } as never],
        coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 },
        errors: [],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const sectorFlag = screen.getByText('最大一个行业占比').closest('div.rounded-xl');
    expect(sectorFlag).not.toBeNull();
    expect(within(sectorFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(screen.getByText('各只股票占比')).toBeInTheDocument();
  });

  it('treats malformed sector rows as unavailable instead of crashing the page', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 70,
        alert: true,
        topSectors: [{
          sector: null,
          marketValueBase: 7000,
          weightPct: 70,
          symbolCount: 2,
          isAlert: true,
        } as never],
        coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 },
        errors: [],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const sectorFlag = screen.getByText('最大一个行业占比').closest('div.rounded-xl');
    expect(sectorFlag).not.toBeNull();
    expect(within(sectorFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(screen.getByText('各只股票占比')).toBeInTheDocument();
  });

  it('treats a malformed sector row collection as unavailable', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 70,
        alert: true,
        topSectors: { sector: 'Technology', weightPct: 70 } as never,
        coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 },
        errors: [],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const sectorFlag = screen.getByText('最大一个行业占比').closest('div.rounded-xl');
    expect(sectorFlag).not.toBeNull();
    expect(within(sectorFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(screen.getByText('各只股票占比')).toBeInTheDocument();
  });

  it('requires a valid top-position row before showing concentration status', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      concentration: {
        totalMarketValue: 10000,
        topWeightPct: 60,
        alert: true,
        topPositions: { symbol: '600519', weightPct: 60 } as never,
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const concentrationFlag = screen.getByText('最大一只股票占比').closest('div.rounded-xl');
    expect(concentrationFlag).not.toBeNull();
    expect(within(concentrationFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(within(concentrationFlag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
  });

  it.each([
    [{ symbol: '', weightPct: 60 }, { symbol: 'AAPL', weightPct: 40 }],
    [{ symbol: '600519', weightPct: 40 }, { symbol: 'AAPL', weightPct: 60 }],
    [{ symbol: '600519', weightPct: 60 }, { symbol: '', weightPct: 40 }],
    [{ symbol: '600519', weightPct: '60' }],
    [{ symbol: '600519', weightPct: 60 }, { symbol: 'AAPL', weightPct: 70 }],
  ])('rejects inconsistent concentration rows instead of relabeling 最大持仓：%j', async (...topPositions) => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      concentration: {
        totalMarketValue: 10000,
        topWeightPct: 60,
        alert: true,
        topPositions: topPositions as never,
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const concentrationFlag = screen.getByText('最大一只股票占比').closest('div.rounded-xl');
    expect(within(concentrationFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(within(concentrationFlag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
    expect(screen.queryByText('最大持仓：AAPL')).not.toBeInTheDocument();
    expect(screen.getByText('暂无集中度数据')).toBeInTheDocument();
  });

  it.each([
    { summary: 80, weights: [20, 80] },
    { summary: 80, weights: [70, 30] },
    { summary: 70, weights: [70, 80] },
    { summary: 120, weights: [120] },
  ])('rejects inconsistent sector Top1 evidence: %j', async ({ summary, weights }) => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      concentration: {
        totalMarketValue: 10000, topWeightPct: 60, alert: true,
        topPositions: [{ symbol: '600519', marketValueBase: 6000, weightPct: 60, isAlert: true }],
      },
      sectorConcentration: {
        totalMarketValue: 10000, topWeightPct: summary, alert: true,
        topSectors: weights.map((weightPct, index) => ({
          sector: index === 0 ? '白酒' : '科技', marketValueBase: weightPct * 100,
          weightPct, symbolCount: 1, isAlert: true,
        })),
        coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 }, errors: [],
      },
    }));
    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);
    await waitForInitialLoad();
    const sectorFlag = screen.getByText('最大一个行业占比').closest('div.rounded-xl');
    expect(within(sectorFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(within(sectorFlag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
    expect(screen.queryByText('最大行业：白酒')).not.toBeInTheDocument();
    expect(screen.getByText('各只股票占比')).toBeInTheDocument();
    expect(screen.getByText('最大持仓：600519')).toBeInTheDocument();
  });

  it.each(['position', 'sector'])('keeps valid %s concentration with rounded-zero tail weights', async (kind) => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false, positions: [
      makePosition({ symbol: '600519', marketValueBase: 10000000 }),
      makePosition({ symbol: '000001', lastPrice: 1, marketValueBase: 1 }),
    ] }));
    const topPositions = [
      { symbol: '600519', marketValueBase: 10000000, weightPct: 100, isAlert: true },
      { symbol: '000001', marketValueBase: 1, weightPct: 0, isAlert: false },
    ];
    getRisk.mockResolvedValueOnce(makeRisk({
      concentration: { totalMarketValue: 10000001, topWeightPct: 100, alert: true, topPositions },
      ...(kind === 'sector' ? { sectorConcentration: {
        totalMarketValue: 10000001, topWeightPct: 100, alert: true,
        topSectors: topPositions.map((row, index) => ({ ...row, sector: index ? '银行' : '白酒', symbolCount: 1 })),
        coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 }, errors: [],
      } } : {}),
    }));
    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);
    await waitForInitialLoad();
    const flag = screen.getByText(kind === 'sector' ? '最大一个行业占比' : '最大一只股票占比').closest('div.rounded-xl');
    expect(within(flag as HTMLElement).getByText('100.00%')).toBeInTheDocument();
    expect(within(flag as HTMLElement).getByText('请留意')).toBeInTheDocument();
    expect(within(flag as HTMLElement).getByText(kind === 'sector' ? '最大行业：白酒' : '最大持仓：600519')).toBeInTheDocument();
    expect(screen.queryByText('暂无集中度数据')).not.toBeInTheDocument();
    expect(screen.getByText(kind === 'sector' ? '行业分布' : '各只股票占比')).toBeInTheDocument();
  });

  it('marks stop-loss risk unavailable when any holding lacks a usable quote', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({
      fxStale: false,
      positions: [makePosition({
        lastPrice: 0,
        priceAvailable: false,
        priceStale: true,
      })],
    }));
    getRisk.mockResolvedValueOnce(makeRisk({
      stopLoss: {
        nearAlert: true,
        triggeredCount: 1,
        nearCount: 0,
        items: [{ symbol: '600519' }],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const stopLossFlag = screen.getByText('止损提醒').closest('div.rounded-xl');
    expect(stopLossFlag).not.toBeNull();
    expect(within(stopLossFlag as HTMLElement).queryByText('--')).not.toBeInTheDocument();
    expect(within(stopLossFlag as HTMLElement).getAllByText('暂无数据')).toHaveLength(3);
    const stopLossCard = screen.getByText('止损明细').closest('div.rounded-2xl');
    expect(stopLossCard).not.toBeNull();
    expect(within(stopLossCard as HTMLElement).getByText('要不要留意：暂无数据，判断不了')).toBeInTheDocument();
  });

  it('uses the validated sector block alert when a top row disagrees', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: false }));
    getRisk.mockResolvedValueOnce(makeRisk({
      sectorConcentration: {
        totalMarketValue: 10000,
        topWeightPct: 70,
        alert: true,
        topSectors: [{ sector: '白酒', marketValueBase: 7000, weightPct: 70, symbolCount: 2, isAlert: false }],
        coverage: { classifiedCount: 2, unclassifiedCount: 0, failedCount: 0 },
        errors: [],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();
    const sectorFlag = screen.getByText('最大一个行业占比').closest('div.rounded-xl');
    expect(sectorFlag).not.toBeNull();
    expect(within(sectorFlag as HTMLElement).getByText('请留意')).toBeInTheDocument();
    expect(within(sectorFlag as HTMLElement).getByText('70.00%')).toBeInTheDocument();
    expect(screen.getByText('一个行业会不会太集中：太集中了，请留意')).toBeInTheDocument();
  });

  it('counts missing and stale price-quality positions without double counting missing quotes', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({
      positions: [
        makePosition({
          symbol: 'HK00700',
          market: 'hk',
          currency: 'HKD',
          valuationCurrency: 'CNY',
          marketValueBase: 4200,
          priceStale: true,
          priceAvailable: true,
        }),
        makePosition({
          symbol: 'AAPL',
          market: 'us',
          currency: 'USD',
          valuationCurrency: 'CNY',
          marketValueBase: 0,
          lastPrice: 0,
          priceSource: 'missing',
          priceDate: null,
          priceStale: true,
          priceAvailable: false,
        }),
      ],
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    const card = screen.getByText('价格更新到哪天').closest('div.rounded-xl');
    expect(card).not.toBeNull();
    const cardScope = within(card as HTMLElement);
    expect(cardScope.getByText('2026-06-17')).toBeInTheDocument();
    expect(cardScope.getByText('没拿到价格 1 只 · 价格偏旧 1 只')).toBeInTheDocument();
  });

  it('counts a missing quote once when it is also marked stale', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({
      positions: [
        makePosition({
          symbol: 'AAPL',
          market: 'us',
          currency: 'USD',
          valuationCurrency: 'USD',
          marketValueBase: 0,
          lastPrice: 0,
          priceSource: 'missing',
          priceDate: null,
          priceStale: true,
          priceAvailable: false,
        }),
      ],
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    const card = screen.getByText('价格更新到哪天').closest('div.rounded-xl');
    expect(card).not.toBeNull();
    const cardScope = within(card as HTMLElement);
    expect(cardScope.getByText('日期暂无')).toBeInTheDocument();
    expect(cardScope.getByText('没拿到价格 1 只 · 价格偏旧 0 只')).toBeInTheDocument();
  });

  it('shows aggregate partial valuation limitations near summary totals', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({
      dataQuality: 'partial',
      limitations: ['realtime_quote_best_effort', 'fx_and_cost_basis_partial'],
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    expect(await screen.findByText('组合估值限制')).toBeInTheDocument();
    expect(screen.getByText(/实时行情为尽力获取/)).toBeInTheDocument();
    expect(screen.getByText(/成本算法为部分口径/)).toBeInTheDocument();
  });

  it('renders portfolio risk drawdown labels in English UI mode', async () => {
    renderEnglishPage();

    await waitForInitialLoad();

    expect(await screen.findByText('Portfolio management')).toBeInTheDocument();
    expect(screen.getByText('Drawdown monitor')).toBeInTheDocument();
    expect(screen.getAllByText(/Max drawdown:/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Current drawdown:/).length).toBeGreaterThan(0);
    expect(screen.getByText('Stop-loss proximity warning')).toBeInTheDocument();
    expect(screen.queryByText('Scope')).not.toBeInTheDocument();
    expect(screen.getByText('AI risk signals')).toBeInTheDocument();
    expect(screen.getByText('No defensive signals')).toBeInTheDocument();
    expect(screen.queryByText('回撤监控')).not.toBeInTheDocument();
  });

  it('renders portfolio decision signal risk summary', async () => {
    getRisk.mockResolvedValueOnce(makeRisk({
      decisionSignalRisk: {
        available: true,
        total: 2,
        actions: { sell: 1, reduce: 0, alert: 1 },
        items: [
          {
            accountId: 1,
            symbol: '600519',
            market: 'cn',
            signal: makeDecisionSignal({ id: 201, action: 'sell', actionLabel: null }),
          },
          {
            accountId: 1,
            symbol: '300750',
            market: 'cn',
            signal: makeDecisionSignal({ id: 202, stockCode: '300750', action: 'alert', actionLabel: null }),
          },
        ],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    expect(screen.getByText('AI 提醒明细')).toBeInTheDocument();
    expect(screen.getByText(/提醒总数：2 条/)).toBeInTheDocument();
    expect(screen.getByText(/建议卖出 1 条 · 建议减仓 0 条 · 提醒留意 1 条/)).toBeInTheDocument();
    expect(screen.getByText(/（600519） · 卖出/)).toBeInTheDocument();
    expect(screen.getByText(/（300750） · 预警/)).toBeInTheDocument();
    expect(screen.queryByText('600519 · sell')).not.toBeInTheDocument();
    expect(screen.queryByText('300750 · alert')).not.toBeInTheDocument();
  });

  it('uses the current UI language for portfolio decision signal risk action labels', async () => {
    getRisk.mockResolvedValueOnce(makeRisk({
      decisionSignalRisk: {
        available: true,
        total: 1,
        actions: { sell: 1, reduce: 0, alert: 0 },
        items: [
          {
            accountId: 1,
            symbol: '600519',
            market: 'cn',
            signal: makeDecisionSignal({ id: 203, action: 'sell', actionLabel: '卖出' }),
          },
        ],
      },
    }));

    renderEnglishPage();

    await waitForInitialLoad();

    expect(screen.getByText('AI risk signals')).toBeInTheDocument();
    expect(screen.getByText(/（600519） · Sell/)).toBeInTheDocument();
    expect(screen.queryByText('600519 · 卖出')).not.toBeInTheDocument();
    expect(screen.queryByText('600519 · sell')).not.toBeInTheDocument();
  });

  it('renders portfolio decision signal risk fail-open state', async () => {
    getRisk.mockResolvedValueOnce(makeRisk({
      decisionSignalRisk: {
        available: false,
        total: 0,
        actions: { sell: 0, reduce: 0, alert: 0 },
        items: [],
      },
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    expect(screen.getByText('信号风险暂不可用')).toBeInTheDocument();
  });




  it('renders backend-provided position valuation fields and stale missing-price hint', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: true, positions: [
      { symbol: 'HK00700', market: 'hk', currency: 'HKD', quantity: 10, avgCost: 400, totalCost: 4000, lastPrice: 420, marketValueBase: 4200, unrealizedPnlBase: 200, unrealizedPnlPct: 5, valuationCurrency: 'HKD', priceSource: 'history_close', priceDate: '2026-03-18', priceStale: true, priceAvailable: true },
      { symbol: '600519', market: 'cn', currency: 'CNY', quantity: 10, avgCost: 1500, totalCost: 15000, lastPrice: 1450, marketValueBase: 14500, unrealizedPnlBase: -500, unrealizedPnlPct: -3.33, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-03-18', priceStale: false, priceAvailable: true },
      { symbol: 'MSFT', market: 'us', currency: 'USD', quantity: 2, avgCost: 400, totalCost: 800, lastPrice: 400, marketValueBase: 800, unrealizedPnlBase: 0, unrealizedPnlPct: 0, valuationCurrency: 'USD', priceSource: 'history_close', priceDate: '2026-03-18', priceStale: false, priceAvailable: true },
      { symbol: 'AAPL', market: 'us', currency: 'USD', quantity: 5, avgCost: 100, totalCost: 500, lastPrice: 0, marketValueBase: 0, unrealizedPnlBase: 0, unrealizedPnlPct: null, valuationCurrency: 'USD', priceSource: 'missing', priceDate: null, priceStale: true, priceAvailable: false },
    ] }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    expect(await screen.findByText('HK00700')).toBeInTheDocument();
    expect(screen.getByText('420.000')).toBeInTheDocument();
    expect(screen.getByText('4,200.00')).toBeInTheDocument();
    expect(screen.getByText('+5.00%')).toBeInTheDocument();
    expect(screen.getByText('价格更新到 2026-03-18（偏旧）')).toBeInTheDocument();
    expect(screen.getByText('还没拿到价格')).toBeInTheDocument();
    expect(screen.queryAllByText('--')).toHaveLength(0);

    const hkRow = screen.getByText('HK00700').closest('tr');
    const cnRow = screen.getByText('600519').closest('tr');
    const msftRow = screen.getByText('MSFT').closest('tr');
    const aaplRow = screen.getByText('AAPL').closest('tr');
    expect(hkRow).not.toBeNull();
    expect(cnRow).not.toBeNull();
    expect(msftRow).not.toBeNull();
    expect(aaplRow).not.toBeNull();

    const hkRowCells = within(hkRow as HTMLTableRowElement).getAllByRole('cell');
    const cnRowCells = within(cnRow as HTMLTableRowElement).getAllByRole('cell');
    const msftRowCells = within(msftRow as HTMLTableRowElement).getAllByRole('cell');
    const aaplRowCells = within(aaplRow as HTMLTableRowElement).getAllByRole('cell');
    // Positive PnL & PnL% -> red-up (text-price-up)
    expect(hkRowCells.at(-4)).toHaveClass('text-price-up');
    expect(hkRowCells.at(-3)).toHaveClass('text-price-up');
    // Negative PnL & PnL% -> green-down (text-price-down)
    expect(cnRowCells.at(-4)).toHaveClass('text-price-down');
    expect(cnRowCells.at(-3)).toHaveClass('text-price-down');
    // Zero PnL & PnL% -> neutral (neither price-up nor price-down)
    expect(msftRowCells.at(-4)).not.toHaveClass('text-price-up');
    expect(msftRowCells.at(-4)).not.toHaveClass('text-price-down');
    expect(msftRowCells.at(-3)).not.toHaveClass('text-price-up');
    expect(msftRowCells.at(-3)).not.toHaveClass('text-price-down');
    // Missing price -> muted text-secondary
    expect(aaplRowCells.at(-4)).toHaveClass('text-secondary');
    expect(aaplRowCells.at(-3)).toHaveClass('text-secondary');
  });

  it('loads latest active signals for holdings without scanning paginated signal lists', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ positions: [
      { symbol: '600519', market: 'cn', currency: 'CNY', quantity: 1, avgCost: 1500, totalCost: 1500, lastPrice: 1600, marketValueBase: 1600, unrealizedPnlBase: 100, unrealizedPnlPct: 6.67, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
    ] }));
    const latestSignal = makeDecisionSignal({
      id: 101,
      stockCode: '600519',
      riskSummary: '分页后的风险摘要',
      watchConditions: '分页后的观察条件',
    });
    getLatestDecisionSignals.mockResolvedValueOnce({ items: [latestSignal], total: 1, page: 1, pageSize: 1 });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    expect(await screen.findByText('600519')).toBeInTheDocument();
    expect(await screen.findByText('分页后的风险摘要')).toBeInTheDocument();
    expect(decisionSignalsApi.getLatest).toHaveBeenCalledWith('600519', {
      market: 'cn',
      limit: 1,
    });
    expect(decisionSignalsApi.list).not.toHaveBeenCalled();
  });

  it('refreshes holding signals when manually refreshing unchanged portfolio data', async () => {
    const position = { symbol: '600519', market: 'cn', currency: 'CNY', quantity: 1, avgCost: 1500, totalCost: 1500, lastPrice: 1600, marketValueBase: 1600, unrealizedPnlBase: 100, unrealizedPnlPct: 6.67, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true };
    getSnapshot.mockResolvedValue(makeSnapshot({ positions: [position] }));
    getLatestDecisionSignals
      .mockResolvedValueOnce({
        items: [makeDecisionSignal({ stockCode: '600519', riskSummary: '旧 AI 风险' })],
        total: 1,
        page: 1,
        pageSize: 1,
      })
      .mockResolvedValueOnce({
        items: [makeDecisionSignal({ stockCode: '600519', riskSummary: '新 AI 风险' })],
        total: 1,
        page: 1,
        pageSize: 1,
      });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    expect(await screen.findByText('旧 AI 风险')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '刷新数据' }));

    expect(await screen.findByText('新 AI 风险')).toBeInTheDocument();
    await waitFor(() => expect(getLatestDecisionSignals).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('旧 AI 风险')).not.toBeInTheDocument();
  });

  it('waits for the selected-account snapshot before loading account-scoped holding signals', async () => {
    getAccounts.mockResolvedValueOnce(makeAccounts([
      { id: 1, name: 'Main' },
      { id: 2, name: 'Alt' },
    ]));
    const accountTwoSnapshot = deferredPromise<ReturnType<typeof makeSnapshot>>();
    getSnapshot
      .mockResolvedValueOnce(makeSnapshot({
        accountCount: 2,
        positions: [
          { symbol: '600519', market: 'cn', currency: 'CNY', quantity: 1, avgCost: 1500, totalCost: 1500, lastPrice: 1600, marketValueBase: 1600, unrealizedPnlBase: 100, unrealizedPnlPct: 6.67, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
        ],
      }))
      .mockReturnValueOnce(accountTwoSnapshot.promise);
    getLatestDecisionSignals.mockResolvedValue({
      items: [makeDecisionSignal({ stockCode: '600519', riskSummary: '账号信号' })],
      total: 1,
      page: 1,
      pageSize: 1,
    });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    expect(await screen.findByText('账号信号')).toBeInTheDocument();
    const signalCallsBeforeSwitch = getLatestDecisionSignals.mock.calls.length;

    const accountSelect = screen.getAllByRole('combobox')[0];
    fireEvent.change(accountSelect, { target: { value: '2' } });

    await waitFor(() => {
      expect(getSnapshot).toHaveBeenLastCalledWith({ accountId: 2, costMethod: 'avg', includeRealtime: false });
    });
    expect(screen.queryByText('账号信号')).not.toBeInTheDocument();
    expect(getLatestDecisionSignals).toHaveBeenCalledTimes(signalCallsBeforeSwitch);

    await act(async () => {
      accountTwoSnapshot.resolve(makeSnapshot({
        accountId: 2,
        positions: [
          { symbol: '600519', market: 'cn', currency: 'CNY', quantity: 1, avgCost: 1500, totalCost: 1500, lastPrice: 1600, marketValueBase: 1600, unrealizedPnlBase: 100, unrealizedPnlPct: 6.67, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
        ],
      }));
      await accountTwoSnapshot.promise;
    });

    await waitFor(() => {
      expect(getLatestDecisionSignals).toHaveBeenLastCalledWith('600519', {
        market: 'cn',
        limit: 1,
      });
    });
  });

  it('drops late holding-signal responses after switching account scope', async () => {
    getAccounts.mockResolvedValueOnce(makeAccounts([
      { id: 1, name: 'Main' },
      { id: 2, name: 'Alt' },
    ]));
    getSnapshot
      .mockResolvedValueOnce(makeSnapshot({
        accountCount: 2,
        positions: [
          { symbol: '600519', market: 'cn', currency: 'CNY', quantity: 1, avgCost: 1500, totalCost: 1500, lastPrice: 1600, marketValueBase: 1600, unrealizedPnlBase: 100, unrealizedPnlPct: 6.67, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
        ],
      }))
      .mockResolvedValueOnce(makeSnapshot({
        accountId: 2,
        positions: [
          { symbol: '600519', market: 'cn', currency: 'CNY', quantity: 1, avgCost: 1500, totalCost: 1500, lastPrice: 1600, marketValueBase: 1600, unrealizedPnlBase: 100, unrealizedPnlPct: 6.67, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
        ],
      }));
    const oldSignals = deferredPromise<{
      items: DecisionSignalItem[];
      total: number;
      page: number;
      pageSize: number;
    }>();
    getLatestDecisionSignals
      .mockReturnValueOnce(oldSignals.promise)
      .mockResolvedValueOnce({
        items: [makeDecisionSignal({ stockCode: '600519', riskSummary: '新账号信号' })],
        total: 1,
        page: 1,
        pageSize: 1,
      });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    expect(await screen.findByText('600519')).toBeInTheDocument();

    const accountSelect = screen.getAllByRole('combobox')[0];
    fireEvent.change(accountSelect, { target: { value: '2' } });

    expect(await screen.findByText('新账号信号')).toBeInTheDocument();

    await act(async () => {
      oldSignals.resolve({
        items: [makeDecisionSignal({ stockCode: '600519', riskSummary: '旧账号晚返回信号' })],
        total: 1,
        page: 1,
        pageSize: 1,
      });
      await oldSignals.promise;
    });

    expect(screen.getByText('新账号信号')).toBeInTheDocument();
    expect(screen.queryByText('旧账号晚返回信号')).not.toBeInTheDocument();
  });

  it('matches holding signals by stock-code equivalence and leaves unmatched rows empty', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ positions: [
      { symbol: '600519', market: 'cn', currency: 'CNY', quantity: 1, avgCost: 1500, totalCost: 1500, lastPrice: 1600, marketValueBase: 1600, unrealizedPnlBase: 100, unrealizedPnlPct: 6.67, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
      { symbol: 'SH600519', market: 'cn', currency: 'CNY', quantity: 1, avgCost: 1500, totalCost: 1500, lastPrice: 1600, marketValueBase: 1600, unrealizedPnlBase: 100, unrealizedPnlPct: 6.67, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
      { symbol: '00700.HK', market: 'hk', currency: 'HKD', quantity: 10, avgCost: 400, totalCost: 4000, lastPrice: 420, marketValueBase: 4200, unrealizedPnlBase: 200, unrealizedPnlPct: 5, valuationCurrency: 'HKD', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
      { symbol: 'AAPL', market: 'us', currency: 'USD', quantity: 2, avgCost: 180, totalCost: 360, lastPrice: 190, marketValueBase: 380, unrealizedPnlBase: 20, unrealizedPnlPct: 5.56, valuationCurrency: 'USD', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
    ] }));
    getLatestDecisionSignals.mockImplementation(async (stockCode: string) => {
      if (stockCode.includes('600519')) {
        return {
          items: [makeDecisionSignal({ id: 1, stockCode: '600519', market: 'cn', riskSummary: 'A 股风险' })],
          total: 1,
          page: 1,
          pageSize: 1,
        };
      }
      if (stockCode.includes('00700')) {
        return {
          items: [makeDecisionSignal({ id: 2, stockCode: 'HK00700', market: 'hk', riskSummary: '港股风险', watchConditions: '观察回购' })],
          total: 1,
          page: 1,
          pageSize: 1,
        };
      }
      return { items: [], total: 0, page: 1, pageSize: 1 };
    });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    expect(await screen.findAllByText('A 股风险')).toHaveLength(2);
    expect(screen.getByText('港股风险')).toBeInTheDocument();
    const latestLookupSymbols = getLatestDecisionSignals.mock.calls.map(([stockCode]) => String(stockCode));
    expect(latestLookupSymbols.filter((stockCode) => stockCode.includes('600519'))).toEqual(['600519']);
    expect(getLatestDecisionSignals).toHaveBeenCalledTimes(3);
    expect(getLatestDecisionSignals).toHaveBeenCalledWith('00700.HK', {
      market: 'hk',
      limit: 1,
    });
    const aaplRow = screen.getByText('AAPL').closest('tr');
    expect(aaplRow).not.toBeNull();
    expect(within(aaplRow as HTMLTableRowElement).getByText('暂无 AI 建议')).toBeInTheDocument();
  });

  it('shows a visible partial warning when one latest holding signal lookup fails', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ positions: [
      { symbol: '600519', market: 'cn', currency: 'CNY', quantity: 1, avgCost: 1500, totalCost: 1500, lastPrice: 1600, marketValueBase: 1600, unrealizedPnlBase: 100, unrealizedPnlPct: 6.67, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
      { symbol: 'AAPL', market: 'us', currency: 'USD', quantity: 2, avgCost: 180, totalCost: 360, lastPrice: 190, marketValueBase: 380, unrealizedPnlBase: 20, unrealizedPnlPct: 5.56, valuationCurrency: 'USD', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
    ] }));
    getLatestDecisionSignals
      .mockResolvedValueOnce({
        items: [makeDecisionSignal({ stockCode: '600519', riskSummary: '已加载风险' })],
        total: 1,
        page: 1,
        pageSize: 1,
      })
      .mockRejectedValueOnce(new Error('latest AAPL failed'));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    expect(await screen.findByText('已加载风险')).toBeInTheDocument();
    expect(await screen.findByText('AI 建议降级')).toBeInTheDocument();
    expect(screen.getByText(/latest AAPL failed/)).toBeInTheDocument();
  });

  it('loads each unique holding through the latest endpoint once', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ positions: [
      { symbol: '600519', market: 'cn', currency: 'CNY', quantity: 1, avgCost: 1500, totalCost: 1500, lastPrice: 1600, marketValueBase: 1600, unrealizedPnlBase: 100, unrealizedPnlPct: 6.67, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
      { symbol: '600519', market: 'cn', currency: 'CNY', quantity: 2, avgCost: 1500, totalCost: 3000, lastPrice: 1600, marketValueBase: 3200, unrealizedPnlBase: 200, unrealizedPnlPct: 6.67, valuationCurrency: 'CNY', priceSource: 'history_close', priceDate: '2026-06-17', priceStale: false, priceAvailable: true },
    ] }));
    getLatestDecisionSignals.mockResolvedValueOnce({
      items: [makeDecisionSignal({ stockCode: '600519', riskSummary: '唯一 latest 风险' })],
      total: 1,
      page: 1,
      pageSize: 1,
    });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    expect(await screen.findAllByText('唯一 latest 风险')).toHaveLength(2);
    expect(getLatestDecisionSignals).toHaveBeenCalledTimes(1);
    expect(decisionSignalsApi.list).not.toHaveBeenCalled();
  });

  it('limits concurrent latest lookups for large portfolios', async () => {
    const positions = Array.from({ length: 10 }, (_, index) => makePosition({
      symbol: `AAPL${index}`,
      market: 'us',
      currency: 'USD',
      totalCost: 100 + index,
      marketValueBase: 120 + index,
    }));
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ positions }));
    let inFlight = 0;
    let maxInFlight = 0;
    getLatestDecisionSignals.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return { items: [], total: 0, page: 1, pageSize: 1 };
    });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    expect(await screen.findByText('AAPL0')).toBeInTheDocument();
    await waitFor(() => expect(getLatestDecisionSignals).toHaveBeenCalledTimes(10));
    await waitFor(() => expect(inFlight).toBe(0));
    expect(maxInFlight).toBeLessThanOrEqual(6);
  });

  it('submits manual analysis for a held position without exposing portfolio details in the UI call', async () => {
    getSnapshot.mockResolvedValueOnce(makeSnapshot({ fxStale: true, positions: [
      { symbol: 'HK00700', market: 'hk', currency: 'HKD', quantity: 10, avgCost: 400, totalCost: 4000, lastPrice: 420, marketValueBase: 4200, unrealizedPnlBase: 200, unrealizedPnlPct: 5, valuationCurrency: 'HKD', priceSource: 'history_close', priceDate: '2026-03-18', priceStale: true, priceAvailable: true },
    ] }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    const row = screen.getByText('HK00700').closest('tr');
    expect(row).not.toBeNull();
    fireEvent.click(within(row as HTMLTableRowElement).getByRole('button', { name: '分析' }));

    await waitFor(() => {
      expect(analyzePosition).toHaveBeenCalledWith('HK00700', {
        accountId: 1,
        analysisPhase: 'auto',
        force: false,
      });
    });
    expect(await screen.findByText('已提交 HK00700 分析，进度看下方进度条，完成后可直接看报告。')).toBeInTheDocument();
  });








  it('deactivates the selected account from the account toolbar and reloads accounts', async () => {
    getAccounts
      .mockResolvedValueOnce(makeAccounts([{ id: 1, name: 'Main' }, { id: 2, name: 'Alt' }]))
      .mockResolvedValueOnce(makeAccounts([{ id: 2, name: 'Alt' }]));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);

    await waitForInitialLoad();

    const accountSelect = screen.getAllByRole('combobox')[0];
    fireEvent.change(accountSelect, { target: { value: '1' } });

    await waitFor(() => expect(getSnapshot).toHaveBeenLastCalledWith({ accountId: 1, costMethod: 'avg', includeRealtime: false }));
    const deleteButton = screen.getByRole('button', { name: '删除账户' });
    await waitFor(() => expect(deleteButton).toBeEnabled());
    fireEvent.click(deleteButton);

    const dialog = await screen.findByRole('dialog', { name: '删除持仓账户' });
    expect(dialog).toHaveTextContent(
      '删除后该账户会从默认列表、快照、风险和录入入口隐藏',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }));

    await waitFor(() => expect(deleteAccount).toHaveBeenCalledWith(1));
    await waitFor(() => expect(getAccounts).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('Main (#1)')).not.toBeInTheDocument());
    expect(screen.getAllByRole('option', { name: 'Alt (#2)' }).length).toBeGreaterThan(0);
  });

  it('ignores stale getSnapshot responses when switching accounts', async () => {
    const account1Snapshot = deferredPromise<ReturnType<typeof makeSnapshot>>();

    getAccounts.mockResolvedValue(makeAccounts([{ id: 1, name: 'Main' }, { id: 2, name: 'Alt' }]));
    getSnapshot.mockImplementation(async ({ accountId }: { accountId?: number } = {}) => {
      if (accountId === 1) {
        return account1Snapshot.promise;
      }
      if (accountId === 2) {
        return makeSnapshot({
          accountId: 2,
          fxStale: false,
          positions: [makePosition({ symbol: 'FRESH_ACC2', market: 'us' })],
        });
      }
      return makeSnapshot({ accountId: 1, accountCount: 2, fxStale: false });
    });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);
    await waitForInitialLoad();

    const accountSelect = screen.getAllByRole('combobox')[0];
    fireEvent.change(accountSelect, { target: { value: '1' } });
    await waitFor(() => expect(getSnapshot).toHaveBeenCalledWith({
      accountId: 1,
      costMethod: 'avg',
      includeRealtime: false,
    }));

    fireEvent.change(accountSelect, { target: { value: '2' } });
    expect(await screen.findByText('FRESH_ACC2')).toBeInTheDocument();

    await act(async () => {
      account1Snapshot.resolve(makeSnapshot({
        accountId: 1,
        fxStale: false,
        positions: [makePosition({ symbol: 'STALE_ACC1', market: 'cn' })],
      }));
      await account1Snapshot.promise;
    });

    expect(screen.getByText('FRESH_ACC2')).toBeInTheDocument();
    expect(screen.queryByText('STALE_ACC1')).not.toBeInTheDocument();
  });

  it('ignores stale listTrades responses when switching event tabs', async () => {
    const pendingTrades = deferredPromise<{
      items: Array<Record<string, unknown>>;
      total: number;
      page: number;
      pageSize: number;
    }>();

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);
    await waitForInitialLoad();

    listTrades.mockReturnValueOnce(pendingTrades.promise);
    listCashLedger.mockResolvedValueOnce({
      items: [
        {
          id: 88,
          accountId: 1,
          eventDate: '2026-06-18',
          direction: 'in',
          amount: 5000,
          currency: 'CNY',
          note: null,
          createdAt: '2026-06-18T00:00:00Z',
        },
      ],
      total: 45,
      page: 1,
      pageSize: 20,
    });

    fireEvent.change(screen.getByDisplayValue('全部买卖方向'), { target: { value: 'buy' } });
    await waitFor(() => expect(listTrades).toHaveBeenCalledTimes(2));

    fireEvent.change(screen.getByDisplayValue('交易流水'), { target: { value: 'cash' } });
    expect(await screen.findByText(/2026-06-18 流入 5,000.00 元/)).toBeInTheDocument();
    expect(screen.getByText('第 1 / 3 页')).toBeInTheDocument();

    await act(async () => {
      pendingTrades.resolve({
        items: [
          {
            id: 99,
            accountId: 1,
            symbol: 'STALE_TRADE',
            tradeDate: '2026-05-01',
            side: 'buy',
            quantity: 10,
            price: 100,
            fee: 0,
            tax: 0,
            tradeUid: null,
            note: null,
            createdAt: '2026-05-01T00:00:00Z',
          },
        ],
        total: 100,
        page: 1,
        pageSize: 20,
      });
      await pendingTrades.promise;
    });

    expect(screen.getByText(/2026-06-18 流入 5,000.00 元/)).toBeInTheDocument();
    expect(screen.getByText('第 1 / 3 页')).toBeInTheDocument();
    expect(screen.queryByText('第 1 / 5 页')).not.toBeInTheDocument();
  });

  it('does not re-fetch brokers or accounts when changing broker selection', async () => {
    listImportBrokers.mockResolvedValue({
      brokers: [
        { broker: 'huatai', aliases: [], displayName: '华泰' },
        { broker: 'citic', aliases: [], displayName: '中信' },
      ],
    });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);
    await waitForInitialLoad();
    await screen.findByRole('option', { name: 'citic（中信）' });

    const initialBrokersCalls = listImportBrokers.mock.calls.length;
    const initialAccountsCalls = getAccounts.mock.calls.length;

    const brokerSelect = screen.getByDisplayValue('huatai（华泰）') as HTMLSelectElement;
    fireEvent.change(brokerSelect, { target: { value: 'citic' } });

    await act(async () => {
      await Promise.resolve();
    });

    expect(brokerSelect.value).toBe('citic');
    expect(listImportBrokers).toHaveBeenCalledTimes(initialBrokersCalls);
    expect(getAccounts).toHaveBeenCalledTimes(initialAccountsCalls);
  });

  it('guards double-submit on trade creation and ignores post-unmount settlements', async () => {
    const pendingTrade = deferredPromise<{ id: number }>();
    const pendingRefreshTrades = deferredPromise<{
      items: never[];
      total: number;
      page: number;
      pageSize: number;
    }>();

    createTrade.mockReturnValueOnce(pendingTrade.promise);

    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { unmount } = render(<MemoryRouter><PortfolioPage /></MemoryRouter>);
      await waitForInitialLoad();

      const accountSelect = screen.getAllByRole('combobox')[0];
      fireEvent.change(accountSelect, { target: { value: '1' } });
      await waitFor(() => expect(screen.getByRole('button', { name: '提交交易' })).toBeEnabled());

      fireEvent.change(screen.getAllByPlaceholderText('代码 / 中文名 / 拼音首字母，如 000657、中钨、zwgx')[0], { target: { value: '600519' } });
      fireEvent.change(screen.getByPlaceholderText('例如 1000'), { target: { value: '100' } });
      fireEvent.change(screen.getByPlaceholderText('例如 10.00'), { target: { value: '1800' } });

      const submitTradeButton = screen.getByRole('button', { name: '提交交易' });
      fireEvent.click(submitTradeButton);
      fireEvent.click(submitTradeButton);

      expect(createTrade).toHaveBeenCalledTimes(1);
      expect(submitTradeButton).toBeDisabled();

      listTrades.mockReturnValueOnce(pendingRefreshTrades.promise);
      fireEvent.click(screen.getByRole('button', { name: '刷新流水' }));

      unmount();

      await act(async () => {
        pendingTrade.resolve({ id: 1 });
        pendingRefreshTrades.resolve({ items: [], total: 0, page: 1, pageSize: 20 });
        await Promise.resolve();
      });

      expect(consoleErrorSpy).not.toHaveBeenCalled();
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });


  it('scopes CSV commit results and dry-run labels per account across concurrent imports (OR-COR-b6e0fe05)', async () => {
    const pendingCommitA = deferredPromise<{
      accountId: number;
      recordCount: number;
      insertedCount: number;
      duplicateCount: number;
      failedCount: number;
      dryRun: boolean;
      errors: string[];
    }>();
    const pendingCommitB = deferredPromise<{
      accountId: number;
      recordCount: number;
      insertedCount: number;
      duplicateCount: number;
      failedCount: number;
      dryRun: boolean;
      errors: string[];
    }>();

    getAccounts.mockResolvedValue(makeAccounts([{ id: 1, name: 'AccA' }, { id: 2, name: 'AccB' }]));
    commitCsvImport.mockImplementation(async (accountId: number) => (
      accountId === 1 ? pendingCommitA.promise : pendingCommitB.promise
    ));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);
    await waitForInitialLoad();

    const accountSelect = screen.getAllByRole('combobox')[0];
    fireEvent.change(accountSelect, { target: { value: '1' } });
    await waitFor(() => expect(getSnapshot).toHaveBeenLastCalledWith({ accountId: 1, costMethod: 'avg', includeRealtime: false }));

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    const csvFile = new File(['date,symbol\n2026-06-18,600519'], 'trades.csv', { type: 'text/csv' });
    fireEvent.change(fileInput, { target: { files: [csvFile] } });

    const dryRunCheckbox = screen.getByLabelText('仅预演（不写入）') as HTMLInputElement;
    expect(dryRunCheckbox.checked).toBe(true);
    fireEvent.click(dryRunCheckbox);
    expect(dryRunCheckbox.checked).toBe(false);

    // Start real CSV import in account A.
    fireEvent.click(screen.getByRole('button', { name: '提交导入' }));
    await waitFor(() => expect(commitCsvImport).toHaveBeenCalledWith(1, 'huatai', csvFile, false));

    // Switch to account B and run dry-run import.
    fireEvent.change(accountSelect, { target: { value: '2' } });
    fireEvent.click(dryRunCheckbox);
    expect(dryRunCheckbox.checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '提交导入' }));
    await waitFor(() => expect(commitCsvImport).toHaveBeenCalledWith(2, 'huatai', csvFile, true));

    // B finishes first.
    await act(async () => {
      pendingCommitB.resolve({
        accountId: 2,
        recordCount: 5,
        insertedCount: 5,
        duplicateCount: 0,
        failedCount: 0,
        dryRun: true,
        errors: [],
      });
      await pendingCommitB.promise;
    });

    expect(await screen.findByText('CSV 预演结果')).toBeInTheDocument();
    expect(screen.getByText('预演检查：写入 5 条，重复 0 条，失败 0 条。')).toBeInTheDocument();

    // A finishes second with partial failures while B is still active.
    await act(async () => {
      pendingCommitA.resolve({
        accountId: 1,
        recordCount: 3,
        insertedCount: 2,
        duplicateCount: 0,
        failedCount: 1,
        dryRun: false,
        errors: ['row 3 invalid'],
      });
      await pendingCommitA.promise;
    });

    // While viewing B, B's dry-run result remains shown and unchecking dry-run does NOT relabel it as real write.
    expect(screen.getByText('CSV 预演结果')).toBeInTheDocument();
    expect(screen.getByText('预演检查：写入 5 条，重复 0 条，失败 0 条。')).toBeInTheDocument();
    fireEvent.click(dryRunCheckbox);
    expect(dryRunCheckbox.checked).toBe(false);
    expect(screen.getByText('CSV 预演结果')).toBeInTheDocument();
    expect(screen.getByText('预演检查：写入 5 条，重复 0 条，失败 0 条。')).toBeInTheDocument();
    expect(screen.queryByText(/实际写入：写入 5 条/)).not.toBeInTheDocument();

    // Switch back to account A: A's own real-write partial failure result is preserved accurately.
    fireEvent.change(accountSelect, { target: { value: '1' } });
    expect(await screen.findByText('CSV 提交结果')).toBeInTheDocument();
    expect(screen.getByText('实际写入：写入 2 条，重复 0 条，失败 1 条。')).toBeInTheDocument();
    expect(screen.queryByText(/写入 5 条/)).not.toBeInTheDocument();

    // Toggling dry-run back on while viewing A must NOT relabel A's real write as dry-run.
    fireEvent.click(dryRunCheckbox);
    expect(dryRunCheckbox.checked).toBe(true);
    expect(screen.getByText('CSV 提交结果')).toBeInTheDocument();
    expect(screen.getByText('实际写入：写入 2 条，重复 0 条，失败 1 条。')).toBeInTheDocument();
  });


  it('shows an explicit events error state instead of empty ledger when snapshot succeeds after events 503 (OR-COR-16d45fb3)', async () => {
    const pendingSnapshotB = deferredPromise<ReturnType<typeof makeSnapshot>>();
    let acc2TradeCalls = 0;

    getAccounts.mockResolvedValue(makeAccounts([
      { id: 1, name: 'AccA' },
      { id: 2, name: 'AccB' },
    ]));
    getSnapshot.mockImplementation(async ({ accountId }: { accountId?: number } = {}) => {
      if (accountId === 1) {
        return makeSnapshot({
          accountId: 1,
          fxStale: false,
          positions: [makePosition({ symbol: 'POS_A', market: 'cn' })],
        });
      }
      if (accountId === 2) {
        return pendingSnapshotB.promise;
      }
      return makeSnapshot({ accountId: 1, accountCount: 2, fxStale: false });
    });
    listTrades.mockImplementation(async ({ accountId }: { accountId?: number } = {}) => {
      if (accountId === 1) {
        return {
          items: [{
            id: 11,
            accountId: 1,
            symbol: 'TRADE_A',
            tradeDate: '2026-06-18',
            side: 'buy',
            quantity: 10,
            price: 100,
            fee: 0,
            tax: 0,
            currency: 'CNY',
            note: null,
            createdAt: '2026-06-18T00:00:00Z',
          }],
          total: 1,
          page: 1,
          pageSize: 20,
        };
      }
      if (accountId === 2) {
        acc2TradeCalls += 1;
        if (acc2TradeCalls === 1) {
          throw createApiError(createParsedApiError({ title: '流水接口异常', message: 'Events ledger 503' }));
        }
        return {
          items: [{
            id: 22,
            accountId: 2,
            symbol: 'TRADE_B',
            tradeDate: '2026-06-18',
            side: 'buy',
            quantity: 5,
            price: 200,
            fee: 0,
            tax: 0,
            currency: 'USD',
            note: null,
            createdAt: '2026-06-18T00:00:00Z',
          }],
          total: 1,
          page: 1,
          pageSize: 20,
        };
      }
      return { items: [], total: 0, page: 1, pageSize: 20 };
    });

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);
    await waitForInitialLoad();

    const accountSelect = screen.getAllByRole('combobox')[0];
    fireEvent.change(accountSelect, { target: { value: '1' } });
    expect(await screen.findByText(/TRADE_A/)).toBeInTheDocument();

    // Switch to account B: events fetch fails with 503 before snapshot resolves.
    fireEvent.change(accountSelect, { target: { value: '2' } });
    expect(await screen.findByText('流水加载失败')).toBeInTheDocument();
    expect(screen.getByText('Events ledger 503')).toBeInTheDocument();

    // Now account B's snapshot succeeds (clearing global error).
    await act(async () => {
      pendingSnapshotB.resolve(makeSnapshot({
        accountId: 2,
        fxStale: false,
        positions: [makePosition({ symbol: 'POS_B', market: 'us' })],
      }));
      await pendingSnapshotB.promise;
    });

    expect(await screen.findByText('POS_B')).toBeInTheDocument();
    expect(screen.getByText('流水加载失败')).toBeInTheDocument();
    expect(screen.getByText('Events ledger 503')).toBeInTheDocument();
    expect(screen.queryByText('暂无流水')).not.toBeInTheDocument();
    expect(screen.queryByText(/TRADE_A/)).not.toBeInTheDocument();

    // Refreshing events clears the error and shows account B's real ledger rows.
    fireEvent.click(screen.getByRole('button', { name: '刷新流水' }));
    expect(await screen.findByText(/TRADE_B/)).toBeInTheDocument();
    expect(screen.queryByText('流水加载失败')).not.toBeInTheDocument();
    expect(screen.queryByText('暂无流水')).not.toBeInTheDocument();
  });

  it('manual entry defaults to the real account, shows name+price, note and non-trading hint', async () => {
    getAccounts.mockResolvedValue(makeAccounts([
      { id: 2, name: 'M26模拟盘', kind: 'sim' },
      { id: 1, name: '真实持仓', kind: 'real' },
    ]));
    getSnapshot.mockImplementation(async ({ accountId }: { accountId?: number } = {}) => makeSnapshot({
      accountId,
      fxStale: false,
      positions: [makePosition({ symbol: '000657', name: '中钨高新' })],
    }));

    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);
    await waitForInitialLoad();

    // 持仓表显示中文名，不再是「名称未提供」
    expect(await screen.findByText('中钨高新')).toBeInTheDocument();
    expect(screen.queryByText('名称未提供')).not.toBeInTheDocument();

    // 三张录入表单的账户下拉默认真实持仓（id=1），哪怕它排在模拟账户后面
    const entrySelects = screen.getAllByLabelText('录入账户') as HTMLSelectElement[];
    expect(entrySelects).toHaveLength(3);
    entrySelects.forEach((select) => expect(select.value).toBe('1'));

    // 输满 6 位代码自动出中文名 + 现价确认
    fireEvent.change(screen.getAllByPlaceholderText('代码 / 中文名 / 拼音首字母，如 000657、中钨、zwgx')[0], { target: { value: '000657' } });
    expect(await screen.findByText(/中钨高新（000657） · 现价 35\.600 元/)).toBeInTheDocument();

    // 周六录入提示非交易日
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-12-12' } });
    expect((await screen.findAllByText('非交易日，价格为最近收盘。')).length).toBeGreaterThan(0);

    // 必填校验中文文案（数量未填）
    fireEvent.click(screen.getByRole('button', { name: '提交交易' }));
    expect(await screen.findByText('数量必须大于 0，请填写股数。')).toBeInTheDocument();
    expect(createTrade).not.toHaveBeenCalled();

    // 填齐 + 备注后提交到真实账户，备注一并带上
    fireEvent.change(screen.getByPlaceholderText('例如 1000'), { target: { value: '1000' } });
    fireEvent.change(screen.getByPlaceholderText('例如 10.00'), { target: { value: '35.6' } });
    fireEvent.change(screen.getByPlaceholderText('例如 正T买入'), { target: { value: '正T买入' } });
    fireEvent.click(screen.getByRole('button', { name: '提交交易' }));
    await waitFor(() => expect(createTrade).toHaveBeenCalledWith(expect.objectContaining({
      accountId: 1,
      symbol: '000657',
      quantity: 1000,
      price: 35.6,
      note: '正T买入',
    })));
  });

  it('fork33: 可用现金/去CNY/录入导入事件默认折叠/初载不闪0', async () => {
    render(<MemoryRouter><PortfolioPage /></MemoryRouter>);
    // 初载：汇总显示加载中，不闪 0.00
    expect(screen.getAllByText('加载中…').length).toBeGreaterThan(0);
    await waitForInitialLoad();
    expect(screen.getByText('可用现金（元）')).toBeInTheDocument();
    expect(screen.queryByText('总现金')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('CNY');
    for (const title of ['手工录入：交易', '手工录入：资金流水', '手工录入：公司行为', '券商 CSV 导入', '事件记录']) {
      const heading = screen.getByRole('heading', { name: title });
      const details = heading.closest('details');
      expect(details).not.toBeNull();
      expect((details as HTMLDetailsElement).open).toBe(false);
    }
    expect(screen.getByText('价格更新到哪天')).toBeInTheDocument();
  });
});
