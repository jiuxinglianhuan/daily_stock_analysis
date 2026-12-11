# -*- coding: utf-8 -*-
"""fork3 判断对照账本：DSA 判断 vs Muse 判断 vs 次日实际涨跌。

命中口径（写死，界面注明）：方向判断（买入/持有偏多、卖出/减仓偏空）以
次日涨跌方向为准；「观望」类中性判断在 |次日涨跌幅| <= 1.5% 时算对。
次日实际涨跌幅原样记录，口径可事后校准复算。
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Optional

from src.fork3.db import connect

WATCH_TOLERANCE_PCT = 1.5

_BULLISH = ("买入", "加仓", "持有", "buy", "hold")
_BEARISH = ("卖出", "减仓", "清仓", "sell", "reduce")
_NEUTRAL = ("观望", "等待", "中性", "watch", "wait", "neutral")


def verdict_direction(verdict: str) -> str:
    """把结论词归一为 bullish / bearish / neutral / unknown。"""
    text = (verdict or "").strip().lower()
    if not text:
        return "unknown"
    for word in _NEUTRAL:
        if word in text:
            return "neutral"
    for word in _BULLISH:
        if word in text:
            return "bullish"
    for word in _BEARISH:
        if word in text:
            return "bearish"
    return "unknown"


def judge_hit(direction: str, next_change_pct: Optional[float]) -> Optional[bool]:
    if next_change_pct is None or direction == "unknown":
        return None
    if direction == "neutral":
        return abs(next_change_pct) <= WATCH_TOLERANCE_PCT
    if direction == "bullish":
        return next_change_pct > 0
    if direction == "bearish":
        return next_change_pct < 0
    return None


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def record_dsa_verdict(date: str, code: str, verdict: str, score: Optional[int],
                       close: Optional[float]) -> None:
    with connect() as conn:
        conn.execute(
            "INSERT INTO fork3_judgment_ledger(date, code, dsa_verdict, dsa_score, close, updated_at) "
            "VALUES(?,?,?,?,?,?) ON CONFLICT(date, code) DO UPDATE SET dsa_verdict=excluded.dsa_verdict, "
            "dsa_score=excluded.dsa_score, close=COALESCE(excluded.close, fork3_judgment_ledger.close), "
            "updated_at=excluded.updated_at",
            (date, code, verdict or "", score, close, _now_iso()),
        )


def record_claude_view(date: str, code: str, view: str, direction: str = "") -> None:
    direction = direction or verdict_direction(view)
    with connect() as conn:
        conn.execute(
            "INSERT INTO fork3_judgment_ledger(date, code, claude_view, claude_direction, updated_at) "
            "VALUES(?,?,?,?,?) ON CONFLICT(date, code) DO UPDATE SET claude_view=excluded.claude_view, "
            "claude_direction=excluded.claude_direction, updated_at=excluded.updated_at",
            (date, code, view or "", direction, _now_iso()),
        )


def settle_next_change(date: str, code: str, next_change_pct: float) -> dict:
    """写入次日涨跌幅并结算双方命中。"""
    with connect() as conn:
        row = conn.execute(
            "SELECT dsa_verdict, claude_direction, claude_view FROM fork3_judgment_ledger "
            "WHERE date=? AND code=?",
            (date, code),
        ).fetchone()
        if row is None:
            return {"settled": False, "reason": "no ledger row"}
        hit_dsa = judge_hit(verdict_direction(row["dsa_verdict"]), next_change_pct)
        claude_dir = row["claude_direction"] or verdict_direction(row["claude_view"])
        hit_claude = judge_hit(claude_dir, next_change_pct)
        conn.execute(
            "UPDATE fork3_judgment_ledger SET next_change_pct=?, hit_dsa=?, hit_claude=?, updated_at=? "
            "WHERE date=? AND code=?",
            (
                next_change_pct,
                None if hit_dsa is None else int(hit_dsa),
                None if hit_claude is None else int(hit_claude),
                _now_iso(),
                date,
                code,
            ),
        )
    return {"settled": True, "hit_dsa": hit_dsa, "hit_claude": hit_claude}


def settle_from_stock_daily() -> int:
    """用 stock_daily 收盘价自动结算未结算行（次日涨跌 = 下一交易日 pct_chg）。"""
    settled = 0
    with connect() as conn:
        try:
            rows = conn.execute(
                "SELECT date, code FROM fork3_judgment_ledger WHERE next_change_pct IS NULL"
            ).fetchall()
        except Exception:
            return 0
        pending = [(r["date"], r["code"]) for r in rows]
        for date, code in pending:
            try:
                nxt = conn.execute(
                    "SELECT pct_chg FROM stock_daily WHERE code=? AND date>? ORDER BY date ASC LIMIT 1",
                    (code, date),
                ).fetchone()
            except Exception:
                nxt = None
            if nxt is not None and nxt["pct_chg"] is not None:
                if settle_next_change(date, code, float(nxt["pct_chg"])).get("settled"):
                    settled += 1
    return settled


def ledger_overview(limit: int = 30) -> dict:
    settle_from_stock_daily()
    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM fork3_judgment_ledger ORDER BY date DESC, code ASC LIMIT ?",
            (limit,),
        ).fetchall()
        agg = conn.execute(
            "SELECT COUNT(*) AS total, "
            "SUM(CASE WHEN hit_dsa IS NOT NULL THEN 1 ELSE 0 END) AS dsa_total, "
            "SUM(CASE WHEN hit_dsa=1 THEN 1 ELSE 0 END) AS dsa_hits, "
            "SUM(CASE WHEN hit_claude IS NOT NULL THEN 1 ELSE 0 END) AS claude_total, "
            "SUM(CASE WHEN hit_claude=1 THEN 1 ELSE 0 END) AS claude_hits "
            "FROM fork3_judgment_ledger"
        ).fetchone()
    recent = [
        {
            "date": r["date"],
            "code": r["code"],
            "dsa_verdict": r["dsa_verdict"],
            "dsa_score": r["dsa_score"],
            "claude_view": r["claude_view"],
            "close": r["close"],
            "next_change_pct": r["next_change_pct"],
            "hit_dsa": None if r["hit_dsa"] is None else bool(r["hit_dsa"]),
            "hit_claude": None if r["hit_claude"] is None else bool(r["hit_claude"]),
        }
        for r in rows
    ]
    dsa_total = agg["dsa_total"] or 0
    claude_total = agg["claude_total"] or 0
    return {
        "tolerance_pct": WATCH_TOLERANCE_PCT,
        "summary": {
            "total": agg["total"] or 0,
            "dsa_hits": agg["dsa_hits"] or 0,
            "dsa_total": dsa_total,
            "claude_hits": agg["claude_hits"] or 0,
            "claude_total": claude_total,
            "dsa_hit_rate": round((agg["dsa_hits"] or 0) / dsa_total, 4) if dsa_total else None,
            "claude_hit_rate": round((agg["claude_hits"] or 0) / claude_total, 4) if claude_total else None,
        },
        "recent": recent,
    }


_DIRECTION_HINT = re.compile(r"(买入|加仓|持有|观望|等待|卖出|减仓|清仓)")
