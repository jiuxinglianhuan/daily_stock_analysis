import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpenCheck, Play, RefreshCw, Wallet } from 'lucide-react';
import apiClient from '../../api/index';
import { fork3Api } from '../../api/fork3';
import { Badge, Button } from '../common';

/**
 * 方法库（fork3.1）：GET /api/v1/fork3/methods
 * 返回 { methods: [{ name, status, description, updated_at, candidates[],
 *   candidates_source, candidates_date, empty_reason }],
 *   fetched_at, signals: { date, gate, gate_open, candidate_count,
 *   empty_reason_code, empty_reason } }
 * status 为 回测中 / 模拟验证中 / 已验证 / 已停用。
 * 候选由 Muse 每日喂入（method / method_signals 两条链路后端已合并），
 * DSA 本地不生成这些方法的候选；为空时用 signals.empty_reason 大白话说明
 * 是门关、今日未喂入还是条件没触发，并给出下一步动作。
 * 刷新反馈看 fetched_at（每次读取的服务器时间），不看方法 updated_at
 * （只在喂入时变，拿它当刷新反馈会显得「点了没反应」）。
 * 接口还没上线或失败时大白话降级，绝不白屏、也不编造方法。
 */

export type MethodStatus = '回测中' | '模拟验证中' | '已验证' | '已停用' | string;

export interface MethodCandidate {
  code?: string;
  name?: string;
  note?: string;
}

export interface ScreeningMethod {
  code?: string | null;
  name: string;
  status: MethodStatus;
  description?: string | null;
  updated_at?: string | null;
  candidates?: Array<MethodCandidate | string> | null;
  candidates_source?: string | null;
  candidates_date?: string | null;
  empty_reason?: string | null;
}

export interface MethodSignalsSummary {
  date?: string | null;
  updated_at?: string | null;
  gate?: {
    index_name?: string | null;
    close?: number | null;
    ma60?: number | null;
    ma40?: number | null;
    gate_open?: boolean | null;
    note?: string | null;
  } | null;
  gate_open?: boolean | null;
  candidate_count?: number | null;
  empty_reason_code?: string | null;
  empty_reason?: string | null;
}

const STATUS_ORDER = ['已验证', '模拟验证中', '回测中', '已停用'] as const;

const STATUS_HINTS: Record<string, string> = {
  已验证: '回测和模拟盘都过关了，可以认真看它今天选的股。',
  模拟验证中: '回测过了，正在模拟盘里实盘验证，先观察别急着跟。',
  回测中: '还在用历史数据检验，暂时不能拿来选股。',
  已停用: '验证没过或已放弃，不再使用。',
};

function statusVariant(status: string): 'success' | 'info' | 'warning' | 'default' {
  if (status === '已验证') return 'success';
  if (status === '模拟验证中') return 'info';
  if (status === '回测中') return 'warning';
  return 'default';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 中文更新时间：今天 09:30 更新 / 昨天 15:00 更新 / 12月11日 09:30 更新。 */
function formatUpdatedAt(value?: string | null): string {
  if (!value) return '更新时间未记录';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return `更新于 ${value}`;
  const time = `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`;
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(new Date()) - startOfDay(parsed)) / 86400000);
  if (dayDiff === 0) return `今天 ${time} 更新`;
  if (dayDiff === 1) return `昨天 ${time} 更新`;
  if (parsed.getFullYear() === new Date().getFullYear()) {
    return `${parsed.getMonth() + 1}月${parsed.getDate()}日 ${time} 更新`;
  }
  return `${parsed.getFullYear()}年${parsed.getMonth() + 1}月${parsed.getDate()}日 ${time} 更新`;
}

/** 刷新完成时刻 HH:MM:SS，让用户一眼确认「刚才真的刷新了」。 */
function formatClock(value: Date): string {
  return `${pad2(value.getHours())}:${pad2(value.getMinutes())}:${pad2(value.getSeconds())}`;
}

function candidateLabel(candidate: MethodCandidate | string): string {
  if (typeof candidate === 'string') return candidate;
  const main = [candidate.name, candidate.code].filter(Boolean).join(' ');
  return candidate.note ? `${main || '候选股'}（${candidate.note}）` : main || '候选股';
}

function normalizeMethods(data: unknown): ScreeningMethod[] {
  const list = (data as { methods?: unknown } | null)?.methods;
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => Boolean(item) && typeof item === 'object')
    .map((item) => {
      const m = item as ScreeningMethod;
      return { ...m, name: m.name?.trim() || m.code?.trim() || '未命名方法', status: m.status?.trim() || '回测中' };
    });
}

function scrollToManualScreening() {
  document.getElementById('manual-screening')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export const MethodLibrary: React.FC = () => {
  const [methods, setMethods] = useState<ScreeningMethod[] | null>(null);
  const [signals, setSignals] = useState<MethodSignalsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);
  const [filter, setFilter] = useState<string>('全部');
  const [draft, setDraft] = useState({ code: '', name: '', description: '' });
  const [adding, setAdding] = useState(false);
  const [addMessage, setAddMessage] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);

  const load = useCallback(async () => {
    const isRefresh = hasLoadedRef.current;
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    try {
      const { data } = await apiClient.get('/api/v1/fork3/methods');
      setMethods(normalizeMethods(data));
      const payload = data as { signals?: MethodSignalsSummary; fetched_at?: string } | null;
      setSignals(payload?.signals ?? null);
      const fetchedAt = payload?.fetched_at ? new Date(payload.fetched_at) : new Date();
      setLastRefreshedAt(Number.isNaN(fetchedAt.getTime()) ? new Date() : fetchedAt);
      setFailed(false);
      setRefreshFailed(false);
      hasLoadedRef.current = true;
    } catch {
      if (isRefresh) {
        // 刷新失败保留上次数据，只提示，不把列表清空
        setRefreshFailed(true);
      } else {
        setMethods(null);
        setFailed(true);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const addMethod = async () => {
    if (!draft.name.trim() && !draft.code.trim()) {
      setAddMessage('先填方法名称或代号。');
      return;
    }
    setAdding(true);
    setAddMessage(null);
    try {
      await fork3Api.createMethod({
        code: draft.code.trim() || undefined,
        name: draft.name.trim() || draft.code.trim(),
        status: '回测中',
        description: draft.description.trim() || undefined,
      });
      setDraft({ code: '', name: '', description: '' });
      setAddMessage('已添加，新方法先放在「回测中」。');
      await load();
    } catch {
      setAddMessage('添加没成功（方法库接口可能还没上线），稍后再试。');
    } finally {
      setAdding(false);
    }
  };

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const method of methods ?? []) {
      map.set(method.status, (map.get(method.status) ?? 0) + 1);
    }
    return map;
  }, [methods]);

  const totalCandidates = useMemo(
    () => (methods ?? []).reduce((sum, m) => sum + (m.candidates?.length ?? 0), 0),
    [methods],
  );

  const visible = useMemo(() => {
    const list = methods ?? [];
    const filtered = filter === '全部' ? list : list.filter((m) => m.status === filter);
    return [...filtered].sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.status as (typeof STATUS_ORDER)[number])
        - STATUS_ORDER.indexOf(b.status as (typeof STATUS_ORDER)[number]),
    );
  }, [methods, filter]);

  const gate = signals?.gate ?? null;
  const gateOpen = signals?.gate_open ?? gate?.gate_open ?? null;
  const gateLine = signals
    ? gateOpen === true
      ? `趋势门：开${gate?.index_name ? `（${gate.index_name}已站上均线）` : ''}`
      : gateOpen === false
        ? `趋势门：关${gate?.index_name ? `（${gate.index_name}${gate.close != null && gate.ma60 != null ? ` ${gate.close} 点，还没站上 60 日均线 ${gate.ma60} 点` : '还没站上均线'}）` : ''}，按纪律只观察、不新开仓`
        : '趋势门：暂无数据（等 Muse 喂入今日信号）'
    : null;

  const emptyReason = totalCandidates === 0
    ? (signals?.empty_reason?.trim()
      || '方法候选由 Muse 每日喂入，DSA 本地不会自己生成这些方法的候选。等喂入后点「刷新方法库」就能看到，也可以先运行下面的手动选股（本地近似筛选）或去模拟盘看方法表现。')
    : '';

  return (
    <section className="rounded-2xl border border-cyan/35 bg-card/95 p-4 shadow-soft-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-cyan/10 text-cyan">
            <BookOpenCheck className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-base font-bold tracking-normal text-foreground">方法库</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-secondary-text">
              我们自己的选股方法都在这里，候选由 Muse 每日喂入（门关时为空是纪律，不是坏了）。
              状态从「回测中」到「模拟验证中」，最后「已验证」；只有「已验证」的方法，
              今天选出来的股才值得认真看，其余先在模拟盘里观察。
            </p>
            {methods !== null && methods.length > 0 ? (
              <p className="mt-1 text-xs text-secondary-text">
                共 {methods.length} 个方法 · 最近候选共 {totalCandidates} 只
                {signals?.date ? ` · 信号日期 ${signals.date}` : ''}
              </p>
            ) : null}
            {gateLine ? (
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-secondary-text">
                <span
                  className={`inline-block h-2.5 w-2.5 rounded-full ${gateOpen === true ? 'bg-success' : gateOpen === false ? 'bg-danger' : 'bg-warning'}`}
                  aria-hidden="true"
                />
                {gateLine}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <Button
            size="sm"
            variant="secondary"
            isLoading={loading || refreshing}
            loadingText={refreshing ? '刷新中…' : '加载中'}
            disabled={loading || refreshing}
            onClick={() => void load()}
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            刷新方法库
          </Button>
          <p className="text-xs text-muted-text" role="status" aria-live="polite">
            {refreshing
              ? '正在刷新…'
              : refreshFailed
                ? `刷新失败，仍显示上次数据${lastRefreshedAt ? `（${formatClock(lastRefreshedAt)}）` : ''}，稍后再点一次`
                : lastRefreshedAt
                  ? `已刷新 ${formatClock(lastRefreshedAt)}`
                  : ''}
          </p>
        </div>
      </div>

      {loading && methods === null ? (
        <p className="mt-4 text-sm text-secondary-text">正在加载方法库…</p>
      ) : failed ? (
        <div className="mt-4 rounded-xl border border-dashed border-border bg-surface/70 px-4 py-4 text-sm leading-6 text-secondary-text">
          <p>方法库暂时读不到（接口可能还没上线，或者服务没起来）。这不影响下面运行手动选股；等接口好了点上面「刷新方法库」就能看到。</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => void load()}>再刷新一次</Button>
            <Button size="sm" variant="secondary" onClick={scrollToManualScreening}>
              <Play className="h-4 w-4" />运行手动选股
            </Button>
          </div>
        </div>
      ) : (methods ?? []).length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-border bg-surface/70 px-4 py-4 text-sm leading-6 text-secondary-text">
          方法库里暂时还没有方法。等第一个选股方法开始回测，它会自动出现在这里，不用你手动添加。
        </div>
      ) : (
        <>
          {emptyReason ? (
            <div className="mt-4 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm leading-6 text-secondary-text">
              <p className="font-medium text-foreground">为什么现在没有候选？</p>
              <p className="mt-0.5">{emptyReason}</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={scrollToManualScreening}>
                  <Play className="h-4 w-4" />运行手动选股
                </Button>
                <a
                  href="/sim"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-border/70 bg-card/80 px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:border-cyan/50 hover:text-cyan"
                >
                  <Wallet className="h-4 w-4" />去模拟盘看方法表现
                </a>
                <Button size="sm" variant="secondary" disabled={refreshing} onClick={() => void load()}>
                  <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                  {refreshing ? '刷新中…' : '刷新看看'}
                </Button>
              </div>
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-1.5">
            {['全部', ...STATUS_ORDER].map((status) => {
              const count = status === '全部' ? (methods ?? []).length : counts.get(status) ?? 0;
              const isZero = count === 0;
              return (
                <button
                  key={status}
                  type="button"
                  disabled={isZero}
                  aria-label={isZero ? `${status}（0），暂时没有「${status}」的方法` : undefined}
                  onClick={() => setFilter(status)}
                  aria-pressed={filter === status}
                  className={`min-h-9 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                    isZero
                      ? 'cursor-not-allowed border-border/50 bg-transparent text-muted-text opacity-50'
                      : filter === status
                        ? 'border-primary/50 bg-primary/15 font-medium text-primary'
                        : 'border-border/70 bg-transparent text-secondary-text hover:border-primary/40'
                  }`}
                >
                  {status}（{count}）
                </button>
              );
            })}
          </div>

          {visible.length === 0 ? (
            <p className="mt-4 text-sm text-secondary-text">这个状态下暂时没有方法，换个状态看看。</p>
          ) : (
            <div className="mt-4 grid items-stretch gap-3 md:grid-cols-2 xl:grid-cols-3">
              {visible.map((method) => {
                const candidates = method.candidates ?? [];
                const candidateTitle = candidates.length > 0
                  ? `最近候选（${candidates.length} 只${method.candidates_date ? ` · ${method.candidates_date}` : ''}）`
                  : '最近候选';
                return (
                  <article
                    key={`${method.name}-${method.status}`}
                    className="flex h-full flex-col rounded-xl border border-border/80 bg-surface/60 px-3.5 py-3.5 sm:px-4 sm:py-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-semibold text-foreground">{method.name}{method.code && method.code !== method.name ? <span className="ml-1.5 text-xs font-normal text-muted-text">{method.code}</span> : null}</h3>
                      <Badge variant={statusVariant(method.status)} size="md" className="shrink-0 whitespace-nowrap">{method.status}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-text">
                      {STATUS_HINTS[method.status] ?? '状态说明待补充。'}
                    </p>
                    {method.description ? (
                      <p className="mt-2 text-pretty text-sm leading-6 text-secondary-text">{method.description}</p>
                    ) : (
                      <p className="mt-2 text-sm text-muted-text">这个方法还没写说明。</p>
                    )}
                    <div className="mt-3 border-t border-border/50 pt-3">
                      <p className="text-xs font-medium text-foreground">{candidateTitle}</p>
                      {candidates.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {candidates.map((candidate, index) => (
                            <span
                              key={`${candidateLabel(candidate)}-${index}`}
                              className="rounded-full border border-border/70 bg-card/80 px-2 py-0.5 text-xs text-secondary-text"
                            >
                              {candidateLabel(candidate)}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-1 text-xs leading-5 text-muted-text">
                          {method.empty_reason?.trim() || '暂无候选：等 Muse 喂入今日信号，门关时为空是正常纪律。'}
                        </p>
                      )}
                    </div>
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5 [margin-top:auto]">
                      <span className="text-xs text-muted-text">{formatUpdatedAt(method.updated_at)}</span>
                      <a
                        href="/sim"
                        className="inline-flex min-h-9 items-center gap-1 rounded-lg px-1.5 text-xs font-medium text-cyan transition-colors hover:text-foreground"
                        aria-label={`去模拟盘看 ${method.name} 的模拟表现`}
                      >
                        <Wallet className="h-3.5 w-3.5" />看模拟表现
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
      <details className="mt-4 border-t border-border/50 pt-3">
        <summary className="flex min-h-10 cursor-pointer items-center text-sm font-medium text-secondary-text hover:text-foreground">添加一个新方法（平时不用）</summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <input value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} placeholder="代号，如 M26" aria-label="方法代号" className="input-surface h-10 rounded-xl border bg-transparent px-3 text-sm text-foreground" />
          <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="名称，如 低估值选股" aria-label="方法名称" className="input-surface h-10 rounded-xl border bg-transparent px-3 text-sm text-foreground" />
          <input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="一句话说明（可选）" aria-label="方法说明" className="input-surface h-10 rounded-xl border bg-transparent px-3 text-sm text-foreground" />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button size="sm" variant="secondary" disabled={adding} onClick={() => void addMethod()}>{adding ? '添加中…' : '添加方法'}</Button>
          {addMessage ? <span className="text-xs text-secondary-text" role="status">{addMessage}</span> : null}
        </div>
      </details>
    </section>
  );
};
