# -*- coding: utf-8 -*-
"""fork3 Authenticator TOTP 二次认证（RFC 6238，纯标准库实现）。

- 绑定流程：setup 生成 pending 密钥（加密存储）→ 用户用 Authenticator 扫码/手输 →
  enable 时校验 6 位码 → 生成 8 个一次性备用码（只存哈希，明文只返回一次）。
- 密钥加密：以会话密钥文件派生的 key 做 HMAC 流加密（XOR + 完整性标签），
  避免 TOTP 种子明文落库；会话密钥轮换后需重新绑定（界面提示）。
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import struct
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
from urllib.parse import quote

from src.fork3.db import connect

ISSUER = "DSA"
ACCOUNT = "admin"
_BACKUP_CODE_COUNT = 8


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---- 密钥加密存储 -------------------------------------------------------

def _encryption_key() -> bytes:
    db_path = Path(os.getenv("DATABASE_PATH", "./data/stock_analysis.db")).expanduser()
    secret_path = db_path.resolve().parent / ".session_secret"
    material = b""
    try:
        if secret_path.exists():
            material = secret_path.read_bytes()
    except OSError:
        material = b""
    if not material:
        material = os.getenv("FORK3_TOTP_ENCRYPTION_SEED", "dsa-fork3-totp-fallback").encode()
    return hashlib.sha256(b"fork3-totp:" + material).digest()


def _encrypt(plaintext: str) -> str:
    key = _encryption_key()
    nonce = secrets.token_bytes(16)
    data = plaintext.encode("utf-8")
    stream = b""
    counter = 0
    while len(stream) < len(data):
        stream += hmac.new(key, nonce + struct.pack(">I", counter), hashlib.sha256).digest()
        counter += 1
    cipher = bytes(a ^ b for a, b in zip(data, stream))
    tag = hmac.new(key, b"tag:" + nonce + cipher, hashlib.sha256).digest()[:16]
    return base64.b64encode(nonce + tag + cipher).decode("ascii")


def _decrypt(encoded: str) -> Optional[str]:
    try:
        raw = base64.b64decode(encoded.encode("ascii"))
        nonce, tag, cipher = raw[:16], raw[16:32], raw[32:]
        key = _encryption_key()
        expected = hmac.new(key, b"tag:" + nonce + cipher, hashlib.sha256).digest()[:16]
        if not hmac.compare_digest(tag, expected):
            return None
        stream = b""
        counter = 0
        while len(stream) < len(cipher):
            stream += hmac.new(key, nonce + struct.pack(">I", counter), hashlib.sha256).digest()
            counter += 1
        return bytes(a ^ b for a, b in zip(cipher, stream)).decode("utf-8")
    except Exception:
        return None


# ---- TOTP 本体 ----------------------------------------------------------

def generate_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def totp_code(secret_b32: str, *, at_time: Optional[float] = None, digits: int = 6, period: int = 30) -> str:
    padded = secret_b32.upper() + "=" * (-len(secret_b32) % 8)
    key = base64.b32decode(padded)
    counter = int((at_time if at_time is not None else time.time()) // period)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(value % (10 ** digits)).zfill(digits)


def verify_totp(secret_b32: str, code: str, *, window: int = 1) -> bool:
    code = (code or "").strip().replace(" ", "")
    if len(code) != 6 or not code.isdigit():
        return False
    now = time.time()
    for delta in range(-window, window + 1):
        if hmac.compare_digest(totp_code(secret_b32, at_time=now + delta * 30), code):
            return True
    return False


def otpauth_url(secret_b32: str) -> str:
    label = quote(f"{ISSUER}:{ACCOUNT}")
    return f"otpauth://totp/{label}?secret={secret_b32}&issuer={quote(ISSUER)}&digits=6&period=30"


# ---- 状态与流程 ----------------------------------------------------------

def _load_row():
    with connect() as conn:
        return conn.execute("SELECT secret_enc, enabled, backup_hashes_json FROM fork3_totp WHERE id=1").fetchone()


def totp_status() -> dict:
    row = _load_row()
    if row is None:
        return {"enabled": False, "pending": False}
    return {"enabled": bool(row["enabled"]), "pending": bool(row["secret_enc"]) and not row["enabled"]}


def is_totp_enabled() -> bool:
    return totp_status()["enabled"]


def setup_totp() -> dict:
    """生成 pending 密钥（已启用时拒绝，需先禁用）。"""
    if is_totp_enabled():
        raise ValueError("totp_already_enabled")
    secret = generate_secret()
    with connect() as conn:
        conn.execute(
            "INSERT INTO fork3_totp(id, secret_enc, enabled, backup_hashes_json, updated_at) VALUES(1,?,0,'[]',?) "
            "ON CONFLICT(id) DO UPDATE SET secret_enc=excluded.secret_enc, enabled=0, "
            "backup_hashes_json='[]', updated_at=excluded.updated_at",
            (_encrypt(secret), _now_iso()),
        )
    return {"secret": secret, "otpauth_url": otpauth_url(secret)}


def _hash_backup(code: str) -> str:
    return hashlib.sha256(code.strip().upper().encode("utf-8")).hexdigest()


def enable_totp(code: str) -> Optional[list[str]]:
    """校验 pending 密钥的验证码，成功启用并返回备用码明文（仅此一次）。"""
    row = _load_row()
    if row is None or not row["secret_enc"]:
        return None
    secret = _decrypt(row["secret_enc"])
    if not secret or not verify_totp(secret, code):
        return None
    backup_codes = [secrets.token_hex(4).upper() for _ in range(_BACKUP_CODE_COUNT)]
    hashes = [_hash_backup(c) for c in backup_codes]
    with connect() as conn:
        conn.execute(
            "UPDATE fork3_totp SET enabled=1, backup_hashes_json=?, updated_at=? WHERE id=1",
            (json.dumps(hashes), _now_iso()),
        )
    return backup_codes


def disable_totp() -> None:
    with connect() as conn:
        conn.execute(
            "INSERT INTO fork3_totp(id, secret_enc, enabled, backup_hashes_json, updated_at) VALUES(1,'',0,'[]',?) "
            "ON CONFLICT(id) DO UPDATE SET secret_enc='', enabled=0, backup_hashes_json='[]', "
            "updated_at=excluded.updated_at",
            (_now_iso(),),
        )


def verify_login_code(code: str) -> bool:
    """登录校验：6 位 TOTP 或一次性备用码（用后即焚）。"""
    row = _load_row()
    if row is None or not row["enabled"]:
        return False
    secret = _decrypt(row["secret_enc"]) if row["secret_enc"] else None
    if secret and verify_totp(secret, code or ""):
        return True
    candidate = _hash_backup(code or "")
    try:
        hashes = json.loads(row["backup_hashes_json"] or "[]")
    except json.JSONDecodeError:
        hashes = []
    for stored in list(hashes):
        if hmac.compare_digest(stored, candidate):
            hashes.remove(stored)
            with connect() as conn:
                conn.execute(
                    "UPDATE fork3_totp SET backup_hashes_json=?, updated_at=? WHERE id=1",
                    (json.dumps(hashes), _now_iso()),
                )
            return True
    return False
