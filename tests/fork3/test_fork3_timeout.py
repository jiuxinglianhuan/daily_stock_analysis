# -*- coding: utf-8 -*-
"""fork3 超时误杀修复测试：prefetch 慢不占槽、不吃个股预算。"""

import threading
import time


def test_slow_prefetch_does_not_block_or_cancel_first_stock():
    from src.core.pipeline import _DaemonThreadStockExecutor

    executor = _DaemonThreadStockExecutor(timeout_seconds=1.0, max_workers=1)
    release_prefetch = threading.Event()
    try:
        # prefetch 挂住（独立预算 0.3s 后放弃）
        prefetch = executor.submit_prefetch(
            lambda _code: release_prefetch.wait(timeout=5), timeout_seconds=0.3
        )
        assert prefetch is not None
        # 个股应立即拿到槽位并在自己预算内完成，不等 prefetch
        started = time.monotonic()
        future = executor.submit(lambda code: f"done-{code}", "000831")
        assert future.result(timeout=2) == "done-000831"
        assert time.monotonic() - started < 0.9
        # prefetch future 在自己预算到期后完成（放弃），不取消任何个股
        assert prefetch.result(timeout=2) is None
    finally:
        release_prefetch.set()
        executor.shutdown(wait=False, cancel_futures=True)


def test_stock_deadline_starts_at_dispatch_not_submit():
    from src.core.pipeline import _DaemonThreadStockExecutor

    executor = _DaemonThreadStockExecutor(timeout_seconds=0.6, max_workers=1)
    release_first = threading.Event()
    try:
        def _first(code):
            release_first.wait(timeout=5)
            return code

        first = executor.submit(_first, "FIRST")
        # 第二只排队等待，deadline 不应从 submit 起算
        second = executor.submit(lambda code: code, "SECOND")
        time.sleep(0.4)
        release_first.set()
        assert first.result(timeout=2) == "FIRST"
        assert second.result(timeout=2) == "SECOND"
    finally:
        release_first.set()
        executor.shutdown(wait=False, cancel_futures=True)
