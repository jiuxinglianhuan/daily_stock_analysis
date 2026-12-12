# -*- coding: utf-8 -*-
"""fork3 SQLite 存储：与主库同一文件，fork3_ 前缀表，CREATE IF NOT EXISTS 自愈建表。

刻意不走 src/storage.py 的 ORM 注册，避免改动上游大文件；
回滚到旧镜像时新表留在库里不影响旧版运行。
"""

from __future__ import annotations

import os
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator, Optional

_lock = threading.Lock()
_initialized_paths: set[str] = set()

_DDL = [
    """
    CREATE TABLE IF NOT EXISTS fork3_api_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL DEFAULT '',
        key_hash TEXT NOT NULL UNIQUE,
        key_prefix TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'read',
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_feed_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        code TEXT NOT NULL DEFAULT '',
        date TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL DEFAULT '{}',
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        source_url TEXT NOT NULL DEFAULT '',
        published_at TEXT NOT NULL DEFAULT '',
        expires_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_fork3_feed_lookup ON fork3_feed_items(type, code, date, id)",
    """
    CREATE TABLE IF NOT EXISTS fork3_holding_plans (
        code TEXT PRIMARY KEY,
        core_shares REAL NOT NULL DEFAULT 0,
        active_shares REAL NOT NULL DEFAULT 0,
        triggers_json TEXT NOT NULL DEFAULT '[]',
        note TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_announcements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL DEFAULT '',
        published_at TEXT NOT NULL DEFAULT '',
        keywords TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT 'normal',
        pushed_at TEXT,
        source TEXT NOT NULL DEFAULT 'cninfo',
        created_at TEXT NOT NULL,
        UNIQUE(code, title, published_at)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_judgment_ledger (
        date TEXT NOT NULL,
        code TEXT NOT NULL,
        dsa_verdict TEXT NOT NULL DEFAULT '',
        dsa_score INTEGER,
        claude_view TEXT NOT NULL DEFAULT '',
        claude_direction TEXT NOT NULL DEFAULT '',
        close REAL,
        next_change_pct REAL,
        hit_dsa INTEGER,
        hit_claude INTEGER,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (date, code)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_commodity_prices (
        symbol TEXT NOT NULL,
        date TEXT NOT NULL,
        price REAL NOT NULL,
        unit TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (symbol, date)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_peer_groups (
        code TEXT PRIMARY KEY,
        peers_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_completeness (
        date TEXT NOT NULL,
        code TEXT NOT NULL,
        item TEXT NOT NULL,
        status TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT '',
        detail TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (date, code, item)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_method_signals (
        date TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_totp (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        secret_enc TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 0,
        backup_hashes_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL DEFAULT ''
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_account_kind (
        account_id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'real',
        note TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT ''
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_methods (
        name TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT '模拟验证中',
        description TEXT NOT NULL DEFAULT '',
        candidates_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL DEFAULT ''
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_trigger_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        label TEXT NOT NULL,
        price REAL,
        action TEXT NOT NULL DEFAULT '',
        shares REAL,
        notified INTEGER NOT NULL DEFAULT 0,
        notify_detail TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE(date, code, label)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_intraday_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        verdict TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fork3_trusted_devices (
        id TEXT PRIMARY KEY,
        secret_hash TEXT NOT NULL,
        fingerprint_hash TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at TEXT
    )
    """,
]


def database_path() -> Path:
    raw = os.getenv("DATABASE_PATH", "./data/stock_analysis.db")
    return Path(raw).expanduser()


_SIM_MARKERS = ("模拟", "虚拟", "sim", "paper")


def ensure_account_kind_column(conn: sqlite3.Connection) -> None:
    """portfolio_accounts.kind 安全迁移（幂等，可重复调用）。

    规则：表不存在则跳过（上游建表后下次调用再补）；缺列时
    ALTER ADD kind TEXT NOT NULL DEFAULT 'real'，随后一次性回填：
    名称/broker 含 模拟/虚拟/sim/paper 的存量账户标 'sim'，其余
    （含「真实持仓」）保持 'real'；fork3_account_kind 人工覆盖最后
    生效。列已存在时不按名称重刷，避免覆盖人工标记。回滚旧镜像时
    多一列不影响上游 ORM（未映射该列）。
    """
    cols = {r[1] for r in conn.execute("PRAGMA table_info(portfolio_accounts)").fetchall()}
    if not cols or "kind" in cols:
        return
    conn.execute(
        "ALTER TABLE portfolio_accounts ADD COLUMN kind TEXT NOT NULL DEFAULT 'real'")
    select = ["id", "name"] + (["broker"] if "broker" in cols else [])
    for row in conn.execute(f"SELECT {', '.join(select)} FROM portfolio_accounts").fetchall():
        text = f"{row[1] or ''} {row[2] if 'broker' in cols else ''}".lower()
        if any(marker in text for marker in _SIM_MARKERS):
            conn.execute("UPDATE portfolio_accounts SET kind='sim' WHERE id=?", (row[0],))
    try:
        for row in conn.execute(
                "SELECT account_id, kind FROM fork3_account_kind").fetchall():
            if str(row[1] or "").strip().lower() in ("real", "sim"):
                conn.execute("UPDATE portfolio_accounts SET kind=? WHERE id=?",
                             (str(row[1]).strip().lower(), row[0]))
    except sqlite3.Error:
        pass


def _ensure_schema(conn: sqlite3.Connection, path: Path) -> None:
    key = str(path.resolve()) if path.parent.exists() else str(path)
    with _lock:
        if key in _initialized_paths:
            return
        for stmt in _DDL:
            conn.execute(stmt)
        ensure_account_kind_column(conn)
        conn.commit()
        _initialized_paths.add(key)


@contextmanager
def connect(path: Optional[Path] = None) -> Iterator[sqlite3.Connection]:
    db_path = path or database_path()
    if str(db_path) != ":memory:":
        db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=15)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA busy_timeout=15000")
        _ensure_schema(conn, db_path)
        yield conn
        conn.commit()
    finally:
        conn.close()


def reset_schema_cache() -> None:
    """测试用：清掉已初始化标记。"""
    with _lock:
        _initialized_paths.clear()
