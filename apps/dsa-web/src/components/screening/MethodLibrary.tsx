import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpenCheck, RefreshCw } from 'lucide-react';
import apiClient from '../../api/index';
import { fork3Api } from '../../api/fork3';
import { Badge, Button } from '../common';

/**
 * 方法库（fork3.1）：GET /api/v1/fork3/methods
 * 返回 { methods: [{ name, status, description, updated_at, candidates[] }] }
 * status 为 回测中 / 模拟验证中 / 已验证 / 已停用。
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

function formatUpdatedAt(value?: string | null): string {
  if (!value) return '更新时间未记录';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return `更新于 ${value}`;
  return `更新于 ${parsed.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })}`;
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

export const MethodLibrary: React.FC = () => {
  const [methods, setMethods] = useState<ScreeningMethod[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<string>('全部');
  const [draft, setDraft] = useState({ code: '', name: '', description: '' });
  const [adding, setAdding] = useState(false);
  const [addMessage, setAddMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const { data } = await apiClient.get('/api/v1/fork3/methods');
      setMethods(normalizeMethods(data));
    } catch {
      setMethods(null);
      setFailed(true);
    } finally {
      setLoading(false);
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

  const visible = useMemo(() => {
    const list = methods ?? [];
    const filtered = filter === '全部' ? list : list.filter((m) => m.status === filter);
    return [...filtered].sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.status as (typeof STATUS_ORDER)[number])
        - STATUS_ORDER.indexOf(b.status as (typeof STATUS_ORDER)[number]),
    );
  }, [methods, filter]);

  return (
    <section className="rounded-2xl border border-cyan/35 bg-card/95 p-4 shadow-soft-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-cyan/10 text-cyan">
            <BookOpenCheck className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-lg font-bold tracking-normal text-foreground">方法库</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-secondary-text">
              我们自己的选股方法都在这里。回测和模拟盘验证过的方法会自动汇总到这里，
              状态会从「回测中」变成「模拟验证中」，最后变成「已验证」。
              只有「已验证」的方法，今天选出来的股才值得认真看。
            </p>
          </div>
        </div>
        <Button size="sm" variant="secondary" isLoading={loading} loadingText="加载中" onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" />
          刷新方法库
        </Button>
      </div>

      {loading && methods === null ? (
        <p className="mt-4 text-sm text-secondary-text">正在加载方法库…</p>
      ) : failed ? (
        <div className="mt-4 rounded-xl border border-dashed border-border bg-surface/70 px-4 py-4 text-sm leading-6 text-secondary-text">
          方法库暂时读不到（接口可能还没上线，或者服务没起来）。
          这不影响下面看热点题材和运行选股；等接口好了点上面「刷新方法库」就能看到。
        </div>
      ) : (methods ?? []).length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-border bg-surface/70 px-4 py-4 text-sm leading-6 text-secondary-text">
          方法库里暂时还没有方法。等第一个选股方法开始回测，它会自动出现在这里，
          不用你手动添加。
        </div>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {['全部', ...STATUS_ORDER].map((status) => {
              const count = status === '全部' ? (methods ?? []).length : counts.get(status) ?? 0;
              if (status !== '全部' && count === 0) return null;
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setFilter(status)}
                  aria-pressed={filter === status}
                  className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                    filter === status
                      ? 'border-primary/50 bg-primary/15 font-medium text-primary'
                      : 'border-border/70 bg-transparent text-secondary-text hover:border-primary/40'
                  }`}
                >
                  {status}（{count}）
                </button>
              );
            })}
          </div>

          <p className="mt-3 text-xs text-secondary-text">
            按状态排：{STATUS_ORDER.map((st) => `${st} ${counts.get(st) ?? 0} 个`).join(' · ')}
          </p>
          {visible.length === 0 ? (
            <p className="mt-4 text-sm text-secondary-text">这个状态下暂时没有方法，换个状态看看。</p>
          ) : (
            <div className="mt-4 grid items-stretch gap-4 md:grid-cols-2 xl:grid-cols-3">
              {visible.map((method) => (
                <article
                  key={`${method.name}-${method.status}`}
                  className="flex h-full flex-col rounded-xl border border-border/80 bg-surface/60 px-4 py-4"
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
                  <p className="mb-3 mt-2 text-xs text-muted-text">{formatUpdatedAt(method.updated_at)}</p>
                  {method.candidates && method.candidates.length > 0 ? (
                    <div className="mt-auto border-t border-border/50 pt-3 [margin-top:auto]">
                      <p className="text-xs font-medium text-foreground">
                        今日候选（{method.candidates.length} 只）
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {method.candidates.map((candidate, index) => (
                          <span
                            key={`${candidateLabel(candidate)}-${index}`}
                            className="rounded-full border border-border/70 bg-card/80 px-2 py-0.5 text-xs text-secondary-text"
                          >
                            {candidateLabel(candidate)}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="mt-auto border-t border-border/50 pt-2 text-xs text-muted-text [margin-top:auto]">
                      今天这个方法没有选出候选股。
                    </p>
                  )}
                </article>
              ))}
            </div>
          )}
        </>
      )}
      <details className="mt-4 border-t border-border/50 pt-3">
        <summary className="cursor-pointer text-sm font-medium text-secondary-text hover:text-foreground">添加一个新方法（平时不用）</summary>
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
