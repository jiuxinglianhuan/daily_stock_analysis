import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../theme/ThemeProvider';
import { Shell } from '../Shell';

const mockLogout = vi.fn().mockResolvedValue(undefined);

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    authEnabled: true,
    logout: mockLogout,
  }),
}));

vi.mock('../../../api/fork3', () => ({
  fork3Api: { getOverview: vi.fn().mockResolvedValue({ completeness: { items: [] } }) },
}));

vi.mock('../../../stores/agentChatStore', () => ({
  useAgentChatStore: (selector: (state: { completionBadge: boolean }) => unknown) =>
    selector({ completionBadge: true }),
}));

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

describe('Shell', () => {
  afterEach(() => {
    delete (window as { dsaDesktop?: unknown }).dsaDesktop;
  });
  it('shows mobile bottom navigation with five items and no drawer', () => {
    render(
      <MemoryRouter initialEntries={['/alerts']}>
        <ThemeProvider>
          <Shell>
            <div>page content</div>
          </Shell>
        </ThemeProvider>
      </MemoryRouter>
    );

    expect(screen.queryByRole('dialog', { name: '导航菜单' })).not.toBeInTheDocument();
    const bottom = screen.getByRole('navigation', { name: '手机底部导航' });
    const links = within(bottom).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/overview', '/portfolio', '/sim', '/screening']);
    // 低频入口在「更多」菜单里（含当前页告警、设置、退出）
    fireEvent.click(within(bottom).getByRole('button', { name: '更多' }));
    const menu = screen.getByRole('menu', { name: '更多菜单' });
    expect(within(menu).getAllByRole('menuitem').map((l) => l.getAttribute('href') ?? l.getAttribute('aria-label')))
      .toEqual(['/watchlist-analysis', '/reports', '/ai-compare', '/alerts', '/chat', '/data', '/settings', '退出登录']);
    expect(within(menu).getByRole('menuitem', { name: '告警' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: '刷新页面' })).toBeInTheDocument();
  });

  it('hides the desktop update entry outside Electron runtime', () => {
    render(
      <MemoryRouter initialEntries={['/chat']}>
        <ThemeProvider>
          <Shell>
            <div>page content</div>
          </Shell>
        </ThemeProvider>
      </MemoryRouter>
    );

    expect(screen.queryByRole('button', { name: '桌面端更新' })).not.toBeInTheDocument();
  });

  it('shows the desktop update entry in Electron runtime', async () => {
    (window as { dsaDesktop?: unknown }).dsaDesktop = {
      version: '3.30.0',
      getUpdateState: vi.fn().mockResolvedValue({ status: 'idle', currentVersion: '3.30.0' }),
      checkForUpdates: vi.fn(),
      openReleasePage: vi.fn(),
      onUpdateStateChange: vi.fn(() => () => undefined),
    };

    render(
      <MemoryRouter initialEntries={['/chat']}>
        <ThemeProvider>
          <Shell>
            <div>page content</div>
          </Shell>
        </ThemeProvider>
      </MemoryRouter>
    );

    expect(await screen.findByRole('button', { name: '桌面端更新' })).toBeInTheDocument();
  });
});
