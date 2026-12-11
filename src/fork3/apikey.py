# -*- coding: utf-8 -*-
"""fork3 API 密钥：生成/校验/scope/限流。明文只在生成时返回一次，库里只存 SHA-256 哈希。"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
import time
from datetime import datetime, timezone
from typing import Optional

from src.fork3.db import connect

KEY_PREFIX = "dsa_"
SCOPES = ("read", "write")

# 简单令牌桶：密钥维度 120 次/分钟；触发类写端点 6 次/小时（中间件按路径判定）
_RATE_LIMIT_PER_MIN = 120
_TRIGGER_LIMIT_PER_HOUR = 6
_buckets: dict[str, list[float]] = {}
_buckets_lock = threading.Lock()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _hash_key(plaintext: str) -> str:
    return hashlib.sha256(plaintext.encode("utf-8")).hexdigest()


def create_api_key(name: str, scope: str) -> dict:
    if scope not in SCOPES:
        raise ValueError(f"invalid scope: {scope}")
    plaintext = KEY_PREFIX + secrets.token_urlsafe(32)
    prefix = plaintext[:12]
    with connect() as conn:
        cur = conn.execute(
            "INSERT INTO fork3_api_keys(name, key_hash, key_prefix, scope, created_at) VALUES(?,?,?,?,?)",
            (name.strip()[:64], _hash_key(plaintext), prefix, scope, _now_iso()),
        )
        key_id = cur.lastrowid
    return {"id": key_id, "name": name.strip()[:64], "prefix": prefix, "scope": scope, "api_key": plaintext}


def list_api_keys() -> list[dict]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, name, key_prefix, scope, created_at, last_used_at, revoked_at "
            "FROM fork3_api_keys ORDER BY id DESC"
        ).fetchall()
    return [
        {
            "id": r["id"],
            "name": r["name"],
            "prefix": r["key_prefix"],
            "scope": r["scope"],
            "created_at": r["created_at"],
            "last_used_at": r["last_used_at"],
            "revoked_at": r["revoked_at"],
        }
        for r in rows
    ]


def revoke_api_key(key_id: int) -> bool:
    with connect() as conn:
        cur = conn.execute(
            "UPDATE fork3_api_keys SET revoked_at=? WHERE id=? AND revoked_at IS NULL",
            (_now_iso(), key_id),
        )
        return cur.rowcount > 0


def verify_api_key(plaintext: str) -> Optional[dict]:
    """校验密钥，成功返回 {id, scope, prefix} 并更新 last_used_at。"""
    if not plaintext or not plaintext.startswith(KEY_PREFIX):
        return None
    digest = _hash_key(plaintext.strip())
    with connect() as conn:
        row = conn.execute(
            "SELECT id, key_hash, key_prefix, scope, revoked_at FROM fork3_api_keys WHERE key_hash=?",
            (digest,),
        ).fetchone()
        if row is None or row["revoked_at"]:
            return None
        if not hmac.compare_digest(row["key_hash"], digest):
            return None
        conn.execute("UPDATE fork3_api_keys SET last_used_at=? WHERE id=?", (_now_iso(), row["id"]))
    return {"id": row["id"], "scope": row["scope"], "prefix": row["key_prefix"]}


def scope_allows(scope: str, method: str) -> bool:
    if scope == "write":
        return True
    return method.upper() in ("GET", "HEAD", "OPTIONS")


def check_rate_limit(bucket_key: str, *, trigger: bool = False) -> bool:
    """True=放行。滑动窗口计数，进程内实现（单容器部署足够）。"""
    limit = _TRIGGER_LIMIT_PER_HOUR if trigger else _RATE_LIMIT_PER_MIN
    window = 3600.0 if trigger else 60.0
    now = time.monotonic()
    key = f"{bucket_key}:{'trigger' if trigger else 'general'}"
    with _buckets_lock:
        stamps = [t for t in _buckets.get(key, []) if now - t < window]
        if len(stamps) >= limit:
            _buckets[key] = stamps
            return False
        stamps.append(now)
        _buckets[key] = stamps
        return True


def reset_rate_limits() -> None:
    with _buckets_lock:
        _buckets.clear()
