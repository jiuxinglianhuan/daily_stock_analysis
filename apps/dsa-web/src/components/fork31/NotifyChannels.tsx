import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import { fork3Api } from '../../api/fork3';
import { Badge, Button } from '../common';

/**
 * 告警通知渠道选择（fork3.1）：Bark / 邮件 / PushPlus 多选 + 逐个测试。
 * 后端 GET/PUT /api/v1/fork3/notify/channels 返回
 * {channels:{bark:{enabled,configured},email:{...},pushplus:{...}}}，
 * POST /notify/test。解析以该真实形状为准，兼容旧形状兜底。
 */

type NotifyChannelId = 'bark' | 'email' | 'pushplus';

const CHANNELS: Array<{ id: NotifyChannelId; label: string; hint: string }> = [
  { id: 'bark', label: 'Bark（手机推送）', hint: '推到 iPhone，盯盘最及时' },
  { id: 'email', label: '邮件', hint: '发到邮箱，适合留底' },
  { id: 'pushplus', label: 'PushPlus（微信推送）', hint: '推到微信' },
];

const ALIASES: Record<string, NotifyChannelId> = {
  bark: 'bark',
  email: 'email',
  mail: 'email',
  smtp: 'email',
  pushplus: 'pushplus',
  push_plus: 'pushplus',
  wechat: 'pushplus',
};

type ChannelState = Record<NotifyChannelId, { enabled: boolean; configured: boolean | null }>;

const DEFAULT_STATE: ChannelState = {
  bark: { enabled: true, configured: null },
  email: { enabled: false, configured: null },
  pushplus: { enabled: false, configured: null },
};

/** 宽容解析：{channels:[{id,type,name,enabled,configured}]} / {enabled_channels:[...]} / {bark:{enabled,configured},...} */
function parseNotifyChannels(data: unknown): ChannelState | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  const next: ChannelState = JSON.parse(JSON.stringify(DEFAULT_STATE)) as ChannelState;
  let found = false;

  const apply = (rawId: unknown, enabled: unknown, configured: unknown) => {
    if (typeof rawId !== 'string') return;
    const id = ALIASES[rawId.toLowerCase()];
    if (!id) return;
    found = true;
    if (typeof enabled === 'boolean') next[id].enabled = enabled;
    if (typeof configured === 'boolean') next[id].configured = configured;
  };

  if (Array.isArray(obj.channels)) {
    for (const item of obj.channels) {
      if (typeof item === 'string') apply(item, true, null);
      else if (item && typeof item === 'object') {
        const c = item as Record<string, unknown>;
        apply(c.id ?? c.type ?? c.name ?? c.channel, c.enabled ?? c.selected ?? c.on, c.configured);
      }
    }
  } else if (obj.channels && typeof obj.channels === 'object') {
    // 后端真实形状：{channels:{bark:{enabled,configured},...}}
    for (const [rawId, v] of Object.entries(obj.channels as Record<string, unknown>)) {
      if (typeof v === 'boolean') apply(rawId, v, null);
      else if (v && typeof v === 'object') {
        const c = v as Record<string, unknown>;
        apply(rawId, c.enabled ?? c.selected ?? c.on, c.configured);
      }
    }
  }
  const enabledList = obj.enabled_channels ?? obj.enabledChannels ?? obj.selected;
  if (Array.isArray(enabledList)) {
    for (const id of CHANNELS) next[id.id].enabled = false;
    for (const item of enabledList) apply(item, true, null);
  }
  for (const { id } of CHANNELS) {
    const v = obj[id];
    if (typeof v === 'boolean') apply(id, v, null);
    else if (v && typeof v === 'object') {
      const c = v as Record<string, unknown>;
      apply(id, c.enabled ?? c.selected ?? c.on, c.configured);
    }
  }
  return found ? next : null;
}

export const NotifyChannels: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const [state, setState] = useState<ChannelState>(DEFAULT_STATE);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [testing, setTesting] = useState<NotifyChannelId | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const parsed = parseNotifyChannels(await fork3Api.getNotifyChannels());
      if (parsed) setState(parsed);
      else setLoadError('渠道设置读到了，但格式对不上（前后端版本不一致）。下面先显示默认勾选（Bark 开），请更新到最新版后再看。');
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        setLoadError('登录会话过期了，渠道设置读不到。请重新登录后再打开这一页。');
      } else if (status === 404) {
        setLoadError('服务器还是旧版，没有通知渠道接口。下面先显示默认勾选（Bark 开），升级后再来设置。');
      } else {
        setLoadError('渠道设置没读出来（网络暂时不通）。下面先显示默认勾选（Bark 开），点「重新读取」再试。');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (id: NotifyChannelId) => {
    setMessage(null);
    setState((prev) => ({ ...prev, [id]: { ...prev[id], enabled: !prev[id].enabled } }));
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await fork3Api.saveNotifyChannels(CHANNELS.map(({ id }) => ({ id, enabled: state[id].enabled })));
      setMessage('已保存：告警触发时会按上面勾选的渠道发送。');
      setLoadError(null);
    } catch {
      setMessage('保存没成功，勾选先留在这里。请检查网络后，再点一次「保存渠道」。');
    } finally {
      setSaving(false);
    }
  };

  const test = async (id: NotifyChannelId, label: string) => {
    setTesting(id);
    setMessage(null);
    try {
      await fork3Api.testNotifyChannel(id);
      setMessage(`已向「${label}」发了一条测试消息，请看手机/邮箱有没有收到。没收到说明这个渠道还没配置好。`);
    } catch {
      setMessage(`「${label}」测试没发出去：这个渠道可能还没配置好，或网络暂时不通。`);
    } finally {
      setTesting(null);
    }
  };

  return (
    <section className="rounded-2xl border border-border/70 bg-card/80 p-4" aria-label="告警通知渠道">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-foreground">告警发到哪</h2>
          <p className="mt-0.5 text-xs leading-5 text-secondary-text">
            勾选后，价格告警、公告提醒会发到这些地方。可以多选；不勾就不会推送（页面里仍能看到记录）。
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void load()} disabled={loading}>
          {loading ? '读取中…' : '重新读取'}
        </Button>
      </div>

      {loadError ? (
        <p className="mt-2 text-xs leading-5 text-warning" role="alert">
          {loadError}
        </p>
      ) : null}

      <div className={`mt-3 grid gap-3 ${compact ? '' : 'sm:grid-cols-3'}`}>
        {CHANNELS.map(({ id, label, hint }) => (
          <div key={id} className="rounded-xl border border-border/60 bg-card/50 p-3">
            <label className="flex min-h-10 cursor-pointer items-start gap-2 py-1">
              <input
                type="checkbox"
                checked={state[id].enabled}
                onChange={() => toggle(id)}
                className="mt-0.5 h-5 w-5 shrink-0"
                aria-label={`启用${label}`}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground">{label}</span>
                <span className="block text-xs text-secondary-text">{hint}</span>
              </span>
            </label>
            <div className="mt-2 flex items-center gap-2">
              {state[id].configured === true ? <Badge variant="success">已配置</Badge> : null}
              {state[id].configured === false ? <Badge variant="warning">还没配置</Badge> : null}
              <Button
                size="sm"
                variant="secondary"
                disabled={testing !== null}
                onClick={() => void test(id, label)}
              >
                {testing === id ? '发送中…' : '发测试消息'}
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={() => void save()} disabled={saving}>
          {saving ? '保存中…' : '保存渠道'}
        </Button>
        {message ? <p className="text-xs leading-5 text-secondary-text" role="status">{message}</p> : null}
      </div>
    </section>
  );
};

export default NotifyChannels;
