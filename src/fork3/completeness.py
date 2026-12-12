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

# fork34：每项缺失时给可执行的修复路径（谁补、怎么补），数据健康页直接展示。
ITEM_LABELS = {
    "quote": "行情价格", "news": "新闻", "announcement": "公告", "chip": "筹码",
    "financials": "财务指标", "technical": "技术指标", "sector": "板块",
    "breadth": "涨跌家数", "commodity": "商品价格", "peers": "同行对比",
}
FIX_HINTS = {
    "quote": "行情源暂时没拿到：等下一轮分析自动重试，或在设置→数据源检查行情源是否可用。",
    "news": "新闻没拉到：检查 NewsNow 是否在运行（数据健康页看新闻源状态），恢复后下轮分析自动补。",
    "announcement": "公告没拉到：公告轮询每 15 分钟自动重试，也可在总览点公告区手动刷新。",
    "chip": "筹码是估算口径（Tushare 筹码接口无权限）：只能看估算，别当真实筹码用；不用修。",
    "financials": "财务指标不全：东财接口被代理拦时自动降级，等网络恢复或下一轮分析重试。",
    "technical": "技术指标当天用盘中价叠加属正常（与收盘结算有微差）；整项缺失时等当日 K 线落库后重跑分析。",
    "sector": "板块数据缺失：等 Muse 推送 sector_rankings 后自动补齐，或下一轮分析重试。",
    "breadth": "涨跌家数缺失：等 Muse 推送 market_breadth 后自动补齐。",
    "commodity": "商品价格未喂入：由 Muse 每日把钨精矿/APT/镨钕价格喂进来（feed commodity），喂入后自动显示。",
    "peers": "同行对比缺失：同行股票日线没更新到，等行情落库；同行名单可在持仓计划里维护。",
}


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
             "source": r["source"], "detail": r["detail"],
             "label": ITEM_LABELS.get(r["item"], r["item"]),
             "fix_hint": FIX_HINTS.get(r["item"], "") if r["status"] in ("missing", "estimate") else ""}
            for r in rows
        ],
        "fix_hints": FIX_HINTS,
        "item_labels": ITEM_LABELS,
    }
