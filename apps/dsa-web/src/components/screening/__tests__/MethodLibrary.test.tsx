import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import apiClient from '../../../api/index';
import { MethodLibrary } from '../MethodLibrary';

vi.mock('../../../api/index', () => ({
  default: { get: vi.fn() },
}));

const getMock = vi.mocked(apiClient.get);

function payload(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      methods: [
        {
          name: 'M26',
          status: '模拟验证中',
          description: '趋势门内综合评分选股方法，模拟盘验证中。',
          updated_at: new Date().toISOString(),
          candidates: [],
          empty_reason: '暂无候选：趋势门关着，按纪律今天不选股。',
        },
        {
          name: 'B4',
          status: '模拟验证中',
          description: '涨停板次日承接类短线方法。',
          updated_at: new Date().toISOString(),
          candidates: [{ code: '000657', name: '中钨高新' }],
          candidates_date: '2026-12-12',
          empty_reason: '',
        },
      ],
      fetched_at: new Date().toISOString(),
      signals: {
        date: '2026-12-12',
        gate: { index_name: '沪深300', close: 3900, ma60: 4016.95, gate_open: false },
        gate_open: false,
        candidate_count: 1,
        empty_reason_code: '',
        empty_reason: '',
      },
      ...overrides,
    },
  };
}

describe('MethodLibrary', () => {
  beforeEach(() => {
    getMock.mockReset();
  });

  it('shows zero-count status filters disabled instead of hiding them', async () => {
    getMock.mockResolvedValue(payload() as never);
    render(<MethodLibrary />);

    expect(await screen.findByText('全部（2）')).toBeInTheDocument();
    expect(screen.getByText('模拟验证中（2）')).toBeInTheDocument();
    for (const label of ['已验证（0）', '回测中（0）', '已停用（0）']) {
      expect(screen.getByText(label)).toBeDisabled();
    }
  });

  it('explains gate-closed empty candidates and offers next actions', async () => {
    getMock.mockResolvedValue(payload({
      methods: [{
        name: 'M26',
        status: '模拟验证中',
        description: '趋势门内综合评分选股方法，模拟盘验证中。',
        updated_at: new Date().toISOString(),
        candidates: [],
        empty_reason: '暂无候选：趋势门关着，按纪律今天不选股。',
      }],
      signals: {
        date: '2026-12-12',
        gate: { index_name: '沪深300', close: 3900, ma60: 4016.95, gate_open: false },
        gate_open: false,
        candidate_count: 0,
        empty_reason_code: 'gate_closed',
        empty_reason: '趋势门关着：大盘没站上均线，按纪律只观察、不新开仓，所以今天方法候选为空是正常的，不是没运行。',
      },
    }) as never);
    render(<MethodLibrary />);

    expect(await screen.findByText('为什么现在没有候选？')).toBeInTheDocument();
    expect(screen.getByText(/候选为空是正常的/)).toBeInTheDocument();
    expect(screen.getByText(/趋势门：关/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /运行手动选股/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /去模拟盘看方法表现/ })).toHaveAttribute('href', '/sim');
    expect(screen.getByText(/暂无候选：趋势门关着/)).toBeInTheDocument();
  });

  it('gives refresh feedback with a refreshed-at clock and keeps data on refresh failure', async () => {
    getMock.mockResolvedValue(payload() as never);
    render(<MethodLibrary />);

    expect(await screen.findByText(/已刷新 \d{2}:\d{2}:\d{2}/)).toBeInTheDocument();
    expect(screen.getByText(/最近候选（1 只 · 2026-12-12）/)).toBeInTheDocument();
    expect(screen.getByText(/中钨高新 000657/)).toBeInTheDocument();

    getMock.mockRejectedValueOnce(new Error('boom'));
    fireEvent.click(screen.getByRole('button', { name: /刷新方法库/ }));
    await waitFor(() => {
      expect(screen.getByText(/刷新失败，仍显示上次数据/)).toBeInTheDocument();
    });
    // 刷新失败不清列表
    expect(screen.getByText('M26')).toBeInTheDocument();
  });
});
