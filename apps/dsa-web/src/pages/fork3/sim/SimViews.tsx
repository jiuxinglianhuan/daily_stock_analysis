import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fork3Api, type Fork3SimMethods, type Fork3SimTrade } from '../../../api/fork3';
import { Badge, Button } from '../../../components/common';
import { cn } from '../../../utils/cn';
import { API_BASE_URL } from '../../../utils/constants';
import { EmptyLine, SectionCard } from '../shared';
import { fmtMoney, fmtNum, fmtPct, fmtSigned, toneClass } from '../format';
import { EquityCurve, bigCls, cardCls, labelCls } from './SimOverview';
import {
  accountKey, accountName, accountSnapshotPoints, accountStatus, equityOf, feeTierFor,
  ledgerNameOf, parseKline, parseMinute, parseSimApiKeys, parseSimQuote, parseSimSettings,
  pnlOf, pnlPctOf, positionsOf, simErrorOf, tableCls, tableWrapCls, tdCls, tdLeftCls, thCls,
  todayStr, tradeCountOf,
  type KlineRow, type MinuteRow, type SimAccount, type SimApiKeyItem, type SimOverviewExt,
  type SimPosition, type SimQuote, type SimSettingsData, type SimTrade, type SimWatchItemExt,
} from './simData';

export type TradeDraft = {
  side: 'BUY' | 'SELL';
  accountKey?: string;
  code?: string;
  name?: string;
  price?: number | null;
  shares?: number | null;
};

const inputCls = 'min-h-10 w-full min-w-0 rounded-lg border border-border/70 bg-card px-3 py-2 text-sm text-foreground';
const chipCls = (on: boolean) =>
  cn('min-h-10 rounded-lg border px-3 py-2 text-sm', on
    ? 'border-primary/50 bg-primary/15 font-medium text-primary'
    : 'border-border/70 text-secondary-text');
const fieldLabelCls = 'flex flex-col gap-1 text-sm text-secondary-text';

/** 接口报错时给大白话，不把英文报错原文甩给用户。 */
function plainErr(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : '';
  return /[\u4e00-\u9fff]/.test(raw) ? raw : fallback;
}

function confirmAction(text: string): boolean {
  try {
    return window.confirm(text);
  } catch {
    return false;
  }
}

/** 输满 6 位代码自动查中文名+现价（照账本 tmLookup）。 */
function useQuoteLookup(code: string): { quote: SimQuote | null; lookupState: 'idle' | 'loading' | 'missing' | 'ok' } {
  const [result, setResult] = useState<{ code: string; quote: SimQuote | null } | null>(null);
  const c = code.trim();
  const valid = /^\d{6}$/.test(c);
  useEffect(() => {
    if (!/^\d{6}$/.test(c)) return;
    let cancelled = false;
    fork3Api.getSimQuote(c)
      .then((res) => {
        if (cancelled) return;
        setResult({ code: c, quote: parseSimQuote(res?.[c], c) });
      })
      .catch(() => {
        if (cancelled) return;
        setResult({ code: c, quote: null });
      });
    return () => { cancelled = true; };
  }, [c]);
  if (!valid) return { quote: null, lookupState: 'idle' };
  if (!result || result.code !== c) return { quote: null, lookupState: 'loading' };
  return { quote: result.quote, lookupState: result.quote ? 'ok' : 'missing' };
}

const QuoteInfo: React.FC<{ quote: SimQuote | null; lookupState: string }> = ({ quote, lookupState }) => {
  if (lookupState === 'loading') return <span className="text-sm text-secondary-text">查行情中…</span>;
  if (lookupState === 'missing') return <span className="text-sm text-price-down">查不到这只股票，代码可能输错了</span>;
  if (quote) {
    return (
      <span className="text-sm text-secondary-text">
        <b className="text-foreground">{quote.name}</b> 现价 {fmtNum(quote.price)}{' '}
        <span className={cn('num', toneClass(quote.pct))}>{fmtPct(quote.pct)}</span>
      </span>
    );
  }
  return null;
};

/**
 * 买入/卖出弹窗（照账本 TradeModal）：账户下拉带现金、输 6 位出中文名现价、
 * 填现价、股数快捷、全仓估算/全部卖出、按费率档估手续费与买完剩现金、日期。
 * 确认走 POST /api/v1/fork3/sim/trades 记账，失败如实报错。
 */
export const TradeModal: React.FC<{
  draft: TradeDraft;
  accounts: SimAccount[];
  onClose: () => void;
  onDone?: () => void;
}> = ({ draft, accounts, onClose, onDone }) => {
  const buy = draft.side === 'BUY';
  const initialKey = useMemo(() => {
    if (draft.accountKey) return draft.accountKey;
    try {
      const last = window.localStorage.getItem('dsa_sim_last_acc');
      const hit = accounts.findIndex((a) => ledgerNameOf(a) === last && (a.cash ?? 0) > 0);
      if (hit >= 0) return accountKey(accounts[hit], hit);
    } catch { /* 本地记忆不可用就用现金最多户 */ }
    const rich = [...accounts].sort((x, y) => (y.cash ?? 0) - (x.cash ?? 0))[0];
    const idx = rich ? accounts.indexOf(rich) : 0;
    return accounts[idx] ? accountKey(accounts[idx], idx) : '';
  }, [accounts, draft.accountKey]);
  const [accKey, setAccKey] = useState(initialKey);
  const [code, setCode] = useState(draft.code ?? '');
  const [price, setPrice] = useState(draft.price != null ? String(draft.price) : '');
  const [shares, setShares] = useState(draft.shares != null ? String(draft.shares) : '');
  const [date, setDate] = useState(todayStr());
  const [settings, setSettings] = useState<SimSettingsData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { quote, lookupState } = useQuoteLookup(code);

  useEffect(() => {
    let cancelled = false;
    fork3Api.getSimSettings()
      .then((res) => { if (!cancelled) setSettings(parseSimSettings(res)); })
      .catch(() => { if (!cancelled) setSettings(parseSimSettings(null)); });
    return () => { cancelled = true; };
  }, []);

  // 查到现价且价格框空着时自动填现价（照账本）
  useEffect(() => {
    if (quote?.price != null) setPrice((prev) => (prev === '' ? String(quote.price) : prev));
  }, [quote]);

  const account = accounts.find((a, i) => accountKey(a, i) === accKey);
  const holding = account && /^\d{6}$/.test(code.trim())
    ? positionsOf(account).find((p) => p.code === code.trim()) ?? null
    : null;
  const priceNum = Number(price) || 0;
  const sharesNum = Math.floor(Number(shares)) || 0;
  const tier = feeTierFor(settings, date || todayStr());
  const rate = buy ? tier.buy_rate : tier.sell_rate;
  const amount = priceNum * sharesNum;
  const fee = Math.round(amount * rate * 100) / 100;
  const warns: string[] = [];
  if (code.trim() && !/^\d{6}$/.test(code.trim())) warns.push('股票代码要 6 位数字');
  if (buy && sharesNum > 0 && sharesNum % 100 !== 0) warns.push('买入数量要是 100 的整数倍（一手100股）');
  if (buy && account && amount + fee > (account.cash ?? 0) && sharesNum > 0) {
    warns.push(`现金不够：这个账户只有 ${fmtNum(account.cash)} 元`);
  }
  if (!buy && /^\d{6}$/.test(code.trim()) && account && !holding) warns.push('没持有这只，不能卖');
  if (!buy && holding && sharesNum > (holding.shares ?? 0)) warns.push(`卖的股数超过持有（${fmtNum(holding.shares, 0)} 股）`);
  const valid = Boolean(account && /^\d{6}$/.test(code.trim()) && priceNum > 0 && sharesNum > 0 && warns.length === 0);

  const allIn = () => {
    if (!account || priceNum <= 0) { setError('先填价格，再算全仓能买多少'); return; }
    const n = Math.floor((account.cash ?? 0) / (priceNum * (1 + tier.buy_rate)) / 100) * 100;
    setShares(String(n));
  };

  const submit = async () => {
    if (!account || !valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fork3Api.createSimTrade({
        account: ledgerNameOf(account),
        side: draft.side,
        code: code.trim(),
        name: quote?.name ?? draft.name ?? undefined,
        price: priceNum,
        shares: sharesNum,
        date: date || undefined,
      });
      if (!res.ok) {
        setError(res.error || '记账没成功，请核对账户、代码、价格和股数再试。');
        return;
      }
      try { window.localStorage.setItem('dsa_sim_last_acc', ledgerNameOf(account)); } catch { /* 忽略 */ }
      onDone?.();
      onClose();
    } catch (err) {
      setError(plainErr(err, '记账没连上服务器，请稍等一会儿再试；账本里不会多一笔。'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label={buy ? '买入股票' : '卖出股票'}>
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-border/60 bg-card p-4">
        <div className="mb-3 flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">
            {buy ? '＋ 买入股票' : '卖出股票'}
            {draft.name ? <span className="ml-2 text-sm font-normal text-secondary-text">{draft.name} {draft.code}</span> : null}
          </h2>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="关闭">✕</Button>
        </div>
        <div className="flex flex-col gap-3 text-sm">
          <label className={fieldLabelCls}>用哪个账户{buy ? '买' : '卖'}（括号里是可用现金）
            <select className={inputCls} value={accKey} onChange={(e) => setAccKey(e.target.value)}>
              {accounts.map((a, i) => (
                <option key={accountKey(a, i)} value={accountKey(a, i)}>
                  {accountName(a)}（现金 {fmtMoney(a.cash)}）
                </option>
              ))}
            </select>
          </label>
          <label className={fieldLabelCls}>股票代码（6位，输完自动出中文名）
            <input
              className={inputCls} value={code} maxLength={6} inputMode="numeric" placeholder="如 000592"
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />
          </label>
          <QuoteInfo quote={quote} lookupState={lookupState} />
          <div className="grid grid-cols-2 gap-3">
            <div className={fieldLabelCls}>
              <span>价格（元）</span>
              <input className={inputCls} value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="0.00" />
              <div className="flex flex-wrap gap-1.5">
                <Button size="xsm" variant="secondary" disabled={!quote?.price} onClick={() => quote?.price != null && setPrice(String(quote.price))}>填现价</Button>
              </div>
            </div>
            <div className={fieldLabelCls}>
              <span>数量（股）</span>
              <input className={inputCls} value={shares} onChange={(e) => setShares(e.target.value)} inputMode="numeric" placeholder="100" />
              <div className="flex flex-wrap gap-1.5">
                {[100, 500, 1000].map((n) => (
                  <Button key={n} size="xsm" variant="secondary" onClick={() => setShares(String(n))}>{n}股</Button>
                ))}
                {buy
                  ? <Button size="xsm" variant="secondary" onClick={allIn}>全仓估算</Button>
                  : <Button size="xsm" variant="secondary" disabled={!holding} onClick={() => holding && setShares(String(holding.shares ?? ''))}>全部卖出</Button>}
              </div>
            </div>
          </div>
          <label className={fieldLabelCls}>日期
            <input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <div className="rounded-xl bg-card/70 p-3 leading-7 text-secondary-text">
            <p className="num">成交金额 {fmtNum(amount)} 元</p>
            <p className="num">
              预估手续费 {fmtNum(fee)} 元{' '}
              <span className="text-xs">（{buy ? '买入' : '卖出'}费率 {(rate * 100).toFixed(3)}%，{tier.effective_date} 生效{tier.note ? ` · ${tier.note}` : ''}）</span>
            </p>
            {buy ? (
              <>
                <p className="num">总共要付 <b className="text-foreground">{fmtNum(amount + fee)}</b> 元</p>
                <p className="num">
                  买完剩现金{' '}
                  <b className={account && (account.cash ?? 0) - amount - fee < 0 ? 'text-price-down' : 'text-foreground'}>
                    {fmtNum(account ? (account.cash ?? 0) - amount - fee : null)}
                  </b> 元
                </p>
              </>
            ) : (
              <>
                <p className="num">预估到手 <b className="text-foreground">{fmtNum(amount - fee)}</b> 元</p>
                <p>{holding ? `这个账户持有 ${fmtNum(holding.shares, 0)} 股` : '这个账户没持有这只股票'}</p>
              </>
            )}
            {warns.length > 0 ? <p className="font-medium text-price-down">⚠ {warns.join('；')}</p> : null}
          </div>
          {error ? (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-xs leading-5 text-secondary-text">{error}</p>
          ) : null}
          <div className="flex gap-2">
            <Button className="flex-1" disabled={!valid || busy} onClick={() => void submit()}>
              {busy ? '记账中…' : buy ? '确认买入' : '确认卖出'}
            </Button>
            <Button variant="secondary" onClick={onClose}>取消</Button>
          </div>
          <p className="text-xs text-secondary-text">
            这是模拟盘记账，不会真的下单。确认后记进所选账户，现金自动{buy ? '扣除' : '到账'}。
          </p>
        </div>
      </div>
    </div>
  );
};

/** 手工记一笔（照账本 manualForm）：账户详情与交易记录页共用。 */
export const ManualTradeForm: React.FC<{
  accounts: SimAccount[];
  fixedAccount?: SimAccount;
  onDone?: () => void;
}> = ({ accounts, fixedAccount, onDone }) => {
  const [accName, setAccName] = useState(fixedAccount ? ledgerNameOf(fixedAccount) : (accounts[0] ? ledgerNameOf(accounts[0]) : ''));
  const [date, setDate] = useState(todayStr());
  const [code, setCode] = useState('');
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [price, setPrice] = useState('');
  const [shares, setShares] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const { quote, lookupState } = useQuoteLookup(code);
  const valid = /^\d{6}$/.test(code.trim()) && Number(price) > 0 && Number(shares) > 0 && Boolean(accName);
  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fork3Api.createSimTrade({
        account: accName, side, code: code.trim(), name: quote?.name ?? undefined,
        price: Number(price), shares: Math.floor(Number(shares)), date: date || undefined,
      });
      if (!res.ok) { setMsg(res.error || '记账没成功，请核对再试。'); return; }
      setMsg('已记账，现金自动增减。');
      setCode(''); setPrice(''); setShares('');
      onDone?.();
    } catch (err) {
      setMsg(plainErr(err, '记账没连上服务器，请稍等一会儿再试。'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-4 min-w-0">
      <p className="mb-2 text-sm font-medium text-foreground">手工记一笔</p>
      <div className="flex flex-wrap items-end gap-3">
        {!fixedAccount ? (
          <label className={fieldLabelCls}>账户
            <select className={cn(inputCls, 'w-auto')} value={accName} onChange={(e) => setAccName(e.target.value)}>
              {accounts.map((a, i) => (
                <option key={accountKey(a, i)} value={ledgerNameOf(a)}>{accountName(a)}</option>
              ))}
            </select>
          </label>
        ) : null}
        <label className={fieldLabelCls}>日期
          <input className={cn(inputCls, 'w-auto')} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className={fieldLabelCls}>股票代码（6位）
          <input
            className={cn(inputCls, 'w-28')} value={code} maxLength={6} inputMode="numeric" placeholder="如 000001"
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        </label>
        <span className="pb-2"><QuoteInfo quote={quote} lookupState={lookupState} /></span>
        <label className={fieldLabelCls}>买/卖
          <select className={cn(inputCls, 'w-auto')} value={side} onChange={(e) => setSide(e.target.value as 'BUY' | 'SELL')}>
            <option value="BUY">买入</option>
            <option value="SELL">卖出</option>
          </select>
        </label>
        <label className={fieldLabelCls}>价格
          <input className={cn(inputCls, 'w-24')} value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="0.00" />
        </label>
        <Button size="sm" variant="secondary" disabled={!quote?.price} onClick={() => quote?.price != null && setPrice(String(quote.price))}>填现价</Button>
        <label className={fieldLabelCls}>股数
          <input className={cn(inputCls, 'w-24')} value={shares} onChange={(e) => setShares(e.target.value)} inputMode="numeric" placeholder="100" />
        </label>
        <Button size="sm" disabled={!valid || busy} onClick={() => void submit()}>{busy ? '记账中…' : '记账'}</Button>
      </div>
      <p className="mt-1.5 text-xs text-secondary-text">手续费自动算，现金自动增减。</p>
      {msg ? <p role="status" className="mt-1.5 text-xs text-secondary-text">{msg}</p> : null}
    </div>
  );
};

/** 编辑一笔交易弹窗（照账本 editTrade，改成表单弹窗）。 */
const TradeEditModal: React.FC<{
  trade: SimTrade;
  onClose: () => void;
  onDone?: () => void;
}> = ({ trade, onClose, onDone }) => {
  const [date, setDate] = useState(trade.date ?? todayStr());
  const [side, setSide] = useState(trade.side === 'SELL' ? 'SELL' : 'BUY');
  const [price, setPrice] = useState(trade.price != null ? String(trade.price) : '');
  const [shares, setShares] = useState(trade.shares != null ? String(trade.shares) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = Boolean(date) && Number(price) > 0 && Number(shares) > 0;
  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fork3Api.updateSimTrade(Number(trade.id), {
        date, side, price: Number(price), shares: Math.floor(Number(shares)),
      });
      const err = simErrorOf(res);
      if (err) { setError(err); return; }
      onDone?.();
      onClose();
    } catch (err) {
      setError(plainErr(err, '没改成，检查一下网络再试。'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label="编辑交易">
      <div className="w-full max-w-md rounded-2xl border border-border/60 bg-card p-4">
        <div className="mb-3 flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">
            编辑交易 <span className="text-sm font-normal text-secondary-text">{trade.name ?? ''} {trade.code}</span>
          </h2>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="关闭">✕</Button>
        </div>
        <div className="flex flex-col gap-3">
          <label className={fieldLabelCls}>日期
            <input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className={fieldLabelCls}>买/卖
            <select className={inputCls} value={side} onChange={(e) => setSide(e.target.value)}>
              <option value="BUY">买入</option>
              <option value="SELL">卖出</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className={fieldLabelCls}>价格（元）
              <input className={inputCls} value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" />
            </label>
            <label className={fieldLabelCls}>股数
              <input className={inputCls} value={shares} onChange={(e) => setShares(e.target.value)} inputMode="numeric" />
            </label>
          </div>
          {error ? <p role="alert" className="text-xs text-price-down">{error}</p> : null}
          <div className="flex gap-2">
            <Button className="flex-1" disabled={!valid || busy} onClick={() => void submit()}>{busy ? '保存中…' : '保存修改'}</Button>
            <Button variant="secondary" onClick={onClose}>取消</Button>
          </div>
          <p className="text-xs text-secondary-text">改完现金自动修正。</p>
        </div>
      </div>
    </div>
  );
};

export type TradeRow = { trade: SimTrade; accLabel: string };

/** 交易流水表（照账本 tradesTable）：日期倒序由调用方排好，编辑/删走接口。 */
export const TradesTable: React.FC<{
  rows: TradeRow[];
  showAcc: boolean;
  onChanged?: () => void;
}> = ({ rows, showAcc, onChanged }) => {
  const [editing, setEditing] = useState<SimTrade | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const del = async (t: SimTrade, label: string) => {
    if (!confirmAction(`删掉「${label}」的这笔交易？现金会自动恢复。`)) return;
    try {
      const res = await fork3Api.deleteSimTrade(Number(t.id));
      const err = simErrorOf(res);
      if (err) { setMsg(err); return; }
      onChanged?.();
    } catch (err) {
      setMsg(plainErr(err, '没删成，检查一下网络再试。'));
    }
  };
  if (rows.length === 0) return <EmptyLine text="还没有交易记录。" />;
  return (
    <div className="min-w-0">
      <div className={tableWrapCls}>
        <table className={tableCls} style={{ minWidth: 560 }}>
          <thead>
            <tr>
              <th className={thCls}>日期</th>
              {showAcc ? <th className={thCls}>账户</th> : null}
              <th className={thCls}>股票</th>
              <th className={thCls}>买/卖</th>
              <th className={thCls}>价格</th>
              <th className={thCls}>股数</th>
              <th className={thCls}>金额</th>
              <th className={thCls}>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ trade: t, accLabel }, idx) => {
              const hasId = t.id != null && Number.isFinite(Number(t.id));
              const amount = t.amount ?? (t.price != null && t.shares != null ? t.price * t.shares : null);
              return (
                <tr key={String(t.id ?? idx)}>
                  <td className={tdLeftCls}>{t.date || '—'}</td>
                  {showAcc ? <td className={tdLeftCls}>{accLabel}</td> : null}
                  <td className={tdLeftCls}>
                    <span className="font-medium text-foreground">{t.name ?? '中文名缺失'}</span>{' '}
                    <span className="text-xs text-secondary-text">{t.code}</span>
                  </td>
                  <td className={cn(tdCls, t.side === 'BUY' ? 'text-price-up' : 'text-price-down')}>{t.side === 'BUY' ? '买入' : '卖出'}</td>
                  <td className={tdCls}>{fmtNum(t.price)}</td>
                  <td className={tdCls}>{fmtNum(t.shares, 0)}</td>
                  <td className={tdCls}>{fmtNum(amount)}</td>
                  <td className={tdCls}>
                    {hasId ? (
                      <span className="inline-flex gap-1.5">
                        <Button size="xsm" variant="secondary" onClick={() => setEditing(t)}>编辑</Button>
                        <Button size="xsm" variant="danger-subtle" onClick={() => void del(t, accLabel)}>删</Button>
                      </span>
                    ) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {msg ? <p role="alert" className="mt-2 text-xs text-price-down">{msg}</p> : null}
      {editing ? <TradeEditModal trade={editing} onClose={() => setEditing(null)} onDone={onChanged} /> : null}
    </div>
  );
};

export type HoldingRow = { account: SimAccount; accountIdx: number; p: SimPosition };

/** 持仓表（照账本 holdingsTable）：今日涨幅、卖出按钮，今天买的标注明天才能卖。 */
export const HoldingsTable: React.FC<{
  rows: HoldingRow[];
  showAcc: boolean;
  onSell: (d: TradeDraft) => void;
}> = ({ rows, showAcc, onSell }) => {
  if (rows.length === 0) return <EmptyLine text="现在没有持仓。" />;
  return (
    <div className={tableWrapCls}>
      <table className={tableCls} style={{ minWidth: 640 }}>
        <thead>
          <tr>
            {showAcc ? <th className={thCls}>账户</th> : null}
            <th className={thCls}>股票</th>
            <th className={thCls}>股数</th>
            <th className={thCls}>成本价</th>
            <th className={thCls}>现价</th>
            <th className={thCls}>今日涨幅</th>
            <th className={thCls}>市值</th>
            <th className={thCls}>浮盈</th>
            <th className={thCls}>操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ account: a, accountIdx, p }) => (
            <tr key={`${accountKey(a, accountIdx)}-${p.code}`}>
              {showAcc ? <td className={tdLeftCls}>{accountName(a)}</td> : null}
              <td className={tdLeftCls}>
                <span className="font-medium text-foreground">{p.name || '中文名缺失'}</span>{' '}
                <span className="text-xs text-secondary-text">
                  {p.code}{p.sellable === false ? ' · 今天买的，明天才能卖' : ''}
                </span>
              </td>
              <td className={tdCls}>{fmtNum(p.shares, 0)}</td>
              <td className={tdCls}>{fmtNum(p.cost_price)}</td>
              <td className={tdCls}>{fmtNum(p.current_price)}</td>
              <td className={cn(tdCls, toneClass(p.today_pct))}>{p.today_pct != null ? fmtPct(p.today_pct) : '—'}</td>
              <td className={tdCls}>{fmtNum(p.market_value)}</td>
              <td className={cn(tdCls, toneClass(p.profit))}>{fmtSigned(p.profit)} 元（{fmtPct(p.profit_pct)}）</td>
              <td className={tdCls}>
                <Button
                  size="xsm" variant="secondary"
                  onClick={() => onSell({ side: 'SELL', accountKey: accountKey(a, accountIdx), code: p.code, name: p.name, price: p.current_price, shares: p.shares })}
                >
                  卖出
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

/* ---------- 关注列表 ---------- */

/** 日K图（照账本 klineSVG）：蜡烛 + MA5/10/20 + 成交量，红涨绿跌。 */
const KlineChart: React.FC<{ rows: KlineRow[] }> = ({ rows }) => {
  if (rows.length < 2) return <EmptyLine text="日K数据暂时拿不到，稍后刷新再看。" />;
  const data = rows.slice(-60);
  const W = 760;
  const H = 300;
  const P = 44;
  const VH = 54;
  const off = rows.length - data.length;
  const maAt = (n: number, idx: number): number | null => {
    if (idx < n - 1) return null;
    let s = 0;
    for (let j = idx - n + 1; j <= idx; j += 1) s += rows[j].close;
    return s / n;
  };
  let lo = Math.min(...data.map((r) => r.low));
  let hi = Math.max(...data.map((r) => r.high));
  const pad = (hi - lo) * 0.08 || 1;
  hi += pad;
  lo -= pad;
  const vmax = Math.max(...data.map((r) => r.volume)) || 1;
  const cw = (W - 2 * P) / data.length;
  const bw = Math.max(2, cw * 0.62);
  const x = (i: number) => P + cw * i + cw / 2;
  const y = (v: number) => 14 + ((hi - v) / (hi - lo)) * (H - VH - 40);
  const maLine = (n: number, col: string) => {
    const pts = data.map((_r, i) => {
      const v = maAt(n, off + i);
      return v === null ? null : `${x(i)},${y(v)}`;
    }).filter(Boolean).join(' ');
    return pts ? <polyline points={pts} fill="none" stroke={col} strokeWidth="1.6" /> : null;
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="日K图">
      <text x={P} y="12" fontSize="12" fill="#888">最高 {fmtNum(hi - pad)}</text>
      <text x={W - P} y="12" fontSize="12" fill="#888" textAnchor="end">
        <tspan fill="#e67e22">— MA5</tspan> <tspan fill="#2e6da4">— MA10</tspan> <tspan fill="#8e44ad">— MA20</tspan>
      </text>
      {data.map((r, i) => {
        const col = r.close >= r.open ? '#c0392b' : '#1e8449';
        const top = y(Math.max(r.open, r.close));
        const bot = y(Math.min(r.open, r.close));
        const vh = (r.volume / vmax) * (VH - 8);
        return (
          <g key={`${r.date}-${i}`}>
            <line x1={x(i)} x2={x(i)} y1={y(r.high)} y2={y(r.low)} stroke={col} />
            <rect x={x(i) - bw / 2} y={top} width={bw} height={Math.max(1.5, bot - top)} fill={col} />
            <rect x={x(i) - bw / 2} y={H - 22 - vh} width={bw} height={vh} fill={col} opacity="0.55" />
          </g>
        );
      })}
      {maLine(5, '#e67e22')}
      {maLine(10, '#2e6da4')}
      {maLine(20, '#8e44ad')}
      <text x={P} y={H - 4} fontSize="12" fill="#999">{data[0].date}</text>
      <text x={W - P} y={H - 4} fontSize="12" fill="#999" textAnchor="end">{data[data.length - 1].date} · 下方是成交量</text>
    </svg>
  );
};

/** 今日分时（照账本 minuteSVG）：虚线=昨收。 */
const MinuteChart: React.FC<{ rows: MinuteRow[]; prevClose: number | null | undefined }> = ({ rows, prevClose }) => {
  if (rows.length < 2) return <EmptyLine text="分时数据暂时拿不到，先看日K。" />;
  const W = 760;
  const H = 200;
  const P = 44;
  let lo = Math.min(...rows.map((r) => r.price), prevClose || 1e9);
  let hi = Math.max(...rows.map((r) => r.price), prevClose || 0);
  const pad = (hi - lo) * 0.1 || 0.1;
  hi += pad;
  lo -= pad;
  const x = (i: number) => P + (i * (W - 2 * P)) / (rows.length - 1);
  const y = (v: number) => 14 + ((hi - v) / (hi - lo)) * (H - 48);
  const line = rows.map((r, i) => `${x(i)},${y(r.price)}`).join(' ');
  const last = rows[rows.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="今日分时图">
      {prevClose ? (
        <>
          <line x1={P} x2={W - P} y1={y(prevClose)} y2={y(prevClose)} stroke="#999" strokeDasharray="5 4" />
          <text x={P} y={y(prevClose) - 5} fontSize="12" fill="#888">昨收 {fmtNum(prevClose)}</text>
        </>
      ) : null}
      <polyline points={line} fill="none" stroke="#2e6da4" strokeWidth="2" />
      <circle cx={x(rows.length - 1)} cy={y(last.price)} r="4" fill="#2e6da4" />
      <text x={x(rows.length - 1)} y={y(last.price) - 9} fontSize="13" fontWeight="700" textAnchor="end" fill="currentColor">{fmtNum(last.price)}</text>
      <text x={P} y={H - 4} fontSize="12" fill="#999">{rows[0].time}</text>
      <text x={W - P} y={H - 4} fontSize="12" fill="#999" textAnchor="end">{last.time}</text>
    </svg>
  );
};

/** 为什么选它（照账本 reasonHTML）：# 标题、- 列表分条渲染。 */
const ReasonBody: React.FC<{ text: string | null | undefined }> = ({ text }) => {
  if (!text?.trim()) return <EmptyLine text="还没有写理由。" />;
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  return (
    <div className="min-w-0 text-sm leading-7 text-secondary-text">
      {lines.map((line, i) => {
        if (/^#{1,3}\s/.test(line)) {
          return <h4 key={i} className="mb-1 mt-3 font-semibold text-foreground">{line.replace(/^#{1,3}\s/, '')}</h4>;
        }
        if (/^[-·•]\s/.test(line)) {
          return <p key={i} className="ml-3.5">· {line.replace(/^[-·•]\s/, '')}</p>;
        }
        return <p key={i} className="my-1.5">{line}</p>;
      })}
    </div>
  );
};

const watchNum = (v: number | null | undefined): string =>
  v === null || v === undefined || v === 0 ? '—' : fmtNum(v);
const watchYi = (v: number | null | undefined): string => (v ? `${fmtNum(v / 1e8)} 亿` : '—');

/** 关注详情（照账本 watchDetailView）：指标卡、理由、日K、分时、四计划卡、买入/删除。 */
const SimWatchDetail: React.FC<{
  item: SimWatchItemExt;
  onBack: () => void;
  onBuy: (d: TradeDraft) => void;
  onDeleted: () => void;
}> = ({ item: it, onBack, onBuy, onDeleted }) => {
  const [kline, setKline] = useState<KlineRow[] | null>(null);
  const [minute, setMinute] = useState<MinuteRow[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([fork3Api.getSimKline(it.code), fork3Api.getSimMinute(it.code)]).then(([k, m]) => {
      if (cancelled) return;
      setKline(k.status === 'fulfilled' ? parseKline(k.value.kline) : []);
      setMinute(m.status === 'fulfilled' ? parseMinute(m.value.minute) : []);
    });
    return () => { cancelled = true; };
  }, [it.code]);
  const del = async () => {
    if (it.id == null || !confirmAction('从关注列表删掉这只？')) return;
    try {
      const res = await fork3Api.deleteSimWatchItem(Number(it.id));
      const err = simErrorOf(res);
      if (err) { setMsg(err); return; }
      onDeleted();
    } catch (err) {
      setMsg(plainErr(err, '没删成，检查一下网络再试。'));
    }
  };
  const cells: Array<[string, React.ReactNode]> = [
    ['现价', it.price ? fmtNum(it.price) : '—'],
    ['今日涨幅', <span key="pct" className={cn('num', toneClass(it.pct))}>{it.pct != null ? fmtPct(it.pct) : '—'}</span>],
    ['开 / 高 / 低', `${watchNum(it.open)} / ${watchNum(it.high)} / ${watchNum(it.low)}`],
    ['昨收', watchNum(it.prev_close)],
    ['换手率', it.turnover ? `${fmtNum(it.turnover)}%` : '—'],
    ['成交额', watchYi(it.amount)],
    ['总市值', watchYi(it.mktcap)],
    ['流通市值', watchYi(it.circ_mktcap)],
    ['市盈率', it.pe ? fmtNum(it.pe) : '—'],
    ['市净率', it.pb ? fmtNum(it.pb) : '—'],
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={onBack}>← 返回关注列表</Button>
        <h2 className="min-w-0 text-lg font-semibold text-foreground">
          {it.name ?? '中文名缺失'}{' '}
          <span className="text-sm font-normal text-secondary-text">{it.code} · {it.date ?? ''} 推送 {it.created_at ?? ''}</span>
        </h2>
        {it.level ? <Badge variant="history">{it.level}</Badge> : null}
        {it.score != null ? <Badge variant="history">评分 {fmtNum(it.score, 0)}</Badge> : null}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {cells.map(([lab, val]) => (
          <div key={lab} className={cardCls}>
            <p className={labelCls}>{lab}</p>
            <p className="num mt-1 break-words text-lg font-semibold text-foreground">{val}</p>
          </div>
        ))}
      </div>
      <SectionCard title="为什么选它">
        <ReasonBody text={it.reason} />
      </SectionCard>
      <SectionCard title="日K（最近60天，红涨绿跌）">
        {kline === null ? <EmptyLine text="图表加载中…" /> : <KlineChart rows={kline} />}
      </SectionCard>
      <SectionCard title="今日分时">
        {minute === null ? <EmptyLine text="图表加载中…" /> : <MinuteChart rows={minute} prevClose={it.prev_close} />}
      </SectionCard>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={cardCls}>
          <p className={labelCls}>买入计划</p>
          <p className="num mt-1 text-sm text-foreground">
            {it.buy_low != null ? <>参考价 <b>{fmtNum(it.buy_low)} ~ {fmtNum(it.buy_high ?? it.buy_low)}</b></> : '—'}
          </p>
        </div>
        <div className={cardCls}>
          <p className={labelCls}>明天卖出计划</p>
          <p className="mt-1 text-sm leading-6 text-foreground">{it.sell_plan || '—'}</p>
        </div>
        <div className={cardCls}>
          <p className={labelCls}>止损</p>
          <p className="mt-1 text-sm leading-6 text-foreground">{it.stop_loss || '—'}</p>
        </div>
        <div className={cardCls}>
          <p className={labelCls}>风险提示</p>
          <p className="mt-1 text-sm leading-6 text-foreground">{it.risk || '—'}</p>
        </div>
      </div>
      <SectionCard title="操作">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => onBuy({ side: 'BUY', code: it.code, name: it.name ?? undefined, price: it.buy_low ?? it.price ?? undefined })}>
            买入这只
          </Button>
          <Button variant="danger-subtle" onClick={() => void del()}>从关注列表删除</Button>
          <span className="text-xs text-secondary-text">买不买你拍板，这里只是把理由和数据摆出来。</span>
        </div>
        {msg ? <p role="alert" className="mt-2 text-xs text-price-down">{msg}</p> : null}
      </SectionCard>
    </div>
  );
};

/** 关注列表（照账本 watchView）：看哪天 + 候选卡点进详情；方法候选保留在下方分组。 */
export const SimWatch: React.FC<{ methods: Fork3SimMethods | null; onBuy: (d: TradeDraft) => void }> = ({ methods, onBuy }) => {
  const [watch, setWatch] = useState<{ date: string | null; dates: string[]; items: SimWatchItemExt[] } | null>(null);
  const [watchError, setWatchError] = useState<string | null>(null);
  const [detail, setDetail] = useState<SimWatchItemExt | null>(null);
  const loadDay = useCallback(async (day?: string) => {
    try {
      const res = await fork3Api.getSimWatchlist(day);
      if (res.error) { setWatchError(res.error); return; }
      setWatchError(null);
      setWatch({ date: res.date, dates: res.dates ?? [], items: (res.items ?? []) as SimWatchItemExt[] });
    } catch (err) {
      setWatchError(plainErr(err, '关注列表暂时读不到，下面先看方法候选。'));
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    fork3Api.getSimWatchlist()
      .then((res) => {
        if (cancelled) return;
        if (res.error) { setWatchError(res.error); return; }
        setWatch({ date: res.date, dates: res.dates ?? [], items: (res.items ?? []) as SimWatchItemExt[] });
      })
      .catch((err) => { if (!cancelled) setWatchError(plainErr(err, '关注列表暂时读不到，下面先看方法候选。')); });
    return () => { cancelled = true; };
  }, []);
  const groups = useMemo(() => {
    const map = new Map<string, NonNullable<Fork3SimMethods['candidates']>>();
    for (const c of methods?.candidates ?? []) {
      const list = map.get(c.method) ?? [];
      list.push(c);
      map.set(c.method, list);
    }
    return [...map.entries()];
  }, [methods]);
  if (detail) {
    return (
      <SimWatchDetail
        item={detail}
        onBack={() => setDetail(null)}
        onBuy={onBuy}
        onDeleted={() => { setDetail(null); void loadDay(watch?.date ?? undefined); }}
      />
    );
  }
  const dates = watch ? [...new Set([watch.date ?? '', ...watch.dates].filter(Boolean))] : [];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold text-foreground">关注列表</h2>
        <span className="text-sm text-secondary-text">超短线候选，今天进明天出</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-secondary-text">看哪天：
          <select
            className={cn(inputCls, 'w-auto')} value={watch?.date ?? ''}
            onChange={(e) => void loadDay(e.target.value)}
          >
            {dates.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <span className="text-xs text-secondary-text">交易日约 14:30 更新，收盘前看这里。</span>
      </div>
      {watchError ? <p className="text-xs text-warning" role="status">{watchError}</p> : null}
      {watch && watch.items.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {watch.items.map((it, idx) => (
            <li key={String(it.id ?? `${it.code}-${idx}`)}>
              <button
                type="button" onClick={() => setDetail(it)}
                className="w-full min-w-0 rounded-2xl border border-border/60 bg-card/50 p-4 text-left hover:bg-hover"
              >
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-lg font-semibold text-foreground">{it.name ?? '中文名缺失'}</span>
                  <span className="text-xs text-secondary-text">{it.code}</span>
                  {it.level ? <Badge variant="history">{it.level}</Badge> : null}
                  {it.score != null ? <Badge variant="history">评分 {fmtNum(it.score, 0)}</Badge> : null}
                  <span className="num ml-auto text-lg font-semibold text-foreground">
                    {it.price != null ? fmtNum(it.price) : '—'}{' '}
                    <span className={cn('text-sm', toneClass(it.pct))}>{it.pct != null ? fmtPct(it.pct) : ''}</span>
                  </span>
                </span>
                <span className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-secondary-text">
                  {it.buy_low != null ? (
                    <span className="num">买入参考 <b className="text-foreground">{fmtNum(it.buy_low)} ~ {fmtNum(it.buy_high ?? it.buy_low)}</b></span>
                  ) : null}
                  {it.sell_plan ? <span>明天计划：{it.sell_plan}</span> : null}
                </span>
                {it.risk ? <span className="mt-1 block text-sm text-warning">⚠ {it.risk}</span> : null}
                <span className="mt-1 block text-xs text-secondary-text">推送 {it.created_at ?? ''} · 点开看选它的理由和图表</span>
              </button>
            </li>
          ))}
        </ul>
      ) : watch ? (
        <SectionCard title="今天还没推送">
          <p className="text-sm leading-6 text-secondary-text">
            交易日约 14:30，Muse 盯盘综合后把超短线候选（今天进、明天出）推到这里，你点开看理由和数据，自己拍板。
          </p>
        </SectionCard>
      ) : (
        <EmptyLine text="正在读关注列表…" />
      )}
      <SectionCard title="各方法候选" subtitle={methods?.date ? `信号日期 ${methods.date} · 买不买你拍板` : '买不买你拍板'}>
        {groups.length === 0 ? (
          <EmptyLine text="今天各方法暂无候选股票（门关时本来就不选股，或信号还没推送）。" />
        ) : (
          <div className="flex flex-col gap-3">
            {groups.map(([method, list]) => (
              <div key={method} className="rounded-xl border border-border/60 bg-card/50 p-3">
                <p className="text-sm font-medium text-foreground">{method}<span className="ml-2 text-xs font-normal text-secondary-text">{list.length} 只</span></p>
                <ul className="mt-2 flex flex-col gap-2">
                  {list.map((c, idx) => (
                    <li key={`${c.code}-${idx}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      <span className="font-medium text-foreground">{c.name ?? '中文名缺失'}</span>
                      <span className="text-xs text-secondary-text">{c.code}</span>
                      {c.note ? <span className="min-w-0 text-xs text-secondary-text">{c.note}</span> : null}
                      <Button size="xsm" variant="secondary" className="ml-auto" onClick={() => onBuy({ side: 'BUY', code: c.code, name: c.name ?? undefined })}>
                        买入这只
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
};

/* ---------- 账户 ---------- */

const ACCOUNT_FILTERS = ['全部', '赚钱', '亏钱', '持有中', '未开跑'] as const;

const StatusTag: React.FC<{ status: string }> = ({ status }) => (
  <span className={cn(
    'inline-block rounded-full px-2 py-0.5 text-xs',
    status === '持有中' ? 'bg-danger/10 text-price-up' : 'bg-card text-secondary-text',
  )}>
    {status}
  </span>
);

/** 账户（照账本 accountsView）：表格行、搜索/筛选/排序、新增账户、删除带确认。 */
export const SimAccounts: React.FC<{
  accounts: SimAccount[];
  onOpen: (a: SimAccount) => void;
  onChanged?: () => void;
}> = ({ accounts, onOpen, onChanged }) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<(typeof ACCOUNT_FILTERS)[number]>('全部');
  const [sort, setSort] = useState(0);
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [newGroup, setNewGroup] = useState('短线');
  const [newCapital, setNewCapital] = useState('30000');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const list = useMemo(() => {
    let rows = accounts.filter((a) => {
      if (query && !accountName(a).includes(query) && !(a.name ?? '').includes(query) && !(a.account_name ?? '').includes(query)) return false;
      const pnl = pnlOf(a) ?? 0;
      if (filter === '赚钱') return pnl > 0;
      if (filter === '亏钱') return pnl < 0;
      if (filter === '持有中') return accountStatus(a) === '持有中';
      if (filter === '未开跑') return accountStatus(a) === '未开跑';
      return true;
    });
    if (sort === 1) rows = [...rows].sort((x, y) => (pnlPctOf(y) ?? -Infinity) - (pnlPctOf(x) ?? -Infinity));
    if (sort === 2) rows = [...rows].sort((x, y) => (pnlPctOf(x) ?? Infinity) - (pnlPctOf(y) ?? Infinity));
    return rows;
  }, [accounts, query, filter, sort]);

  const addAccount = async () => {
    const display = newName.trim();
    const capital = Number(newCapital);
    if (!display) { setMsg('先填账户名'); return; }
    if (!(capital > 0)) { setMsg('原始本金要大于 0'); return; }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fork3Api.createSimAccount({ display, group: newGroup, initial_capital: capital });
      const err = simErrorOf(res);
      if (err) { setMsg(err); return; }
      setNewName('');
      setShowAdd(false);
      setMsg(`账户「${display}」建好了`);
      onChanged?.();
    } catch (err) {
      setMsg(plainErr(err, '没建上，检查一下网络再试。'));
    } finally {
      setBusy(false);
    }
  };

  const delAccount = async (a: SimAccount) => {
    if (!confirmAction(`确定删除账户「${accountName(a)}」吗？\n它的全部交易记录会一起删掉，删了找不回来。`)) return;
    try {
      const res = await fork3Api.deleteSimAccount(ledgerNameOf(a));
      const err = simErrorOf(res);
      if (err) { setMsg(err); return; }
      onChanged?.();
    } catch (err) {
      setMsg(plainErr(err, '没删成，检查一下网络再试。'));
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h2 className="text-lg font-semibold text-foreground">账户（{accounts.length} 个）</h2>
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="search" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索账户名…" aria-label="搜索账户名"
          className="min-h-10 min-w-0 flex-1 rounded-lg border border-border/70 bg-card px-3 py-2 text-sm text-foreground sm:max-w-56"
        />
        {ACCOUNT_FILTERS.map((f) => (
          <button key={f} type="button" className={chipCls(filter === f)} onClick={() => setFilter(f)}>{f}</button>
        ))}
        <button type="button" className={chipCls(false)} onClick={() => setSort((sort + 1) % 3)}>
          排序：{['默认', '赚亏% 高→低', '赚亏% 低→高'][sort]}
        </button>
        <Button size="sm" onClick={() => setShowAdd((v) => !v)}>＋ 新增账户</Button>
      </div>
      {showAdd ? (
        <SectionCard title="新增账户">
          <div className="flex flex-wrap items-end gap-3">
            <label className={fieldLabelCls}>账户名（中文）
              <input className={cn(inputCls, 'w-44')} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="如 新方法X" />
            </label>
            <label className={fieldLabelCls}>分组
              <select className={cn(inputCls, 'w-auto')} value={newGroup} onChange={(e) => setNewGroup(e.target.value)}>
                <option>短线</option>
                <option>主模拟盘</option>
              </select>
            </label>
            <label className={fieldLabelCls}>原始本金（元）
              <input className={cn(inputCls, 'w-32')} type="number" min="0" step="1000" value={newCapital} onChange={(e) => setNewCapital(e.target.value)} />
            </label>
            <Button size="sm" disabled={busy} onClick={() => void addAccount()}>{busy ? '建账户中…' : '建账户'}</Button>
            <Button size="sm" variant="secondary" onClick={() => setShowAdd(false)}>取消</Button>
          </div>
          <p className="mt-2 text-xs text-secondary-text">建好后现金=原始本金，之后在账户详情里手工记交易，或由 Muse 每晚自动同步。</p>
        </SectionCard>
      ) : null}
      {msg ? <p role="status" className="text-xs text-secondary-text">{msg}</p> : null}
      <div className={tableWrapCls}>
        <table className={tableCls} style={{ minWidth: 820 }}>
          <thead>
            <tr>
              <th className={thCls}>账户</th>
              <th className={thCls}>原始本金</th>
              <th className={thCls}>现在资产</th>
              <th className={thCls}>赚 / 亏</th>
              <th className={thCls}>赚亏%</th>
              <th className={thCls}>今日变化</th>
              <th className={thCls}>现金</th>
              <th className={thCls}>持仓市值</th>
              <th className={thCls}>交易笔数</th>
              <th className={thCls}>已平仓胜率</th>
              <th className={thCls}>状态</th>
              <th className={thCls}>操作</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 ? (
              <tr><td colSpan={12} className="border border-border/40 px-2.5 py-4 text-center text-secondary-text">没有符合条件的账户</td></tr>
            ) : list.map((a, idx) => {
              const pnl = pnlOf(a);
              return (
                <tr key={accountKey(a, idx)} className="cursor-pointer hover:bg-hover" onClick={() => onOpen(a)}>
                  <td className={tdLeftCls}>
                    <span className="font-semibold text-foreground">{accountName(a)}</span>{' '}
                    <span className="text-xs text-secondary-text">{a.group ?? ''}</span>
                  </td>
                  <td className={tdCls}>{fmtNum(a.principal ?? a.initial_capital)}</td>
                  <td className={cn(tdCls, 'font-semibold text-foreground')}>{fmtNum(equityOf(a))}</td>
                  <td className={cn(tdCls, 'font-semibold', toneClass(pnl))}>{fmtSigned(pnl)}</td>
                  <td className={cn(tdCls, toneClass(pnl))}>{fmtPct(pnlPctOf(a))}</td>
                  <td className={cn(tdCls, toneClass(a.today_change))}>{a.today_change ? fmtSigned(a.today_change) : '—'}</td>
                  <td className={tdCls}>{fmtNum(a.cash)}</td>
                  <td className={tdCls}>{a.market_value ? fmtNum(a.market_value) : '—'}</td>
                  <td className={tdCls}>{tradeCountOf(a)}</td>
                  <td className={tdCls}>
                    {a.win_rate == null ? '—' : `${fmtNum(a.win_rate, 1)}%（${a.win_count ?? 0}/${a.closed_count ?? 0}）`}
                  </td>
                  <td className={tdCls}><StatusTag status={accountStatus(a)} /></td>
                  <td className={tdCls}>
                    <Button
                      size="xsm" variant="danger-subtle"
                      onClick={(e) => { e.stopPropagation(); void delAccount(a); }}
                    >
                      删除
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-secondary-text">点任意一行看这个账户的详情。红=赚，绿=亏。</p>
    </div>
  );
};

/** 一句话结论（照账本 conclusion）。 */
function accountConclusion(a: SimAccount): React.ReactNode {
  const pnl = pnlOf(a);
  const head = (
    <b className={cn('num', toneClass(pnl))}>
      {pnl != null && pnl < 0 ? '亏' : '赚'} {fmtSigned(pnl)} 元（{fmtPct(pnlPctOf(a))}）
    </b>
  );
  if (accountStatus(a) === '未开跑') return <>{head}，还没开始交易，看不出行不行。</>;
  const closed = a.closed_count ?? 0;
  const wins = a.win_count ?? 0;
  const holds = positionsOf(a).length;
  return (
    <>
      {head}
      {closed > 0
        ? `，已平仓 ${closed} 笔，胜 ${wins} 负 ${closed - wins}，胜率 ${fmtNum(a.win_rate, 1)}%，已落袋 ${fmtSigned(a.realized_pnl)} 元`
        : '，还没有已平仓，赚亏都是浮动的'}
      {holds > 0 ? `，现在持有 ${holds} 只股票` : closed > 0 ? '，现在空仓' : ''}
      。
    </>
  );
}

const EditAccountForm: React.FC<{ account: SimAccount; onChanged?: () => void }> = ({ account: a, onChanged }) => {
  const [display, setDisplay] = useState(accountName(a));
  const [group, setGroup] = useState(a.group === '主模拟盘' ? '主模拟盘' : '短线');
  const [capital, setCapital] = useState(String(a.principal ?? a.initial_capital ?? ''));
  const [cash, setCash] = useState(String(a.cash ?? ''));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => {
    if (!display.trim() || !(Number(capital) >= 0) || busy) { setMsg('账户名和本金先填好'); return; }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fork3Api.updateSimAccount(ledgerNameOf(a), {
        display: display.trim(), group, initial_capital: Number(capital), cash: Number(cash),
      });
      const err = simErrorOf(res);
      if (err) { setMsg(err); return; }
      setMsg('已保存');
      onChanged?.();
    } catch (err) {
      setMsg(plainErr(err, '没改成，检查一下网络再试。'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-end gap-3">
        <label className={fieldLabelCls}>账户名
          <input className={cn(inputCls, 'w-44')} value={display} onChange={(e) => setDisplay(e.target.value)} />
        </label>
        <label className={fieldLabelCls}>分组
          <select className={cn(inputCls, 'w-auto')} value={group} onChange={(e) => setGroup(e.target.value)}>
            <option>短线</option>
            <option>主模拟盘</option>
          </select>
        </label>
        <label className={fieldLabelCls}>原始本金
          <input className={cn(inputCls, 'w-32')} type="number" value={capital} onChange={(e) => setCapital(e.target.value)} />
        </label>
        <label className={fieldLabelCls}>现金
          <input className={cn(inputCls, 'w-32')} type="number" step="0.01" value={cash} onChange={(e) => setCash(e.target.value)} />
        </label>
        <Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? '保存中…' : '保存修改'}</Button>
      </div>
      <p className="mt-2 text-xs text-secondary-text">改本金会影响赚亏计算，改现金是直接对账修正，一般不用动。</p>
      {msg ? <p role="status" className="mt-1.5 text-xs text-secondary-text">{msg}</p> : null}
    </div>
  );
};

/** 账户详情（照账本 detailView）：结论、五卡、曲线、持仓、流水+手工记账、编辑、删除。 */
export const SimAccountDetail: React.FC<{
  account: SimAccount;
  accountIdx: number;
  sim: SimOverviewExt;
  onBack: () => void;
  onTrade: (d: TradeDraft) => void;
  onChanged?: () => void;
  onDeleted?: () => void;
}> = ({ account: a, accountIdx, sim, onBack, onTrade, onChanged, onDeleted }) => {
  const pnl = pnlOf(a);
  const holds = positionsOf(a);
  const closed = a.closed_count ?? 0;
  const wins = a.win_count ?? 0;
  const tradeRows: TradeRow[] = useMemo(() => {
    const rows = [...(a.trades ?? [])].sort((x, y) => (y.date ?? '').localeCompare(x.date ?? '') || Number(y.id ?? 0) - Number(x.id ?? 0));
    return rows.map((t) => ({ trade: t, accLabel: accountName(a) }));
  }, [a]);
  const [msg, setMsg] = useState<string | null>(null);
  const delAccount = async () => {
    if (!confirmAction(`确定删除账户「${accountName(a)}」吗？\n它的全部交易记录会一起删掉，删了找不回来。`)) return;
    try {
      const res = await fork3Api.deleteSimAccount(ledgerNameOf(a));
      const err = simErrorOf(res);
      if (err) { setMsg(err); return; }
      onDeleted?.();
    } catch (err) {
      setMsg(plainErr(err, '没删成，检查一下网络再试。'));
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={onBack}>← 返回账户列表</Button>
        <h2 className="min-w-0 truncate text-lg font-semibold text-foreground">
          {accountName(a)}
          <span className="ml-2 text-sm font-normal text-secondary-text">{a.group ? `${a.group} · ` : ''}{accountStatus(a)}</span>
        </h2>
      </div>
      <SectionCard title="一句话结论">
        <p className="text-base leading-7 text-secondary-text">{accountConclusion(a)}</p>
        <Button size="sm" className="mt-3" onClick={() => onTrade({ side: 'BUY', accountKey: accountKey(a, accountIdx) })}>
          ＋ 用这个账户买入
        </Button>
      </SectionCard>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className={cardCls}>
          <p className={labelCls}>原始本金</p>
          <p className={cn(bigCls, 'text-foreground')}>{fmtMoney(a.principal ?? a.initial_capital)}</p>
        </div>
        <div className={cardCls}>
          <p className={labelCls}>现在资产</p>
          <p className={cn(bigCls, 'text-foreground')}>{fmtMoney(equityOf(a))}</p>
        </div>
        <div className={cardCls}>
          <p className={labelCls}>赚 / 亏</p>
          <p className={cn(bigCls, toneClass(pnl))}>
            {fmtSigned(pnl)} <span className="text-sm font-normal">元（{fmtPct(pnlPctOf(a))}）</span>
          </p>
        </div>
        <div className={cardCls}>
          <p className={labelCls}>现金 / 持仓市值</p>
          <p className={cn(bigCls, 'text-foreground')}>{fmtMoney(a.cash)}</p>
          <p className="num text-sm text-secondary-text">持仓 {fmtMoney(a.market_value)}</p>
        </div>
        <div className={cn(cardCls, 'col-span-2 lg:col-span-1')}>
          <p className={labelCls}>已平仓胜率</p>
          <p className={cn(bigCls, 'text-foreground')}>{a.win_rate == null ? '—' : `${fmtNum(a.win_rate, 1)}%`}</p>
          <p className="text-sm text-secondary-text">
            {closed > 0 ? `胜 ${wins} 负 ${closed - wins} · 已落袋 ${fmtSigned(a.realized_pnl)} 元` : '还没平过仓'}
          </p>
        </div>
      </div>
      <SectionCard title="这个账户的资产曲线" subtitle="虚线=原始本金">
        <EquityCurve
          points={accountSnapshotPoints(sim, a)}
          principal={a.principal ?? a.initial_capital ?? null}
          equity={equityOf(a)}
        />
      </SectionCard>
      <SectionCard title="持仓">
        <HoldingsTable rows={holds.map((p) => ({ account: a, accountIdx, p }))} showAcc={false} onSell={onTrade} />
      </SectionCard>
      <SectionCard title={`交易流水（最近 ${tradeRows.length} 笔）`}>
        <TradesTable rows={tradeRows} showAcc={false} onChanged={onChanged} />
        <ManualTradeForm accounts={[a]} fixedAccount={a} onDone={onChanged} />
      </SectionCard>
      <SectionCard title="编辑这个账户">
        <EditAccountForm key={accountKey(a, accountIdx)} account={a} onChanged={onChanged} />
      </SectionCard>
      <SectionCard title="删除账户">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="danger-subtle" onClick={() => void delAccount()}>删除这个账户</Button>
          <span className="text-xs text-secondary-text">连全部交易记录一起删，删前会再确认。</span>
        </div>
        {msg ? <p role="alert" className="mt-2 text-xs text-price-down">{msg}</p> : null}
      </SectionCard>
    </div>
  );
};

/* ---------- 持仓 / 交易记录 ---------- */

/** 持仓（照账本 holdingsView）：持有中/已平仓两页签。 */
export const SimHoldings: React.FC<{
  accounts: SimAccount[];
  onSell: (d: TradeDraft) => void;
}> = ({ accounts, onSell }) => {
  const [tab, setTab] = useState<'持有中' | '已平仓'>('持有中');
  const rows: HoldingRow[] = accounts.flatMap((a, ai) => positionsOf(a).map((p) => ({ account: a, accountIdx: ai, p })));
  const closedRows = accounts
    .flatMap((a) => (a.closed_trades ?? []).map((c) => ({ a, c })))
    .sort((x, y) => (y.c.date ?? '').localeCompare(x.c.date ?? ''));
  const mv = rows.reduce((s, r) => s + (r.p.market_value ?? 0), 0);
  const pnl = rows.reduce((s, r) => s + (r.p.profit ?? 0), 0);
  const realized = closedRows.reduce((s, r) => s + (r.c.pnl ?? 0), 0);
  const wins = closedRows.filter((r) => (r.c.pnl ?? 0) > 0).length;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h2 className="text-lg font-semibold text-foreground">持仓</h2>
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="持仓页签">
        {(['持有中', '已平仓'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={chipCls(tab === t)} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      {tab === '持有中' ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className={cardCls}>
              <p className={labelCls}>持有中 {rows.length} 只，总市值</p>
              <p className={cn(bigCls, 'text-foreground')}>{fmtMoney(mv)}</p>
            </div>
            <div className={cardCls}>
              <p className={labelCls}>浮盈合计（还没卖，浮动的）</p>
              <p className={cn(bigCls, toneClass(pnl))}>{fmtSigned(pnl)} 元</p>
            </div>
          </div>
          <SectionCard title="全部持仓" subtitle="按账户列出，中文名必带">
            <HoldingsTable rows={rows} showAcc onSell={onSell} />
          </SectionCard>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className={cardCls}>
              <p className={labelCls}>已卖出 {closedRows.length} 笔，胜 {wins} 负 {closedRows.length - wins}</p>
              <p className={cn(bigCls, 'text-foreground')}>{closedRows.length ? Math.round((wins / closedRows.length) * 100) : 0}% 胜率</p>
            </div>
            <div className={cardCls}>
              <p className={labelCls}>已赚到手合计（落袋）</p>
              <p className={cn(bigCls, toneClass(realized))}>{fmtSigned(realized)} 元</p>
            </div>
          </div>
          <SectionCard title="已平仓记录">
            {closedRows.length === 0 ? (
              <EmptyLine text="还没有卖出过股票，没有已平仓记录。" />
            ) : (
              <div className={tableWrapCls}>
                <table className={tableCls} style={{ minWidth: 560 }}>
                  <thead>
                    <tr>
                      <th className={thCls}>卖出日</th>
                      <th className={thCls}>哪个账户</th>
                      <th className={thCls}>股票</th>
                      <th className={thCls}>股数</th>
                      <th className={thCls}>卖出价</th>
                      <th className={thCls}>这笔赚 / 亏</th>
                    </tr>
                  </thead>
                  <tbody>
                    {closedRows.map(({ a, c }, idx) => (
                      <tr key={`${c.date}-${c.code}-${idx}`}>
                        <td className={tdLeftCls}>{c.date}</td>
                        <td className={tdLeftCls}>{accountName(a)}</td>
                        <td className={tdLeftCls}>
                          <span className="font-medium text-foreground">{c.name ?? '中文名缺失'}</span>{' '}
                          <span className="text-xs text-secondary-text">{c.code}</span>
                        </td>
                        <td className={tdCls}>{fmtNum(c.shares, 0)}</td>
                        <td className={tdCls}>{fmtNum(c.price)}</td>
                        <td className={cn(tdCls, 'font-semibold', toneClass(c.pnl))}>{fmtSigned(c.pnl)} 元（{fmtPct(c.pnl_pct)}）</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
};

/** 交易记录（照账本 tradesView）：账户下拉筛选、日期倒序、底部手工记一笔。 */
export const SimTrades: React.FC<{ accounts: SimAccount[]; onChanged?: () => void }> = ({ accounts, onChanged }) => {
  const [accFilter, setAccFilter] = useState('全部');
  const [fetched, setFetched] = useState<Fork3SimTrade[] | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const loadTrades = useCallback(async () => {
    try {
      const res = await fork3Api.getSimTrades(undefined, 500);
      if (res.error) { setFetchError(res.error); return; }
      setFetchError(null);
      setFetched(res.trades ?? []);
    } catch (err) {
      setFetchError(plainErr(err, '交易流水暂时读不到，下面显示总览里每户最近的流水。'));
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    fork3Api.getSimTrades(undefined, 500)
      .then((res) => {
        if (cancelled) return;
        if (res.error) { setFetchError(res.error); return; }
        setFetched(res.trades ?? []);
      })
      .catch((err) => { if (!cancelled) setFetchError(plainErr(err, '交易流水暂时读不到，下面显示总览里每户最近的流水。')); });
    return () => { cancelled = true; };
  }, []);
  const labelOf = useCallback((ledgerName?: string | null) => {
    const found = accounts.find((a) => ledgerNameOf(a) === ledgerName);
    return found ? accountName(found) : (ledgerName ?? '未知账户');
  }, [accounts]);
  const allRows: Array<TradeRow & { ledger: string }> = fetched
    ? fetched.map((t) => ({
        trade: {
          id: t.id,
          account: t.account,
          date: t.date ?? t.trade_date ?? '',
          code: t.code,
          name: t.name,
          side: t.side,
          price: t.price,
          shares: t.shares,
          amount: t.amount ?? (t.price != null && t.shares != null ? t.price * t.shares : null),
          fee: t.fee,
        },
        accLabel: labelOf(t.account),
        ledger: t.account ?? '',
      }))
    : accounts.flatMap((a) => (a.trades ?? []).map((t) => ({
        trade: { ...t, date: t.date ?? '' },
        accLabel: accountName(a),
        ledger: ledgerNameOf(a),
      })));
  const sorted = [...allRows].sort((x, y) => (y.trade.date ?? '').localeCompare(x.trade.date ?? '') || Number(y.trade.id ?? 0) - Number(x.trade.id ?? 0));
  const list = accFilter === '全部' ? sorted : sorted.filter((r) => r.ledger === accFilter);
  const refresh = () => { void loadTrades(); onChanged?.(); };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h2 className="text-lg font-semibold text-foreground">交易记录（{list.length} 笔）</h2>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-secondary-text">看哪个账户：
          <select className={cn(inputCls, 'w-auto')} value={accFilter} onChange={(e) => setAccFilter(e.target.value)}>
            <option value="全部">全部</option>
            {accounts.map((a, i) => (
              <option key={accountKey(a, i)} value={ledgerNameOf(a)}>{accountName(a)}</option>
            ))}
          </select>
        </label>
      </div>
      {fetchError ? <p className="text-xs text-warning" role="status">{fetchError}</p> : null}
      <SectionCard title="全部流水" subtitle="买入红、卖出绿，金额先元">
        {!fetched && allRows.length === 0
          ? <EmptyLine text="正在读交易流水…" />
          : <TradesTable rows={list} showAcc onChanged={refresh} />}
        <ManualTradeForm accounts={accounts} onDone={refresh} />
      </SectionCard>
    </div>
  );
};

/* ---------- 设置 / 关于 ---------- */

const SOURCE_NAMES: Record<string, string> = { tencent: '腾讯', sina: '新浪', eastmoney: '东方财富' };

async function downloadSimFile(path: string, filename: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}${path}`, { credentials: 'include' });
  if (!res.ok) throw new Error(`下载失败（HTTP ${res.status}）`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** 设置（照账本 settingsView 真功能）：行情源、费率历史、刷新间隔、密码、备份导出、API 密钥。 */
export const SimSettings: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [settings, setSettings] = useState<SimSettingsData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [source, setSource] = useState('tencent');
  const [refreshSec, setRefreshSec] = useState('60');
  const [feeDate, setFeeDate] = useState(todayStr());
  const [feeBuy, setFeeBuy] = useState('');
  const [feeSell, setFeeSell] = useState('');
  const [feeNote, setFeeNote] = useState('');
  const [password, setPassword] = useState('');
  const [keyName, setKeyName] = useState('');
  const [keys, setKeys] = useState<SimApiKeyItem[]>([]);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const res = await fork3Api.getSimSettings();
      const err = simErrorOf(res);
      if (err) { setLoadError(err); return; }
      const s = parseSimSettings(res);
      setSettings(s);
      setSource(s.quote_source);
      setRefreshSec(String(s.refresh_seconds));
      setFeeBuy((s.buy_fee_rate * 100).toFixed(3));
      setFeeSell((s.sell_fee_rate * 100).toFixed(3));
      setLoadError(null);
    } catch (err) {
      setLoadError(plainErr(err, '设置暂时读不到，请稍后重试。'));
    }
  }, []);
  const loadKeys = useCallback(async () => {
    try {
      const res = await fork3Api.listSimApiKeys();
      setKeys(parseSimApiKeys(res));
    } catch {
      setKeys([]);
    }
  }, []);
  useEffect(() => { void loadSettings(); void loadKeys(); }, [loadSettings, loadKeys]);
  const msgRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    // 保存反馈在页面顶部，保存动作在中下部时把反馈滚进视野
    if (msg) msgRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [msg]);

  const run = async (tag: string, fn: () => Promise<Record<string, unknown>>, okText: string, after?: () => void) => {
    setBusy(tag);
    setMsg(null);
    try {
      const res = await fn();
      const err = simErrorOf(res);
      if (err) { setMsg(err); return; }
      setMsg(okText);
      after?.();
    } catch (err) {
      setMsg(plainErr(err, '没改成，检查一下网络再试。'));
    } finally {
      setBusy('');
    }
  };

  if (!settings) {
    return (
      <SectionCard title="设置">
        {loadError
          ? <EmptyLine text={loadError} />
          : <EmptyLine text="正在读设置…" />}
        <div className="mt-2 text-center">
          <Button variant="secondary" size="sm" onClick={() => void loadSettings()}>重试</Button>
        </div>
      </SectionCard>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h2 className="text-lg font-semibold text-foreground">设置</h2>
      {msg ? <p ref={msgRef} role="status" className="text-sm text-secondary-text">{msg}</p> : null}

      <SectionCard title="行情源">
        <div className="flex flex-wrap items-center gap-4">
          {Object.keys(SOURCE_NAMES).map((k) => (
            <label key={k} className="flex items-center gap-1.5 text-sm text-foreground">
              <input type="radio" name="qsrc" value={k} checked={source === k} onChange={() => setSource(k)} />
              {SOURCE_NAMES[k]}
            </label>
          ))}
          <Button
            size="sm" disabled={busy === 'source'}
            onClick={() => void run('source', () => fork3Api.saveSimSettings({ quote_source: source }), '行情源已切换，正在刷新行情', () => { void loadSettings(); onChanged?.(); })}
          >
            保存并生效
          </Button>
        </div>
        <p className="mt-2 text-xs leading-5 text-secondary-text">
          现在实际在用：{SOURCE_NAMES[settings.actual_source] ?? settings.actual_source}
          {settings.actual_source !== settings.quote_source ? '（选的源连不上，已自动回退）' : ''}。
          换手率、市值、市盈率这些字段腾讯和东财有，新浪没有。
        </p>
      </SectionCard>

      <SectionCard title="手续费费率历史">
        <p className="mb-3 text-xs leading-5 text-secondary-text">
          每档费率按生效日期保存。记账时按交易日期自动用当时那档，旧账永远按旧费率，不会乱。
          以后申请调低了，在下面新增一档；想用回过往某档，点「设为当前」。
        </p>
        {settings.fee_rates.length === 0 ? (
          <EmptyLine text="还没有费率记录。" />
        ) : (
          <div className={tableWrapCls}>
            <table className={tableCls} style={{ minWidth: 640 }}>
              <thead>
                <tr>
                  <th className={thCls}>生效日期</th>
                  <th className={thCls}>买入费率</th>
                  <th className={thCls}>卖出费率</th>
                  <th className={thCls}>备注</th>
                  <th className={thCls}>状态</th>
                  <th className={thCls}>操作</th>
                </tr>
              </thead>
              <tbody>
                {settings.fee_rates.map((r) => (
                  <tr key={r.id}>
                    <td className={tdLeftCls}>{r.effective_date}</td>
                    <td className={tdCls}>{(r.buy_rate * 100).toFixed(3)}%</td>
                    <td className={tdCls}>{(r.sell_rate * 100).toFixed(3)}%</td>
                    <td className={cn(tdLeftCls, 'whitespace-normal')}>{r.note}</td>
                    <td className={tdCls}>
                      <span className={cn('inline-block rounded-full px-2 py-0.5 text-xs', r.is_current ? 'bg-danger/10 text-price-up' : 'bg-card text-secondary-text')}>
                        {r.status}
                      </span>
                    </td>
                    <td className={tdCls}>
                      {r.is_current ? '—' : (
                        <span className="inline-flex gap-1.5">
                          <Button
                            size="xsm" variant="secondary" disabled={busy === `fee-${r.id}`}
                            onClick={() => {
                              if (!confirmAction('从今天起改用这档费率？历史记录保留，以前的账不变。')) return;
                              void run(`fee-${r.id}`, () => fork3Api.activateSimFeeRate(r.id), '已设为当前费率，今天起的新交易按它算', () => void loadSettings());
                            }}
                          >
                            设为当前
                          </Button>
                          <Button
                            size="xsm" variant="danger-subtle" disabled={busy === `fee-${r.id}`}
                            onClick={() => {
                              if (!confirmAction('删掉这档历史费率？已经记好的账不受影响。')) return;
                              void run(`fee-${r.id}`, () => fork3Api.deleteSimFeeRate(r.id), '这档费率已删除', () => void loadSettings());
                            }}
                          >
                            删除
                          </Button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mb-2 mt-4 text-sm font-medium text-foreground">新增一档费率</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className={fieldLabelCls}>生效日期
            <input className={cn(inputCls, 'w-auto')} type="date" value={feeDate} onChange={(e) => setFeeDate(e.target.value)} />
          </label>
          <label className={fieldLabelCls}>买入费率 %
            <input className={cn(inputCls, 'w-28')} type="number" step="0.001" min="0" value={feeBuy} onChange={(e) => setFeeBuy(e.target.value)} />
          </label>
          <label className={fieldLabelCls}>卖出费率 %
            <input className={cn(inputCls, 'w-28')} type="number" step="0.001" min="0" value={feeSell} onChange={(e) => setFeeSell(e.target.value)} />
          </label>
          <label className={fieldLabelCls}>备注
            <input className={cn(inputCls, 'w-44')} value={feeNote} onChange={(e) => setFeeNote(e.target.value)} placeholder="如 申请调低到万一" />
          </label>
          <Button
            size="sm" disabled={busy === 'addfee'}
            onClick={() => {
              const buy = Math.round((Number(feeBuy) / 100) * 1e8) / 1e8;
              const sell = Math.round((Number(feeSell) / 100) * 1e8) / 1e8;
              if (!feeDate) { setMsg('先选生效日期'); return; }
              if (!(buy >= 0) || !(sell >= 0)) { setMsg('费率填数字'); return; }
              void run('addfee', () => fork3Api.addSimFeeRate({ effective_date: feeDate, buy_rate: buy, sell_rate: sell, note: feeNote.trim() }), `这档费率已保存，从 ${feeDate} 起的交易按它算`, () => void loadSettings());
            }}
          >
            保存这档
          </Button>
        </div>
        <p className="mt-2 text-xs text-secondary-text">
          当前买 {(settings.buy_fee_rate * 100).toFixed(3)}%、卖 {(settings.sell_fee_rate * 100).toFixed(3)}%（含佣金印花税等）。
        </p>
      </SectionCard>

      <SectionCard title="页面刷新间隔">
        <div className="flex flex-wrap items-end gap-3">
          <label className={fieldLabelCls}>每多少秒刷新总览
            <input className={cn(inputCls, 'w-28')} type="number" min="10" step="10" value={refreshSec} onChange={(e) => setRefreshSec(e.target.value)} />
          </label>
          <Button
            size="sm" disabled={busy === 'refresh'}
            onClick={() => void run('refresh', () => fork3Api.saveSimSettings({ refresh_seconds: Number(refreshSec) }), '刷新间隔已保存', () => void loadSettings())}
          >
            保存
          </Button>
        </div>
      </SectionCard>

      <SectionCard title="登录密码">
        <p className="mb-3 text-sm leading-6 text-secondary-text">
          {settings.has_password
            ? '已设置登录密码：全站登录，打开账本先输密码。'
            : '还没设登录密码：改账靠令牌。设一个你自己的密码，之后改账输密码就行，不用令牌。'}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className={fieldLabelCls}>{settings.has_password ? '新密码' : '设置密码'}
            <input className={cn(inputCls, 'w-44')} type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <Button
            size="sm" disabled={busy === 'password'}
            onClick={() => {
              if (password.length < 4) { setMsg('密码至少 4 位'); return; }
              void run('password', () => fork3Api.saveSimPassword(password), '密码已保存', () => { setPassword(''); void loadSettings(); });
            }}
          >
            {settings.has_password ? '修改密码' : '设置密码'}
          </Button>
          {settings.has_password ? (
            <Button
              size="sm" variant="danger-subtle" disabled={busy === 'password'}
              onClick={() => {
                if (!confirmAction('取消登录密码？之后改账又要靠令牌了。')) return;
                void run('password', () => fork3Api.saveSimPassword(''), '登录密码已取消', () => void loadSettings());
              }}
            >
              取消密码
            </Button>
          ) : null}
        </div>
        <p className="mt-2 text-xs text-secondary-text">密码只存加密后的样子，看账不用登录。API 密钥不受影响。</p>
      </SectionCard>

      <SectionCard title="备份与导出">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary" size="sm" disabled={busy === 'backup'}
            onClick={() => {
              setBusy('backup'); setMsg(null);
              downloadSimFile('/api/v1/fork3/sim/backup', 'ledger-backup.db')
                .then(() => setMsg('数据库备份已下载'))
                .catch((err) => setMsg(plainErr(err, '下载失败，请稍后再试。')))
                .finally(() => setBusy(''));
            }}
          >
            下载数据库备份
          </Button>
          <Button
            variant="secondary" size="sm" disabled={busy === 'csv'}
            onClick={() => {
              setBusy('csv'); setMsg(null);
              downloadSimFile('/api/v1/fork3/sim/export.csv', 'trades.csv')
                .then(() => setMsg('交易 CSV 已导出'))
                .catch((err) => setMsg(plainErr(err, '下载失败，请稍后再试。')))
                .finally(() => setBusy(''));
            }}
          >
            导出全部交易 CSV
          </Button>
          <span className="text-xs text-secondary-text">备份文件就是整个账本，存好它，换机器把文件放回去就行。</span>
        </div>
      </SectionCard>

      <SectionCard title="API 密钥（给 Muse 调用）">
        <p className="mb-3 text-xs leading-5 text-secondary-text">
          生成一个密钥给 Muse，以后同步数据、新增删除关注和账户都走接口，不用上浏览器。密钥只显示一次，生成后复制保存好。
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className={fieldLabelCls}>密钥名字
            <input className={cn(inputCls, 'w-44')} value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="如 Muse同步" />
          </label>
          <Button
            size="sm" disabled={busy === 'key'}
            onClick={() => {
              setBusy('key'); setMsg(null);
              fork3Api.createSimApiKey(keyName.trim() || '未命名')
                .then((res) => {
                  const err = simErrorOf(res);
                  if (err) { setMsg(err); return; }
                  const keyText = typeof res.key === 'string' ? res.key : (typeof res.api_key === 'string' ? res.api_key : '');
                  setNewKey(keyText || null);
                  setKeyName('');
                  void loadKeys();
                })
                .catch((err) => setMsg(plainErr(err, '密钥没生成成，检查一下网络再试。')))
                .finally(() => setBusy(''));
            }}
          >
            生成新密钥
          </Button>
        </div>
        {newKey ? (
          <div className="mt-3 rounded-xl border border-warning/40 bg-warning/10 p-3">
            <p className="text-sm font-medium text-foreground">新密钥（只显示这一次，复制保存好）：</p>
            <p className="my-2 break-all font-mono text-sm text-foreground">{newKey}</p>
            <Button
              size="sm" variant="secondary"
              onClick={() => {
                if (navigator.clipboard) {
                  navigator.clipboard.writeText(newKey).then(() => setMsg('已复制')).catch(() => setMsg('复制没成，手动选中复制'));
                } else {
                  setMsg('复制没成，手动选中复制');
                }
              }}
            >
              复制密钥
            </Button>
          </div>
        ) : null}
        {keys.length === 0 ? (
          <p className="mt-3 text-xs text-secondary-text">还没有密钥。</p>
        ) : (
          <div className={cn(tableWrapCls, 'mt-3')}>
            <table className={tableCls} style={{ minWidth: 560 }}>
              <thead>
                <tr>
                  <th className={thCls}>名字</th>
                  <th className={thCls}>密钥开头</th>
                  <th className={thCls}>创建时间</th>
                  <th className={thCls}>最近使用</th>
                  <th className={thCls}>状态</th>
                  <th className={thCls}>操作</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td className={tdLeftCls}>{k.name}</td>
                    <td className={cn(tdLeftCls, 'font-mono')}>{k.prefix}</td>
                    <td className={tdCls}>{k.created_at || '—'}</td>
                    <td className={tdCls}>{k.last_used || '还没用过'}</td>
                    <td className={tdCls}>{k.revoked ? '已吊销' : '可用'}</td>
                    <td className={tdCls}>
                      {k.revoked ? '—' : (
                        <Button
                          size="xsm" variant="danger-subtle" disabled={busy === `key-${k.id}`}
                          onClick={() => {
                            if (!confirmAction('吊销这个密钥？用它的同步会马上失效。')) return;
                            void run(`key-${k.id}`, () => fork3Api.revokeSimApiKey(k.id), '密钥已吊销', () => void loadKeys());
                          }}
                        >
                          吊销
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
      <SectionCard title="接口文档（给 Muse 看的）">
        <p className="text-xs text-secondary-text">
          模拟盘数据走 DSA 的 /api/v1/fork3/sim/* 接口（背后是账本），写操作要登录态或 API 密钥。
          完整接口说明在 <a className="text-primary underline" href="/docs" target="_blank" rel="noreferrer">/docs</a>。
        </p>
        <div className={cn(tableWrapCls, 'mt-3')}>
          <table className={tableCls} style={{ minWidth: 640 }}>
            <thead>
              <tr><th className={thCls}>方法</th><th className={thCls}>路径</th><th className={thCls}>说明</th></tr>
            </thead>
            <tbody>
              {[
                ['GET', '/api/v1/fork3/sim/overview', '总览+分组+全部账户（本金/现值/盈亏/持仓/胜率/曲线）'],
                ['GET', '/api/v1/fork3/sim/trades?account=&limit=', '交易流水（按日期倒序）'],
                ['GET', '/api/v1/fork3/sim/watchlist?date=YYYY-MM-DD', '某日关注列表（实时补现价）'],
                ['GET/POST', '/api/v1/fork3/sim/settings', '读/改设置（行情源/刷新间隔；返回费率历史）'],
                ['POST', '/api/v1/fork3/sim/fee-rates', '新增一档费率 {effective_date,buy_rate,sell_rate,note}（小数）'],
                ['POST/DELETE', '/api/v1/fork3/sim/accounts', '新增/编辑/删除账户'],
                ['PUT/DELETE', '/api/v1/fork3/sim/trades/{id}', '编辑/删除一笔交易，现金自动修正'],
                ['GET', '/api/v1/fork3/sim/quote?codes=', '行情（中文名/现价/涨跌/换手/市值/PE/PB）'],
                ['GET', '/api/v1/fork3/sim/backup', '下载数据库备份文件'],
                ['GET', '/api/v1/fork3/sim/export.csv', '导出全部交易 CSV'],
              ].map(([method, path, desc]) => (
                <tr key={path}>
                  <td className={tdCls}>{method}</td>
                  <td className={cn(tdLeftCls, 'font-mono text-xs')}>{path}</td>
                  <td className={tdLeftCls}>{desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  );
};

/** 关于（照账本 aboutView）：版本、介绍、功能、数据来源、更新日志（来自 settings）。 */
export const SimAbout: React.FC = () => {
  const [settings, setSettings] = useState<SimSettingsData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fork3Api.getSimSettings()
      .then((res) => { if (!cancelled) setSettings(parseSimSettings(res)); })
      .catch((err) => { if (!cancelled) setLoadError(plainErr(err, '版本与更新日志暂时读不到。')); });
    return () => { cancelled = true; };
  }, []);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h2 className="text-lg font-semibold text-foreground">关于</h2>
      <SectionCard title="A股模拟盘账本" actions={settings?.version ? <Badge variant="history">版本 {settings.version}</Badge> : undefined}>
        <p className="text-sm leading-7 text-secondary-text">
          自己做的模拟盘记账软件，替代 Ghostfolio：几十个模拟账户并行验证选股方法，
          总账户和每个分账户的盈亏一眼看清；每天收盘前在关注列表看超短线候选和理由；
          行情走腾讯/新浪/东方财富，股票自动中文名；数据存在群晖的一个文件里，备份就是复制它。
          现在内嵌在 DSA 的模拟盘页里，数据来自自研账本，模拟 · 不是真钱，与真实持仓永远分开、永不相加。
        </p>
      </SectionCard>
      <SectionCard title="主要功能">
        <ul className="flex flex-col gap-1.5 text-sm leading-6 text-secondary-text">
          <li>· 总览：总资产、曲线、方法排行榜、资产构成</li>
          <li>· 关注列表：超短线候选、选股理由、日K和分时图、买卖计划</li>
          <li>· 账户/持仓/交易记录：每户盈亏胜率、已平仓战绩、手工记账</li>
          <li>· 设置：行情源切换、手续费费率历史（按生效日保存）、登录密码、备份导出、API 密钥</li>
          <li>· 买入入口：选账户输代码自动出中文名和现价，实时算金额手续费；持仓一键卖出</li>
        </ul>
      </SectionCard>
      <SectionCard title="数据来源">
        <p className="text-sm leading-7 text-secondary-text">
          行情和K线来自腾讯财经（可切换新浪、东方财富），失败时自动回退腾讯。
          账本数据只存在你自己的群晖上，不上传任何地方。
        </p>
      </SectionCard>
      <SectionCard title="更新日志">
        {loadError ? <EmptyLine text={loadError} /> : null}
        {settings && settings.changelog.length > 0 ? (
          <div className="min-w-0">
            {settings.changelog.map((v, vi) => (
              <div key={`${v.version}-${vi}`} className="mb-3">
                <h4 className="mb-1 text-sm font-semibold text-foreground">
                  {v.version} <span className="text-xs font-normal text-secondary-text">{v.date}</span>
                </h4>
                {v.items.map((item, ii) => (
                  <p key={ii} className="ml-3.5 text-sm leading-6 text-secondary-text">· {item}</p>
                ))}
              </div>
            ))}
          </div>
        ) : settings ? (
          <EmptyLine text="暂无更新日志。" />
        ) : !loadError ? (
          <EmptyLine text="正在读更新日志…" />
        ) : null}
      </SectionCard>
    </div>
  );
};
