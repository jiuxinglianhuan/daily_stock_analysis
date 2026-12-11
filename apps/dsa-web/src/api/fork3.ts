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

export type Fork3Overview = {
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
  id: number | string;
  name: string;
  equity: number | null;
  principal: number | null;
  profit: number | null;
  profit_pct: number | null;
  positions_count: number | null;
};

export type Fork3SimOverview = {
  accounts: Fork3SimAccount[];
  total: { equity: number | null; principal: number | null; profit: number | null; profit_pct: number | null };
  error: string | null;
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
};
