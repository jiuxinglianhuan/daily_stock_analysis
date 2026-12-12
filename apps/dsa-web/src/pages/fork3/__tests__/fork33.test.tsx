import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UiLanguageProvider } from '../../../contexts/UiLanguageContext';
import AiComparePage from '../AiComparePage';
import { humanizeVerdict } from '../format';
import ManualPage from '../ManualPage';
import { BarkConfig } from '../../../components/fork31/BarkConfig';
import { searchStocks } from '../../../utils/searchStocks';
import type { StockIndexItem } from '../../../types/stockIndex';

const api = vi.hoisted(() => ({
  getOverview: vi.fn(),
  getBarkConfig: vi.fn(),
  saveBarkConfig: vi.fn(),
  testNotifyChannel: vi.fn(),
}));

vi.mock('../../../api/fork3', () => ({ fork3Api: api }));
vi.mock('../../DecisionSignalsPage', () => ({ default: () => <div>信号池</div> }));

function wrap(node: React.ReactNode) {
  return render(
    <UiLanguageProvider>
      <MemoryRouter>{node}</MemoryRouter>
    </UiLanguageProvider>,
  );
}

describe('fork33 线3', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('humanizeVerdict strips JSON brackets into plain words', () => {
    expect(humanizeVerdict('["观望"]')).toBe('观望');
    expect(humanizeVerdict('{"verdict":"偏多"}')).toBe('偏多');
    expect(humanizeVerdict('["偏多","注意量能"]')).toBe('偏多；注意量能');
    expect(humanizeVerdict('')).toBe('没给出判断');
    expect(humanizeVerdict('观望，等企稳')).toBe('观望，等企稳');
  });

  it('stock search matches code, Chinese name and pinyin initials (zwgx)', () => {
    const index: StockIndexItem[] = [{
      canonicalCode: '000657.SZ', displayCode: '000657', nameZh: '中钨高新',
      pinyinFull: 'zhongwugaoxin', pinyinAbbr: 'zwgx', aliases: [],
      market: 'CN', assetType: 'stock', active: true, popularity: 100,
    }];
    expect(searchStocks('zwgx', index)[0]?.nameZh).toBe('中钨高新');
    expect(searchStocks('000657', index)[0]?.nameZh).toBe('中钨高新');
    expect(searchStocks('中钨', index)[0]?.displayCode).toBe('000657');
  });

  it('AI compare shows scoreboard, latest five and per-stock fold', async () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({
      date: `2026-12-${String(11 - i).padStart(2, '0')}`,
      code: i % 2 ? '000002' : '000001',
      name: i % 2 ? '示例乙' : '示例甲',
      dsa_verdict: '["观望"]',
      dsa_score: 60,
      claude_view: '偏多',
      close: 10,
      next_change_pct: 1.2,
      hit_dsa: i % 2 === 0,
      hit_claude: true,
    }));
    api.getOverview.mockResolvedValue({
      ledger: {
        summary: {
          total: 7, dsa_hits: 4, dsa_total: 7, claude_hits: 6, claude_total: 7,
          dsa_hit_rate: 4 / 7, claude_hit_rate: 6 / 7,
        },
        recent: rows,
      },
    });
    wrap(<AiComparePage />);
    expect(await screen.findByText('DSA 记分牌')).toBeInTheDocument();
    expect(screen.getByText((_, el) => el?.tagName === 'P' && /对了\s*4\s*次 · 错了\s*3\s*次/.test(el.textContent ?? ''))).toBeInTheDocument();
    expect(screen.getByText((_, el) => el?.tagName === 'P' && /对了\s*6\s*次 · 错了\s*1\s*次/.test(el.textContent ?? ''))).toBeInTheDocument();
    expect(screen.getByText('最近五条')).toBeInTheDocument();
    expect(screen.getByText('按股票看全部记录')).toBeInTheDocument();
    // 明细人话：不露 JSON 方括号
    expect(screen.queryByText(/\[.观望.\]/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/观望/).length).toBeGreaterThan(0);
  });

  it('Bark config never echoes the saved key and can test', async () => {
    api.getBarkConfig.mockResolvedValue({ configured: true, server_url: 'https://api.day.app', key_set: true });
    api.testNotifyChannel.mockResolvedValue({ ok: true, message: 'Bark 测试通知已发送' });
    wrap(<BarkConfig />);
    expect(await screen.findByText('已配置')).toBeInTheDocument();
    const keyInput = screen.getByLabelText('设备密钥') as HTMLInputElement;
    expect(keyInput.value).toBe('');
    expect(keyInput.placeholder).toContain('不显示');
    fireEvent.click(screen.getByRole('button', { name: '发送测试' }));
    await waitFor(() => expect(api.testNotifyChannel).toHaveBeenCalledWith('bark'));
    expect(await screen.findByText('Bark 测试通知已发送')).toBeInTheDocument();
  });

  it('manual covers pages, terms, daily routine and Bark steps', () => {
    wrap(<ManualPage />);
    expect(screen.getByText('每天看哪几眼')).toBeInTheDocument();
    expect(screen.getByText('每页干嘛')).toBeInTheDocument();
    expect(screen.getByText('指标和说法解释')).toBeInTheDocument();
    expect(screen.getByText('Bark 手机推送怎么配')).toBeInTheDocument();
    expect(screen.getAllByText(/zwgx/).length).toBeGreaterThan(0);
  });
});
