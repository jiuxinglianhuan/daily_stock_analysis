# -*- coding: utf-8 -*-
"""fork3 数据喂入存储：Muse 核实数据推送进来，管线优先消费并标注来源。

同 type+code+date 后写覆盖先写（查询取最新一条），历史版本保留可查。
expires_at 过期条目不再被消费。
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from src.fork3.db import connect

FEED_TYPES = {
    "announcement",
    "sector_rankings",
    "market_breadth",
    "commodity_price",
    "news_item",
    "chip_distribution",
    "financials",
    "peer_snapshot",
    "method_signals",
}

# 缺省有效期（天）
_DEFAULT_TTL_DAYS = {
    "announcement": 3,
    "sector_rankings": 2,
    "market_breadth": 2,
    "commodity_price": 4,
    "news_item": 2,
    "chip_distribution": 3,
    "financials": 30,
    "peer_snapshot": 2,
    "method_signals": 3,
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_dt(value: str) -> Optional[datetime]:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def put_feed_items(items: list[dict[str, Any]]) -> dict:
    """批量写入喂入条目，返回 {accepted, rejected:[{index,error}]}。"""
    accepted = 0
    rejected: list[dict] = []
    now = _now()
    with connect() as conn:
        for idx, item in enumerate(items or []):
            ftype = str(item.get("type") or "").strip()
            if ftype not in FEED_TYPES:
                rejected.append({"index": idx, "error": f"unknown type: {ftype}"})
                continue
            published_at = str(item.get("published_at") or now.isoformat())
            expires_at = str(item.get("expires_at") or "")
            if not expires_at:
                ttl = _DEFAULT_TTL_DAYS.get(ftype, 2)
                base = _parse_dt(published_at) or now
                expires_at = (base + timedelta(days=ttl)).isoformat()
            payload = item.get("payload")
            if not isinstance(payload, dict):
                payload = {}
                # 顶层常用字段并入 payload，方便消费端统一读取
                for key in ("price", "unit", "symbol", "up", "down", "limit_up", "limit_down"):
                    if key in item:
                        payload[key] = item[key]
            conn.execute(
                "INSERT INTO fork3_feed_items(type, code, date, payload_json, title, content, source, "
                "source_url, published_at, expires_at, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (
                    ftype,
                    str(item.get("code") or ""),
                    str(item.get("date") or ""),
                    json.dumps(payload, ensure_ascii=False),
                    str(item.get("title") or ""),
                    str(item.get("content") or ""),
                    str(item.get("source") or ""),
                    str(item.get("source_url") or ""),
                    published_at,
                    expires_at,
                    now.isoformat(),
                ),
            )
            accepted += 1
            # 商品价格同步落 commodity 表，供报告段落与周涨跌计算
            if ftype == "commodity_price":
                symbol = str(item.get("symbol") or payload.get("symbol") or "")
                price = item.get("price", payload.get("price"))
                date = str(item.get("date") or published_at[:10])
                if symbol and price is not None:
                    conn.execute(
                        "INSERT INTO fork3_commodity_prices(symbol, date, price, unit, source) VALUES(?,?,?,?,?) "
                        "ON CONFLICT(symbol, date) DO UPDATE SET price=excluded.price, unit=excluded.unit, "
                        "source=excluded.source",
                        (symbol, date, float(price), str(item.get("unit") or payload.get("unit") or ""),
                         str(item.get("source") or "")),
                    )
            # 方法信号同步落 method_signals 表
            if ftype == "method_signals":
                date = str(item.get("date") or published_at[:10])
                conn.execute(
                    "INSERT INTO fork3_method_signals(date, payload_json, updated_at) VALUES(?,?,?) "
                    "ON CONFLICT(date) DO UPDATE SET payload_json=excluded.payload_json, "
                    "updated_at=excluded.updated_at",
                    (date, json.dumps(payload, ensure_ascii=False), now.isoformat()),
                )
    return {"accepted": accepted, "rejected": rejected}


def _row_to_item(row) -> dict:
    try:
        payload = json.loads(row["payload_json"] or "{}")
    except json.JSONDecodeError:
        payload = {}
    return {
        "id": row["id"],
        "type": row["type"],
        "code": row["code"],
        "date": row["date"],
        "payload": payload,
        "title": row["title"],
        "content": row["content"],
        "source": row["source"],
        "source_url": row["source_url"],
        "published_at": row["published_at"],
        "expires_at": row["expires_at"],
        "created_at": row["created_at"],
    }


def _is_fresh(item: dict, now: Optional[datetime] = None) -> bool:
    expires = _parse_dt(item.get("expires_at") or "")
    if expires is None:
        return True
    return expires >= (now or _now())


def latest_feed(ftype: str, *, code: str = "", date: str = "") -> Optional[dict]:
    """取某 type（+code/date 过滤）最新一条未过期喂入。"""
    sql = "SELECT * FROM fork3_feed_items WHERE type=?"
    params: list[Any] = [ftype]
    if code:
        sql += " AND code=?"
        params.append(code)
    if date:
        sql += " AND date=?"
        params.append(date)
    sql += " ORDER BY id DESC LIMIT 20"
    with connect() as conn:
        rows = conn.execute(sql, params).fetchall()
    for row in rows:
        item = _row_to_item(row)
        if _is_fresh(item):
            return item
    return None


def feed_items_for_code(code: str, *, types: tuple[str, ...] = ("announcement", "news_item"),
                        limit: int = 20) -> list[dict]:
    placeholders = ",".join("?" for _ in types)
    with connect() as conn:
        rows = conn.execute(
            f"SELECT * FROM fork3_feed_items WHERE code=? AND type IN ({placeholders}) "
            "ORDER BY id DESC LIMIT ?",
            (code, *types, limit * 2),
        ).fetchall()
    items = [_row_to_item(r) for r in rows]
    return [i for i in items if _is_fresh(i)][:limit]


def feed_label(item: dict) -> str:
    """报告标注：外部补齐（来源 · 时间）。"""
    source = item.get("source") or "外部喂入"
    published = (item.get("published_at") or "")[:16].replace("T", " ")
    return f"外部补齐（{source} · {published}）" if published else f"外部补齐（{source}）"
