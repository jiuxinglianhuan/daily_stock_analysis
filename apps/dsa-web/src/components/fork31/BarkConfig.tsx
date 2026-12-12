import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import { fork3Api, type Fork3BarkConfig } from '../../api/fork3';
import { Badge, Button, InlineAlert, Input, Loading } from '../common';
import { SectionCard } from '../../pages/fork3/shared';
import { errorMessage } from '../../pages/fork3/format';

/**
 * Bark 配置入口（fork34，设置→通知渠道内）：服务器地址 + 设备密钥。
 * 密钥保存后不回显（框里永远空白，留空保存 = 沿用已保存的密钥），后端存数据库。
 */
export const BarkConfig: React.FC = () => {
  const [status, setStatus] = useState<Fork3BarkConfig | null>(null);
  const [serverUrl, setServerUrl] = useState('');
  const [deviceKey, setDeviceKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | null>(null);

  const load = useCallback(async () => {
    try {
      const cfg = await fork3Api.getBarkConfig();
      setStatus(cfg);
      setServerUrl(cfg.server_url ?? '');
      setError(null);
    } catch {
      setError('Bark 配置暂时读不到（服务器可能还是旧版）。升级后刷新这一页再填。');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (busy) return;
    setBusy('save');
    setError(null);
    setNotice(null);
    try {
      const cfg = await fork3Api.saveBarkConfig(serverUrl.trim(), deviceKey.trim());
      setStatus(cfg);
      setServerUrl(cfg.server_url ?? '');
      setDeviceKey('');
      setNotice('已保存，立刻生效。下次到价或公告时就会推到手机。');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };


  return (
    <SectionCard
      title="Bark 手机推送"
      subtitle="到价提醒和公告推到 iPhone。服务器地址填到域名为止，设备密钥单独填一栏；密钥保存后不显示，改地址时不用重填密钥。"
      actions={status ? (
        status.configured
          ? <Badge variant="success">已配置</Badge>
          : <Badge variant="warning">未配置</Badge>
      ) : undefined}
    >
      {error ? <InlineAlert variant="danger" title="操作失败" message={error} className="mb-3" /> : null}
      {notice ? <InlineAlert variant="success" message={notice} className="mb-3" /> : null}
      {status === null && !error ? <Loading label="正在读取 Bark 配置…" /> : (
        <div className="flex flex-col gap-3">
          <Input
            label="服务器地址"
            placeholder="https://api.day.app（自建就填你自己的地址）"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
          />
          <Input
            label="设备密钥"
            type="password"
            autoComplete="off"
            placeholder={status?.key_set ? '已保存（不显示）；不改就留空' : '在 Bark App 里点那串字符复制过来'}
            value={deviceKey}
            onChange={(e) => setDeviceKey(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy !== null || !serverUrl.trim()} onClick={() => void save()}>
              {busy === 'save' ? '保存中…' : '保存 Bark 配置'}
            </Button>
          </div>
          {!status?.configured ? (
            <p className="text-xs text-secondary-text">
              还没配置好之前，告警不会推到手机（不会假装已生效）。填好保存后，下次触发点到价就会推送。
            </p>
          ) : null}
        </div>
      )}
    </SectionCard>
  );
};

export default BarkConfig;
