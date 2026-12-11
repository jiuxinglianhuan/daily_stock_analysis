# -*- coding: utf-8 -*-
"""fork3 数据完整度：每只票逐项状态 measured/feed/estimate/missing。"""

from __future__ import annotations

from datetime import datetime, timezone

from src.fork3.db import connect

ITEMS = [
    "quote", "news", "announcement", "chip", "financials",
    "technical", "sector", "breadth", "commodity", "peers",
]
STATUSES = ("measured", "feed", "estimate", "missing")


def record_completeness(date: str, code: str, items: dict[str, dict]) -> None:
    """items: {item: {status, source, detail}}"""
    now = datetime.now(timezone.utc).isoformat()
    with connect() as conn:
        for item, info in (items or {}).items():
            status = info.get("status", "missing")
            if status not in STATUSES:
                status = "missing"
            conn.execute(
                "INSERT INTO fork3_completeness(date, code, item, status, source, detail, updated_at) "
                "VALUES(?,?,?,?,?,?,?) ON CONFLICT(date, code, item) DO UPDATE SET "
                "status=excluded.status, source=excluded.source, detail=excluded.detail, "
                "updated_at=excluded.updated_at",
                (date, code, item, status, str(info.get("source") or ""),
                 str(info.get("detail") or ""), now),
            )


def completeness_for_date(date: str) -> dict:
    with connect() as conn:
        rows = conn.execute(
            "SELECT code, item, status, source, detail FROM fork3_completeness "
            "WHERE date=? ORDER BY code, item",
            (date,),
        ).fetchall()
    codes = sorted({r["code"] for r in rows})
    counts = {status: 0 for status in STATUSES}
    for r in rows:
        if r["status"] in counts:
            counts[r["status"]] += 1
    return {
        "date": date,
        "codes": codes,
        "counts": counts,
        "empty": not rows,
        "reason": "" if rows else
        f"{date} 暂无数据完整度记录：当日分析未运行或完整度尚未落库。",
        "items": [
            {"code": r["code"], "item": r["item"], "status": r["status"],
             "source": r["source"], "detail": r["detail"]}
            for r in rows
        ],
    }
