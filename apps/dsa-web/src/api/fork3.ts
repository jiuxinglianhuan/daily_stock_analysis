import apiClient from './index';

/**
 * fork3 API（/api/v1/fork3 前缀）。
 * 与其它 api 模块不同，这里按后端契约原样保留 snake_case 字段名，不做 camelCase 转换。
 */

const BASE = '/api/v1/fork3';

export type Fork3Trigger = {
  label: string;
  price_low: number | null;
  price_high: number | null;
  distance?: number | null;
  distance_pct?: number | null;
};

export type Fork3ReportSummary = {
  code: string;
  name: string | null;
  verdict: string | null;
  score: number | null;
  close: number | null;
  change_pct: number | null;
};

export type Fork3Holding = {
  code: string;
  name: string | null;
  shares: number | null;
  cost_price: number | null;
  current_price: number | null;
  market_value: number | null;
  profit: number | null;
  profit_pct: number | null;
  core_shares: number | null;
  active_shares: number | null;
  note: string | null;
  triggers: Fork3Trigger[];
  nearest_trigger: { label: string; distance: number | null; distance_pct: number | null } | null;
};

export type Fork3LedgerRecent = {
  date: string;
  code: string;
  name?: string | null;
  dsa_verdict: string | null;
  dsa_score: number | null;
  claude_view: string | null;
  close: number | null;
  next_change_pct: number | null;
  hit_dsa: boolean | null;
  hit_claude: boolean | null;
};

export type Fork3Ledger = {
  summary: {
    total: number;
    dsa_hits: number;
    dsa_total: number;
    claude_hits: number;
    claude_total: number;
    dsa_hit_rate: number | null;
    claude_hit_rate: number | null;
  };
  recent: Fork3LedgerRecent[];
};

export type Fork3CompletenessStatus = 'measured' | 'feed' | 'estimate' | 'missing' | string;

export type Fork3Completeness = {
  date: string | null;
  codes: string[];
  items: Array<{
    code: string;
    item: string;
    status: Fork3CompletenessStatus;
    source: string | null;
    detail: string | null;
    label?: string | null;
    fix_hint?: string | null;
  }>;
};

export type Fork3Announcement = {
  code: string | null;
  title: string;
  url: string | null;
  published_at: string | null;
  priority: string | null;
  keywords: string[] | string | null;
};

export type Fork3Commodity = {
  symbol: string;
  name: string | null;
  price: number | null;
  unit: string | null;
  date: string | null;
  source: string | null;
  week_change_pct: number | null;
  stale: boolean;
};

export type Fork3Peers = {
  code: string;
  peers: Array<{ code: string; name: string | null; change_pct: number | null }>;
  median_change_pct: number | null;
  relative_strength: number | null;
};

export type Fork3RealAccount = {
  total_assets?: number | null;
  total_equity?: number | null;
  market_value?: number | null;
  cash?: number | null;
  available_cash?: number | null;
  frozen_cash?: number | null;
  profit?: number | null;
  profit_pct?: number | null;
  today_profit?: number | null;
  position_pct?: number | null;
  cash_pct?: number | null;
};

export type Fork3SimSummary = {
  accounts_count?: number | null;
  count?: number | null;
  principal?: number | null;
  equity?: number | null;
  total_equity?: number | null;
  cash?: number | null;
  market_value?: number | null;
  pnl?: number | null;
  profit?: number | null;
  pnl_pct?: number | null;
  profit_pct?: number | null;
  today_pnl?: number | null;
  error?: string | null;
};

export type Fork3IntradayNote = {
  id: number;
  code: string;
  name: string;
  title: string;
  content: string;
  verdict: string;
  created_at: string;
};

export type Fork3WatchStatus = {
  running: boolean;
  enabled: boolean;
  trading_now: boolean;
  last_check_at: string | null;
  last_prices: Record<string, number>;
  plan_codes: string[];
};

export type Fork3AnalysisProgressTask = {
  task_id: string;
  code: string;
  name: string | null;
  status: string;
  stage: string;
  stage_label: string;
  progress: number;
  message: string | null;
  error: string | null;
  report_id: number | null;
  source: string;
  created_at: string | null;
  started_at: string | null;
  completed_at: string | null;
};

export type Fork3AnalysisProgress = {
  running: boolean;
  stage: string;
  stage_label: string;
  progress: number;
  current_code: string | null;
  current_name: string | null;
  message: string | null;
  total: number;
  completed_count: number;
  failed_count: number;
  active_count: number;
  finished_at: string | null;
  latest_report: { report_id: number; code: string; name: string } | null;
  error: string | null;
  stages: Array<{ key: string; label: string }>;
  tasks: Fork3AnalysisProgressTask[];
};

export type Fork3TriggerEvent = {
  id: number;
  date: string;
  code: string;
  name: string;
  label: string;
  price: number | null;
  action: string;
  shares: number | null;
  notified: number;
  notify_detail: string;
  created_at: string;
};

export type Fork3WatchlistRow = {
  code: string;
  name: string | null;
  close: number | null;
  change_pct: number | null;
  price_date: string | null;
  buy_label: string | null;
  buy_price_low: number | null;
  buy_price_high: number | null;
  buy_distance: number | null;
  buy_distance_pct: number | null;
  buy_inside: boolean;
};

export type Fork3Overview = {
  watchlist?: Fork3WatchlistRow[];
  intraday_notes?: Fork3IntradayNote[];
  intraday_note?: Fork3IntradayNote | null;
  holdings_totals?: { market_value?: number | null; profit?: number | null; cash?: number | null; equity?: number | null } | null;
  real_account?: Fork3RealAccount | null;
  sim?: Fork3SimSummary | null;
  sim_summary?: Fork3SimSummary | null;
  date: string | null;
  reports_summary: Fork3ReportSummary[];
  holdings: Fork3Holding[];
  ledger: Fork3Ledger;
  completeness: Fork3Completeness;
  announcements: Fork3Announcement[];
  commodities: Fork3Commodity[];
  peers: Fork3Peers[];
  newsnow: { sources: Array<{ id: string; name: string | null; count: number | null; error: string | null }> };
};

export type Fork3SimTrade = {
  id?: number | string;
  account?: string | null;
  date?: string | null;
  trade_date?: string | null;
  code: string;
  name?: string | null;
  side: string;
  price?: number | null;
  shares?: number | null;
  fee?: number | null;
  amount?: number | null;
};

export type Fork3SimWatchItem = {
  id?: number | string;
  date?: string | null;
  code: string;
  name?: string | null;
  score?: number | null;
  level?: string | null;
  buy_low?: number | null;
  buy_high?: number | null;
  sell_plan?: string | null;
  stop_loss?: string | null;
  risk?: string | null;
  reason?: string | null;
  price?: number | null;
  pct?: number | null;
};

export type Fork3SimAccount = {
  id?: number | string;
  name: string;
  account_name?: string | null;
  group?: string | null;
  today_change?: number | null;
  trade_count?: number | null;
  closed_count?: number | null;
  win_count?: number | null;
  win_rate?: number | null;
  realized_pnl?: number | null;
  trades?: Fork3SimTrade[];
  closed_trades?: Array<{ date: string; code: string; name?: string | null; shares?: number | null; price?: number | null; pnl?: number | null; pnl_pct?: number | null }>;
  positions?: Array<{ code: string; name: string; shares?: number | null; cost_price?: number | null; current_price?: number | null; market_value?: number | null; profit?: number | null; profit_pct?: number | null; today_pct?: number | null; sellable?: boolean | null }>;
  display?: string | null;
  display_name?: string | null;
  equity?: number | null;
  principal?: number | null;
  cash?: number | null;
  market_value?: number | null;
  profit?: number | null;
  pnl?: number | null;
  profit_pct?: number | null;
  pnl_pct?: number | null;
  positions_count?: number | null;
  status?: string | null;
};

export type Fork3SimOverview = {
  accounts: Fork3SimAccount[];
  total: {
    equity?: number | null; principal?: number | null; cash?: number | null;
    market_value?: number | null; profit?: number | null; pnl?: number | null;
    profit_pct?: number | null; pnl_pct?: number | null;
    accounts_count?: number | null; count?: number | null; accounts?: number | null;
    today_change?: number | null; quote_time?: string | null;
  };
  groups?: Array<{ group: string; accounts?: number | null; initial_capital?: number | null; equity?: number | null; pnl?: number | null; pnl_pct?: number | null }>;
  snapshots?: { total?: Array<{ date: string; equity: number }>; accounts?: Record<string, Array<{ date: string; equity: number }>> } | null;
  error?: string | null;
  retryable?: boolean;
};

export type Fork3Method = {
  code?: string | null;
  name: string;
  status?: string | null;
  description?: string | null;
  updated_at?: string | null;
  candidates?: Array<{ code?: string; name?: string; note?: string } | string> | null;
  [key: string]: unknown;
};

export type Fork3NotifyChannel = {
  id: string;
  name?: string | null;
  enabled?: boolean;
  configured?: boolean;
  [key: string]: unknown;
};

export type Fork3SimMethods = {
  date: string | null;
  gate: {
    index_name: string | null;
    close: number | null;
    ma60: number | null;
    ma40: number | null;
    gate_open: boolean;
    note: string | null;
  } | null;
  candidates: Array<{ method: string; code: string; name: string | null; note: string | null }>;
  b4b5: { fill_rate: number | null; win_rate: number | null; closed_trades: number | null } | null;
  raw: Record<string, unknown> | null;
};

export type Fork3ApiKeyScope = 'read' | 'write';

export type Fork3ApiKey = {
  id: number | string;
  name: string;
  prefix: string;
  scope: Fork3ApiKeyScope | string;
  created_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
};

export type Fork3ApiKeyCreated = {
  id: number | string;
  name: string;
  prefix: string;
  scope: Fork3ApiKeyScope | string;
  api_key: string;
};

export type Fork3TotpStatus = { enabled: boolean; pending: boolean };
export type Fork3TotpSetup = { secret: string; otpauth_url: string };
export type Fork3TrustedDevice = { id: string; label: string; created_at: string; expires_at: string; last_used_at: string | null; current: boolean };

export type Fork3HoldingPlan = {
  code: string;
  name?: string | null;
  core_shares: number | null;
  active_shares: number | null;
  triggers: Array<{ label: string; price_low: number | null; price_high: number | null }>;
  note: string | null;
};

export const fork3Api = {
  async getOverview(date?: string): Promise<Fork3Overview> {
    const { data } = await apiClient.get<Fork3Overview>(`${BASE}/overview`, {
      params: date ? { date } : undefined,
    });
    // 后端契约：真实汇总在 holdings_totals，模拟汇总单独走 sim/overview。
    // 在接口层合成页面用的 real_account / sim_summary，真实与模拟永不相加。
    if (!data.real_account && data.holdings_totals) {
      const t = data.holdings_totals;
      data.real_account = {
        total_assets: t.equity ?? null,
        market_value: t.market_value ?? null,
        cash: t.cash ?? null,
        profit: t.profit ?? null,
        position_pct: t.equity && t.market_value != null ? (t.market_value / t.equity) * 100 : null,
        cash_pct: t.equity && t.cash != null ? (t.cash / t.equity) * 100 : null,
      };
    }
    if (!data.sim_summary && !data.sim) {
      try {
        const sim = await fork3Api.getSimOverview();
        data.sim_summary = {
          accounts_count: sim.accounts?.length ?? null,
          principal: sim.total?.principal ?? null,
          equity: sim.total?.equity ?? null,
          pnl: sim.total?.pnl ?? sim.total?.profit ?? null,
          pnl_pct: sim.total?.pnl_pct ?? sim.total?.profit_pct ?? null,
          error: sim.error ?? null,
        };
      } catch {
        data.sim_summary = { error: '模拟盘数据暂时读不到，可到模拟盘页重试' };
      }
    }
    return data;
  },

  async getSimOverview(): Promise<Fork3SimOverview> {
    const { data } = await apiClient.get<Fork3SimOverview>(`${BASE}/sim/overview`);
    return data;
  },

  async getSimMethods(): Promise<Fork3SimMethods> {
    const { data } = await apiClient.get<Fork3SimMethods>(`${BASE}/sim/methods`);
    return data;
  },

  async getSimTrades(account?: string, limit = 200): Promise<{ trades: Fork3SimTrade[]; error?: string | null }> {
    const { data } = await apiClient.get<{ trades: Fork3SimTrade[]; error?: string | null }>(
      `${BASE}/sim/trades`, { params: { ...(account ? { account } : {}), limit } },
    );
    return data;
  },

  async getSimWatchlist(day?: string): Promise<{ date: string | null; dates: string[]; items: Fork3SimWatchItem[]; error?: string | null }> {
    const { data } = await apiClient.get<{ date: string | null; dates: string[]; items: Fork3SimWatchItem[]; error?: string | null }>(
      `${BASE}/sim/watchlist`, { params: day ? { day } : undefined },
    );
    return data;
  },

  async createSimTrade(body: {
    account: string; side: 'BUY' | 'SELL'; code: string; name?: string;
    price: number; shares: number; date?: string;
  }): Promise<{ ok: boolean; error?: string | null }> {
    const { data } = await apiClient.post<{ ok: boolean; error?: string | null }>(`${BASE}/sim/trades`, body);
    return data;
  },

  async listApiKeys(): Promise<{ keys: Fork3ApiKey[] }> {
    const { data } = await apiClient.get<{ keys: Fork3ApiKey[] }>(`${BASE}/api-keys`);
    return data;
  },

  async createApiKey(name: string, scope: Fork3ApiKeyScope): Promise<Fork3ApiKeyCreated> {
    const { data } = await apiClient.post<Fork3ApiKeyCreated>(`${BASE}/api-keys`, { name, scope });
    return data;
  },

  async revokeApiKey(id: number | string): Promise<{ ok: boolean }> {
    const { data } = await apiClient.delete<{ ok: boolean }>(`${BASE}/api-keys/${encodeURIComponent(String(id))}`);
    return data;
  },

  async getTotpStatus(): Promise<Fork3TotpStatus> {
    const { data } = await apiClient.get<Fork3TotpStatus>(`${BASE}/totp/status`);
    return data;
  },

  async setupTotp(): Promise<Fork3TotpSetup> {
    const { data } = await apiClient.post<Fork3TotpSetup>(`${BASE}/totp/setup`);
    return data;
  },

  async enableTotp(code: string): Promise<{ ok: boolean; backup_codes: string[] }> {
    const { data } = await apiClient.post<{ ok: boolean; backup_codes: string[] }>(`${BASE}/totp/enable`, { code });
    return data;
  },

  async disableTotp(password: string, code: string): Promise<{ ok: boolean }> {
    const { data } = await apiClient.post<{ ok: boolean }>(`${BASE}/totp/disable`, { password, code });
    return data;
  },

  async listTrustedDevices(): Promise<{ devices: Fork3TrustedDevice[] }> {
    const { data } = await apiClient.get<{ devices: Fork3TrustedDevice[] }>(`${BASE}/trusted-devices`);
    return data;
  },

  async revokeTrustedDevice(id: string): Promise<{ ok: boolean }> {
    const { data } = await apiClient.delete<{ ok: boolean }>(`${BASE}/trusted-devices/${encodeURIComponent(id)}`);
    return data;
  },

  async getHoldingPlans(): Promise<{ plans: Fork3HoldingPlan[] }> {
    const { data } = await apiClient.get<{ plans: Fork3HoldingPlan[] }>(`${BASE}/holdings/plans`);
    return data;
  },

  async saveHoldingPlan(plan: Fork3HoldingPlan): Promise<{ ok: boolean }> {
    const { data } = await apiClient.put<{ ok: boolean }>(`${BASE}/holdings/plan`, plan);
    return data;
  },



  async getMethods(): Promise<{ methods: Fork3Method[] }> {
    const { data } = await apiClient.get<{ methods: Fork3Method[] }>(`${BASE}/methods`);
    const list = Array.isArray(data?.methods) ? data.methods : [];
    // 后端以 name 为方法代号，前端卡片用 code 展示。
    return { methods: list.map((m) => ({ ...m, code: m.code ?? m.name })) };
  },

  async createMethod(method: { code?: string; name: string; status?: string; description?: string }): Promise<unknown> {
    const { data } = await apiClient.post(`${BASE}/methods`, {
      name: method.code || method.name,
      status: method.status,
      description: method.description || method.name,
    });
    return data;
  },

  /** 通知渠道：后端 GET /notify/channels 返回 {channels:{bark:{enabled,configured},...}}。 */
  async getNotifyChannels(): Promise<unknown> {
    const { data } = await apiClient.get(`${BASE}/notify/channels`);
    return data;
  },

  async saveNotifyChannels(channels: Array<{ id: string; enabled: boolean }>): Promise<unknown> {
    const body: Record<string, boolean> = {};
    channels.forEach((c) => { body[c.id] = c.enabled; });
    const { data } = await apiClient.put(`${BASE}/notify/channels`, { channels: body });
    return data;
  },

  async testNotifyChannel(channel: string): Promise<unknown> {
    const { data } = await apiClient.post(`${BASE}/notify/test`, { channel });
    return data;
  },

  /** Bark 配置状态：后端只回是否已配置与服务器地址，密钥永不回显。 */
  async getBarkConfig(): Promise<Fork3BarkConfig> {
    const { data } = await apiClient.get<Fork3BarkConfig>(`${BASE}/notify/bark`);
    return data;
  },

  async getWatchlistCodes(): Promise<{ codes: string[] }> {
    const { data } = await apiClient.get<{ codes: string[] }>(`${BASE}/watchlist`);
    return data;
  },

  async saveWatchlistCodes(codes: string[]): Promise<{ ok: boolean; codes: string[] }> {
    const { data } = await apiClient.put<{ ok: boolean; codes: string[] }>(`${BASE}/watchlist`, { codes });
    return data;
  },

  async getAnalysisProgress(): Promise<Fork3AnalysisProgress> {
    const { data } = await apiClient.get<Fork3AnalysisProgress>(`${BASE}/analysis-progress`);
    return data;
  },

  async getWatchStatus(): Promise<Fork3WatchStatus> {
    const { data } = await apiClient.get<Fork3WatchStatus>(`${BASE}/watch/status`);
    return data;
  },

  async getWatchEvents(limit = 20): Promise<{ events: Fork3TriggerEvent[] }> {
    const { data } = await apiClient.get<{ events: Fork3TriggerEvent[] }>(`${BASE}/watch/events`, { params: { limit } });
    return data;
  },

  async postIntradayNote(body: { content: string; code?: string; name?: string; title?: string; verdict?: string }): Promise<{ ok: boolean }> {
    const { data } = await apiClient.post<{ ok: boolean }>(`${BASE}/intraday-note`, body);
    return data;
  },

  // ---- 模拟盘设置/账户直通账本（fork34） ----
  async getSimSettings(): Promise<Record<string, unknown>> {
    const { data } = await apiClient.get<Record<string, unknown>>(`${BASE}/sim/settings`);
    return data;
  },

  async saveSimSettings(updates: { quote_source?: string; refresh_seconds?: number }): Promise<Record<string, unknown>> {
    const { data } = await apiClient.post<Record<string, unknown>>(`${BASE}/sim/settings`, updates);
    return data;
  },

  async addSimFeeRate(body: { effective_date: string; buy_rate: number; sell_rate: number; note: string }): Promise<Record<string, unknown>> {
    const { data } = await apiClient.post<Record<string, unknown>>(`${BASE}/sim/fee-rates`, body);
    return data;
  },

  async activateSimFeeRate(id: number): Promise<Record<string, unknown>> {
    const { data } = await apiClient.post<Record<string, unknown>>(`${BASE}/sim/fee-rates/${id}/activate`, {});
    return data;
  },

  async deleteSimFeeRate(id: number): Promise<Record<string, unknown>> {
    const { data } = await apiClient.delete<Record<string, unknown>>(`${BASE}/sim/fee-rates/${id}`);
    return data;
  },

  async saveSimPassword(password: string): Promise<Record<string, unknown>> {
    const { data } = await apiClient.post<Record<string, unknown>>(`${BASE}/sim/settings/password`, { password });
    return data;
  },

  async listSimApiKeys(): Promise<Record<string, unknown>> {
    const { data } = await apiClient.get<Record<string, unknown>>(`${BASE}/sim/api-keys`);
    return data;
  },

  async createSimApiKey(name: string): Promise<Record<string, unknown>> {
    const { data } = await apiClient.post<Record<string, unknown>>(`${BASE}/sim/api-keys`, { name });
    return data;
  },

  async revokeSimApiKey(id: number): Promise<Record<string, unknown>> {
    const { data } = await apiClient.delete<Record<string, unknown>>(`${BASE}/sim/api-keys/${id}`);
    return data;
  },

  async createSimAccount(body: { display: string; group: string; initial_capital: number }): Promise<Record<string, unknown>> {
    const { data } = await apiClient.post<Record<string, unknown>>(`${BASE}/sim/accounts`, body);
    return data;
  },

  async updateSimAccount(name: string, body: { display: string; group: string; initial_capital: number; cash?: number }): Promise<Record<string, unknown>> {
    const { data } = await apiClient.put<Record<string, unknown>>(`${BASE}/sim/accounts/${encodeURIComponent(name)}`, body);
    return data;
  },

  async deleteSimAccount(name: string): Promise<Record<string, unknown>> {
    const { data } = await apiClient.delete<Record<string, unknown>>(`${BASE}/sim/accounts/${encodeURIComponent(name)}`);
    return data;
  },

  async updateSimTrade(id: number, body: { date: string; side: string; price: number; shares: number }): Promise<Record<string, unknown>> {
    const { data } = await apiClient.put<Record<string, unknown>>(`${BASE}/sim/trades/${id}`, body);
    return data;
  },

  async deleteSimTrade(id: number): Promise<Record<string, unknown>> {
    const { data } = await apiClient.delete<Record<string, unknown>>(`${BASE}/sim/trades/${id}`);
    return data;
  },

  async deleteSimWatchItem(id: number): Promise<Record<string, unknown>> {
    const { data } = await apiClient.delete<Record<string, unknown>>(`${BASE}/sim/watchlist/${id}`);
    return data;
  },

  async getSimKline(code: string): Promise<{ kline: Array<Record<string, unknown>> }> {
    const { data } = await apiClient.get<{ kline: Array<Record<string, unknown>> }>(`${BASE}/sim/kline`, { params: { code } });
    return data;
  },

  async getSimMinute(code: string): Promise<{ minute: Array<Record<string, unknown>> }> {
    const { data } = await apiClient.get<{ minute: Array<Record<string, unknown>> }>(`${BASE}/sim/minute`, { params: { code } });
    return data;
  },

  async getSimQuote(codes: string): Promise<Record<string, Record<string, unknown>>> {
    const { data } = await apiClient.get<Record<string, Record<string, unknown>>>(`${BASE}/sim/quote`, { params: { codes } });
    return data;
  },

  /** 保存 Bark 配置（后端存数据库）；deviceKey 留空沿用已保存的密钥。 */
  async saveBarkConfig(serverUrl: string, deviceKey: string): Promise<Fork3BarkConfig> {
    const { data } = await apiClient.put<Fork3BarkConfig>(`${BASE}/notify/bark`, {
      server_url: serverUrl,
      device_key: deviceKey,
    });
    return data;
  },
};

export type Fork3BarkConfig = {
  configured: boolean;
  server_url: string;
  key_set: boolean;
};
