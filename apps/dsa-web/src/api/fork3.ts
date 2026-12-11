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

export type Fork3Overview = {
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

export type Fork3SimAccount = {
  id?: number | string;
  name: string;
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
    accounts_count?: number | null; count?: number | null;
  };
  error?: string | null;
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
  core_shares: number | null;
  active_shares: number | null;
  triggers: Array<{ label: string; price_low: number | null; price_high: number | null }>;
  note: string | null;
};

export type Fork3DefaultHome = 'overview' | 'home';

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

  async getHomeSetting(): Promise<{ default_home: Fork3DefaultHome }> {
    // 根路径靠它决定渲染哪页：非 200 不走全局 401 跳登录拦截，避免
    // 「/ → /login → /」死循环；调用方失败时默认总览页。
    const response = await apiClient.get<{ default_home: Fork3DefaultHome }>(`${BASE}/settings/home`, {
      validateStatus: (status) => status < 500,
    });
    if (response.status !== 200) {
      throw new Error(`default home setting unavailable (HTTP ${response.status})`);
    }
    return response.data;
  },

  async saveHomeSetting(defaultHome: Fork3DefaultHome): Promise<{ ok: boolean }> {
    const { data } = await apiClient.put<{ ok: boolean }>(`${BASE}/settings/home`, { default_home: defaultHome });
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
};
