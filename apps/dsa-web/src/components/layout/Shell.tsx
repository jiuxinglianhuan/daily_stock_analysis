import type React from 'react';
import { useEffect, useState } from 'react';
import { Activity, Bell, BriefcaseBusiness, Database, Ellipsis, FileText, ListChecks, LayoutDashboard, LogOut, MessageSquareQuote, RefreshCw, Search, Settings2, Wallet } from 'lucide-react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { SidebarNav } from './SidebarNav';
import { CommandPalette } from './CommandPalette';
import { DesktopUpdateIndicator } from './DesktopUpdateIndicator';
import { cn } from '../../utils/cn';
import { useUiLanguage } from '../../contexts/UiLanguageContext';
import { useAuth } from '../../contexts/AuthContext';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { fork3Api } from '../../api/fork3';

type ShellProps = {
  children?: React.ReactNode;
};

/** 手机底部导航：5 项固定等宽不横滑；低频入口收进「更多」菜单。 */
const MOBILE_ITEMS = [
  { to: '/overview', label: '总览', icon: LayoutDashboard },
  { to: '/portfolio', label: '持仓', icon: BriefcaseBusiness },
  { to: '/sim', label: '模拟盘', icon: Wallet },
  { to: '/screening', label: '选股', icon: Search },
];

const MOBILE_MORE_ITEMS = [
  { to: '/watchlist-analysis', label: '自选股分析', icon: ListChecks },
  { to: '/reports', label: '报告', icon: FileText },
  { to: '/ai-compare', label: 'AI 对照', icon: Activity },
  { to: '/alerts', label: '告警', icon: Bell },
  { to: '/chat', label: '问股', icon: MessageSquareQuote },
  { to: '/data', label: '数据健康', icon: Database },
  { to: '/settings', label: '设置', icon: Settings2 },
];

type DataStatus = 'checking' | 'ok' | 'partial' | 'dated' | 'error';

/**
 * B 版外壳：侧边栏是唯一主导航（桌面一屏不滚动）；
 * 顶栏只放快捷跳转/搜索、刷新、数据状态、日期，不重复导航；
 * 手机改底部导航 5 项（总览/持仓/模拟盘/选股/更多）。语言固定中文，主题在设置里。
 */
export const Shell: React.FC<ShellProps> = ({ children }) => {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dataStatus, setDataStatus] = useState<DataStatus>('checking');
  const [dataDate, setDataDate] = useState<string | null>(null);
  const { t } = useUiLanguage();
  const { authEnabled, logout } = useAuth();
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const moreActive = MOBILE_MORE_ITEMS.some((item) => location.pathname === item.to);

  // 切页关「更多」菜单（渲染期调整状态）；Esc 关闭
  const [morePathname, setMorePathname] = useState(location.pathname);
  if (morePathname !== location.pathname) {
    setMorePathname(location.pathname);
    setMoreOpen(false);
  }
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moreOpen]);

  // 切页回顶（带 #锚点时交给锚点定位，scroll-padding 已避开顶栏）
  useEffect(() => {
    if (!location.hash) window.scrollTo({ top: 0, left: 0 });
  }, [location.pathname, location.hash]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => fork3Api.getOverview())
      .then((overview) => {
        if (cancelled) return;
        const items = overview?.completeness?.items ?? [];
        // 真实状态：接口通了就报数据日期；有完整度记录再细分正常/缺失，不再一律「未知」
        setDataDate(overview?.completeness?.date ?? overview?.date ?? null);
        if (!Array.isArray(items) || items.length === 0) setDataStatus('dated');
        else setDataStatus(items.some((i) => i.status === 'missing') ? 'partial' : 'ok');
      })
      .catch(() => {
        if (!cancelled) setDataStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const todayLabel = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
  const dateSuffix = dataDate ? ` · ${dataDate.slice(5)}` : '';
  const statusMeta: Record<DataStatus, { label: string; short: string; dot: string }> = {
    checking: { label: '数据检测中', short: '检测中', dot: 'bg-muted-text' },
    ok: { label: `数据正常${dateSuffix}`, short: '正常', dot: 'bg-success' },
    partial: { label: `数据有缺失${dateSuffix}`, short: '有缺失', dot: 'bg-warning' },
    dated: { label: dataDate ? `数据日期 ${dataDate}` : '数据接口正常', short: dataDate ? dataDate.slice(5) : '正常', dot: 'bg-success' },
    error: { label: '数据接口异常', short: '异常', dot: 'bg-danger' },
  };

  return (
    <div>
      <div
        className="min-h-screen bg-background text-foreground"
        aria-hidden={paletteOpen ? true : undefined}
        inert={paletteOpen || undefined}
      >
        <div className="mx-auto flex min-h-screen w-full max-w-[1760px] px-3 py-2.5 sm:px-4 lg:px-6 lg:py-4">
          <aside
            className="sticky top-4 hidden h-[calc(100vh-2rem)] w-[212px] shrink-0 self-start flex-col overflow-hidden rounded-2xl border border-[var(--shell-sidebar-border)] bg-card/72 p-3 shadow-soft-card backdrop-blur-sm lg:flex"
            aria-label={t('layout.desktopSidebar')}
          >
            <SidebarNav variant="rail" dataStatusLabel={statusMeta[dataStatus].label} />
          </aside>

          <div className="flex min-w-0 flex-1 flex-col lg:pl-4">
            <header className="sticky top-2 z-40 mb-3 flex items-center gap-2 rounded-2xl border border-border/70 bg-card/85 px-2 py-1.5 shadow-soft-card backdrop-blur-md sm:top-3 sm:px-2.5 sm:py-2">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label={t('palette.open')}
                className="flex min-h-10 min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-border/60 bg-background/60 px-2.5 py-1.5 text-left text-[13px] sm:gap-2 sm:px-3.5 sm:py-2 sm:text-sm text-secondary-text transition-colors hover:bg-hover hover:text-foreground sm:max-w-md sm:px-3.5"
              >
                <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate sm:hidden">搜索 / 跳转…</span><span className="hidden truncate sm:inline">快捷跳转 / 搜索股票…</span>
                <kbd className="ml-auto hidden rounded border border-border/70 bg-background/70 px-1 py-0.5 font-mono text-xs text-muted-text sm:inline">⌘K</kbd>
              </button>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <DesktopUpdateIndicator />
                <span
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/60 px-2 py-1 text-xs text-secondary-text md:border-0 md:px-0 md:py-0 md:text-[13px]"
                  role="status"
                  aria-label={statusMeta[dataStatus].label}
                >
                  <span className={cn('h-2 w-2 shrink-0 rounded-full', statusMeta[dataStatus].dot)} aria-hidden="true" />
                  <span className="md:hidden">{statusMeta[dataStatus].short}</span>
                  <span className="hidden whitespace-nowrap md:inline">{statusMeta[dataStatus].label}</span>
                </span>
                <span className="hidden whitespace-nowrap text-[13px] text-secondary-text lg:inline">{todayLabel}</span>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  aria-label="刷新页面"
                  className="inline-flex min-h-10 min-w-10 items-center justify-center gap-1 rounded-xl border border-border/70 bg-card/85 px-2.5 py-2 text-[13px] font-medium text-secondary-text transition-colors hover:bg-hover hover:text-foreground sm:px-3"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">刷新</span>
                </button>
              </div>
            </header>

            <main className="min-h-0 min-w-0 flex-1 pb-[calc(4.75rem+env(safe-area-inset-bottom))] touch-pan-y lg:pb-4">
              {/* key 按路径：切页旧页立即卸载，懒加载期间只显示骨架，不残留旧内容 */}
              <div key={location.pathname} className="min-w-0">
                {children ?? <Outlet />}
              </div>
            </main>
          </div>
        </div>

        {moreOpen ? (
          <button
            type="button"
            aria-label="关闭更多菜单"
            className="fixed inset-0 z-40 bg-black/40 lg:hidden"
            onClick={() => setMoreOpen(false)}
          />
        ) : null}
        {moreOpen ? (
          <div
            role="menu"
            aria-label="更多菜单"
            className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 rounded-2xl border border-border/70 bg-card p-2 shadow-soft-card lg:hidden"
          >
            {MOBILE_MORE_ITEMS.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                role="menuitem"
                aria-label={label}
                onClick={() => setMoreOpen(false)}
                className={({ isActive }) => cn(
                  'flex min-h-12 items-center gap-3 rounded-xl px-3 text-[15px] text-foreground',
                  isActive ? 'bg-[var(--nav-active-bg)] font-semibold text-[hsl(var(--primary))]' : '',
                )}
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                {label}
              </NavLink>
            ))}
            {authEnabled ? (
              <button
                type="button"
                role="menuitem"
                aria-label="退出登录"
                onClick={() => { setMoreOpen(false); setShowLogoutConfirm(true); }}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] text-foreground"
              >
                <LogOut className="h-5 w-5 shrink-0" aria-hidden="true" />
                退出登录
              </button>
            ) : null}
          </div>
        ) : null}

        <nav
          aria-label="手机底部导航"
          className="fixed inset-x-0 bottom-0 z-40 grid w-full grid-cols-5 border-t border-border/70 bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
        >
          {MOBILE_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              aria-label={label}
              className={({ isActive }) => cn(
                'relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 py-2 text-[13px] leading-none text-secondary-text',
                isActive
                  ? 'font-semibold text-[hsl(var(--primary))] before:absolute before:inset-x-5 before:top-0 before:h-0.5 before:rounded-full before:bg-[hsl(var(--primary))]'
                  : '',
              )}
            >
              <Icon className="h-[22px] w-[22px] shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">{label}</span>
            </NavLink>
          ))}
          <button
            type="button"
            aria-label="更多"
            aria-expanded={moreOpen}
            aria-haspopup="menu"
            onClick={() => setMoreOpen((prev) => !prev)}
            className={cn(
              'relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 py-2 text-[13px] leading-none text-secondary-text',
              moreActive || moreOpen
                ? 'font-semibold text-[hsl(var(--primary))] before:absolute before:inset-x-5 before:top-0 before:h-0.5 before:rounded-full before:bg-[hsl(var(--primary))]'
                : '',
            )}
          >
            <Ellipsis className="h-[22px] w-[22px] shrink-0" aria-hidden="true" />
            <span className="whitespace-nowrap">更多</span>
          </button>
        </nav>
      </div>

      <ConfirmDialog
        isOpen={showLogoutConfirm}
        title={t('layout.logoutTitle')}
        message={t('layout.logoutMessage')}
        confirmText={t('layout.logoutConfirm')}
        cancelText={t('common.cancel')}
        isDanger
        onConfirm={() => {
          setShowLogoutConfirm(false);
          void logout();
        }}
        onCancel={() => setShowLogoutConfirm(false)}
      />
      <CommandPalette
        isOpen={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onToggle={() => setPaletteOpen((prev) => !prev)}
      />
    </div>
  );
};
