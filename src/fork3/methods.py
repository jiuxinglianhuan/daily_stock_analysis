# -*- coding: utf-8 -*-
"""fork3 方法库：选股/交易方法的验证状态登记（回测中/模拟验证中/已验证/已停用）。

无数据时 seed 现有方法为「模拟验证中」；Muse 通过 feed type=method
更新单条（见 feed_store），界面读 GET /api/v1/fork3/methods。
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Optional

from src.fork3.db import connect

METHOD_STATUSES = ("回测中", "模拟验证中", "已验证", "已停用")

# 现有方法 seed：一句中文说明，状态统一模拟验证中（证据未攒够不标已验证）
SEED_METHODS = [
    ("M12", "趋势门内动量选股方法，模拟盘验证中。"),
    ("M26", "趋势门内综合评分选股方法，模拟盘验证中。"),
    ("G40P5", "成长因子选股方法，模拟盘验证中。"),
    ("B4", "涨停板次日承接类短线方法，成交率与胜率模拟验证中。"),
    ("B5", "涨停板次日承接类短线方法（另一参数版），成交率与胜率模拟验证中。"),
    ("B6", "情绪周期打板方法，模拟盘验证中。"),
    ("B7", "B6 加市场温度甜点过滤的情绪周期打板方法，模拟盘验证中。"),
    ("PH1", "阶段轮动方法：每周阶段判断选股持有数日，模拟盘验证中。"),
    ("OV1", "超跌反弹方法：恐慌后买超跌权重股，模拟盘验证中。"),
    ("DP20", "DP20 选股方法，模拟盘验证中。"),
]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _ensure_seed(conn) -> None:
    now = _now_iso()
    for name, description in SEED_METHODS:
        conn.execute(
            "INSERT OR IGNORE INTO fork3_methods(name, status, description, candidates_json, updated_at) "
            "VALUES(?,?,?,?,?)",
            (name, "模拟验证中", description, "[]", now))


def _row_to_method(row) -> dict:
    try:
        candidates = json.loads(row["candidates_json"] or "[]")
    except json.JSONDecodeError:
        candidates = []
    if not isinstance(candidates, list):
        candidates = []
    return {"name": row["name"], "status": row["status"],
            "description": row["description"], "candidates": candidates,
            "updated_at": row["updated_at"]}


def list_methods() -> dict:
    with connect() as conn:
        _ensure_seed(conn)
        rows = conn.execute(
            "SELECT * FROM fork3_methods ORDER BY name").fetchall()
    methods = [_row_to_method(r) for r in rows]
    return {"methods": methods,
            "reason": "" if methods else "方法库暂无条目。"}


def upsert_method(name: str, status: Optional[str] = None,
                  description: Optional[str] = None,
                  candidates: Optional[list] = None,
                  updated_at: Optional[str] = None) -> dict:
    """新增/更新单条方法；未给的字段保留原值（新条目用缺省）。非法抛 ValueError。"""
    name = str(name or "").strip()
    if not name:
        raise ValueError("方法条目缺少 name（方法名）")
    if status is not None and str(status).strip() not in METHOD_STATUSES:
        raise ValueError(
            f"方法状态只能是 {'/'.join(METHOD_STATUSES)}，收到：{status!r}")
    if candidates is not None and not isinstance(candidates, list):
        raise ValueError("方法 candidates 应为列表")
    with connect() as conn:
        _ensure_seed(conn)
        row = conn.execute(
            "SELECT * FROM fork3_methods WHERE name=?", (name,)).fetchone()
        current = _row_to_method(row) if row else {
            "name": name, "status": "模拟验证中", "description": "",
            "candidates": [], "updated_at": ""}
        merged = {
            "name": name,
            "status": str(status).strip() if status is not None else current["status"],
            "description": str(description) if description is not None else current["description"],
            "candidates": candidates if candidates is not None else current["candidates"],
            "updated_at": str(updated_at) if updated_at else _now_iso(),
        }
        conn.execute(
            "INSERT INTO fork3_methods(name, status, description, candidates_json, updated_at) "
            "VALUES(?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET status=excluded.status, "
            "description=excluded.description, candidates_json=excluded.candidates_json, "
            "updated_at=excluded.updated_at",
            (merged["name"], merged["status"], merged["description"],
             json.dumps(merged["candidates"], ensure_ascii=False), merged["updated_at"]))
    return merged
