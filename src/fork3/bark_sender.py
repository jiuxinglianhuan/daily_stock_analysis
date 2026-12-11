# -*- coding: utf-8 -*-
"""fork3 Bark 推送：配置 BARK_URL（如 https://tx.example.top）+ BARK_KEY 走 .env，不进仓库。"""

from __future__ import annotations

import logging
import os
import urllib.parse
import urllib.request

logger = logging.getLogger(__name__)


def bark_configured() -> bool:
    return bool(os.getenv("BARK_URL") and os.getenv("BARK_KEY"))


def send_bark(title: str, body: str, *, url: str = "", retries: int = 2) -> bool:
    base = (os.getenv("BARK_URL") or "").rstrip("/")
    key = os.getenv("BARK_KEY") or ""
    if not base or not key:
        logger.info("[fork3] Bark not configured, skipping push: %s", title)
        return False
    path = "/{}/{}/{}".format(
        urllib.parse.quote(key, safe=""),
        urllib.parse.quote(title, safe=""),
        urllib.parse.quote(body, safe=""),
    )
    if url:
        path += "?url=" + urllib.parse.quote(url, safe="")
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(base + path, headers={"User-Agent": "DSA-fork3"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                if resp.status == 200:
                    return True
        except Exception as exc:  # noqa: BLE001 - push failure must not break main flow
            logger.warning("[fork3] Bark push failed (attempt %d): %s", attempt + 1, exc)
    return False
