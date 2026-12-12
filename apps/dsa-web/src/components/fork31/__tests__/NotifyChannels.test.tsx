import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotifyChannels } from '../NotifyChannels';

const api = vi.hoisted(() => ({
  getNotifyChannels: vi.fn(),
  saveNotifyChannels: vi.fn(),
  testNotifyChannel: vi.fn(),
}));

vi.mock('../../../api/fork3', () => ({ fork3Api: api }));

describe('NotifyChannels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.saveNotifyChannels.mockResolvedValue({ ok: true });
    api.testNotifyChannel.mockResolvedValue({ ok: true });
  });

  it('parses channel list shape, saves selection and sends test', async () => {
    api.getNotifyChannels.mockResolvedValue({
      channels: [
        { id: 'bark', enabled: true, configured: true },
        { id: 'email', enabled: false, configured: false },
        { id: 'pushplus', enabled: true, configured: true },
      ],
    });
    render(<NotifyChannels />);

    expect((await screen.findAllByText('已配置')).length).toBe(2);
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

    fireEvent.click(screen.getAllByRole('button', { name: '发测试消息' })[0]);
    await waitFor(() => expect(api.testNotifyChannel).toHaveBeenCalledWith('bark'));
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

    expect(await screen.findByText('已配置')).toBeInTheDocument();
    expect(screen.getByLabelText('启用Bark（手机推送）')).toBeChecked();
    expect(screen.getByLabelText('启用邮件')).toBeChecked();
    expect(screen.queryByText(/没读出来|格式对不上/)).not.toBeInTheDocument();
  });

  it('degrades in plain Chinese when the endpoint is not available', async () => {
    api.getNotifyChannels.mockRejectedValue(new Error('404'));
    render(<NotifyChannels />);

    expect(await screen.findByText(/渠道设置没读出来/)).toBeInTheDocument();
    expect(screen.getByLabelText('启用Bark（手机推送）')).toBeChecked();
  });
});
