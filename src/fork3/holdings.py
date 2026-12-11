# -*- coding: utf-8 -*-
"""fork3 持仓感知：做 T 计划触发点 + 真实持仓总览（代码算，不靠 LLM）。

fork3.1 规则（文档化，勿随意改）：
- 账户真实/模拟：portfolio_accounts.kind 列（'real'/'sim'，缺省 'real'，
  安全迁移见 db.ensure_account_kind_column）；名称/broker 含
  模拟/sim/paper/虚拟 的存量账户迁移时标 sim，其余（含「真实持仓」）
  标 real。fork3_account_kind 映射为人工覆盖，优先级最高；
  PUT /api/v1/fork3/holdings/accounts/{id}/kind 同时写两处。
  总览真实区只算 kind='real' 且 is_active 的账户；已删账户的残留
  持仓行因账户不存在而排除，真实与模拟永不相加。
- 防双算：portfolio_positions 唯一键含 cost_method（fifo/avg 各一行），
  全表 SUM 会把 9100 股算成 18200。按 (account_id, symbol, market,
  currency) 只取一行：优先 avg（摊薄成本，与券商口径一致），
  其次 updated_at 最新。现金取每账户最新日期快照同样去重。
- 触发点同时接受 {label, price, action, shares} 与
  {label, price_low, price_high, action, shares}；非法条目抛
  ValueError（接口层转 422 中文），禁止静默丢弃。
- 中文名：analysis_history → 行情/证券表 → 静态名称映射/股票索引
  → 代码兜底（不发网络请求，避免总览被行情源拖慢）。
"""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from typing import Optional

from src.fork3.db import connect, ensure_account_kind_column

SIM_MARKERS = ("模拟", "虚拟", "sim", "paper")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _as_price(value, idx: int, field: str) -> float:
    if isinstance(value, bool) or value is None:
        raise ValueError(f"第{idx + 1}条触发点 {field} 不是有效价格：{value!r}")
    try:
        price = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"第{idx + 1}条触发点 {field} 不是有效价格：{value!r}") from None
    if not math.isfinite(price) or price <= 0:
        raise ValueError(f"第{idx + 1}条触发点 {field} 必须大于 0：{value!r}")
    return price


def normalize_trigger(trigger, idx: int = 0) -> dict:
    if not isinstance(trigger, dict):
        raise ValueError(f"第{idx + 1}条触发点格式不正确：应为对象，收到 {type(trigger).__name__}")
    label = str(trigger.get("label") or "").strip()
    if not label:
        raise ValueError(f"第{idx + 1}条触发点缺少 label（名称）")
    price = trigger.get("price")
    low_raw, high_raw = trigger.get("price_low"), trigger.get("price_high")
    if price is not None:
        single = _as_price(price, idx, "price")
        low = _as_price(low_raw, idx, "price_low") if low_raw is not None else single
        high = _as_price(high_raw, idx, "price_high") if high_raw is not None else single
        if not (low <= single <= high):
            raise ValueError(f"第{idx + 1}条触发点 price={single} 与区间 {low}-{high} 不一致")
    elif low_raw is not None or high_raw is not None:
        low = _as_price(low_raw, idx, "price_low") if low_raw is not None else None
        high = _as_price(high_raw, idx, "price_high") if high_raw is not None else None
        low = high if low is None else low
        high = low if high is None else high
    else:
        raise ValueError(f"第{idx + 1}条触发点「{label}」缺少价格：请给 price 或 price_low/price_high")
    if high < low:
        low, high = high, low
    action = "" if trigger.get("action") is None else str(trigger["action"]).strip()
    shares_raw, shares = trigger.get("shares"), None
    if shares_raw is not None and shares_raw != "":
        if isinstance(shares_raw, bool):
            raise ValueError(f"第{idx + 1}条触发点 shares 不是有效股数：{shares_raw!r}")
        try:
            shares = float(shares_raw)
        except (TypeError, ValueError):
            raise ValueError(f"第{idx + 1}条触发点 shares 不是有效股数：{shares_raw!r}") from None
        if not math.isfinite(shares) or shares <= 0:
            raise ValueError(f"第{idx + 1}条触发点 shares 必须大于 0：{shares_raw!r}")
        shares = int(shares) if shares == int(shares) else shares
    clean = {"label": label, "price_low": low, "price_high": high,
             "price": low if low == high else None, "action": action, "shares": shares}
    for key, value in trigger.items():
        if key not in clean and key not in ("price", "price_low", "price_high"):
            clean[key] = value
    return clean


def normalize_triggers(triggers) -> list[dict]:
    if triggers is None:
        return []
    if not isinstance(triggers, list):
        raise ValueError("triggers 应为列表")
    return [normalize_trigger(t, i) for i, t in enumerate(triggers)]


def upsert_plan(code, core_shares, active_shares, triggers, note="") -> dict:
    code = str(code or "").strip()
    if not code:
        raise ValueError("持仓计划缺少 code（股票代码）")
    clean = normalize_triggers(triggers)
    with connect() as conn:
        conn.execute(
            "INSERT INTO fork3_holding_plans(code, core_shares, active_shares, triggers_json, note, updated_at) "
            "VALUES(?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET core_shares=excluded.core_shares, "
            "active_shares=excluded.active_shares, triggers_json=excluded.triggers_json, "
            "note=excluded.note, updated_at=excluded.updated_at",
            (code, float(core_shares or 0), float(active_shares or 0),
             json.dumps(clean, ensure_ascii=False), note or "", _now_iso()))
    return get_plan(code) or {}


def get_plan(code: str) -> Optional[dict]:
    with connect() as conn:
        row = conn.execute("SELECT * FROM fork3_holding_plans WHERE code=?", (code,)).fetchone()
    return _row_to_plan(row) if row is not None else None


def list_plans() -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM fork3_holding_plans ORDER BY code").fetchall()
    return [_row_to_plan(r) for r in rows]


def _row_to_plan(row) -> dict:
    try:
        triggers = json.loads(row["triggers_json"] or "[]")
    except json.JSONDecodeError:
        triggers = []
    return {"code": row["code"], "core_shares": row["core_shares"],
            "active_shares": row["active_shares"], "triggers": triggers,
            "note": row["note"], "updated_at": row["updated_at"]}


def trigger_distances(plan: dict, current_price: Optional[float]) -> list[dict]:
    out = []
    for t in plan.get("triggers", []) or []:
        if not isinstance(t, dict):
            continue
        low = t.get("price_low", t.get("price"))
        high = t.get("price_high", t.get("price", low))
        if low is None:
            continue
        low, high = float(low), float(high)
        if high < low:
            low, high = high, low
        entry = {"label": t.get("label", ""), "price_low": low, "price_high": high,
                 "price": low if low == high else None,
                 "action": t.get("action") or "", "shares": t.get("shares"),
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
    return min(valid, key=lambda d: abs(d["distance"])) if valid else None


def infer_kind(name: str, broker: str = "") -> str:
    text = f"{name or ''} {broker or ''}".lower()
    return "sim" if any(marker in text for marker in SIM_MARKERS) else "real"


def _table_columns(conn, table: str) -> set:
    try:
        return {r[1] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    except Exception:
        return set()


def _kind_overrides(conn) -> dict:
    try:
        return {int(r["account_id"]): str(r["kind"] or "").strip().lower()
                for r in conn.execute("SELECT account_id, kind FROM fork3_account_kind").fetchall()
                if str(r["kind"] or "").strip().lower() in ("real", "sim")}
    except Exception:
        return {}


def _accounts_on(conn) -> list[dict]:
    ensure_account_kind_column(conn)
    cols = _table_columns(conn, "portfolio_accounts")
    if not cols:
        return []
    overrides = _kind_overrides(conn)
    select = ["id", "name"] + [c for c in ("broker", "is_active", "kind") if c in cols]
    try:
        rows = conn.execute(f"SELECT {', '.join(select)} FROM portfolio_accounts ORDER BY id").fetchall()
    except Exception:
        return []
    accounts = []
    for r in rows:
        broker = str(r["broker"] or "") if "broker" in cols else ""
        kind = overrides.get(int(r["id"])) or (
            str(r["kind"]).strip().lower() if "kind" in cols and r["kind"] else None
        ) or infer_kind(str(r["name"] or ""), broker)
        if kind not in ("real", "sim"):
            kind = "real"
        is_active = ("is_active" not in cols) or r["is_active"] not in (0, False, "0")
        accounts.append({"id": int(r["id"]), "name": str(r["name"] or ""), "broker": broker,
                         "kind": kind, "is_simulation": kind == "sim",
                         "is_active": bool(is_active)})
    return accounts


def list_accounts() -> dict:
    with connect() as conn:
        accounts = _accounts_on(conn)
    return {"accounts": accounts,
            "reason": "" if accounts else "暂无组合账户：持仓页建账户后这里会出现。"}


def set_account_kind(account_id: int, kind: str, note: str = "") -> dict:
    kind = str(kind or "").strip().lower()
    if kind not in ("real", "sim"):
        raise ValueError("账户类型只能是 real（真实）或 sim（模拟）")
    with connect() as conn:
        ensure_account_kind_column(conn)
        cols = _table_columns(conn, "portfolio_accounts")
        if cols:
            row = conn.execute("SELECT id FROM portfolio_accounts WHERE id=?",
                               (int(account_id),)).fetchone()
            if row is None:
                raise ValueError(f"账户不存在：id={account_id}")
            if "kind" in cols:
                conn.execute("UPDATE portfolio_accounts SET kind=? WHERE id=?",
                             (kind, int(account_id)))
        conn.execute(
            "INSERT INTO fork3_account_kind(account_id, kind, note, updated_at) VALUES(?,?,?,?) "
            "ON CONFLICT(account_id) DO UPDATE SET kind=excluded.kind, note=excluded.note, "
            "updated_at=excluded.updated_at",
            (int(account_id), kind, note or "", _now_iso()))
    return {"account_id": int(account_id), "kind": kind,
            "is_simulation": kind == "sim", "note": note or ""}


def _real_accounts(conn) -> list[dict]:
    return [a for a in _accounts_on(conn) if a["kind"] == "real" and a["is_active"]]


def _empty_totals() -> dict:
    return {"market_value": 0, "profit": 0, "cash": None, "equity": None, "currency": "CNY"}


def holdings_overview_with_reason() -> dict:
    plans = {p["code"]: p for p in list_plans()}
    with connect() as conn:
        accounts = _real_accounts(conn)
        if not accounts:
            return {"holdings": [], "totals": _empty_totals(),
                    "reason": "未找到真实持仓账户：请在持仓页建含「真实」的账户（如「真实持仓」），"
                              "或用 PUT /api/v1/fork3/holdings/accounts/{id}/kind 标记 kind=real；"
                              "模拟账户不会计入真实持仓。",
                    "real_accounts": []}
        account_ids = [a["id"] for a in accounts]
        positions = _latest_positions(conn, account_ids)
        for code, pos in positions.items():
            if not pos["current_price"]:
                close = _latest_close(conn, code)
                if close:
                    pos["current_price"] = close
                    if pos["shares"]:
                        pos["market_value"] = round(close * pos["shares"], 2)
                    if pos["cost_price"]:
                        pos["profit"] = round((close - pos["cost_price"]) * pos["shares"], 2)
            pos["name"] = _stock_name(conn, code)
        cash = _accounts_cash(conn, account_ids)
        for code in plans:
            if code not in positions:
                positions[code] = {"code": code, "shares": 0, "cost_price": None,
                                   "current_price": _latest_close(conn, code),
                                   "market_value": 0, "profit": 0,
                                   "name": _stock_name(conn, code)}
    result = []
    for code in sorted(positions):
        pos = positions[code]
        plan = plans.get(code, {"core_shares": 0, "active_shares": 0, "triggers": [], "note": ""})
        distances = trigger_distances(plan, pos["current_price"])
        profit_pct = None
        if pos["cost_price"] and pos["current_price"]:
            profit_pct = round((pos["current_price"] - pos["cost_price"]) / pos["cost_price"] * 100, 2)
        result.append({**pos, "profit_pct": profit_pct,
                       "core_shares": plan["core_shares"], "active_shares": plan["active_shares"],
                       "note": plan["note"], "triggers": distances,
                       "nearest_trigger": nearest_trigger(distances)})
    market_value = round(sum(p["market_value"] or 0 for p in result), 2)
    profit = round(sum(p["profit"] or 0 for p in result), 2)
    totals = {"market_value": market_value, "profit": profit, "cash": cash,
              "equity": round(cash + market_value, 2) if cash is not None else None,
              "currency": "CNY"}
    return {"holdings": result, "totals": totals,
            "reason": "" if result else "真实账户暂无持仓记录。",
            "real_accounts": accounts}


def holdings_overview() -> list[dict]:
    return holdings_overview_with_reason()["holdings"]


def _latest_positions(conn, account_ids) -> dict:
    cols = _table_columns(conn, "portfolio_positions")
    if not cols or not account_ids:
        return {}
    placeholders = ",".join("?" for _ in account_ids)
    try:
        rows = conn.execute(
            f"SELECT * FROM portfolio_positions WHERE account_id IN ({placeholders}) AND quantity > 0",
            account_ids).fetchall()
    except Exception:
        return {}

    def col(row, name, default=None):
        return row[name] if name in cols else default

    latest = {}
    for r in rows:
        key = (col(r, "account_id"), col(r, "symbol"),
               col(r, "market", "cn"), col(r, "currency", "CNY"))
        rank = (1 if str(col(r, "cost_method") or "") == "avg" else 0,
                str(col(r, "updated_at") or ""), col(r, "id") or 0)
        if key not in latest or rank >= latest[key][0]:
            latest[key] = (rank, r)
    positions = {}
    for _rank, r in latest.values():
        code = str(col(r, "symbol") or "")
        if not code:
            continue
        qty = float(col(r, "quantity") or 0)
        cost = float(col(r, "total_cost") or 0)
        if not cost and col(r, "avg_cost"):
            cost = float(col(r, "avg_cost")) * qty
        pos = positions.setdefault(code, {"code": code, "shares": 0.0, "cost_price": None,
                                          "current_price": None, "market_value": 0.0,
                                          "profit": 0.0, "_cost": 0.0})
        pos["shares"] += qty
        pos["_cost"] += cost
        last = float(col(r, "last_price") or 0) or None
        if last:
            pos["current_price"] = last
        pos["market_value"] += float(col(r, "market_value_base") or 0)
        pos["profit"] += float(col(r, "unrealized_pnl_base") or 0)
    for pos in positions.values():
        cost = pos.pop("_cost")
        pos["cost_price"] = round(cost / pos["shares"], 3) if pos["shares"] and cost else None
        pos["market_value"] = round(pos["market_value"], 2)
        pos["profit"] = round(pos["profit"], 2)
        if pos["shares"] == int(pos["shares"]):
            pos["shares"] = int(pos["shares"])
    return positions


def _accounts_cash(conn, account_ids) -> Optional[float]:
    cols = _table_columns(conn, "portfolio_daily_snapshots")
    if not {"account_id", "total_cash"} <= cols or not account_ids:
        return None
    placeholders = ",".join("?" for _ in account_ids)
    try:
        rows = conn.execute(
            f"SELECT * FROM portfolio_daily_snapshots WHERE account_id IN ({placeholders})",
            account_ids).fetchall()
    except Exception:
        return None
    if not rows:
        return None
    latest = {}
    for r in rows:
        rank = (str(r["snapshot_date"] or "") if "snapshot_date" in cols else "",
                1 if "cost_method" in cols and str(r["cost_method"] or "") == "avg" else 0,
                r["id"] if "id" in cols else 0)
        aid = int(r["account_id"])
        if aid not in latest or rank >= latest[aid][0]:
            latest[aid] = (rank, float(r["total_cash"] or 0))
    return round(sum(cash for _rank, cash in latest.values()), 2)


def _latest_close(conn, code: str) -> Optional[float]:
    cols = _table_columns(conn, "stock_daily")
    if not {"code", "close"} <= cols:
        return None
    order = "ORDER BY date DESC" if "date" in cols else "ORDER BY id DESC"
    try:
        row = conn.execute(f"SELECT close FROM stock_daily WHERE code=? {order} LIMIT 1",
                           (code,)).fetchone()
    except Exception:
        return None
    return float(row["close"]) if row and row["close"] else None


_NAME_TABLES = ("stock_daily", "stock_info", "stock_names", "securities", "stock_basic")


def _stock_name(conn, code: str) -> str:
    cols = _table_columns(conn, "analysis_history")
    if {"code", "name"} <= cols:
        try:
            row = conn.execute(
                "SELECT name FROM analysis_history WHERE code=? AND name IS NOT NULL "
                "AND name<>'' AND name<>code ORDER BY id DESC LIMIT 1", (code,)).fetchone()
        except Exception:
            row = None
        if row and str(row["name"]).strip() != code:
            return str(row["name"]).strip()
    for table in _NAME_TABLES:
        tcols = _table_columns(conn, table)
        code_col = "code" if "code" in tcols else ("symbol" if "symbol" in tcols else None)
        if not code_col or "name" not in tcols:
            continue
        try:
            row = conn.execute(
                f"SELECT name FROM {table} WHERE {code_col}=? AND name IS NOT NULL "
                f"AND name<>'' AND name<>{code_col} LIMIT 1", (code,)).fetchone()
        except Exception:
            row = None
        if row and str(row["name"]).strip() != code:
            return str(row["name"]).strip()
    try:
        from src.data.stock_mapping import STOCK_NAME_MAP, lookup_static_stock_name

        name = lookup_static_stock_name(code, STOCK_NAME_MAP)
        if name and str(name).strip() != code:
            return str(name).strip()
    except Exception:
        pass
    try:
        from src.data.stock_index_loader import get_index_stock_name

        name = get_index_stock_name(code)
        if name and str(name).strip() != code:
            return str(name).strip()
    except Exception:
        pass
    return code


def plan_prompt_section(code: str, current_price: Optional[float]) -> str:
    plan = get_plan(code)
    if not plan:
        return ""
    lines = ["【持仓与计划（fork3）】", f"- 核心仓 {plan['core_shares']:.0f} 股、活动仓 {plan['active_shares']:.0f} 股"]
    if current_price:
        lines.append(f"- 参考现价 {current_price:.2f} 元")
    for d in trigger_distances(plan, current_price):
        zone = f"{d['price_low']:.2f}" if d["price_low"] == d["price_high"] else \
            f"{d['price_low']:.2f}-{d['price_high']:.2f}"
        extra = (f"，{d['action']}" if d.get("action") else "") + \
            (f" {d['shares']} 股" if d.get("shares") else "")
        if d["inside"]:
            lines.append(f"- 触发点「{d['label']}」{zone} 元{extra}：现价已在区内")
        elif d["distance"] is not None:
            lines.append(f"- 触发点「{d['label']}」{zone} 元{extra}：距现价 {d['distance']:.2f} 元（{d['distance_pct']:.2f}%）")
        else:
            lines.append(f"- 触发点「{d['label']}」{zone} 元{extra}")
    if plan["note"]:
        lines.append(f"- 计划备注：{plan['note']}")
    lines.append("- 结论须与计划对照说明；与计划冲突时并列呈现，不自动更改计划。")
    return "\n".join(lines)
