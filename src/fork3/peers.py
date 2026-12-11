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
    with connect() as conn:
        try:
            row = conn.execute(
                "SELECT pct_chg FROM stock_daily WHERE code=? AND pct_chg IS NOT NULL "
                "ORDER BY date DESC LIMIT 1",
                (code,),
            ).fetchone()
        except Exception:
            row = None
    return float(row["pct_chg"]) if row else None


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
    for peer in peers:
        change = _latest_pct_chg(peer["code"])
        source = "stock_daily"
        if change is None and feed_map.get(peer["code"]) is not None:
            change = float(feed_map[peer["code"]])
            source = "外部补齐"
        if change is not None:
            changes.append(change)
        peer_rows.append({"code": peer["code"], "name": peer.get("name", ""),
                          "change_pct": change, "source": source if change is not None else "missing"})
    own = _latest_pct_chg(code)
    median = round(statistics.median(changes), 2) if changes else None
    relative = round(own - median, 2) if own is not None and median is not None else None
    return {
        "code": code,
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
