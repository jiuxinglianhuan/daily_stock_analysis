import type React from 'react';
import { useEffect, useState } from 'react';
import { Bell, BriefcaseBusiness, LayoutDashboard, RefreshCw, Search, Wallet } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import { SidebarNav } from './SidebarNav';
import { CommandPalette } from './CommandPalette';
import { DesktopUpdateIndicator } from './DesktopUpdateIndicator';
import { cn } from '../../utils/cn';
import { useUiLanguage } from '../../contexts/UiLanguageContext';
import { fork3Api } from '../../api/fork3';

type ShellProps = {
  children?: React.ReactNode;
};

/** 手机底部导航：只放最常用的 5 项，其余用顶栏搜索跳转。 */
const MOBILE_ITEMS = [
  { to: '/overview', label: '总览', icon: LayoutDashboard },
  { to: '/portfolio', label: '持仓', icon: BriefcaseBusiness },
  { to: '/sim', label: '模拟盘', icon: Wallet },
  { to: '/screening', label: '选股', icon: Search },
  { to: '/alerts', label: '告警', icon: Bell },
];

type DataStatus = 'checking' | 'ok' | 'partial' | 'unknown';

/**
 * B 版外壳：侧边栏是唯一主导航（桌面一屏不滚动）；
 * 顶栏只放快捷跳转/搜索、刷新、数据状态、日期，不重复导航；
 * 手机改底部导航 5 项。语言固定中文，主题在设置里。
 */
export const Shell: React.FC<ShellProps> = ({ children }) => {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dataStatus, setDataStatus] = useState<DataStatus>('checking');
  const { t } = useUiLanguage();

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => fork3Api.getOverview())
      .then((overview) => {
        if (cancelled) return;
        const items = overview?.completeness?.items ?? [];
        if (!Array.isArray(items) || items.length === 0) setDataStatus('unknown');
        else setDataStatus(items.some((i) => i.status === 'missing') ? 'partial' : 'ok');
      })
      .catch(() => {
        if (!cancelled) setDataStatus('unknown');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const todayLabel = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
  const statusMeta: Record<DataStatus, { label: string; dot: string }> = {
    checking: { label: '数据检测中', dot: 'bg-muted-text' },
    ok: { label: '数据正常', dot: 'bg-success' },
    partial: { label: '数据有缺失', dot: 'bg-warning' },
    unknown: { label: '数据状态未知', dot: 'bg-muted-text' },
  };

  return (
    <div>
      <div
        className="min-h-screen bg-background text-foreground"
        aria-hidden={paletteOpen ? true : undefined}
        inert={paletteOpen || undefined}
      >
        <div className="mx-auto flex min-h-screen w-full max-w-[1760px] px-3 py-3 sm:px-4 lg:px-6 lg:py-4">
          <aside
            className="sticky top-4 hidden h-[calc(100vh-2rem)] w-[212px] shrink-0 self-start flex-col overflow-hidden rounded-2xl border border-[var(--shell-sidebar-border)] bg-card/72 p-3 shadow-soft-card backdrop-blur-sm lg:flex"
            aria-label={t('layout.desktopSidebar')}
          >
            <SidebarNav variant="rail" dataStatusLabel={statusMeta[dataStatus].label} />
          </aside>

          <div className="flex min-w-0 flex-1 flex-col lg:pl-4">
            <header className="sticky top-3 z-40 mb-3 flex items-center gap-2 rounded-2xl border border-border/70 bg-card/85 px-2.5 py-2 shadow-soft-card backdrop-blur-md">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label={t('palette.open')}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-border/60 bg-background/60 px-3.5 py-2 text-left text-sm text-secondary-text transition-colors hover:bg-hover hover:text-foreground sm:max-w-md"
              >
                <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">快捷跳转 / 搜索股票…</span>
                <kbd className="ml-auto hidden rounded border border-border/70 bg-background/70 px-1 py-0.5 font-mono text-xs text-muted-text sm:inline">⌘K</kbd>
              </button>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <DesktopUpdateIndicator />
                <span className="hidden items-center gap-1.5 text-[13px] text-secondary-text md:inline-flex" role="status">
                  <span className={cn('h-2 w-2 rounded-full', statusMeta[dataStatus].dot)} aria-hidden="true" />
                  {statusMeta[dataStatus].label}
                </span>
                <span className="hidden text-[13px] text-secondary-text sm:inline">{todayLabel}</span>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  aria-label="刷新页面"
                  className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-card/85 px-3 py-2 text-[13px] font-medium text-secondary-text transition-colors hover:bg-hover hover:text-foreground"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">刷新</span>
                </button>
              </div>
            </header>

            <main className="min-h-0 min-w-0 flex-1 pb-20 touch-pan-y lg:pb-4">
              {children ?? <Outlet />}
            </main>
          </div>
        </div>

        <nav
          aria-label="手机底部导航"
          className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border/70 bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
        >
          {MOBILE_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              aria-label={label}
              className={({ isActive }) => cn(
                'flex flex-col items-center gap-0.5 py-2 text-xs leading-none text-secondary-text',
                isActive ? 'font-semibold text-[hsl(var(--primary))]' : '',
              )}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>
      </div>

      <CommandPalette
        isOpen={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onToggle={() => setPaletteOpen((prev) => !prev)}
      />
    </div>
  );
};
