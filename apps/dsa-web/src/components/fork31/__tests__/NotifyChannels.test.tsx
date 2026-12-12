import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotifyChannels } from '../NotifyChannels';

const api = vi.hoisted(() => ({
  getNotifyChannels: vi.fn(),
  saveNotifyChannels: vi.fn(),
  testNotifyChannel: vi.fn(),
  getBarkConfig: vi.fn(),
  saveBarkConfig: vi.fn(),
}));

vi.mock('../../../api/fork3', () => ({ fork3Api: api }));

describe('NotifyChannels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.saveNotifyChannels.mockResolvedValue({ ok: true });
    api.testNotifyChannel.mockResolvedValue({ ok: true });
    api.getBarkConfig.mockResolvedValue({ configured: true, server_url: 'https://api.day.app', key_set: true });
  });

  it('parses channel list shape and saves selection (no test buttons)', async () => {
    api.getNotifyChannels.mockResolvedValue({
      channels: [
        { id: 'bark', enabled: true, configured: true },
        { id: 'email', enabled: false, configured: true },
        { id: 'pushplus', enabled: true, configured: true },
      ],
    });
    render(<NotifyChannels />);

    expect((await screen.findAllByText('已配置')).length).toBe(4); // 3 渠道 + Bark 配置卡
    expect(screen.getByLabelText('启用Bark（手机推送）')).toBeChecked();
    expect(screen.getByLabelText('启用邮件')).not.toBeChecked();

    fireEvent.click(screen.getByLabelText('启用邮件'));
    fireEvent.click(screen.getByRole('button', { name: '保存渠道' }));
    await waitFor(() => expect(api.saveNotifyChannels).toHaveBeenCalledWith([
      { id: 'bark', enabled: true },
      { id: 'email', enabled: true },
      { id: 'pushplus', enabled: true },
    ]));
    expect(await screen.findByText(/已保存/)).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: '发测试消息' })).not.toBeInTheDocument();
    expect(screen.getByText('Bark 手机推送')).toBeInTheDocument();
  });

  it('parses the real backend shape {channels:{bark:{enabled,configured}}}', async () => {
    api.getNotifyChannels.mockResolvedValue({
      channels: {
        bark: { enabled: true, configured: true },
        email: { enabled: true, configured: false },
        pushplus: { enabled: false, configured: false },
      },
    });
    render(<NotifyChannels />);

    expect((await screen.findAllByText('已配置')).length).toBeGreaterThan(0);
    expect(screen.getByLabelText('启用Bark（手机推送）')).toBeChecked();
    // 邮件后端存了 enabled=true 但没配置：不许勾着假装生效
    expect(screen.getByLabelText('启用邮件')).not.toBeChecked();
    expect(screen.getByLabelText('启用邮件')).toBeDisabled();
    expect(screen.getByText(/「邮件」还没配置好，不能勾选/)).toBeInTheDocument();
    expect(screen.queryByText(/没读出来|格式对不上/)).not.toBeInTheDocument();
  });

  it('unconfigured Bark cannot be checked or saved as enabled', async () => {
    api.getNotifyChannels.mockResolvedValue({
      channels: {
        bark: { enabled: true, configured: false },
        email: { enabled: false, configured: true },
        pushplus: { enabled: false, configured: false },
      },
    });
    render(<NotifyChannels />);

    expect(await screen.findByText(/「Bark（手机推送）」还没配置好，不能勾选/)).toBeInTheDocument();
    const bark = screen.getByLabelText('启用Bark（手机推送）');
    expect(bark).not.toBeChecked();
    expect(bark).toBeDisabled();
    fireEvent.click(bark);
    expect(bark).not.toBeChecked();
    expect(screen.queryByRole('button', { name: '发测试消息' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存渠道' }));
    await waitFor(() => expect(api.saveNotifyChannels).toHaveBeenCalledWith([
      { id: 'bark', enabled: false },
      { id: 'email', enabled: false },
      { id: 'pushplus', enabled: false },
    ]));
  });

  it('degrades in plain Chinese when the endpoint is not available', async () => {
    api.getNotifyChannels.mockRejectedValue(new Error('404'));
    render(<NotifyChannels />);

    expect(await screen.findByText(/渠道设置没读出来/)).toBeInTheDocument();
    // 读不到时不预设默认勾选、不可操作
    expect(screen.getByLabelText('启用Bark（手机推送）')).not.toBeChecked();
    expect(screen.getByLabelText('启用Bark（手机推送）')).toBeDisabled();
    expect(screen.getByRole('button', { name: '保存渠道' })).toBeDisabled();
  });
});
