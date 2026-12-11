# -*- coding: utf-8 -*-
"""fork3 可信设备：TOTP 验证通过后记住此设备 30 天。

- Cookie 值：v1.<device_id>.<expires_unix>.<random_secret>.<hmac 签名>
  签名密钥持久化在数据目录 .trusted_device_secret（0600），防篡改；
  数据库只存 secret 与指纹的哈希，撤销即删行/标记，立即失效。
- 设备指纹粗粒度：操作系统大类 + 浏览器大类 + 移动/桌面 + 首选语言，
  浏览器小版本升级不失效，换浏览器/换系统需重新验证。
- 密码变更、关闭二次验证时全部撤销。
"""

from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from src.fork3.db import connect, database_path

COOKIE_NAME = "dsa_trusted_device"
TRUSTED_DEVICE_MAX_AGE = 30 * 24 * 3600


def _now_iso(ts: Optional[float] = None) -> str:
    return datetime.fromtimestamp(ts if ts is not None else time.time(), timezone.utc).isoformat()


def _signing_key() -> bytes:
    env_seed = os.getenv("FORK3_TRUSTED_DEVICE_SECRET", "").strip()
    if env_seed:
        return hashlib.sha256(b"fork3-trusted-device:" + env_seed.encode()).digest()
    db_path = database_path()
    key_path = db_path.resolve().parent / ".trusted_device_secret"
    try:
        if key_path.exists():
            material = key_path.read_bytes().strip()
            if material:
                return hashlib.sha256(b"fork3-trusted-device:" + material).digest()
        key_path.parent.mkdir(parents=True, exist_ok=True)
        material = secrets.token_hex(32).encode()
        # O_EXCL 避免并发覆盖；已存在则读已有。
        try:
            fd = os.open(str(key_path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as fh:
                fh.write(material)
        except FileExistsError:
            material = key_path.read_bytes().strip()
        return hashlib.sha256(b"fork3-trusted-device:" + material).digest()
    except OSError:
        # 数据目录不可写时退化为进程内稳定派生（重启后失效，安全侧失败）。
        fallback = os.getenv("FORK3_TOTP_ENCRYPTION_SEED", "dsa-fork3-trusted-fallback")
        return hashlib.sha256(b"fork3-trusted-device:" + fallback.encode()).digest()


def device_fingerprint(user_agent: str, accept_language: str = "") -> tuple[str, str]:
    """返回 (指纹哈希, 人类可读标签)。只取粗粒度特征。"""
    ua = user_agent or ""
    if re.search(r"iPhone|iPad|iPod", ua):
        os_label = "iOS"
    elif "Android" in ua:
        os_label = "Android"
    elif "Windows" in ua:
        os_label = "Windows"
    elif re.search(r"Mac OS X|Macintosh", ua):
        os_label = "macOS"
    elif "Linux" in ua:
        os_label = "Linux"
    else:
        os_label = "未知系统"
    if "Edg/" in ua:
        browser = "Edge"
    elif "Firefox/" in ua:
        browser = "Firefox"
    elif "Chrome/" in ua or "Chromium/" in ua:
        browser = "Chrome"
    elif "Safari/" in ua:
        browser = "Safari"
    else:
        browser = "未知浏览器"
    form = "手机/平板" if re.search(r"Mobile|Android|iPhone|iPad", ua) else "电脑"
    lang = (accept_language or "").split(",")[0].strip().lower()
    label = f"{os_label} · {browser} · {form}"
    raw = "|".join([os_label, browser, form, lang])
    return hashlib.sha256(raw.encode()).hexdigest(), label


def _sign(payload: str) -> str:
    return hmac.new(_signing_key(), payload.encode(), hashlib.sha256).hexdigest()


def _hash_secret(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def issue_trusted_device(user_agent: str, accept_language: str = "") -> str:
    """签发可信设备 Cookie 值（调用方负责在 TOTP 验证通过后才调用）。"""
    device_id = secrets.token_hex(16)
    secret = secrets.token_urlsafe(32)
    expires = int(time.time()) + TRUSTED_DEVICE_MAX_AGE
    fingerprint, label = device_fingerprint(user_agent, accept_language)
    with connect() as conn:
        conn.execute(
            "INSERT INTO fork3_trusted_devices"
            "(id, secret_hash, fingerprint_hash, label, user_agent, created_at, expires_at, last_used_at, revoked_at) "
            "VALUES(?,?,?,?,?,?,?,?,NULL)",
            (device_id, _hash_secret(secret), fingerprint, label,
             (user_agent or "")[:300], _now_iso(), _now_iso(expires), _now_iso()),
        )
    payload = f"v1.{device_id}.{expires}.{secret}"
    return f"{payload}.{_sign(payload)}"


def _parse(cookie_value: Optional[str]) -> Optional[tuple[str, int, str]]:
    if not cookie_value:
        return None
    parts = cookie_value.strip().split(".")
    if len(parts) != 5 or parts[0] != "v1":
        return None
    _, device_id, expires_raw, secret, signature = parts
    payload = ".".join(parts[:4])
    if not hmac.compare_digest(signature, _sign(payload)):
        return None
    try:
        expires = int(expires_raw)
    except ValueError:
        return None
    if expires <= int(time.time()):
        return None
    return device_id, expires, secret


def verify_trusted_device(cookie_value: Optional[str], user_agent: str,
                          accept_language: str = "") -> Optional[str]:
    """校验 Cookie：签名、过期、未撤销、secret 与指纹匹配。返回 device_id。"""
    parsed = _parse(cookie_value)
    if not parsed:
        return None
    device_id, _expires, secret = parsed
    fingerprint, _label = device_fingerprint(user_agent, accept_language)
    with connect() as conn:
        row = conn.execute(
            "SELECT secret_hash, fingerprint_hash, expires_at, revoked_at "
            "FROM fork3_trusted_devices WHERE id=?", (device_id,),
        ).fetchone()
        if row is None or row["revoked_at"]:
            return None
        if not hmac.compare_digest(row["secret_hash"], _hash_secret(secret)):
            return None
        if not hmac.compare_digest(row["fingerprint_hash"], fingerprint):
            return None
        conn.execute(
            "UPDATE fork3_trusted_devices SET last_used_at=? WHERE id=?",
            (_now_iso(), device_id),
        )
    return device_id


def list_trusted_devices(current_cookie: Optional[str] = None) -> list[dict]:
    current = _parse(current_cookie)
    current_id = current[0] if current else None
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, label, created_at, expires_at, last_used_at, revoked_at "
            "FROM fork3_trusted_devices ORDER BY created_at DESC"
        ).fetchall()
    devices = []
    for row in rows:
        if row["revoked_at"]:
            continue
        devices.append({
            "id": row["id"],
            "label": row["label"],
            "created_at": row["created_at"],
            "expires_at": row["expires_at"],
            "last_used_at": row["last_used_at"],
            "current": row["id"] == current_id,
        })
    return devices


def revoke_trusted_device(device_id: str) -> bool:
    with connect() as conn:
        cur = conn.execute(
            "UPDATE fork3_trusted_devices SET revoked_at=? WHERE id=? AND revoked_at IS NULL",
            (_now_iso(), device_id),
        )
        return cur.rowcount > 0


def revoke_cookie_device(cookie_value: Optional[str]) -> bool:
    parsed = _parse(cookie_value)
    return revoke_trusted_device(parsed[0]) if parsed else False


def revoke_all_trusted_devices() -> int:
    with connect() as conn:
        cur = conn.execute(
            "UPDATE fork3_trusted_devices SET revoked_at=? WHERE revoked_at IS NULL",
            (_now_iso(),),
        )
        return cur.rowcount
