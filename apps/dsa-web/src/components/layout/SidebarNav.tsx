import React, { useState } from 'react';
import { Activity, Bell, BriefcaseBusiness, Database, FileText, ListChecks, LayoutDashboard, LogOut, MessageSquareQuote, Search, Settings2, Wallet } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useAgentChatStore } from '../../stores/agentChatStore';
import { useUiLanguage } from '../../contexts/UiLanguageContext';
import type { UiTextKey } from '../../i18n/uiText';
import { cn } from '../../utils/cn';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { WEB_BUILD_INFO } from '../../utils/constants';
import { StatusDot } from '../common/StatusDot';

type SidebarNavProps = {
  collapsed?: boolean;
  onNavigate?: () => void;
  variant?: 'default' | 'rail';
  dataStatusLabel?: string;
};

type NavItem = {
  key: string;
  labelKey: UiTextKey;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: 'completion';
};

/** B 版导航：主区只放天天用的 6 项，低频收进「工具」组；主题/语言/安全与 API 不占侧边栏（在设置里）。 */
const MAIN_ITEMS: NavItem[] = [
  { key: 'overview', labelKey: 'layout.nav.overview', to: '/overview', icon: LayoutDashboard },
  { key: 'portfolio', labelKey: 'layout.nav.portfolio', to: '/portfolio', icon: BriefcaseBusiness },
  { key: 'watchlist-analysis', labelKey: 'layout.nav.watchlistAnalysis', to: '/watchlist-analysis', icon: ListChecks },
  { key: 'reports', labelKey: 'layout.nav.reports', to: '/reports', icon: FileText },
  { key: 'sim', labelKey: 'layout.nav.sim', to: '/sim', icon: Wallet },
  { key: 'screening', labelKey: 'layout.nav.screening', to: '/screening', icon: Search },
  { key: 'ai-compare', labelKey: 'layout.nav.decisionSignals', to: '/ai-compare', icon: Activity },
  { key: 'alerts', labelKey: 'layout.nav.alerts', to: '/alerts', icon: Bell },
];

const TOOL_ITEMS: NavItem[] = [
  { key: 'chat', labelKey: 'layout.nav.chat', to: '/chat', icon: MessageSquareQuote, badge: 'completion' },
  { key: 'data', labelKey: 'layout.nav.dataCenter', to: '/data', icon: Database },
  { key: 'settings', labelKey: 'layout.nav.settings', to: '/settings', icon: Settings2 },
];

export const SidebarNav: React.FC<SidebarNavProps> = ({ collapsed = false, onNavigate, variant = 'default', dataStatusLabel }) => {
  const { authEnabled, logout } = useAuth();
  const location = useLocation();
  const { t } = useUiLanguage();
  const completionBadge = useAgentChatStore((state) => state.completionBadge);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const isRail = variant === 'rail';
  const itemBaseClass = cn(
    'group relative flex h-10 w-full shrink-0 items-center overflow-hidden rounded-lg border border-transparent text-[15px] leading-none text-secondary-text transition-all',
    collapsed ? 'justify-center px-0' : 'gap-2.5 px-3',
  );
  const itemInteractiveClass = cn(itemBaseClass, 'hover:bg-[var(--nav-hover-bg)] hover:text-foreground');
  const itemActiveClass = 'border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] font-medium text-[hsl(var(--primary))]';
  const itemIconClass = 'h-[18px] w-[18px] shrink-0';
  const itemLabelClass = 'truncate';

  const renderItem = ({ key, labelKey, to, icon: Icon, badge }: NavItem) => {
    const label = t(labelKey);
    return (
      <NavLink
        key={key}
        to={to}
        onClick={onNavigate}
        aria-label={label}
        className={({ isActive }) => cn(itemInteractiveClass, isActive ? itemActiveClass : '')}
      >
        {({ isActive }) => (
          <>
            <Icon className={cn(itemIconClass, isActive ? 'text-[var(--nav-icon-active)]' : 'text-current')} />
            {!collapsed ? <span className={itemLabelClass}>{label}</span> : null}
            {badge === 'completion' && completionBadge ? (
              <StatusDot
                tone="info"
                data-testid="chat-completion-badge"
                className={cn(
                  'absolute right-3 border-2 border-background shadow-[0_0_10px_var(--nav-indicator-shadow)]',
                  collapsed ? 'right-2 top-2' : '',
                )}
                aria-label={t('layout.newChatMessage')}
              />
            ) : null}
          </>
        )}
      </NavLink>
    );
  };

  return (
    <div className={cn('flex min-h-0 w-full flex-1 flex-col', isRail ? 'h-full' : 'h-full')}>
      <div className={cn('mb-3 flex shrink-0 items-center gap-2.5', collapsed ? 'justify-center' : 'px-1')}>
        <div className="flex h-9 w-9 items-center justify-center rounded-[0.8rem] bg-primary-gradient text-[hsl(var(--primary-foreground))] shadow-[0_12px_28px_var(--nav-brand-shadow)]">
          <LayoutDashboard className="h-5 w-5" />
        </div>
        {!collapsed ? <p className="min-w-0 truncate text-[17px] font-semibold leading-none text-foreground">DSA</p> : null}
      </div>

      <nav className="flex flex-1 flex-col gap-1" aria-label={t('layout.mainNav')}>
        {MAIN_ITEMS.map(renderItem)}
        {!collapsed ? (
          <p className="select-none px-3 pb-1 pt-3 text-xs font-semibold tracking-[0.14em] text-muted-text/75">工具</p>
        ) : (
          <div className="my-1 border-t border-border/40" aria-hidden="true" />
        )}
        {TOOL_ITEMS.map(renderItem)}
      </nav>

      {!collapsed ? (
        <div className="mt-auto border-t border-border/50 px-3 pb-1 pt-3 text-xs leading-5 text-muted-text">
          <p className="truncate">版本 {WEB_BUILD_INFO.version}</p>
          {dataStatusLabel ? <p className="truncate">{dataStatusLabel}</p> : null}
        </div>
      ) : null}

      {authEnabled ? (
        <button
          type="button"
          onClick={() => setShowLogoutConfirm(true)}
          className={cn(itemInteractiveClass, 'mt-1')}
        >
          <LogOut className={itemIconClass} />
          {!collapsed ? <span className={itemLabelClass}>{t('layout.logout')}</span> : null}
        </button>
      ) : null}

      <ConfirmDialog
        isOpen={showLogoutConfirm}
        title={t('layout.logoutTitle')}
        message={t(/^\/settings\/?$/.test(location.pathname) ? 'layout.logoutSettingsMessage' : 'layout.logoutMessage')}
        confirmText={t('layout.logoutConfirm')}
        cancelText={t('common.cancel')}
        isDanger
        onConfirm={() => {
          setShowLogoutConfirm(false);
          onNavigate?.();
          void logout();
        }}
        onCancel={() => setShowLogoutConfirm(false)}
      />
    </div>
  );
};
