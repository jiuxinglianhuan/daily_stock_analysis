# -*- coding: utf-8 -*-
"""fork3 通知渠道设置：Bark / 邮件 / PushPlus 开关持久化 + 测试发送。

开关存 fork3_settings（key=notify_channels，JSON）；各渠道的账号/密钥
仍走 .env（BARK_URL/BARK_KEY、EMAIL_SENDER/EMAIL_PASSWORD、
PUSHPLUS_TOKEN），这里只管开/关与是否已配置的展示，不存密钥。
告警规则渠道存 notification_policy.channels（上游 alerts 接口
channels 字段，见 api/v1/schemas/alerts.py），不改表结构；
发送测试复用现有 bark_sender 与上游 EmailSender/PushplusSender。
"""

from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone

from src.fork3.db import connect

logger = logging.getLogger(__name__)

CHANNELS = ("bark", "email", "pushplus")
_CHANNEL_LABELS = {"bark": "Bark", "email": "邮件", "pushplus": "PushPlus"}
_DEFAULTS = {"bark": True, "email": False, "pushplus": False}
_SETTINGS_KEY = "notify_channels"


def _configured(channel: str) -> bool:
    if channel == "bark":
        from src.fork3.bark_sender import bark_configured
        return bark_configured()
    if channel == "email":
        return bool(os.getenv("EMAIL_SENDER") and os.getenv("EMAIL_PASSWORD"))
    if channel == "pushplus":
        return bool(os.getenv("PUSHPLUS_TOKEN"))
    return False


def get_notify_channels() -> dict:
    stored: dict = {}
    with connect() as conn:
        row = conn.execute(
            "SELECT value FROM fork3_settings WHERE key=?", (_SETTINGS_KEY,)).fetchone()
    if row:
        try:
            parsed = json.loads(row["value"] or "{}")
            if isinstance(parsed, dict):
                stored = parsed
        except json.JSONDecodeError:
            stored = {}
    result = {}
    for channel in CHANNELS:
        entry = stored.get(channel)
        enabled = entry.get("enabled") if isinstance(entry, dict) else None
        result[channel] = {
            "enabled": bool(enabled) if enabled is not None else _DEFAULTS[channel],
            "configured": _configured(channel),
        }
    return result


def set_notify_channels(updates: dict) -> dict:
    """部分更新开关并持久化；非法渠道/值抛 ValueError（中文）。"""
    if not isinstance(updates, dict) or not updates:
        raise ValueError("通知渠道设置不能为空")
    current = get_notify_channels()
    for channel, entry in updates.items():
        if channel not in CHANNELS:
            raise ValueError(f"未知通知渠道：{channel}（只能是 bark/email/pushplus）")
        enabled = entry.get("enabled") if isinstance(entry, dict) else entry
        if not isinstance(enabled, bool):
            raise ValueError(f"{_CHANNEL_LABELS[channel]} enabled 应为 true/false")
        current[channel]["enabled"] = enabled
    payload = {c: {"enabled": current[c]["enabled"]} for c in CHANNELS}
    with connect() as conn:
        conn.execute(
            "INSERT INTO fork3_settings(key, value, updated_at) VALUES(?,?,?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
            (_SETTINGS_KEY, json.dumps(payload, ensure_ascii=False),
             datetime.now(timezone.utc).isoformat()))
    return get_notify_channels()


def _send_one_channel(channel: str, title: str, body: str) -> bool:
    """单渠道实际发送（复用现有发送工具）；异常向上抛，由调用方隔离。"""
    if channel == "bark":
        from src.fork3.bark_sender import send_bark
        return send_bark(title, body)
    if channel == "email":
        from src.config import get_config
        from src.notification_sender.email_sender import EmailSender
        return EmailSender(get_config()).send_to_email(body, subject=title)
    from src.config import get_config
    from src.notification_sender.pushplus_sender import PushplusSender
    return PushplusSender(get_config()).send_to_pushplus(body, title=title)


def dispatch_alert_channels(channels, title: str, body: str, *,
                            sender=None, settings=None):
    """按告警规则 channels 分发通知。

    返回 None 表示规则未指定渠道，调用方保持原有默认发送行为；
    否则返回逐渠道结果列表（dict: channel/success/skipped/error_code/
    diagnostics，diagnostics 为中文原因）。未启用/未配置/未知渠道跳过，
    单渠道失败（返回 False 或抛异常）不阻断其他渠道。
    sender/settings 仅供测试注入，默认走真实发送工具与渠道开关。
    """
    if channels is None:
        return None
    if isinstance(channels, str):
        channels = [channels]
    if not isinstance(channels, (list, tuple)):
        logger.warning("[fork3] alert channels is not a list, skipping dispatch: %r", channels)
        return [{"channel": "__dispatch__", "success": False, "skipped": True,
                 "error_code": "invalid_channels",
                 "diagnostics": "告警规则通知渠道格式不正确，已跳过发送"}]
    if not channels:
        return None
    if settings is None:
        try:
            settings = get_notify_channels()
        except Exception as exc:  # noqa: BLE001 - 开关读取失败按默认开关+配置状态继续
            logger.warning("[fork3] failed to read notify channel settings: %s", exc)
            settings = {c: {"enabled": _DEFAULTS[c], "configured": _configured(c)}
                        for c in CHANNELS}
    send = sender or _send_one_channel
    results = []
    seen = set()
    for item in channels:
        channel = str(item or "").strip().lower()
        if channel in seen:
            continue
        seen.add(channel)
        if channel not in CHANNELS:
            logger.warning("[fork3] unknown alert notify channel skipped: %s", channel or "(empty)")
            results.append({"channel": channel or "__unknown__", "success": False,
                            "skipped": True, "error_code": "unknown_channel",
                            "diagnostics": f"未知通知渠道：{item}，已跳过发送"})
            continue
        label = _CHANNEL_LABELS[channel]
        entry = settings.get(channel) or {}
        if not entry.get("enabled"):
            logger.info("[fork3] alert notify channel %s disabled, skipping", channel)
            results.append({"channel": channel, "success": False, "skipped": True,
                            "error_code": "channel_disabled",
                            "diagnostics": f"{label} 渠道未启用，已跳过发送"})
            continue
        if not entry.get("configured"):
            logger.info("[fork3] alert notify channel %s not configured, skipping", channel)
            results.append({"channel": channel, "success": False, "skipped": True,
                            "error_code": "channel_not_configured",
                            "diagnostics": f"{label} 渠道尚未配置，已跳过发送"})
            continue
        try:
            ok = bool(send(channel, title, body))
        except Exception as exc:  # noqa: BLE001 - 单渠道失败不阻断其他渠道
            logger.warning("[fork3] alert notify channel %s failed: %s", channel, exc)
            results.append({"channel": channel, "success": False, "skipped": False,
                            "error_code": "send_failed",
                            "diagnostics": f"{label} 发送失败：{exc}"})
            continue
        if not ok:
            logger.warning("[fork3] alert notify channel %s not confirmed delivered", channel)
            results.append({"channel": channel, "success": False, "skipped": False,
                            "error_code": "send_failed",
                            "diagnostics": f"{label} 发送失败：服务未确认送达"})
            continue
        results.append({"channel": channel, "success": True, "skipped": False,
                        "error_code": None, "diagnostics": f"{label} 已发送"})
    return results


def test_notify_channel(channel: str) -> dict:
    """发一条测试通知；未配置/失败返回中文错误，不抛异常。"""
    channel = str(channel or "").strip().lower()
    if channel not in CHANNELS:
        return {"ok": False, "channel": channel,
                "error": f"未知通知渠道：{channel or '（空）'}（只能是 bark/email/pushplus）"}
    label = _CHANNEL_LABELS[channel]
    if not _configured(channel):
        hints = {
            "bark": "请在 .env 配置 BARK_URL 与 BARK_KEY",
            "email": "请在 .env 配置 EMAIL_SENDER 与 EMAIL_PASSWORD（授权码）",
            "pushplus": "请在 .env 配置 PUSHPLUS_TOKEN",
        }
        return {"ok": False, "channel": channel,
                "error": f"{label} 尚未配置：{hints[channel]}，配置后重启再测试"}
    title = "DSA 通知测试"
    body = f"这是一条 {label} 测试通知，收到说明渠道通畅。"
    try:
        ok = _send_one_channel(channel, title, body)
    except Exception as exc:  # noqa: BLE001 - 测试失败要人话返回，不崩溃
        logger.warning("[fork3] notify test failed channel=%s: %s", channel, exc)
        return {"ok": False, "channel": channel,
                "error": f"{label} 测试发送失败：{exc}"}
    if not ok:
        return {"ok": False, "channel": channel,
                "error": f"{label} 测试发送失败：服务未确认送达，请检查配置与网络"}
    return {"ok": True, "channel": channel, "message": f"{label} 测试通知已发送"}


def validate_channels(channels) -> list:
    """校验告警规则渠道列表，返回去重小写列表；非法抛 ValueError（中文）。"""
    if channels is None:
        return []
    if not isinstance(channels, (list, tuple)):
        raise ValueError("通知渠道 channels 应为列表，如 [\"bark\"]")
    out = []
    for item in channels:
        channel = str(item or "").strip().lower()
        if channel not in CHANNELS:
            raise ValueError(f"未知通知渠道：{item}（只能是 bark/email/pushplus）")
        if channel not in out:
            out.append(channel)
    return out
