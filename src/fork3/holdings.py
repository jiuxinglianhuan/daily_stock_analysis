# -*- coding: utf-8 -*-
"""fork3 持仓感知：做 T 计划触发点维护 + 距触发点距离计算（代码算，不靠 LLM）。"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Optional

from src.fork3.db import connect


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def upsert_plan(code: str, core_shares: float, active_shares: float,
                triggers: list[dict], note: str = "") -> dict:
    clean = []
    for t in triggers or []:
        label = str(t.get("label") or "").strip()
        low = t.get("price_low")
        high = t.get("price_high")
        if not label or low is None:
            continue
        low_f = float(low)
        high_f = float(high) if high is not None else low_f
        if high_f < low_f:
            low_f, high_f = high_f, low_f
        clean.append({"label": label, "price_low": low_f, "price_high": high_f})
    with connect() as conn:
        conn.execute(
            "INSERT INTO fork3_holding_plans(code, core_shares, active_shares, triggers_json, note, updated_at) "
            "VALUES(?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET core_shares=excluded.core_shares, "
            "active_shares=excluded.active_shares, triggers_json=excluded.triggers_json, "
            "note=excluded.note, updated_at=excluded.updated_at",
            (code, float(core_shares or 0), float(active_shares or 0),
             json.dumps(clean, ensure_ascii=False), note or "", _now_iso()),
        )
    return get_plan(code) or {}


def get_plan(code: str) -> Optional[dict]:
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM fork3_holding_plans WHERE code=?", (code,)
        ).fetchone()
    if row is None:
        return None
    return _row_to_plan(row)


def list_plans() -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM fork3_holding_plans ORDER BY code").fetchall()
    return [_row_to_plan(r) for r in rows]


def _row_to_plan(row) -> dict:
    try:
        triggers = json.loads(row["triggers_json"] or "[]")
    except json.JSONDecodeError:
        triggers = []
    return {
        "code": row["code"],
        "core_shares": row["core_shares"],
        "active_shares": row["active_shares"],
        "triggers": triggers,
        "note": row["note"],
        "updated_at": row["updated_at"],
    }


def trigger_distances(plan: dict, current_price: Optional[float]) -> list[dict]:
    """每个触发区距现价的距离：区内 distance=0；区外为到最近边缘的元/百分比。"""
    out = []
    for t in plan.get("triggers", []):
        low, high = float(t["price_low"]), float(t["price_high"])
        entry = {"label": t["label"], "price_low": low, "price_high": high,
                 "distance": None, "distance_pct": None, "inside": False}
        if current_price:
            if low <= current_price <= high:
                entry.update(distance=0.0, distance_pct=0.0, inside=True)
            elif current_price < low:
                entry["distance"] = round(low - current_price, 3)
                entry["distance_pct"] = round((low - current_price) / current_price * 100, 2)
            else:
                entry["distance"] = round(current_price - high, 3)
                entry["distance_pct"] = round((current_price - high) / current_price * 100, 2)
        out.append(entry)
    return out


def nearest_trigger(distances: list[dict]) -> Optional[dict]:
    valid = [d for d in distances if d.get("distance") is not None]
    if not valid:
        return None
    return min(valid, key=lambda d: abs(d["distance"]))


def holdings_overview() -> list[dict]:
    """portfolio_positions 聚合 + 计划 + 触发距离。表不存在时降级为空。"""
    plans = {p["code"]: p for p in list_plans()}
    positions: dict[str, dict] = {}
    with connect() as conn:
        try:
            rows = conn.execute(
                "SELECT symbol, SUM(quantity) AS qty, SUM(total_cost) AS cost, "
                "MAX(last_price) AS last_price, SUM(market_value_base) AS mv, "
                "SUM(unrealized_pnl_base) AS pnl FROM portfolio_positions "
                "WHERE quantity > 0 GROUP BY symbol"
            ).fetchall()
        except Exception:
            rows = []
    for r in rows:
        qty = float(r["qty"] or 0)
        cost = float(r["cost"] or 0)
        positions[r["symbol"]] = {
            "code": r["symbol"],
            "shares": qty,
            "cost_price": round(cost / qty, 3) if qty else None,
            "current_price": float(r["last_price"] or 0) or None,
            "market_value": float(r["mv"] or 0),
            "profit": float(r["pnl"] or 0),
        }
    for code in plans:
        positions.setdefault(code, {"code": code, "shares": 0, "cost_price": None,
                                    "current_price": None, "market_value": 0, "profit": 0})
    with connect() as conn:
        for code, pos in positions.items():
            if not pos["current_price"]:
                try:
                    row = conn.execute(
                        "SELECT close FROM stock_daily WHERE code=? ORDER BY date DESC LIMIT 1",
                        (code,),
                    ).fetchone()
                except Exception:
                    row = None
                if row and row["close"]:
                    pos["current_price"] = float(row["close"])
                    if pos["shares"]:
                        pos["market_value"] = pos["current_price"] * pos["shares"]
                        if pos["cost_price"]:
                            pos["profit"] = (pos["current_price"] - pos["cost_price"]) * pos["shares"]
    result = []
    for code in sorted(positions):
        pos = positions[code]
        plan = plans.get(code, {"core_shares": 0, "active_shares": 0, "triggers": [], "note": ""})
        distances = trigger_distances(plan, pos["current_price"])
        profit_pct = None
        if pos["cost_price"] and pos["current_price"]:
            profit_pct = round((pos["current_price"] - pos["cost_price"]) / pos["cost_price"] * 100, 2)
        result.append({
            **pos,
            "name": _stock_name(code),
            "profit_pct": profit_pct,
            "core_shares": plan["core_shares"],
            "active_shares": plan["active_shares"],
            "note": plan["note"],
            "triggers": distances,
            "nearest_trigger": nearest_trigger(distances),
        })
    return result


def _stock_name(code: str) -> str:
    with connect() as conn:
        try:
            row = conn.execute(
                "SELECT name FROM analysis_history WHERE code=? AND name IS NOT NULL AND name<>'' "
                "ORDER BY id DESC LIMIT 1",
                (code,),
            ).fetchone()
        except Exception:
            row = None
    return row["name"] if row else code


def plan_prompt_section(code: str, current_price: Optional[float]) -> str:
    """给 LLM 的持仓计划上下文段落；无计划返回空串。"""
    plan = get_plan(code)
    if not plan:
        return ""
    lines = [
        "【持仓与计划（fork3 持仓感知）】",
        f"- 核心仓 {plan['core_shares']:.0f} 股、活动仓 {plan['active_shares']:.0f} 股",
    ]
    if current_price:
        lines.append(f"- 参考现价 {current_price:.2f} 元")
    for d in trigger_distances(plan, current_price):
        zone = f"{d['price_low']:.2f}" if d["price_low"] == d["price_high"] else \
            f"{d['price_low']:.2f}-{d['price_high']:.2f}"
        if d["inside"]:
            lines.append(f"- 触发点「{d['label']}」{zone} 元：现价已在区内")
        elif d["distance"] is not None:
            lines.append(f"- 触发点「{d['label']}」{zone} 元：距现价 {d['distance']:.2f} 元（{d['distance_pct']:.2f}%）")
        else:
            lines.append(f"- 触发点「{d['label']}」{zone} 元")
    if plan["note"]:
        lines.append(f"- 计划备注：{plan['note']}")
    lines.append("- 结论须与计划对照说明；与计划冲突时并列呈现，不自动更改计划。")
    return "\n".join(lines)
