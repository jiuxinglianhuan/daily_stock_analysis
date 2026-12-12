# -*- coding: utf-8 -*-
"""fork3 模拟盘只读代理：数据实时从自研账本 ashare-sim-ledger API 读，不重复记账。

配置（.env）：SIM_LEDGER_BASE_URL（如 http://192.168.1.10:8899）、SIM_LEDGER_API_KEY。
60 秒缓存；账本不可达返回 HTTP 200 + {accounts:[], total:{...null},
error: 中文原因, retryable: true}（未配置时 retryable=false），
界面降级提示不白屏、不崩。鉴权：Authorization: Bearer <key>。

fork3.1：
- 显式 ProxyHandler({}) 直连账本：容器 HTTP_PROXY 会把 LAN 请求送去代理
  导致账本 400，NO_PROXY 配置不可靠，代码层直接禁用代理。
- 正确映射账本 GET /api/accounts 的 {total, accounts} 结构
  （display 优先作 name，保留 group/cash/market_value/positions 明细）。

fork33：透传账本已有 today_change/snapshots/groups/每户 trades/
closed_trades/win_rate 等字段，并代理账本 GET /api/trades、
GET /api/watchlist 与 POST /api/trades/import（模拟买卖记账）。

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


def _fetch(path: str, timeout: float = 8):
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


def _post(path: str, body: dict, timeout: float = 8):
    base = (os.getenv("SIM_LEDGER_BASE_URL") or "").strip().rstrip("/")
    if not base:
        return None
    headers = {"User-Agent": "DSA-fork3", "Accept": "application/json",
               "Content-Type": "application/json"}
    api_key = (os.getenv("SIM_LEDGER_API_KEY") or "").strip()
    if api_key:
        headers["X-API-Key"] = api_key
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(base + path, headers=headers, method="POST",
                                 data=json.dumps(body).encode("utf-8"))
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
        "market_value": _num(_first(entry, "market_value", "value", "market_value_base")),
        "profit": _num(_first(entry, "profit", "pnl", "unrealized_pnl")),
        "profit_pct": _num(_first(entry, "profit_pct", "pnl_pct", "return_pct")),
        "today_pct": _num(entry.get("today_pct")),
        "buy_date": entry.get("buy_date"),
        "sellable": entry.get("sellable"),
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
            "account_name": str(entry.get("name") or ""),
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
            "status": entry.get("status"),
            "note": entry.get("note"),
            "today_change": _num(entry.get("today_change")),
            "trade_count": entry.get("trade_count"),
            "closed_count": entry.get("closed_count"),
            "win_count": entry.get("win_count"),
            "win_rate": _num(entry.get("win_rate")),
            "realized_pnl": _num(entry.get("realized_pnl")),
            "trades": entry.get("trades") if isinstance(entry.get("trades"), list) else [],
            "closed_trades": entry.get("closed_trades") if isinstance(entry.get("closed_trades"), list) else [],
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
            "today_change": _num(raw.get("today_change")),
            "quote_time": raw.get("quote_time"),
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
        "today_change": round(sum(a.get("today_change") or 0 for a in accounts), 2) if accounts else None,
        "quote_time": None,
    }


def _empty_total() -> dict:
    return {"equity": None, "principal": None, "initial_capital": None, "cash": None,
            "market_value": None, "profit": None, "pnl": None,
            "profit_pct": None, "pnl_pct": None, "accounts": 0,
            "today_change": None, "quote_time": None}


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
        result = {"accounts": [], "total": _empty_total(), "groups": [],
                  "snapshots": {"total": [], "accounts": {}}, "retryable": False,
                  "error": "账本未配置：请在 .env 设置 SIM_LEDGER_BASE_URL（账本地址）"}
        _cache.update(at=now, data=result)
        return result
    try:
        payload = fetch_sim_accounts() or {}
        accounts = _normalize_accounts(payload)
        result = {"accounts": accounts,
                  "total": _normalize_total(payload, accounts),
                  "groups": payload.get("groups") if isinstance(payload.get("groups"), list) else [],
                  "snapshots": payload.get("snapshots") if isinstance(payload.get("snapshots"), dict) else {"total": [], "accounts": {}},
                  "error": None, "retryable": False}
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] sim ledger proxy failed: %s", exc)
        result = {"accounts": [], "total": _empty_total(), "groups": [],
                  "snapshots": {"total": [], "accounts": {}},
                  "error": _error_message(exc), "retryable": True}
    _cache.update(at=now, data=result)
    return result


def _ledger_unconfigured() -> Optional[dict]:
    if not (os.getenv("SIM_LEDGER_BASE_URL") or "").strip():
        return {"error": "账本未配置：请在 .env 设置 SIM_LEDGER_BASE_URL（账本地址）",
                "retryable": False}
    return None


def sim_trades(account: str = "", limit: int = 200) -> dict:
    """代理账本 GET /api/trades（交易流水，account 为账本账户名）。"""
    unconfigured = _ledger_unconfigured()
    if unconfigured:
        return {"trades": [], **unconfigured}
    from urllib.parse import urlencode

    params = {"limit": max(1, min(int(limit or 200), 1000))}
    if account:
        params["account"] = account
    try:
        payload = _fetch("/api/trades?" + urlencode(params))
        trades = payload if isinstance(payload, list) else (payload or {}).get("trades", [])
        return {"trades": trades if isinstance(trades, list) else [],
                "error": None, "retryable": False}
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] sim trades proxy failed: %s", exc)
        return {"trades": [], "error": _error_message(exc), "retryable": True}


def sim_watchlist(day: str = "") -> dict:
    """代理账本 GET /api/watchlist（14:30 关注候选详情）。"""
    unconfigured = _ledger_unconfigured()
    if unconfigured:
        return {"date": day, "dates": [], "items": [], **unconfigured}
    from urllib.parse import urlencode

    path = "/api/watchlist" + (("?" + urlencode({"date": day})) if day else "")
    try:
        payload = _fetch(path) or {}
        if not isinstance(payload, dict):
            payload = {"items": payload}
        return {"date": payload.get("date") or day, "dates": payload.get("dates") or [],
                "items": payload.get("items") or [], "error": None, "retryable": False}
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] sim watchlist proxy failed: %s", exc)
        return {"date": day, "dates": [], "items": [],
                "error": _error_message(exc), "retryable": True}


def sim_trade_create(*, account: str, side: str, code: str, name: str = "",
                     price: float = 0, shares: int = 0, day: str = "") -> dict:
    """模拟买卖记账：代理账本 POST /api/trades/import（自动扣/加现金、算费率）。

    external_id 带时间戳避免同日同价同股数重复记账被账本幂等吞掉；
    账本返回 imported=0 时如实报错，不假装成功。成功后清总览缓存。
    """
    unconfigured = _ledger_unconfigured()
    if unconfigured:
        return {"ok": False, **unconfigured}
    side = (side or "").upper()
    code = str(code or "").strip().zfill(6)
    if side not in ("BUY", "SELL") or not account or not code.isdigit() or len(code) != 6 \
            or not price or float(price) <= 0 or not shares or int(shares) <= 0:
        return {"ok": False, "retryable": False,
                "error": "记账参数不完整：账户、买卖方向、6 位代码、价格、股数都要填对"}
    from datetime import date as _date

    trade_day = day or _date.today().isoformat()
    item = {"account": account, "date": trade_day, "code": code, "name": name or "",
            "side": side, "price": float(price), "shares": int(shares),
            "external_id": f"dsa-fork33|{account}|{trade_day}|{code}|{side}|{price}|{shares}|{int(time.time() * 1000)}"}
    try:
        payload = _post("/api/trades/import", {"trades": [item]}) or {}
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] sim trade create proxy failed: %s", exc)
        return {"ok": False, "error": _error_message(exc), "retryable": True}
    errors = payload.get("errors") or []
    if not payload.get("imported"):
        detail = "；".join(str(e) for e in errors) or "账本未记入（可能重复）"
        return {"ok": False, "error": f"账本记账失败：{detail}", "retryable": False,
                "result": payload}
    _cache.update(at=0.0, data=None)
    return {"ok": True, "error": None, "retryable": False, "result": payload}


def _request(method: str, path: str, body: dict | None = None, timeout: float = 10):
    """通用账本请求（fork34 设置/账户 CRUD 直通）。返回解析后的 JSON。"""
    base = (os.getenv("SIM_LEDGER_BASE_URL") or "").strip().rstrip("/")
    if not base:
        return None
    headers = {"User-Agent": "DSA-fork3", "Accept": "application/json"}
    api_key = (os.getenv("SIM_LEDGER_API_KEY") or "").strip()
    if api_key:
        headers["X-API-Key"] = api_key
        headers["Authorization"] = f"Bearer {api_key}"
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(base + path, headers=headers, method=method, data=data)
    with _direct_opener.open(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", errors="ignore")
        return json.loads(raw) if raw.strip() else {}


def _proxy_result(fn, empty: dict) -> dict:
    unconfigured = _ledger_unconfigured()
    if unconfigured:
        return {**empty, **unconfigured, "ok": False}
    try:
        payload = fn()
        if isinstance(payload, dict):
            return {**payload, "error": payload.get("error"), "retryable": False}
        return {"data": payload, "error": None, "retryable": False}
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] sim ledger passthrough failed: %s", exc)
        return {**empty, "error": _error_message(exc), "retryable": True, "ok": False}


def sim_settings_get() -> dict:
    return _proxy_result(lambda: _request("GET", "/api/settings"), {"settings": None})


def sim_settings_save(updates: dict) -> dict:
    result = _proxy_result(lambda: _request("POST", "/api/settings", updates or {}), {})
    if not result.get("error"):
        _cache.update(at=0.0, data=None)
    return result


def sim_fee_rate_add(body: dict) -> dict:
    return _proxy_result(lambda: _request("POST", "/api/fee-rates", body or {}), {})


def sim_fee_rate_activate(rate_id: int) -> dict:
    return _proxy_result(lambda: _request("POST", f"/api/fee-rates/{int(rate_id)}/activate", {}), {})


def sim_fee_rate_delete(rate_id: int) -> dict:
    return _proxy_result(lambda: _request("DELETE", f"/api/fee-rates/{int(rate_id)}"), {})


def sim_password_save(password: str) -> dict:
    return _proxy_result(
        lambda: _request("POST", "/api/settings/password", {"password": password or ""}), {})


def sim_api_keys_list() -> dict:
    return _proxy_result(lambda: _request("GET", "/api/api-keys"), {"keys": []})


def sim_api_key_create(name: str) -> dict:
    return _proxy_result(lambda: _request("POST", "/api/api-keys", {"name": name or "未命名"}), {})


def sim_api_key_revoke(key_id: int) -> dict:
    return _proxy_result(lambda: _request("DELETE", f"/api/api-keys/{int(key_id)}"), {})


def sim_account_create(body: dict) -> dict:
    result = _proxy_result(lambda: _request("POST", "/api/accounts", body or {}), {})
    if not result.get("error"):
        _cache.update(at=0.0, data=None)
    return result


def sim_account_delete(name: str) -> dict:
    from urllib.parse import quote

    result = _proxy_result(lambda: _request("DELETE", "/api/accounts/" + quote(name, safe="")), {})
    if not result.get("error"):
        _cache.update(at=0.0, data=None)
    return result


def sim_account_update(name: str, body: dict) -> dict:
    from urllib.parse import quote

    result = _proxy_result(
        lambda: _request("PUT", "/api/accounts/" + quote(name, safe=""), body or {}), {})
    if not result.get("error"):
        _cache.update(at=0.0, data=None)
    return result


def sim_trade_delete(trade_id: int) -> dict:
    result = _proxy_result(lambda: _request("DELETE", f"/api/trades/{int(trade_id)}"), {})
    if not result.get("error"):
        _cache.update(at=0.0, data=None)
    return result


def sim_trade_update(trade_id: int, body: dict) -> dict:
    result = _proxy_result(lambda: _request("PUT", f"/api/trades/{int(trade_id)}", body or {}), {})
    if not result.get("error"):
        _cache.update(at=0.0, data=None)
    return result


def sim_watch_delete(item_id: int) -> dict:
    return _proxy_result(lambda: _request("DELETE", f"/api/watchlist/{int(item_id)}"), {})


def sim_kline(code: str) -> dict:
    from urllib.parse import urlencode

    return _proxy_result(lambda: _request("GET", "/api/kline?" + urlencode({"code": code})),
                         {"kline": []})


def sim_minute(code: str) -> dict:
    from urllib.parse import urlencode

    return _proxy_result(lambda: _request("GET", "/api/minute?" + urlencode({"code": code})),
                         {"minute": []})


def sim_quote(codes: str) -> dict:
    from urllib.parse import urlencode

    return _proxy_result(lambda: _request("GET", "/api/quote?" + urlencode({"codes": codes})), {})


def sim_download(path: str) -> tuple[bytes, str, str]:
    """备份/CSV 下载代理：返回 (bytes, content_type, filename)。"""
    base = (os.getenv("SIM_LEDGER_BASE_URL") or "").strip().rstrip("/")
    if not base:
        raise RuntimeError("账本未配置")
    headers = {"User-Agent": "DSA-fork3"}
    api_key = (os.getenv("SIM_LEDGER_API_KEY") or "").strip()
    if api_key:
        headers["X-API-Key"] = api_key
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(base + path, headers=headers)
    with _direct_opener.open(req, timeout=20) as resp:
        data = resp.read()
        ctype = resp.headers.get_content_type() or "application/octet-stream"
        disposition = resp.headers.get("Content-Disposition") or ""
    filename = "ledger-backup.db" if "backup" in path else "trades.csv"
    if "filename=" in disposition:
        filename = disposition.split("filename=", 1)[1].strip().strip('"') or filename
    return data, ctype, filename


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
