import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import {
  fork3Api,
  type Fork3ApiKey,
  type Fork3ApiKeyCreated,
  type Fork3ApiKeyScope,
  type Fork3DefaultHome,
  type Fork3HoldingPlan,
  type Fork3TotpSetup,
  type Fork3TotpStatus,
  type Fork3TrustedDevice,
} from '../../api/fork3';
import {
  AppPage, Badge, Button, ConfirmDialog, InlineAlert, Input, Loading, PageHeader, Select,
} from '../../components/common';
import { EmptyLine, SectionCard } from './shared';
import { errorMessage, fmtDateTimeZh } from './format';
import { StockSearchField } from '../../components/fork31/StockSearchField';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const CopyButton: React.FC<{ text: string; label?: string }> = ({ text, label = '复制' }) => {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => void copyText(text).then((ok) => setState(ok ? 'ok' : 'fail'))}
    >
      {state === 'ok' ? '已复制' : state === 'fail' ? '复制失败，请手动复制' : label}
    </Button>
  );
};

/* ---------------- API 密钥 ---------------- */

const ApiKeysSection: React.FC = () => {
  const [keys, setKeys] = useState<Fork3ApiKey[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<Fork3ApiKeyScope>('read');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<Fork3ApiKeyCreated | null>(null);
  const [revoking, setRevoking] = useState<Fork3ApiKey | null>(null);

  const load = useCallback(async () => {
    try {
      const { keys: list } = await fork3Api.listApiKeys();
      setKeys(list);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const create = async () => {
    if (!name.trim() || creating) return;
    setCreating(true);
    setError(null);
    try {
      const result = await fork3Api.createApiKey(name.trim(), scope);
      setCreated(result);
      setName('');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const revoke = async () => {
    if (!revoking) return;
    const target = revoking;
    setRevoking(null);
    try {
      await fork3Api.revokeApiKey(target.id);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <SectionCard title="API 密钥" subtitle="给 Muse 等外部程序调用接口用。「只读」只能看数据，「可写」还能写数据、触发分析。密钥明文只在生成时显示一次。">
      {error ? <InlineAlert variant="danger" title="操作失败" message={error} className="mb-3" /> : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Input label="备注名称" placeholder="例如：Muse 每日喂数据" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <Select
          label="权限"
          value={scope}
          onChange={(v) => setScope(v as Fork3ApiKeyScope)}
          options={[
            { value: 'read', label: '只读（只能看）' },
            { value: 'write', label: '可写（能写数据）' },
          ]}
          className="sm:w-44"
        />
        <Button onClick={() => void create()} disabled={!name.trim() || creating}>
          {creating ? '生成中…' : '生成密钥'}
        </Button>
      </div>

      {created ? (
        <div className="mt-4 rounded-xl border border-warning/40 bg-warning/10 p-4">
          <p className="text-sm font-medium text-foreground">新密钥「{created.name}」（{created.scope === 'write' ? '可写' : '只读'}）已生成，请立即保存——关闭后无法再查看明文。</p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 break-all rounded-lg bg-card px-3 py-2 text-sm text-foreground">{created.api_key}</code>
            <CopyButton text={created.api_key} label="复制密钥" />
            <Button variant="ghost" size="sm" onClick={() => setCreated(null)}>我已保存，关闭</Button>
          </div>
        </div>
      ) : null}

      {keys === null && !error ? <Loading label="正在加载密钥列表…" /> : null}
      {keys !== null && keys.length === 0 ? <EmptyLine text="还没有 API 密钥" /> : null}
      {keys !== null && keys.length > 0 ? (<>
        <p className="table-scroll-hint mt-4">表格可左右滑动查看 →</p>
        <div className="table-scroll">
          <table className="w-full min-w-[620px] text-left text-sm">
            <thead>
              <tr className="border-b border-border/60 text-xs text-secondary-text">
                <th className="py-2 pr-3 font-medium">名称</th>
                <th className="py-2 pr-3 font-medium">前缀</th>
                <th className="py-2 pr-3 font-medium">权限</th>
                <th className="py-2 pr-3 font-medium">创建时间</th>
                <th className="py-2 pr-3 font-medium">最近使用</th>
                <th className="py-2 font-medium">状态 / 操作</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={String(k.id)} className="border-b border-border/40">
                  <td className="py-2 pr-3 font-medium text-foreground">{k.name}</td>
                  <td className="py-2 pr-3"><code className="text-xs">{k.prefix}…</code></td>
                  <td className="py-2 pr-3"><Badge variant={k.scope === 'write' ? 'warning' : 'info'}>{k.scope === 'write' ? '可写' : '只读'}</Badge></td>
                  <td className="py-2 pr-3 text-secondary-text">{k.created_at ?? '—'}</td>
                  <td className="py-2 pr-3 text-secondary-text">{k.last_used_at ?? '从未使用'}</td>
                  <td className="py-2">
                    {k.revoked_at ? (
                      <span className="text-secondary-text">已吊销（{k.revoked_at}）</span>
                    ) : (
                      <Button variant="danger-subtle" size="sm" onClick={() => setRevoking(k)}>吊销</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      ) : null}

      <ConfirmDialog
        isOpen={revoking !== null}
        title="吊销 API 密钥"
        message={`确定吊销「${revoking?.name ?? ''}」吗？吊销后使用该密钥的程序将立即无法访问。`}
        confirmText="吊销"
        cancelText="取消"
        isDanger
        onConfirm={() => void revoke()}
        onCancel={() => setRevoking(null)}
      />
    </SectionCard>
  );
};

/* ---------------- Authenticator (TOTP) ---------------- */

const TotpSection: React.FC = () => {
  const [status, setStatus] = useState<Fork3TotpStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [setup, setSetup] = useState<Fork3TotpSetup | null>(null);
  const [enableCode, setEnableCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await fork3Api.getTotpStatus());
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const startSetup = () => run(async () => {
    setSetup(await fork3Api.setupTotp());
    setBackupCodes(null);
  });

  const enable = () => run(async () => {
    const result = await fork3Api.enableTotp(enableCode.trim());
    setBackupCodes(result.backup_codes);
    setSetup(null);
    setEnableCode('');
    setNotice('Authenticator 二次验证已启用。下次登录需要输入 6 位验证码。');
    await load();
  });

  const disable = () => {
    setConfirmDisable(false);
    void run(async () => {
      await fork3Api.disableTotp(disablePassword, disableCode.trim());
      setDisablePassword('');
      setDisableCode('');
      setBackupCodes(null);
      setNotice('Authenticator 二次验证已关闭。');
      await load();
    });
  };

  return (
    <SectionCard title="Authenticator 二次验证" subtitle="登录时除密码外再输手机 Authenticator 的 6 位验证码，公网访问更安全。">
      {error ? <InlineAlert variant="danger" title="操作失败" message={error} className="mb-3" /> : null}
      {notice ? <InlineAlert variant="success" message={notice} className="mb-3" /> : null}

      {status === null && !error ? <Loading label="正在加载验证状态…" /> : null}

      {status ? (
        <div className="flex flex-col gap-4">
          <p className="flex flex-wrap items-center gap-2 text-sm text-foreground">
            当前状态：
            {status.enabled ? <Badge variant="success">已启用</Badge> : <Badge variant="default">未启用</Badge>}
            {status.pending && !status.enabled ? <Badge variant="warning">绑定进行中（待输入验证码确认）</Badge> : null}
          </p>

          {!status.enabled && !setup ? (
            <div>
              <Button onClick={startSetup} disabled={busy}>开始绑定 Authenticator</Button>
            </div>
          ) : null}

          {!status.enabled && setup ? (
            <div className="rounded-xl border border-border/60 bg-card/50 p-4">
              <p className="text-sm text-foreground">1. 在 Authenticator 应用里添加账户：扫描二维码链接，或手动输入密钥。</p>
              <div className="mt-3 flex flex-col gap-2 text-sm">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <span className="w-24 shrink-0 text-secondary-text">手动密钥</span>
                  <code className="min-w-0 flex-1 break-all rounded-lg bg-card px-3 py-2 text-foreground">{setup.secret}</code>
                  <CopyButton text={setup.secret} label="复制密钥" />
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <span className="w-24 shrink-0 text-secondary-text">二维码链接</span>
                  <code className="min-w-0 flex-1 break-all rounded-lg bg-card px-3 py-2 text-xs text-foreground">{setup.otpauth_url}</code>
                  <CopyButton text={setup.otpauth_url} label="复制链接" />
                </div>
              </div>
              <p className="mt-4 text-sm text-foreground">2. 输入应用里显示的 6 位验证码确认启用。</p>
              <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="sm:w-48">
                  <Input
                    label="6 位验证码"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="123456"
                    value={enableCode}
                    onChange={(e) => setEnableCode(e.target.value.replace(/\D/g, ''))}
                  />
                </div>
                <Button onClick={enable} disabled={busy || enableCode.trim().length !== 6}>确认启用</Button>
                <Button variant="ghost" onClick={() => setSetup(null)} disabled={busy}>取消</Button>
              </div>
            </div>
          ) : null}

          {backupCodes ? (
            <div className="rounded-xl border border-warning/40 bg-warning/10 p-4">
              <p className="text-sm font-medium text-foreground">备用码（手机丢失时登录用，每个只能用一次，请妥善保存，只显示这一次）：</p>
              <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-sm text-foreground sm:grid-cols-3">
                {backupCodes.map((code) => <li key={code}>{code}</li>)}
              </ul>
              <div className="mt-3 flex gap-2">
                <CopyButton text={backupCodes.join('\n')} label="复制全部备用码" />
                <Button variant="ghost" size="sm" onClick={() => setBackupCodes(null)}>我已保存，关闭</Button>
              </div>
            </div>
          ) : null}

          {status.enabled ? <TrustedDevices /> : null}

          {status.enabled ? (
            <div className="rounded-xl border border-border/60 bg-card/50 p-4">
              <p className="text-sm font-medium text-foreground">关闭二次验证</p>
              <p className="mt-1 text-xs text-secondary-text">需要同时输入登录密码和当前 6 位验证码（或备用码）。</p>
              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Input label="登录密码" type="password" autoComplete="current-password" value={disablePassword} onChange={(e) => setDisablePassword(e.target.value)} />
                </div>
                <div className="sm:w-48">
                  <Input label="验证码" inputMode="numeric" autoComplete="one-time-code" value={disableCode} onChange={(e) => setDisableCode(e.target.value.trim())} />
                </div>
                <Button
                  variant="danger-subtle"
                  disabled={busy || !disablePassword || !disableCode.trim()}
                  onClick={() => setConfirmDisable(true)}
                >
                  关闭二次验证
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        isOpen={confirmDisable}
        title="关闭二次验证"
        message="关闭后登录只需密码。确定要关闭吗？"
        confirmText="确定关闭"
        cancelText="取消"
        isDanger
        onConfirm={disable}
        onCancel={() => setConfirmDisable(false)}
      />
    </SectionCard>
  );
};


const TrustedDevices: React.FC = () => {
  const [devices, setDevices] = useState<Fork3TrustedDevice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<Fork3TrustedDevice | null>(null);
  const load = useCallback(async () => {
    try {
      const { devices: list } = await fork3Api.listTrustedDevices();
      setDevices(list);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    fork3Api.listTrustedDevices()
      .then(({ devices: list }) => { if (!cancelled) { setDevices(list); setError(null); } })
      .catch((err: unknown) => { if (!cancelled) setError(errorMessage(err)); });
    return () => { cancelled = true; };
  }, []);
  const revoke = async () => {
    if (!revoking) return;
    const target = revoking;
    setRevoking(null);
    try {
      await fork3Api.revokeTrustedDevice(target.id);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <div className="rounded-xl border border-border/60 bg-card/50 p-4">
      <p className="text-sm font-medium text-foreground">记住的设备（30 天免验证码）</p>
      <p className="mt-1 text-xs leading-5 text-secondary-text">登录时勾选「记住此设备」后会出现在这里。撤销后立即失效，下次登录要重新输验证码。</p>
      {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
      {devices === null && !error ? <p className="mt-2 text-xs text-secondary-text">正在加载…</p> : null}
      {devices && devices.length === 0 ? <p className="mt-2 text-xs text-secondary-text">还没有记住的设备。</p> : null}
      {devices && devices.length > 0 ? (
        <ul className="mt-3 divide-y divide-border/50">
          {devices.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
              <span className="font-medium text-foreground">{d.label || '未知设备'}</span>
              {d.current ? <Badge variant="success">本设备</Badge> : null}
              <span className="text-xs text-secondary-text">记住于 {fmtDateTimeZh(d.created_at)} · 到期 {fmtDateTimeZh(d.expires_at)}</span>
              <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setRevoking(d)}>撤销</Button>
            </li>
          ))}
        </ul>
      ) : null}
      <ConfirmDialog
        isOpen={revoking !== null}
        title="撤销记住的设备"
        message={`确定撤销「${revoking?.label ?? ''}」吗？撤销后这台设备下次登录要重新输验证码。`}
        confirmText="撤销"
        cancelText="取消"
        isDanger
        onConfirm={() => void revoke()}
        onCancel={() => setRevoking(null)}
      />
    </div>
  );
};

/* ---------------- 默认首页 ---------------- */

export const HomeSettingSection: React.FC = () => {
  const [value, setValue] = useState<Fork3DefaultHome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fork3Api.getHomeSetting()
      .then((r) => setValue(r.default_home))
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  const save = async (next: Fork3DefaultHome) => {
    if (busy || next === value) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fork3Api.saveHomeSetting(next);
      setValue(next);
      setNotice(next === 'overview' ? '已设为总览页，打开站点根路径即显示总览。' : '已设为原首页，打开站点根路径即显示原首页。');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard title="默认首页" subtitle="打开站点根路径时先看到哪个页面；两个页面随时都能从左侧导航进入。">
      {error ? <InlineAlert variant="danger" title="操作失败" message={error} className="mb-3" /> : null}
      {notice ? <InlineAlert variant="success" message={notice} className="mb-3" /> : null}
      {value === null && !error ? <Loading label="正在加载设置…" /> : (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="默认首页">
          <Button variant={value === 'overview' ? 'primary' : 'secondary'} disabled={busy} onClick={() => void save('overview')}>
            总览页{value === 'overview' ? '（当前）' : ''}
          </Button>
          <Button variant={value === 'home' ? 'primary' : 'secondary'} disabled={busy} onClick={() => void save('home')}>
            原首页{value === 'home' ? '（当前）' : ''}
          </Button>
        </div>
      )}
    </SectionCard>
  );
};

/* ---------------- 持仓计划 ---------------- */

type TriggerDraft = { label: string; price_low: string; price_high: string };
type PlanDraft = { code: string; name: string; core_shares: string; active_shares: string; note: string; triggers: TriggerDraft[] };

function toDraft(plan: Fork3HoldingPlan): PlanDraft {
  return {
    code: plan.code,
    name: plan.name ?? '',
    core_shares: plan.core_shares === null ? '' : String(plan.core_shares),
    active_shares: plan.active_shares === null ? '' : String(plan.active_shares),
    note: plan.note ?? '',
    triggers: plan.triggers.map((t) => ({
      label: t.label,
      price_low: t.price_low === null ? '' : String(t.price_low),
      price_high: t.price_high === null ? '' : String(t.price_high),
    })),
  };
}

function parseNumberOrNull(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

const PlanEditor: React.FC<{ initial: PlanDraft; onSaved: () => void }> = ({ initial, onSaved }) => {
  const [draft, setDraft] = useState<PlanDraft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setTrigger = (idx: number, patch: Partial<TriggerDraft>) => {
    setDraft((d) => ({ ...d, triggers: d.triggers.map((t, i) => (i === idx ? { ...t, ...patch } : t)) }));
  };

  const save = async () => {
    if (!draft.code.trim() || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fork3Api.saveHoldingPlan({
        code: draft.code.trim(),
        core_shares: parseNumberOrNull(draft.core_shares),
        active_shares: parseNumberOrNull(draft.active_shares),
        note: draft.note.trim() || null,
        triggers: draft.triggers
          .filter((t) => t.label.trim())
          .map((t) => ({
            label: t.label.trim(),
            price_low: parseNumberOrNull(t.price_low),
            price_high: parseNumberOrNull(t.price_high),
          })),
      });
      setNotice('计划已保存，总览页与报告会按新触发点计算距离。');
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-border/60 bg-card/50 p-4">
      {error ? <InlineAlert variant="danger" title="保存失败" message={error} className="mb-3" /> : null}
      {notice ? <InlineAlert variant="success" message={notice} className="mb-3" /> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <StockSearchField
          label="股票（代码 / 中文名 / 拼音首字母）"
          value={draft.code}
          name={draft.name || null}
          onChange={(value) => setDraft({ ...draft, code: value, name: '' })}
          onSelect={(code, name) => setDraft({ ...draft, code, name: name ?? '' })}
        />
        <Input label="核心仓股数" inputMode="numeric" value={draft.core_shares} onChange={(e) => setDraft({ ...draft, core_shares: e.target.value })} />
        <Input label="活动仓股数" inputMode="numeric" value={draft.active_shares} onChange={(e) => setDraft({ ...draft, active_shares: e.target.value })} />
      </div>
      <div className="mt-3">
        <Input label="计划备注" placeholder="例如：核心仓不动，活动仓做 T" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
      </div>

      <p className="mt-4 text-sm font-medium text-foreground">触发点</p>
      <div className="mt-2 flex flex-col gap-2">
        {draft.triggers.map((t, idx) => (
          <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_8rem_8rem_auto] sm:items-end">
            <Input label={idx === 0 ? '名称' : undefined} placeholder="例如 反T卖区" value={t.label} onChange={(e) => setTrigger(idx, { label: e.target.value })} />
            <Input label={idx === 0 ? '价格下限' : undefined} inputMode="decimal" value={t.price_low} onChange={(e) => setTrigger(idx, { price_low: e.target.value })} />
            <Input label={idx === 0 ? '价格上限' : undefined} inputMode="decimal" value={t.price_high} onChange={(e) => setTrigger(idx, { price_high: e.target.value })} />
            <Button
              variant="ghost"
              size="sm"
              aria-label={`删除触发点 ${t.label || idx + 1}`}
              onClick={() => setDraft((d) => ({ ...d, triggers: d.triggers.filter((_, i) => i !== idx) }))}
            >
              删除
            </Button>
          </div>
        ))}
        {draft.triggers.length === 0 ? <p className="text-sm text-secondary-text">暂无触发点</p> : null}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setDraft((d) => ({ ...d, triggers: [...d.triggers, { label: '', price_low: '', price_high: '' }] }))}
        >
          添加触发点
        </Button>
        <Button size="sm" disabled={busy || !draft.code.trim()} onClick={() => void save()}>
          {busy ? '保存中…' : '保存计划'}
        </Button>
      </div>
    </div>
  );
};

export const HoldingPlansSection: React.FC = () => {
  const [plans, setPlans] = useState<Fork3HoldingPlan[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fork3Api.getHoldingPlans()
      .then(({ plans: list }) => {
        if (cancelled) return;
        setPlans(list);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => { cancelled = true; };
  }, [reloadKey]);

  return (
    <SectionCard
      title="持仓计划"
      subtitle="核心仓 / 活动仓股数与做 T 触发点，总览页和报告按此计算距触发点距离。"
      actions={<Button variant="secondary" size="sm" onClick={() => setShowNew((v) => !v)}>{showNew ? '收起' : '新增计划'}</Button>}
    >
      {error ? <InlineAlert variant="danger" title="加载失败" message={error} className="mb-3" /> : null}
      {plans === null && !error ? <Loading label="正在加载持仓计划…" /> : null}
      <div className="flex flex-col gap-3">
        {showNew ? (
          <PlanEditor
            initial={{ code: '', name: '', core_shares: '', active_shares: '', note: '', triggers: [{ label: '', price_low: '', price_high: '' }] }}
            onSaved={() => { setShowNew(false); setReloadKey((k) => k + 1); }}
          />
        ) : null}
        {plans !== null && plans.length === 0 && !showNew ? <EmptyLine text="还没有持仓计划，点「新增计划」添加" /> : null}
        {(plans ?? []).map((plan) => (
          <PlanEditor key={`${plan.code}-${reloadKey}`} initial={toDraft(plan)} onSaved={() => setReloadKey((k) => k + 1)} />
        ))}
      </div>
    </SectionCard>
  );
};

/** 安全与 API 的全部内容区块：设置页内嵌与 /security 独立页共用。 */
export const SecuritySections: React.FC = () => (
  <div className="flex flex-col gap-4">
    <ApiKeysSection />
    <TotpSection />
  </div>
);

const SecurityPage: React.FC = () => (
  <AppPage>
    <div className="flex flex-col gap-4">
      <PageHeader
        title="安全与 API"
        description="这里只管 API 密钥和 Authenticator 二次验证。默认首页、持仓计划和 Bark 推送在「设置」页首屏。"
      />
      <SecuritySections />
    </div>
  </AppPage>
);

export default SecurityPage;
