# -*- coding: utf-8 -*-
"""fork3 模拟盘只读代理：数据实时从自研账本 ashare-sim-ledger API 读，不重复记账。

配置（.env）：SIM_LEDGER_BASE_URL（如 http://192.168.31.2:8899）、SIM_LEDGER_API_KEY。
60 秒缓存；账本不可达返回 error 字段，界面降级提示不白屏。
"""

from __future__ import annotations

import json
import logging
import os
import time
import urllib.request
from typing import Optional

logger = logging.getLogger(__name__)

_cache: dict = {"at": 0.0, "data": None}
_CACHE_TTL = 60


def _fetch(path: str, timeout: float = 8) -> Optional[dict]:
    base = (os.getenv("SIM_LEDGER_BASE_URL") or "").strip().rstrip("/")
    if not base:
        return None
    headers = {"User-Agent": "DSA-fork3"}
    api_key = os.getenv("SIM_LEDGER_API_KEY") or ""
    if api_key:
        headers["X-API-Key"] = api_key
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(base + path, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="ignore"))


def _normalize_accounts(payload: dict) -> list[dict]:
    raw = payload.get("accounts") if isinstance(payload, dict) else None
    if raw is None and isinstance(payload, list):
        raw = payload
    accounts = []
    for entry in raw or []:
        if not isinstance(entry, dict):
            continue
        equity = entry.get("equity", entry.get("total_assets", entry.get("net_value")))
        principal = entry.get("principal", entry.get("initial_capital"))
        profit = entry.get("profit", entry.get("pnl"))
        if profit is None and equity is not None and principal is not None:
            profit = float(equity) - float(principal)
        profit_pct = entry.get("profit_pct", entry.get("return_pct"))
        if profit_pct is None and profit is not None and principal:
            profit_pct = round(float(profit) / float(principal) * 100, 2)
        positions = entry.get("positions") or entry.get("holdings") or []
        accounts.append({
            "id": entry.get("id"),
            "name": entry.get("name", ""),
            "equity": float(equity) if equity is not None else None,
            "principal": float(principal) if principal is not None else None,
            "profit": float(profit) if profit is not None else None,
            "profit_pct": float(profit_pct) if profit_pct is not None else None,
            "positions_count": entry.get("positions_count", len(positions) if isinstance(positions, list) else 0),
        })
    return accounts


def sim_overview(*, force: bool = False) -> dict:
    now = time.monotonic()
    if not force and _cache["data"] is not None and now - _cache["at"] < _CACHE_TTL:
        return _cache["data"]
    if not (os.getenv("SIM_LEDGER_BASE_URL") or "").strip():
        result = {"accounts": [], "total": None, "error": "SIM_LEDGER_BASE_URL not configured"}
        _cache.update(at=now, data=result)
        return result
    try:
        payload = _fetch("/api/accounts")
        accounts = _normalize_accounts(payload or {})
        total_equity = sum(a["equity"] or 0 for a in accounts)
        total_principal = sum(a["principal"] or 0 for a in accounts)
        total_profit = total_equity - total_principal
        result = {
            "accounts": accounts,
            "total": {
                "equity": round(total_equity, 2),
                "principal": round(total_principal, 2),
                "profit": round(total_profit, 2),
                "profit_pct": round(total_profit / total_principal * 100, 2) if total_principal else None,
            },
            "error": None,
        }
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] sim ledger proxy failed: %s", exc)
        result = {"accounts": [], "total": None, "error": f"ledger unreachable: {exc}"}
    _cache.update(at=now, data=result)
    return result


def sim_methods() -> dict:
    """方法信号由 Muse 每日 feed 推送（type=method_signals），DSA 只展示。"""
    from src.fork3.db import connect

    with connect() as conn:
        row = conn.execute(
            "SELECT date, payload_json FROM fork3_method_signals ORDER BY date DESC LIMIT 1"
        ).fetchone()
    if row is None:
        return {"date": None, "gate": None, "candidates": [], "b4b5": None, "raw": None}
    try:
        payload = json.loads(row["payload_json"] or "{}")
    except json.JSONDecodeError:
        payload = {}
    return {
        "date": row["date"],
        "gate": payload.get("gate"),
        "candidates": payload.get("candidates") or [],
        "b4b5": payload.get("b4b5"),
        "raw": payload,
    }
