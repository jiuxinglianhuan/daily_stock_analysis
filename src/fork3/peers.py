# -*- coding: utf-8 -*-
"""fork3 同行对比：相对强弱 = 个股涨跌 − 同行中位涨跌（stock_daily + 喂入兜底）。"""

from __future__ import annotations

import json
import statistics
from datetime import datetime, timezone
from typing import Optional

from src.fork3.db import connect
from src.fork3.feed_store import latest_feed

DEFAULT_PEER_GROUPS = {
    "000657": [
        {"code": "600549", "name": "厦门钨业"},
        {"code": "002378", "name": "章源钨业"},
        {"code": "002842", "name": "翔鹭钨业"},
    ],
    "000831": [
        {"code": "600111", "name": "北方稀土"},
        {"code": "600392", "name": "盛和资源"},
        {"code": "000795", "name": "英洛华"},
    ],
}


def get_peer_group(code: str) -> list[dict]:
    with connect() as conn:
        row = conn.execute(
            "SELECT peers_json FROM fork3_peer_groups WHERE code=?", (code,)
        ).fetchone()
    if row:
        try:
            return json.loads(row["peers_json"] or "[]")
        except json.JSONDecodeError:
            return []
    return list(DEFAULT_PEER_GROUPS.get(code, []))


def set_peer_group(code: str, peers: list[dict]) -> list[dict]:
    clean = [{"code": str(p.get("code") or ""), "name": str(p.get("name") or "")}
             for p in peers or [] if p.get("code")]
    with connect() as conn:
        conn.execute(
            "INSERT INTO fork3_peer_groups(code, peers_json, updated_at) VALUES(?,?,?) "
            "ON CONFLICT(code) DO UPDATE SET peers_json=excluded.peers_json, updated_at=excluded.updated_at",
            (code, json.dumps(clean, ensure_ascii=False), datetime.now(timezone.utc).isoformat()),
        )
    return clean


def _latest_pct_chg(code: str) -> Optional[float]:
    return _latest_daily(code)[0]


def _latest_daily(code: str) -> tuple[Optional[float], Optional[str]]:
    """最新涨跌 + 它是哪一天的（过期要能标时间，不拿横线糊弄）。"""
    with connect() as conn:
        try:
            row = conn.execute(
                "SELECT date, pct_chg FROM stock_daily WHERE code=? AND pct_chg IS NOT NULL "
                "ORDER BY date DESC LIMIT 1",
                (code,),
            ).fetchone()
        except Exception:
            row = None
    if not row:
        return None, None
    return float(row["pct_chg"]), str(row["date"]) if row["date"] else None


def _is_stale(day: Optional[str]) -> bool:
    if not day:
        return True
    try:
        from datetime import date as _date

        return (_date.today() - _date.fromisoformat(str(day)[:10])).days > 4
    except ValueError:
        return True


def peer_snapshot(code: str) -> dict:
    peers = get_peer_group(code)
    feed = latest_feed("peer_snapshot", code=code)
    feed_map = {}
    if feed:
        for p in (feed["payload"].get("peers") or []):
            if isinstance(p, dict) and p.get("code"):
                feed_map[str(p["code"])] = p.get("change_pct")
    peer_rows = []
    changes = []
    peer_dates = []
    for peer in peers:
        change, change_date = _latest_daily(peer["code"])
        source = "stock_daily"
        if change is None and feed_map.get(peer["code"]) is not None:
            change = float(feed_map[peer["code"]])
            source = "外部补齐"
        if change is not None:
            changes.append(change)
            if change_date:
                peer_dates.append(change_date)
        peer_rows.append({"code": peer["code"], "name": peer.get("name", ""),
                          "change_pct": change, "date": change_date,
                          "source": source if change is not None else "missing"})
    own, own_date = _latest_daily(code)
    data_date = max([d for d in peer_dates + ([own_date] if own_date else [])], default=None)
    median = round(statistics.median(changes), 2) if changes else None
    relative = round(own - median, 2) if own is not None and median is not None else None
    return {
        "code": code,
        "date": data_date,
        "stale": _is_stale(data_date),
        "change_pct": own,
        "peers": peer_rows,
        "median_change_pct": median,
        "relative_strength": relative,
    }


def peers_overview(codes: list[str]) -> list[dict]:
    return [peer_snapshot(code) for code in codes if get_peer_group(code)]


def peer_prompt_section(code: str) -> str:
    snap = peer_snapshot(code)
    if not snap["peers"]:
        return ""
    lines = ["【同行对比（fork3）】"]
    if snap["change_pct"] is not None:
        lines.append(f"- 本股当日涨跌 {snap['change_pct']:+.2f}%")
    for peer in snap["peers"]:
        if peer["change_pct"] is not None:
            lines.append(f"- {peer['name']}({peer['code']}) {peer['change_pct']:+.2f}%")
    if snap["median_change_pct"] is not None:
        lines.append(f"- 同行中位 {snap['median_change_pct']:+.2f}%")
    if snap["relative_strength"] is not None:
        lines.append(f"- 相对强弱 {snap['relative_strength']:+.2f} 个百分点（正=强于同行）")
    return "\n".join(lines) if len(lines) > 1 else ""
