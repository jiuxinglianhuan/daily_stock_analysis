# -*- coding: utf-8 -*-
"""fork3 模拟盘只读代理：数据实时从自研账本 ashare-sim-ledger API 读，不重复记账。

配置（.env）：SIM_LEDGER_BASE_URL（如 http://192.168.31.2:8899）、SIM_LEDGER_API_KEY。
60 秒缓存；账本不可达返回 HTTP 200 + {accounts:[], total:{...null},
error: 中文原因, retryable: true}（未配置时 retryable=false），
界面降级提示不白屏、不崩。鉴权：Authorization: Bearer <key>。

fork3.1：
- 显式 ProxyHandler({}) 直连账本：容器 HTTP_PROXY 会把 LAN 请求送去代理
  导致账本 400，NO_PROXY 配置不可靠，代码层直接禁用代理。
- 正确映射账本 GET /api/accounts 的 {total, accounts} 结构
  （display 优先作 name，保留 group/cash/market_value/positions 明细）。

数据源抽象（seam）：fetch_sim_accounts() 是唯一取数入口，返回账本原始
payload；将来模拟账户迁入 DSA 原生 portfolio 后，只需把该函数换成读
本地模拟账户并组装成同形 payload，_normalize_* 与上层接口不用改。
"""

from __future__ import annotations

import json
import logging
import os
import time
import urllib.error
import urllib.request
from typing import Optional

logger = logging.getLogger(__name__)

_cache: dict = {"at": 0.0, "data": None}
_CACHE_TTL = 60

# 直连 opener：空 ProxyHandler 表示不走任何代理（含环境变量 HTTP_PROXY）
_direct_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _fetch(path: str, timeout: float = 8) -> Optional[dict]:
    base = (os.getenv("SIM_LEDGER_BASE_URL") or "").strip().rstrip("/")
    if not base:
        return None
    headers = {"User-Agent": "DSA-fork3", "Accept": "application/json"}
    api_key = (os.getenv("SIM_LEDGER_API_KEY") or "").strip()
    if api_key:
        headers["X-API-Key"] = api_key
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(base + path, headers=headers)
    with _direct_opener.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="ignore"))


def fetch_sim_accounts() -> Optional[dict]:
    """数据源 seam：取模拟账户原始 payload（当前=账本 /api/accounts）。

    迁入 DSA 原生模拟账户时替换本函数实现即可，返回同形
    {total: {...}, accounts: [...]}。
    """
    return _fetch("/api/accounts")


def _num(value) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _first(entry: dict, *keys):
    for key in keys:
        if entry.get(key) is not None:
            return entry[key]
    return None


def _normalize_position(entry) -> Optional[dict]:
    if not isinstance(entry, dict):
        return None
    code = str(_first(entry, "code", "symbol") or "")
    name = str(_first(entry, "name", "display", "stock_name") or "") or code
    shares = _num(_first(entry, "shares", "quantity", "qty"))
    return {
        "code": code,
        "name": name,
        "shares": int(shares) if shares is not None and shares == int(shares) else shares,
        "cost_price": _num(_first(entry, "cost_price", "avg_cost", "cost")),
        "current_price": _num(_first(entry, "current_price", "price", "last_price")),
        "market_value": _num(_first(entry, "market_value", "market_value_base")),
        "profit": _num(_first(entry, "profit", "pnl", "unrealized_pnl")),
        "profit_pct": _num(_first(entry, "profit_pct", "pnl_pct", "return_pct")),
    }


def _normalize_accounts(payload: dict) -> list[dict]:
    raw = payload.get("accounts") if isinstance(payload, dict) else None
    if raw is None and isinstance(payload, list):
        raw = payload
    accounts = []
    for entry in raw or []:
        if not isinstance(entry, dict):
            continue
        equity = _num(_first(entry, "equity", "total_assets", "net_value"))
        principal = _num(_first(entry, "initial_capital", "principal"))
        profit = _num(_first(entry, "pnl", "profit"))
        if profit is None and equity is not None and principal is not None:
            profit = round(equity - principal, 2)
        profit_pct = _num(_first(entry, "pnl_pct", "profit_pct", "return_pct"))
        if profit_pct is None and profit is not None and principal:
            profit_pct = round(profit / principal * 100, 2)
        positions = [p for p in (_normalize_position(x) for x in
                                 (entry.get("positions") or entry.get("holdings") or []))
                     if p is not None]
        market_value = _num(_first(entry, "market_value", "market_value_base"))
        if market_value is None and positions:
            market_value = round(sum(p["market_value"] or 0 for p in positions), 2)
        display = str(entry.get("display") or "")
        accounts.append({
            "id": entry.get("id"),
            "name": display or str(entry.get("name") or ""),
            "display": display,
            "group": str(entry.get("group") or ""),
            "equity": equity,
            "principal": principal,
            "initial_capital": principal,
            "cash": _num(entry.get("cash")),
            "market_value": market_value,
            "profit": profit,
            "pnl": profit,
            "profit_pct": profit_pct,
            "pnl_pct": profit_pct,
            "positions": positions,
            "positions_count": entry.get("positions_count", len(positions)),
        })
    return accounts


def _normalize_total(payload: dict, accounts: list[dict]) -> dict:
    raw = payload.get("total") if isinstance(payload, dict) else None
    if isinstance(raw, dict) and raw:
        principal = _num(_first(raw, "initial_capital", "principal"))
        profit = _num(_first(raw, "pnl", "profit"))
        profit_pct = _num(_first(raw, "pnl_pct", "profit_pct"))
        if profit_pct is None and profit is not None and principal:
            profit_pct = round(profit / principal * 100, 2)
        return {
            "equity": _num(raw.get("equity")),
            "principal": principal,
            "initial_capital": principal,
            "cash": _num(raw.get("cash")),
            "market_value": _num(raw.get("market_value")),
            "profit": profit,
            "pnl": profit,
            "profit_pct": profit_pct,
            "pnl_pct": profit_pct,
            "accounts": raw.get("accounts", len(accounts)),
        }
    total_equity = sum(a["equity"] or 0 for a in accounts)
    total_principal = sum(a["principal"] or 0 for a in accounts)
    total_profit = total_equity - total_principal
    return {
        "equity": round(total_equity, 2),
        "principal": round(total_principal, 2),
        "initial_capital": round(total_principal, 2),
        "cash": round(sum(a["cash"] or 0 for a in accounts), 2),
        "market_value": round(sum(a["market_value"] or 0 for a in accounts), 2),
        "profit": round(total_profit, 2),
        "pnl": round(total_profit, 2),
        "profit_pct": round(total_profit / total_principal * 100, 2) if total_principal else None,
        "pnl_pct": round(total_profit / total_principal * 100, 2) if total_principal else None,
        "accounts": len(accounts),
    }


def _empty_total() -> dict:
    return {"equity": None, "principal": None, "initial_capital": None, "cash": None,
            "market_value": None, "profit": None, "pnl": None,
            "profit_pct": None, "pnl_pct": None, "accounts": 0}


def _error_message(exc: Exception) -> str:
    if isinstance(exc, urllib.error.HTTPError):
        detail = ""
        try:
            detail = exc.read().decode("utf-8", errors="ignore").strip()[:200]
        except Exception:
            pass
        msg = f"账本连接失败：账本返回 HTTP {exc.code}"
        return f"{msg}（{detail}）" if detail else msg
    if isinstance(exc, urllib.error.URLError):
        return f"账本连接失败：连不上账本服务（{exc.reason}），请确认账本容器在运行、地址正确"
    if isinstance(exc, (TimeoutError, OSError)):
        return f"账本连接失败：请求超时或网络不通（{exc}）"
    if isinstance(exc, (json.JSONDecodeError, ValueError)):
        return "账本连接失败：账本返回的数据不是有效 JSON"
    return f"账本连接失败：{exc}"


def sim_overview(*, force: bool = False) -> dict:
    now = time.monotonic()
    if not force and _cache["data"] is not None and now - _cache["at"] < _CACHE_TTL:
        return _cache["data"]
    if not (os.getenv("SIM_LEDGER_BASE_URL") or "").strip():
        result = {"accounts": [], "total": _empty_total(), "retryable": False,
                  "error": "账本未配置：请在 .env 设置 SIM_LEDGER_BASE_URL（账本地址）"}
        _cache.update(at=now, data=result)
        return result
    try:
        payload = fetch_sim_accounts() or {}
        accounts = _normalize_accounts(payload)
        result = {"accounts": accounts,
                  "total": _normalize_total(payload, accounts),
                  "error": None, "retryable": False}
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] sim ledger proxy failed: %s", exc)
        result = {"accounts": [], "total": _empty_total(),
                  "error": _error_message(exc), "retryable": True}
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
        return {"date": "", "gate": {}, "candidates": [], "b4b5": {}, "raw": {},
                "reason": "暂无方法信号：等待 Muse 每日推送（feed type=method_signals）"}
    try:
        payload = json.loads(row["payload_json"] or "{}")
    except json.JSONDecodeError:
        payload = {}
    return {
        "date": row["date"],
        "gate": payload.get("gate") or {},
        "candidates": payload.get("candidates") or [],
        "b4b5": payload.get("b4b5") or {},
        "raw": payload,
        "reason": "",
    }
