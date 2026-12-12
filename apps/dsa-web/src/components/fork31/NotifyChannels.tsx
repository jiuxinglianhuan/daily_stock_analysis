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

// 初载不预设任何勾选：真实状态读到之前一律未勾选且不可操作，
const DEFAULT_STATE: ChannelState = {
  bark: { enabled: false, configured: null },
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
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [testing, setTesting] = useState<NotifyChannelId | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const parsed = parseNotifyChannels(await fork3Api.getNotifyChannels());
      if (parsed) {
        // 未配置的渠道即使后端存了 enabled=true 也不算生效：强制未勾选，
        // 避免「勾着却推不出去」假装生效。
        for (const { id } of CHANNELS) {
          if (parsed[id].configured !== true) parsed[id].enabled = false;
        }
        setState(parsed);
        setLoaded(true);
      } else {
        setLoaded(false);
        setLoadError('渠道设置读到了，但格式对不上（前后端版本不一致）。下面勾选已禁用、不会生效，请更新到最新版后再看。');
      }
    } catch (err) {
      setLoaded(false);
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        setLoadError('登录会话过期了，渠道设置读不到。请重新登录后再打开这一页。');
      } else if (status === 404) {
        setLoadError('服务器还是旧版，没有通知渠道接口。下面勾选已禁用、不会生效，升级后再来设置。');
      } else {
        setLoadError('渠道设置没读出来（网络暂时不通）。下面勾选已禁用、不会生效，点「重新读取」再试。');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (id: NotifyChannelId) => {
    // 没读到真实状态、或渠道还没配置好时，不许勾选假装生效。
    if (!loaded || state[id].configured !== true) return;
    setMessage(null);
    setState((prev) => ({ ...prev, [id]: { ...prev[id], enabled: !prev[id].enabled } }));
  };

  const save = async () => {
    if (!loaded) return;
    setSaving(true);
    setMessage(null);
    try {
      await fork3Api.saveNotifyChannels(CHANNELS.map(({ id }) => ({ id, enabled: state[id].configured === true && state[id].enabled })));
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
    if (!loaded || state[id].configured !== true) return;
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
            勾选后，价格告警、公告提醒会发到这些地方。可以多选；不勾就不会推送（页面里仍能看到记录）。还没配置好的渠道不能勾选，勾了也不会生效。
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
        {CHANNELS.map(({ id, label, hint }) => {
          const configured = state[id].configured === true;
          const usable = loaded && configured;
          return (
          <div key={id} className="rounded-xl border border-border/60 bg-card/50 p-3">
            <label className={`flex min-h-10 items-start gap-2 py-1 ${usable ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'}`}>
              <input
                type="checkbox"
                checked={usable && state[id].enabled}
                disabled={!usable}
                onChange={() => toggle(id)}
                className="mt-0.5 h-5 w-5 shrink-0"
                aria-label={`启用${label}`}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground">{label}</span>
                <span className="block text-xs text-secondary-text">{hint}</span>
              </span>
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {!loaded ? <Badge variant="default" className="whitespace-nowrap">{loading ? '读取中' : '未读到状态'}</Badge> : null}
              {loaded && configured ? <Badge variant="success" className="whitespace-nowrap">已配置</Badge> : null}
              {loaded && state[id].configured === false ? <Badge variant="warning" className="whitespace-nowrap">还没配置</Badge> : null}
              {loaded && state[id].configured === null ? <Badge variant="warning" className="whitespace-nowrap">配置状态未知</Badge> : null}
              <Button
                size="sm"
                variant="secondary"
                disabled={!usable || testing !== null}
                onClick={() => void test(id, label)}
              >
                {testing === id ? '发送中…' : '发测试消息'}
              </Button>
            </div>
            {loaded && !configured ? (
              <p className="mt-2 text-xs leading-5 text-warning" role="note">
                {state[id].configured === false
                  ? `「${label}」还没配置好，不能勾选，勾了也不会推送。先把这个渠道配置好（「设置」页有配置入口），再回来勾选。`
                  : `还不知道「${label}」配置好没有，先不能勾选。确认配置好（「设置」页有配置入口）后，点「重新读取」。`}
              </p>
            ) : null}
          </div>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={() => void save()} disabled={!loaded || saving}>
          {saving ? '保存中…' : '保存渠道'}
        </Button>
        {message ? <p className="text-xs leading-5 text-secondary-text" role="status">{message}</p> : null}
      </div>
    </section>
  );
};

export default NotifyChannels;
