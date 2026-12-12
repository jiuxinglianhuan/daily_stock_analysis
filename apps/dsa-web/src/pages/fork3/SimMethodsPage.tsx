import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import BacktestPage from '../BacktestPage';
import { fork3Api, type Fork3SimMethods } from '../../api/fork3';
import { AppPage, Button, EmptyState, InlineAlert, Loading, PageHeader } from '../../components/common';
import { cn } from '../../utils/cn';
import { errorMessage } from './format';
import { SimOverview } from './sim/SimOverview';
import {
  SimAbout, SimAccountDetail, SimAccounts, SimHoldings, SimSettings, SimTrades, SimWatch,
  TradeModal, type TradeDraft,
} from './sim/SimViews';
import { accountKey, type SimAccount, type SimOverviewExt } from './sim/simData';

/**
 * 模拟盘（fork34 照自研账本逐页复刻）：顶栏七页签——
 * 总览｜关注列表｜账户｜持仓｜交易记录｜设置｜关于，右边 ＋买入。
 * 回测不在顶栏显示，入口在总览页内（/sim?view=backtest 仍可用）。
 * 数据走 /api/v1/fork3/sim/* 代理账本（总览/流水/关注/记账/设置/账户 CRUD/K线分时）。
 */

type SimView = 'overview' | 'watch' | 'accounts' | 'holdings' | 'trades' | 'settings' | 'about' | 'backtest';

const TABS: Array<{ view: SimView; label: string }> = [
  { view: 'overview', label: '总览' },
  { view: 'watch', label: '关注列表' },
  { view: 'accounts', label: '账户' },
  { view: 'holdings', label: '持仓' },
  { view: 'trades', label: '交易记录' },
  { view: 'settings', label: '设置' },
  { view: 'about', label: '关于' },
];

/** 接口报错时给大白话，不把英文报错原文甩给用户。 */
function plainError(err: unknown): string {
  const raw = errorMessage(err);
  return /[\u4e00-\u9fff]/.test(raw) ? raw : '没连上服务器，或模拟盘数据暂时拿不到。请稍等一会儿再点「重试」。';
}

const SimMethodsPage: React.FC = () => {
  const [sim, setSim] = useState<SimOverviewExt | null>(null);
  const [methods, setMethods] = useState<Fork3SimMethods | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [methodsError, setMethodsError] = useState<string | null>(null);
  const [trade, setTrade] = useState<TradeDraft | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  // 旧链接兼容：?tab=backtest 仍进回测；新链接用 ?view=，账户详情带 ?acc=
  const rawView = searchParams.get('view') ?? (searchParams.get('tab') === 'backtest' ? 'backtest' : 'overview');
  const view: SimView = rawView === 'backtest' || TABS.some((t) => t.view === rawView) ? (rawView as SimView) : 'overview';
  const accParam = searchParams.get('acc');

  const go = useCallback((next: SimView, acc?: string) => {
    const params: Record<string, string> = {};
    if (next !== 'overview') params.view = next;
    if (acc) params.acc = acc;
    setSearchParams(params);
  }, [setSearchParams]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMethodsError(null);
    const [simResult, methodsResult] = await Promise.allSettled([fork3Api.getSimOverview(), fork3Api.getSimMethods()]);
    if (simResult.status === 'fulfilled') setSim(simResult.value as SimOverviewExt);
    else setError(plainError(simResult.reason));
    if (methodsResult.status === 'fulfilled') setMethods(methodsResult.value);
    else setMethodsError(plainError(methodsResult.reason));
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([fork3Api.getSimOverview(), fork3Api.getSimMethods()]).then(([simResult, methodsResult]) => {
      if (cancelled) return;
      if (simResult.status === 'fulfilled') setSim(simResult.value as SimOverviewExt);
      else setError(plainError(simResult.reason));
      if (methodsResult.status === 'fulfilled') setMethods(methodsResult.value);
      else setMethodsError(plainError(methodsResult.reason));
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const accounts = useMemo(() => (Array.isArray(sim?.accounts) ? sim.accounts : []), [sim]);
  const detailIdx = accParam ? accounts.findIndex((a, i) => accountKey(a, i) === accParam) : -1;
  const openAccount = useCallback((a: SimAccount) => {
    const idx = accounts.indexOf(a);
    go('accounts', accountKey(a, idx >= 0 ? idx : 0));
  }, [accounts, go]);

  return (
    <AppPage>
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader
          title="模拟盘"
          description="模拟 · 不是真钱。每个账户是一套选股方法的实盘验证，先看本金、现值和赚亏金额。"
          actions={<Button variant="secondary" onClick={() => void load()} disabled={loading}>{loading ? '刷新中…' : '刷新'}</Button>}
        />

        {/* 账本顶栏：七个页签横过来，右边 ＋买入；手机自动换行，无横滑 */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="tablist" aria-label="模拟盘页签">
          {TABS.map((t) => (
            <button
              key={t.view} type="button" role="tab" aria-selected={view === t.view}
              onClick={() => go(t.view)}
              className={cn(
                'min-h-10 rounded-lg border px-3 py-2 text-sm',
                view === t.view
                  ? 'border-primary/50 bg-primary/15 font-medium text-primary'
                  : 'border-border/70 text-secondary-text',
              )}
            >
              {t.label}
            </button>
          ))}
          <Button className="ml-auto" onClick={() => setTrade({ side: 'BUY' })}>＋ 买入</Button>
        </div>

        {view === 'backtest' ? (
          <BacktestPage />
        ) : (
          <>
            {loading && !sim && !methods ? <Loading label="正在加载模拟盘…" /> : null}

            {error && !sim ? (
              <EmptyState title="模拟盘没加载出来" description={error} action={<Button onClick={() => void load()}>重试</Button>} />
            ) : null}
            {error && sim ? <InlineAlert variant="warning" title="刷新失败，仍显示上次数据" message={error} /> : null}
            {sim?.error ? (
              <InlineAlert
                variant="warning"
                title="模拟盘账本暂时连不上"
                message="下面显示的数据可能不完整，请稍后点右上角「刷新」再看。"
              />
            ) : null}
            {methodsError && !methods && (view === 'overview' || view === 'watch') ? (
              <InlineAlert variant="warning" title="方法信号没加载出来" message={methodsError} />
            ) : null}

            {sim ? (
              <>
                {view === 'overview' ? (
                  <SimOverview sim={sim} methods={methods} onOpenAccount={openAccount} onOpenBacktest={() => go('backtest')} />
                ) : null}
                {view === 'watch' ? <SimWatch methods={methods} onBuy={setTrade} /> : null}
                {view === 'accounts' ? (
                  detailIdx >= 0 ? (
                    <SimAccountDetail
                      account={accounts[detailIdx]} accountIdx={detailIdx} sim={sim}
                      onBack={() => go('accounts')} onTrade={setTrade}
                      onChanged={() => void load()}
                      onDeleted={() => { go('accounts'); void load(); }}
                    />
                  ) : (
                    <SimAccounts accounts={accounts} onOpen={openAccount} onChanged={() => void load()} />
                  )
                ) : null}
                {view === 'holdings' ? <SimHoldings accounts={accounts} onSell={setTrade} /> : null}
                {view === 'trades' ? <SimTrades accounts={accounts} onChanged={() => void load()} /> : null}
                {view === 'settings' ? <SimSettings onChanged={() => void load()} /> : null}
                {view === 'about' ? <SimAbout /> : null}
              </>
            ) : null}
          </>
        )}

        {trade ? <TradeModal draft={trade} accounts={accounts} onClose={() => setTrade(null)} onDone={() => void load()} /> : null}
      </div>
    </AppPage>
  );
};

export default SimMethodsPage;
