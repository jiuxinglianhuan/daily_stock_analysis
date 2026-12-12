# -*- coding: utf-8 -*-
"""fork3 公告轮询后台线程：交易时段每 15 分钟、盘后每小时（间隔可配）。

环境变量：FORK3_ANNOUNCE_POLL_ENABLED（默认 true）、
FORK3_ANNOUNCE_POLL_MINUTES（交易时段间隔，默认 15）。
"""

from __future__ import annotations

import logging
import os
import threading
import time
from datetime import datetime

logger = logging.getLogger(__name__)

_started = False
_lock = threading.Lock()


def _poll_interval_seconds() -> float:
    try:
        minutes = float(os.getenv("FORK3_ANNOUNCE_POLL_MINUTES", "15"))
    except ValueError:
        minutes = 15
    now = datetime.now()
    trading = now.weekday() < 5 and (
        (9, 15) <= (now.hour, now.minute) <= (11, 35)
        or (12, 55) <= (now.hour, now.minute) <= (15, 10)
    )
    return max(60.0, minutes * 60) if trading else 3600.0


def _loop() -> None:
    # 启动后先等 60 秒，避免与冷启动抢资源
    time.sleep(60)
    while True:
        try:
            from src.fork3.announcements import poll_announcements
            from src.fork3.overview import watchlist_codes

            codes = watchlist_codes()
            if codes:
                result = poll_announcements(codes)
                if result["new"]:
                    logger.info(
                        "[fork3] announcement poll: %d new, %d pushed",
                        result["new"], result["pushed"],
                    )
        except Exception as exc:  # noqa: BLE001
            logger.warning("[fork3] announcement poll loop failed: %s", exc)
        time.sleep(_poll_interval_seconds())


def start_announcement_poller() -> None:
    global _started
    if os.getenv("FORK3_ANNOUNCE_POLL_ENABLED", "true").strip().lower() in ("false", "0", "no"):
        logger.info("[fork3] announcement poller disabled by env")
        return
    with _lock:
        if _started:
            return
        _started = True
    threading.Thread(target=_loop, name="fork3-announcement-poller", daemon=True).start()
    logger.info("[fork3] announcement poller started")
    try:
        from src.fork3.watch_engine import start_watch_engine

        start_watch_engine()
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] watch engine start failed: %s", exc)
