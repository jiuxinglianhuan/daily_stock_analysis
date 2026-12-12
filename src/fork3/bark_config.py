# -*- coding: utf-8 -*-
"""fork34 Bark 配置：存数据库 fork3_settings（key=bark_config），不再写 .env。

fork33 写 .env 在群晖上因 ACL 只读失败；改存 DB 后网页保存即时生效、
重启不丢。读取优先级：DB > 环境变量（旧 .env 里的 BARK_URL/BARK_KEY
仍作兜底，DB 保存后以 DB 为准）。密钥只写不读：状态接口只回
「是否已配置 / 服务器地址」，永不回显密钥明文。
"""

from __future__ import annotations

import json
import logging
import os
import urllib.parse
from datetime import datetime, timezone

logger = logging.getLogger(__name__)

_SETTINGS_KEY = "bark_config"


def _stored() -> dict:
    try:
        from src.fork3.db import connect

        with connect() as conn:
            row = conn.execute(
                "SELECT value FROM fork3_settings WHERE key=?", (_SETTINGS_KEY,)).fetchone()
        if row:
            parsed = json.loads(row["value"] or "{}")
            if isinstance(parsed, dict):
                return parsed
    except Exception as exc:  # noqa: BLE001 - DB 读失败回退环境变量，不阻断推送
        logger.warning("[fork3] failed to read Bark config from DB: %s", exc)
    return {}


def get_bark_credentials() -> tuple[str, str]:
    """返回 (server_url, device_key)：DB 优先，环境变量兜底。"""
    stored = _stored()
    url = str(stored.get("server_url") or "").strip() or (os.getenv("BARK_URL") or "").strip()
    key = str(stored.get("device_key") or "").strip() or (os.getenv("BARK_KEY") or "").strip()
    return url.rstrip("/"), key


def bark_config_status() -> dict:
    """只回状态与服务器地址，密钥永不回显。"""
    url, key = get_bark_credentials()
    return {
        "configured": bool(url and key),
        "server_url": url,
        "key_set": bool(key),
    }


def _validate_server_url(raw: str) -> str:
    url = str(raw or "").strip().rstrip("/")
    if not url:
        raise ValueError("请填写 Bark 服务器地址，例如 https://api.day.app 或你自建的地址")
    if any(ch.isspace() for ch in url):
        raise ValueError("服务器地址里不能有空格，请检查后重新填写")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("服务器地址要以 http:// 或 https:// 开头，例如 https://api.day.app")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("服务器地址只填域名部分，不要带账号、参数；设备密钥填在下面一栏")
    if parsed.path not in ("", "/"):
        raise ValueError(
            "服务器地址只填到域名为止（例如 https://api.day.app），"
            "后面那串设备密钥请填到「设备密钥」一栏，不要拼在地址里"
        )
    return url


def _validate_key(raw: str) -> str:
    key = str(raw or "").strip()
    if any(ch.isspace() for ch in key) or "/" in key:
        raise ValueError("设备密钥里不能有空格或斜杠，请从 Bark App 里重新复制")
    return key


def save_bark_config(server_url: str, device_key: str = "") -> dict:
    """保存 Bark 配置到数据库。device_key 留空沿用已保存的密钥。"""
    url = _validate_server_url(server_url)
    key = _validate_key(device_key)
    if not key:
        _, key = get_bark_credentials()
    if not key:
        raise ValueError("请填写设备密钥：在 Bark App 里点服务器地址下方那串字符即可复制")
    from src.fork3.db import connect

    payload = json.dumps({"server_url": url, "device_key": key}, ensure_ascii=False)
    with connect() as conn:
        conn.execute(
            "INSERT INTO fork3_settings(key, value, updated_at) VALUES(?,?,?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
            (_SETTINGS_KEY, payload, datetime.now(timezone.utc).isoformat()))
    os.environ["BARK_URL"] = url
    os.environ["BARK_KEY"] = key
    logger.info("[fork3] Bark config saved to DB (server=%s, key updated=%s)",
                url, bool(str(device_key or "").strip()))
    return bark_config_status()
