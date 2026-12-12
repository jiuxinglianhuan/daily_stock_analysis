# -*- coding: utf-8 -*-
"""问股可查股票池：自选股（STOCK_LIST）+ 真实持仓 + 模拟持仓。

只收集代码与名称（不带股数/成本/盈亏），供问股会话把用户自己的
股票放进可查范围。任一来源读不到都跳过该来源，不让问股整体失败；
池为空时由调用方按「没确认要查哪只」的大白话处理，不暴露内部错误。
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)


def _add(pool: Dict[str, Dict[str, Any]], code: Any, name: Any, source: str) -> None:
    text = str(code or "").strip()
    if not text:
        return
    key = text.upper()
    entry = pool.setdefault(key, {"code": text, "name": None, "source": source})
    label = str(name or "").strip()
    if label and label != text and not entry.get("name"):
        entry["name"] = label


def _watchlist_codes(config: Any) -> List[str]:
    codes: List[str] = []
    configured = getattr(config, "stock_list", None)
    if isinstance(configured, (list, tuple)):
        codes.extend(str(code) for code in configured)
    raw_env = (os.getenv("STOCK_LIST") or "").strip()
    if raw_env:
        try:
            from src.services.stock_list_parser import split_stock_list

            codes.extend(split_stock_list(raw_env))
        except Exception:
            codes.extend(part.strip() for part in raw_env.replace("，", ",").split(","))
    return codes


def _native_position_codes(db: Any, pool: Dict[str, Dict[str, Any]]) -> None:
    """DSA 原生组合持仓（真实与模拟账户都在内，只认仍启用的账户）。"""
    from sqlalchemy import text as sql_text

    session = db.get_session()
    try:
        rows = session.execute(sql_text(
            "SELECT DISTINCT p.symbol FROM portfolio_positions p "
            "JOIN portfolio_accounts a ON a.id = p.account_id "
            "WHERE p.quantity > 0 AND a.is_active IS NOT FALSE"
        )).fetchall()
        for row in rows:
            _add(pool, row[0], None, "holding")
        # 做 T 持仓计划里的代码也是用户真实在盯的持仓，计划表不存在时跳过。
        try:
            plan_rows = session.execute(
                sql_text("SELECT code FROM fork3_holding_plans")
            ).fetchall()
        except Exception:
            session.rollback()
            plan_rows = []
        for row in plan_rows:
            _add(pool, row[0], None, "holding")
    finally:
        session.close()


def _sim_ledger_codes(pool: Dict[str, Dict[str, Any]]) -> None:
    """模拟盘账本（ashare-sim-ledger）持仓；未配置账本时不发请求。"""
    if not (os.getenv("SIM_LEDGER_BASE_URL") or "").strip():
        return
    from src.fork3.sim_proxy import sim_overview

    overview = sim_overview()
    for account in overview.get("accounts") or []:
        if not isinstance(account, dict):
            continue
        for position in account.get("positions") or []:
            if isinstance(position, dict):
                _add(pool, position.get("code"), position.get("name"), "sim_holding")


def collect_chat_stock_pool(config: Any, db: Any) -> List[Dict[str, Any]]:
    """返回去重后的 [{code, name, source}]；单个来源失败只丢该来源。"""
    pool: Dict[str, Dict[str, Any]] = {}
    for code in _watchlist_codes(config):
        _add(pool, code, None, "watchlist")
    if db is not None:
        try:
            _native_position_codes(db, pool)
        except Exception as exc:  # noqa: BLE001 - 问股不能因持仓读取失败整体挂掉
            logger.warning("chat stock pool: native holdings unavailable: %s", exc)
    try:
        _sim_ledger_codes(pool)
    except Exception as exc:  # noqa: BLE001
        logger.warning("chat stock pool: sim ledger holdings unavailable: %s", exc)
    return list(pool.values())
