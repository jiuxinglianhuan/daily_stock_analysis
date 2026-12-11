import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fork3Api } from '../fork3';
import { authApi } from '../auth';

const client = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));

vi.mock('../index', () => ({ default: client }));

describe('fork3Api', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps snake_case fields and passes date param for overview', async () => {
    client.get.mockResolvedValueOnce({ data: { date: '2026-12-11', reports_summary: [] } });
    const result = await fork3Api.getOverview('2026-12-11');
    expect(client.get).toHaveBeenCalledWith('/api/v1/fork3/overview', { params: { date: '2026-12-11' } });
    expect(result.date).toBe('2026-12-11');
  });

  it('creates and revokes api keys', async () => {
    client.post.mockResolvedValueOnce({ data: { id: 1, name: 'muse', prefix: 'dsa_x', scope: 'write', api_key: 'secret-once' } });
    const created = await fork3Api.createApiKey('muse', 'write');
    expect(client.post).toHaveBeenCalledWith('/api/v1/fork3/api-keys', { name: 'muse', scope: 'write' });
    expect(created.api_key).toBe('secret-once');
    client.delete.mockResolvedValueOnce({ data: { ok: true } });
    await fork3Api.revokeApiKey(1);
    expect(client.delete).toHaveBeenCalledWith('/api/v1/fork3/api-keys/1');
  });

  it('totp setup/enable/disable payloads', async () => {
    client.post.mockResolvedValue({ data: { ok: true, backup_codes: ['a'] } });
    await fork3Api.enableTotp('123456');
    expect(client.post).toHaveBeenCalledWith('/api/v1/fork3/totp/enable', { code: '123456' });
    await fork3Api.disableTotp('pw', '654321');
    expect(client.post).toHaveBeenCalledWith('/api/v1/fork3/totp/disable', { password: 'pw', code: '654321' });
  });

  it('home setting rejects non-200 instead of triggering auth redirect', async () => {
    client.get.mockResolvedValueOnce({ status: 401, data: {} });
    await expect(fork3Api.getHomeSetting()).rejects.toThrow('HTTP 401');
    const config = client.get.mock.calls[0][1] as { validateStatus: (s: number) => boolean };
    expect(config.validateStatus(401)).toBe(true);
    expect(config.validateStatus(500)).toBe(false);
  });

  it('saves holding plan and home setting with snake_case', async () => {
    client.put.mockResolvedValue({ data: { ok: true } });
    await fork3Api.saveHoldingPlan({ code: '000001', core_shares: 100, active_shares: 0, triggers: [], note: null });
    expect(client.put).toHaveBeenCalledWith('/api/v1/fork3/holdings/plan', expect.objectContaining({ core_shares: 100 }));
    await fork3Api.saveHomeSetting('overview');
    expect(client.put).toHaveBeenCalledWith('/api/v1/fork3/settings/home', { default_home: 'overview' });
  });
});

describe('authApi login totp', () => {
  beforeEach(() => vi.clearAllMocks());

  it('omits totp_code when not provided and includes it when provided', async () => {
    client.post.mockResolvedValue({ data: {} });
    await authApi.login('pw');
    expect(client.post).toHaveBeenCalledWith('/api/v1/auth/login', { password: 'pw', rememberDevice: true });
    await authApi.login('pw', undefined, '123456');
    expect(client.post).toHaveBeenCalledWith('/api/v1/auth/login', { password: 'pw', totp_code: '123456', rememberDevice: true });
  });
});
