import type React from 'react';
import { lazy, useEffect, useMemo, useState } from 'react';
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
import { fork3Api, type Fork3DefaultHome } from './api/fork3';
import './App.css';

const HomePage = lazy(() => import('./pages/HomePage'));
const BacktestPage = lazy(() => import('./pages/BacktestPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const ChatPage = lazy(() => import('./pages/ChatPage'));
const PortfolioPage = lazy(() => import('./pages/PortfolioPage'));
const DecisionSignalsPage = lazy(() => import('./pages/DecisionSignalsPage'));
const AlertsPage = lazy(() => import('./pages/AlertsPage'));
const TokenUsagePage = lazy(() => import('./pages/TokenUsagePage'));
const StockScreeningPage = lazy(() => import('./pages/StockScreeningPage'));
const DataCenterPage = lazy(() => import('./pages/DataCenterPage'));
const OverviewPage = lazy(() => import('./pages/fork3/OverviewPage'));
const SimMethodsPage = lazy(() => import('./pages/fork3/SimMethodsPage'));
const SecurityPage = lazy(() => import('./pages/fork3/SecurityPage'));

/**
 * 根路径按 fork3 设置决定渲染总览页还是原首页。
 * 只在挂载时请求一次；失败（后端未升级/接口异常）默认总览页，不重试、不跳转，避免死循环。
 */
const RootPage: React.FC = () => {
  const [defaultHome, setDefaultHome] = useState<Fork3DefaultHome | null>(null);

  useEffect(() => {
    let cancelled = false;
    fork3Api.getHomeSetting()
      .then((setting) => {
        if (!cancelled) setDefaultHome(setting.default_home === 'home' ? 'home' : 'overview');
      })
      .catch(() => {
        if (!cancelled) setDefaultHome('overview');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (defaultHome === null) {
    return <PageLoadingFallback />;
  }
  return defaultHome === 'home' ? <HomePage /> : <OverviewPage />;
};

const AppContent: React.FC = () => {
  const location = useLocation();
  const { authEnabled, loggedIn, isLoading, loadError, refreshStatus } = useAuth();
  const { t } = useUiLanguage();

  useEffect(() => {
    useAgentChatStore.getState().setCurrentRoute(location.pathname);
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
  { path: '/sim', element: <SimMethodsPage /> },
  { path: '/security', element: <SecurityPage /> },
  { path: '/chat', element: <ChatPage /> },
  { path: '/portfolio', element: <PortfolioPage /> },
  { path: '/decision-signals', element: <DecisionSignalsPage /> },
  { path: '/screening', element: <StockScreeningPage /> },
  { path: '/data', element: <DataCenterPage /> },
  { path: '/backtest', element: <BacktestPage /> },
  { path: '/alerts', element: <AlertsPage /> },
  { path: '/usage', element: <TokenUsagePage /> },
  { path: '/settings', element: <SettingsPage /> },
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
