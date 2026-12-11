# -*- coding: utf-8 -*-
"""fork3 总览组装 + 结构化报告摘要 + fork3 设置（默认首页等）。"""

from __future__ import annotations

import os
from datetime import date, datetime, timezone
from typing import Optional

from src.fork3.db import connect


def get_setting(key: str, default: str = "") -> str:
    with connect() as conn:
        row = conn.execute("SELECT value FROM fork3_settings WHERE key=?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(key: str, value: str) -> None:
    with connect() as conn:
        conn.execute(
            "INSERT INTO fork3_settings(key, value, updated_at) VALUES(?,?,?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
            (key, value, datetime.now(timezone.utc).isoformat()),
        )


def watchlist_codes() -> list[str]:
    raw = os.getenv("STOCK_LIST", "")
    codes = [c.strip() for c in raw.replace("，", ",").split(",") if c.strip()]
    if codes:
        return codes
    try:
        from src.config import get_config

        return list(get_config().stock_list or [])
    except Exception:
        return []


def reports_summary(day: str) -> list[dict]:
    """当日每只票最新一条 analysis_history 结论 + stock_daily 收盘/涨跌。"""
    out = []
    with connect() as conn:
        try:
            rows = conn.execute(
                "SELECT code, name, sentiment_score, operation_advice, MAX(id) AS max_id "
                "FROM analysis_history WHERE date(created_at)=? GROUP BY code",
                (day,),
            ).fetchall()
        except Exception:
            rows = []
        for row in rows:
            close = change = None
            try:
                daily = conn.execute(
                    "SELECT close, pct_chg FROM stock_daily WHERE code=? AND date<=? "
                    "ORDER BY date DESC LIMIT 1",
                    (row["code"], day),
                ).fetchone()
            except Exception:
                daily = None
            if daily:
                close, change = daily["close"], daily["pct_chg"]
            out.append({
                "code": row["code"],
                "name": row["name"] or row["code"],
                "verdict": row["operation_advice"] or "",
                "score": row["sentiment_score"],
                "close": close,
                "change_pct": change,
            })
    return sorted(out, key=lambda x: x["code"])


def market_review_summary(day: str) -> dict:
    from src.fork3.feed_store import latest_feed

    breadth = latest_feed("market_breadth", date=day) or latest_feed("market_breadth")
    sector = latest_feed("sector_rankings", date=day) or latest_feed("sector_rankings")
    reasons = []
    if not breadth:
        reasons.append("暂无涨跌家数数据（等待 Muse 推送 market_breadth）")
    if not sector:
        reasons.append("暂无板块排行数据（等待 Muse 推送 sector_rankings）")
    return {
        "date": day,
        "empty": not breadth and not sector,
        "breadth": breadth["payload"] if breadth else {},
        "breadth_source": breadth["source"] if breadth else "",
        "sector_rankings": sector["payload"] if sector else {},
        "sector_source": sector["source"] if sector else "",
        "reason": "；".join(reasons),
    }


def build_overview(day: Optional[str] = None) -> dict:
    from src.fork3.announcements import recent_announcements
    from src.fork3.commodity import commodity_overview
    from src.fork3.completeness import completeness_for_date
    from src.fork3.holdings import holdings_overview_with_reason
    from src.fork3.ledger import ledger_overview
    from src.fork3.newsnow import newsnow_status
    from src.fork3.peers import peers_overview

    day = day or date.today().isoformat()
    codes = watchlist_codes()
    holdings_info = holdings_overview_with_reason()
    return {
        "date": day,
        "reports_summary": reports_summary(day),
        "holdings": holdings_info["holdings"],
        "holdings_totals": holdings_info.get("totals") or {},
        "holdings_reason": holdings_info["reason"],
        "real_accounts": holdings_info["real_accounts"],
        "ledger": ledger_overview(limit=15),
        "completeness": completeness_for_date(day),
        "announcements": recent_announcements(days=3, limit=20),
        "commodities": commodity_overview(),
        "peers": peers_overview(codes),
        "newsnow": newsnow_status(),
    }
