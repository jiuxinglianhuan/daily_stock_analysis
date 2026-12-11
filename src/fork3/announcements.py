# -*- coding: utf-8 -*-
"""fork3 公告监控：巨潮资讯轮询自选股公告，关键词分级，Bark 全推（用户决策），
并自动转为 announcement 喂入条目供 18:00 分析消费。失败只提示不阻塞。
"""

from __future__ import annotations

import json
import logging
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from typing import Optional

from src.fork3.bark_sender import send_bark
from src.fork3.db import connect
from src.fork3.feed_store import put_feed_items

logger = logging.getLogger(__name__)

HIGH_PRIORITY_KEYWORDS = [
    "资产注入", "重大资产重组", "重组", "停牌", "复牌", "减持", "增持", "解禁",
    "业绩预告", "业绩快报", "诉讼", "仲裁", "问询函", "关注函", "立案", "处罚",
    "回购", "股权激励", "定增", "非公开发行", "可转债", "分红", "送转",
]

_CNINFO_QUERY = "https://www.cninfo.com.cn/new/hisAnnouncement/query"
_CNINFO_SEARCH = "https://www.cninfo.com.cn/new/information/topSearch/query"
_HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; DSA-fork3)",
    "Content-Type": "application/x-www-form-urlencoded",
    "Accept": "application/json",
}


def classify_announcement(title: str) -> tuple[str, list[str]]:
    hits = [kw for kw in HIGH_PRIORITY_KEYWORDS if kw in (title or "")]
    return ("high" if hits else "normal"), hits


def _http_post_form(url: str, form: dict, timeout: float = 15) -> Optional[dict]:
    data = urllib.parse.urlencode(form).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=_HEADERS, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8", errors="ignore"))
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] cninfo request failed: %s", exc)
        return None


def _org_id(code: str) -> str:
    payload = _http_post_form(_CNINFO_SEARCH, {"keyWord": code, "maxNum": 10})
    if isinstance(payload, list):
        for entry in payload:
            if str(entry.get("code")) == code and entry.get("orgId"):
                return str(entry["orgId"])
    return ""


def fetch_cninfo_announcements(code: str, *, page_size: int = 20) -> list[dict]:
    """拉取单只股票最新公告；失败返回空列表（降级）。"""
    column = "sse" if code.startswith(("6", "9")) else "szse"
    org_id = _org_id(code)
    stock_param = f"{code},{org_id}" if org_id else code
    payload = _http_post_form(_CNINFO_QUERY, {
        "pageNum": 1,
        "pageSize": page_size,
        "column": column,
        "tabName": "fulltext",
        "plate": "",
        "stock": stock_param,
        "searchkey": "",
        "secid": "",
        "category": "",
        "trade": "",
        "seDate": "",
        "sortName": "",
        "sortType": "",
        "isHLtitle": "true",
    })
    if not payload:
        return []
    out = []
    for entry in payload.get("announcements") or []:
        title = str(entry.get("announcementTitle") or "").replace("<em>", "").replace("</em>", "")
        ts_ms = entry.get("announcementTime")
        published = ""
        if ts_ms:
            try:
                published = datetime.fromtimestamp(
                    int(ts_ms) / 1000, tz=timezone.utc
                ).astimezone().isoformat()
            except (ValueError, OSError):
                published = ""
        adjunct = str(entry.get("adjunctUrl") or "")
        url = f"https://static.cninfo.com.cn/{adjunct}" if adjunct else ""
        if title:
            out.append({"code": code, "title": title, "url": url, "published_at": published})
    return out


def store_announcements(items: list[dict], *, push: bool = True) -> dict:
    """入库去重；新公告全推 Bark 并转喂入。返回 {new, pushed, items}。"""
    now = datetime.now(timezone.utc).isoformat()
    new_items = []
    with connect() as conn:
        for item in items:
            priority, keywords = classify_announcement(item["title"])
            cur = conn.execute(
                "INSERT OR IGNORE INTO fork3_announcements"
                "(code, title, url, published_at, keywords, priority, source, created_at) "
                "VALUES(?,?,?,?,?,?,?,?)",
                (item["code"], item["title"], item.get("url", ""), item.get("published_at", ""),
                 ",".join(keywords), priority, item.get("source", "cninfo"), now),
            )
            if cur.rowcount > 0:
                new_items.append({**item, "priority": priority, "keywords": keywords, "id": cur.lastrowid})
    pushed = 0
    for item in new_items:
        try:
            put_feed_items([{
                "type": "announcement",
                "code": item["code"],
                "title": item["title"],
                "content": item["title"],
                "source": "巨潮资讯",
                "source_url": item.get("url", ""),
                "published_at": item.get("published_at") or now,
            }])
        except Exception as exc:  # noqa: BLE001
            logger.warning("[fork3] announcement feed conversion failed: %s", exc)
        if push:
            prefix = "【重要公告】" if item["priority"] == "high" else "【公告】"
            ok = send_bark(f"{prefix}{item['code']}", item["title"], url=item.get("url", ""))
            if ok:
                pushed += 1
                with connect() as conn:
                    conn.execute(
                        "UPDATE fork3_announcements SET pushed_at=? WHERE id=?",
                        (datetime.now(timezone.utc).isoformat(), item["id"]),
                    )
    return {"new": len(new_items), "pushed": pushed, "items": new_items}


def poll_announcements(codes: list[str], *, push: bool = True) -> dict:
    """轮询全部自选股公告。单只失败不影响其他。"""
    total_new = 0
    total_pushed = 0
    errors: dict[str, str] = {}
    for code in codes:
        try:
            items = fetch_cninfo_announcements(code)
            result = store_announcements(items, push=push)
            total_new += result["new"]
            total_pushed += result["pushed"]
        except Exception as exc:  # noqa: BLE001
            errors[code] = str(exc)
            logger.warning("[fork3] announcement poll failed for %s: %s", code, exc)
    return {"new": total_new, "pushed": total_pushed, "errors": errors}


def recent_announcements(code: str = "", days: int = 7, limit: int = 50) -> list[dict]:
    sql = "SELECT * FROM fork3_announcements WHERE created_at >= datetime('now', ?)"
    params: list = [f"-{int(days)} days"]
    if code:
        sql += " AND code=?"
        params.append(code)
    sql += " ORDER BY id DESC LIMIT ?"
    params.append(limit)
    with connect() as conn:
        rows = conn.execute(sql, params).fetchall()
    return [
        {
            "id": r["id"], "code": r["code"], "title": r["title"], "url": r["url"],
            "published_at": r["published_at"], "keywords": r["keywords"],
            "priority": r["priority"], "pushed_at": r["pushed_at"], "source": r["source"],
        }
        for r in rows
    ]


def announcement_prompt_section(code: str) -> str:
    items = recent_announcements(code=code, days=3, limit=10)
    if not items:
        return ""
    lines = ["【近期公告（fork3 公告监控 · 巨潮资讯）】"]
    for item in items:
        mark = "★" if item["priority"] == "high" else "-"
        lines.append(f"{mark} {item['published_at'][:10]} {item['title']}")
    return "\n".join(lines)
