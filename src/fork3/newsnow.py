# -*- coding: utf-8 -*-
"""fork3 NewsNow 深接：cls-hot + toutiao 拉取、报告引用标注、完整度状态。

现有资讯池已接 NewsNow 模板；这里补 toutiao 并提供可查的引用段落，
拉取失败不阻塞分析。
"""

from __future__ import annotations

import json
import logging
import os
import time
import urllib.request

logger = logging.getLogger(__name__)

SOURCES = [
    {"id": "cls-hot", "name": "财联社热门"},
    {"id": "toutiao", "name": "今日头条"},
]

_cache: dict = {"at": 0.0, "data": None}
_CACHE_TTL = 600


def _base_url() -> str:
    return (os.getenv("NEWSNOW_BASE_URL") or "https://newsnow.busiyi.world").strip().rstrip("/")


def fetch_newsnow(source_id: str, *, limit: int = 15, timeout: float = 10) -> dict:
    url = f"{_base_url()}/api/s?id={source_id}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "DSA-fork3"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="ignore"))
        items = []
        for entry in (payload.get("items") or [])[:limit]:
            title = str(entry.get("title") or "").strip()
            if title:
                items.append({"title": title, "url": str(entry.get("url") or "")})
        return {"id": source_id, "items": items, "error": None}
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] NewsNow fetch failed for %s: %s", source_id, exc)
        return {"id": source_id, "items": [], "error": str(exc)}


def newsnow_snapshot(*, force: bool = False) -> dict:
    now = time.monotonic()
    if not force and _cache["data"] is not None and now - _cache["at"] < _CACHE_TTL:
        return _cache["data"]
    sources = []
    for src in SOURCES:
        result = fetch_newsnow(src["id"])
        sources.append({
            "id": src["id"],
            "name": src["name"],
            "count": len(result["items"]),
            "error": result["error"],
            "items": result["items"],
        })
    data = {"sources": sources}
    _cache.update(at=now, data=data)
    return data


def newsnow_status() -> dict:
    snap = newsnow_snapshot()
    return {"sources": [
        {"id": s["id"], "name": s["name"], "count": s["count"], "error": s["error"]}
        for s in snap["sources"]
    ]}


def newsnow_prompt_section(code: str = "", stock_name: str = "") -> str:
    """热点上下文段落：列引用条目标题+来源；个股关键词命中优先。"""
    snap = newsnow_snapshot()
    lines = []
    keywords = [k for k in (code, stock_name) if k]
    for src in snap["sources"]:
        items = src["items"]
        if not items:
            continue
        matched = [i for i in items if any(k in i["title"] for k in keywords)] if keywords else []
        picked = (matched + [i for i in items if i not in matched])[:5]
        for item in picked:
            mark = "★" if item in matched else "-"
            lines.append(f"{mark} [{src['name']}] {item['title']}")
    if not lines:
        return ""
    return "【NewsNow 热点（fork3 深接，★为与本股相关）】\n" + "\n".join(lines)
