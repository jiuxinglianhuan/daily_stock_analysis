import type React from 'react';
import { lazy, useEffect, useMemo } from 'react';
import {
  Navigate,
  createBrowserRouter,
  useLocation,
  RouterProvider,
} from 'react-router-dom';
import { ApiErrorAlert, Shell } from './components/common';
import {
  PageLoadingFallback,
  RouteOutletBoundary,
  StandaloneRouteBoundary,
} from './components/layout/RouteBoundary';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { UiLanguageProvider, useUiLanguage } from './contexts/UiLanguageContext';
import { useAgentChatStore } from './stores/agentChatStore';
import { resolveLoginRedirect } from './utils/loginRedirect';
import './App.css';

const HomePage = lazy(() => import('./pages/HomePage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const ChatPage = lazy(() => import('./pages/ChatPage'));
const PortfolioPage = lazy(() => import('./pages/PortfolioPage'));
const AlertsPage = lazy(() => import('./pages/AlertsPage'));
const StockScreeningPage = lazy(() => import('./pages/StockScreeningPage'));
const DataCenterPage = lazy(() => import('./pages/DataCenterPage'));
const OverviewPage = lazy(() => import('./pages/fork3/OverviewPage'));
const SimMethodsPage = lazy(() => import('./pages/fork3/SimMethodsPage'));
const AiComparePage = lazy(() => import('./pages/fork3/AiComparePage'));
const ReportsPage = lazy(() => import('./pages/fork3/ReportsPage'));
const WatchlistAnalysisPage = lazy(() => import('./pages/fork3/WatchlistAnalysisPage'));

/** fork34：默认首页设置已取消，打开站点固定进总览（今日决策台）。 */
const RootPage: React.FC = () => <OverviewPage />;

const AppContent: React.FC = () => {
  const location = useLocation();
  const { authEnabled, loggedIn, isLoading, loadError, refreshStatus } = useAuth();
  const { t } = useUiLanguage();

  useEffect(() => {
    useAgentChatStore.getState().setCurrentRoute(location.pathname);
  }, [location.pathname]);

  // fork34：页面标题随路由更新，不残留上一页标题。
  useEffect(() => {
    const titles: Record<string, string> = {
      '/': '总览 - DSA',
      '/overview': '总览 - DSA',
      '/home': '分析首页 - DSA',
      '/portfolio': '持仓 - DSA',
      '/sim': '模拟盘 - DSA',
      '/screening': '选股 - DSA',
      '/ai-compare': 'AI 对照 - DSA',
      '/reports': '分析报告 - DSA',
      '/watchlist-analysis': '自选股分析 - DSA',
      '/alerts': '告警 - DSA',
      '/chat': '问股 - DSA',
      '/data': '数据健康 - DSA',
      '/settings': '设置 - DSA',
      '/login': '登录 - DSA',
    };
    document.title = titles[location.pathname] ?? 'DSA';
  }, [location.pathname]);

  if (isLoading) {
    return <PageLoadingFallback />;
  }

  if (loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-base px-4">
        <div className="w-full max-w-lg">
          <ApiErrorAlert error={loadError} />
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={() => void refreshStatus()}
        >
          {t('common.retry')}
        </button>
      </div>
    );
  }

  if (authEnabled && !loggedIn) {
    if (location.pathname === '/login') {
      return (
        <StandaloneRouteBoundary>
          <LoginPage />
        </StandaloneRouteBoundary>
      );
    }
    const redirect = encodeURIComponent(location.pathname + location.search + location.hash);
    return <Navigate to={`/login?redirect=${redirect}`} replace />;
  }

  if (location.pathname === '/login') {
    // Auth refresh may render this boundary before LoginPage's submit resolves.
    // Both paths must choose the same validated destination.
    const redirect = resolveLoginRedirect(new URLSearchParams(location.search).get('redirect'));
    return <Navigate to={redirect} replace />;
  }

  return (
    <Shell>
      <RouteOutletBoundary />
    </Shell>
  );
};

const routeChildren = [
  { path: '/', element: <RootPage /> },
  { path: '/overview', element: <OverviewPage /> },
  { path: '/home', element: <HomePage /> },
  { path: '/portfolio', element: <PortfolioPage /> },
  { path: '/sim', element: <SimMethodsPage /> },
  { path: '/screening', element: <StockScreeningPage /> },
  { path: '/ai-compare', element: <AiComparePage /> },
  { path: '/reports', element: <ReportsPage /> },
  { path: '/watchlist-analysis', element: <WatchlistAnalysisPage /> },
  { path: '/alerts', element: <AlertsPage /> },
  { path: '/chat', element: <ChatPage /> },
  { path: '/data', element: <DataCenterPage /> },
  { path: '/settings', element: <SettingsPage /> },
  // 旧入口收纳重定向（B 版信息架构）：安全与 API、回测、用量不再占独立导航
  { path: '/security', element: <Navigate to="/settings#security" replace /> },
  { path: '/decision-signals', element: <Navigate to="/ai-compare" replace /> },
  { path: '/backtest', element: <Navigate to="/sim?tab=backtest" replace /> },
  { path: '/usage', element: <Navigate to="/settings#usage" replace /> },
  { path: '*', element: <NotFoundPage /> },
];

const App: React.FC = () => {
  // Construct the data router lazily on first mount. `createBrowserRouter`
  // reads `window.location` at construction time, so for it to honour the
  // current URL (especially under tests that `window.history.pushState(...)`
  // before rendering, and to react when navigating the same module instance
  // across different entry URLs) it must be built inside the React tree, not
  // at module import time.
  const router = useMemo(
    () =>
      createBrowserRouter([
        {
          element: <AppContent />,
          children: routeChildren,
        },
      ]),
    [],
  );

  return (
    <UiLanguageProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </UiLanguageProvider>
  );
};

export default App;
