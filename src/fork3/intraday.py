# -*- coding: utf-8 -*-
"""fork34 盘中结论：Muse 盘中检查写入，总览显示最新结论+时间。"""

from __future__ import annotations

from datetime import datetime, timezone

from src.fork3.db import connect


def add_intraday_note(content: str, *, code: str = "", name: str = "",
                      title: str = "", verdict: str = "") -> dict:
    content = str(content or "").strip()
    if not content:
        raise ValueError("盘中结论内容不能为空")
    now = datetime.now(timezone.utc).isoformat()
    with connect() as conn:
        cur = conn.execute(
            "INSERT INTO fork3_intraday_notes(code, name, title, content, verdict, created_at) "
            "VALUES(?,?,?,?,?,?)",
            (str(code or "").strip(), str(name or "").strip(),
             str(title or "").strip(), content, str(verdict or "").strip(), now))
        note_id = cur.lastrowid
    return {"id": note_id, "created_at": now}


def latest_intraday_notes(limit: int = 5) -> list[dict]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM fork3_intraday_notes ORDER BY id DESC LIMIT ?",
            (max(1, min(int(limit or 5), 50)),)).fetchall()
    return [dict(r) for r in rows]
