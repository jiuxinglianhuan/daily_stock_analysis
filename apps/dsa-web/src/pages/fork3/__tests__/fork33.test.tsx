import { fireEvent, render, screen } from '@testing-library/react';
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
vi.mock('../../../api/decisionSignals', () => ({
  decisionSignalsApi: { getLatest: vi.fn().mockResolvedValue({ items: [] }) },
}));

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

  it('AI compare selects one stock and compares same stock side by side', async () => {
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
    expect(await screen.findByText('记分牌')).toBeInTheDocument();
    expect(screen.getByText(/样本 7 次 · 对了 4 次 · 错了 3 次/)).toBeInTheDocument();
    expect(screen.getByText(/样本 7 次 · 对了 6 次 · 错了 1 次/)).toBeInTheDocument();
    // 左侧股票列表 + 右侧同股对照
    expect(screen.getByText('选一只股')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /同股对照/ })).toBeInTheDocument();
    expect(screen.getByText('DSA 判断')).toBeInTheDocument();
    expect(screen.getByText('Muse 判断')).toBeInTheDocument();
    // 点另一只，右侧跟着换成那只
    fireEvent.click(screen.getByRole('button', { name: /示例乙/ }));
    expect(await screen.findByRole('heading', { name: /示例乙.*同股对照/ })).toBeInTheDocument();
    // 明细人话：不露 JSON 方括号
    expect(screen.queryByText(/\[.观望.\]/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/观望/).length).toBeGreaterThan(0);
  });

  it('Bark config never echoes the saved key and has no test button', async () => {
    api.getBarkConfig.mockResolvedValue({ configured: true, server_url: 'https://api.day.app', key_set: true });
    wrap(<BarkConfig />);
    expect(await screen.findByText('已配置')).toBeInTheDocument();
    const keyInput = screen.getByLabelText('设备密钥') as HTMLInputElement;
    expect(keyInput.value).toBe('');
    expect(keyInput.placeholder).toContain('不显示');
    expect(screen.queryByRole('button', { name: '发送测试' })).not.toBeInTheDocument();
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
