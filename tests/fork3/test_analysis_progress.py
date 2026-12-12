# -*- coding: utf-8 -*-
"""fork34 分析执行进度：阶段映射 + 流水线登记表 + 聚合快照。"""

from __future__ import annotations

import pytest

from src.fork3 import analysis_progress as ap


@pytest.fixture(autouse=True)
def _reset_registry():
    ap.reset_for_tests()
    yield
    ap.reset_for_tests()


def test_stage_mapping_covers_pipeline_messages():
    assert ap.stage_for("pending", 0, None) == "queued"
    assert ap.stage_for("processing", 12, "000657：正在准备分析任务") == "data"
    assert ap.stage_for("processing", 18, "000657：正在获取行情与筹码数据") == "data"
    assert ap.stage_for("processing", 32, "中钨高新：正在聚合基本面与趋势数据") == "indicators"
    assert ap.stage_for("processing", 46, "中钨高新：正在检索新闻与舆情") == "news"
    assert ap.stage_for("processing", 64, "中钨高新：正在请求 LLM 生成报告") == "ai"
    assert ap.stage_for("processing", 97, "中钨高新：正在保存分析报告") == "report"
    assert ap.stage_for("completed", 100, "分析完成") == "done"
    assert ap.stage_for("failed", 40, "分析失败") == "failed"
    assert ap.stage_label("ai") == "AI分析"
    assert ap.stage_label("queued") == "排队"


def test_registry_run_lifecycle_and_snapshot(monkeypatch):
    # 队列里没有任务时，快照只反映流水线登记表
    monkeypatch.setattr(
        "src.services.task_queue.get_task_queue",
        lambda: type("Q", (), {"list_all_tasks": lambda self, limit=100: []})(),
    )
    ap.begin_run(["000657", "000831"], source="scheduled")
    ap.update_stock("000657", 46, "中钨高新：正在检索新闻与舆情")

    snap = ap.progress_snapshot()
    assert snap["running"] is True
    assert snap["total"] == 2
    assert snap["completed_count"] == 0
    assert snap["current_code"] == "000657"
    assert snap["current_name"] == "中钨高新"
    assert snap["stage"] == "news"
    assert snap["stage_label"] == "新闻公告"

    ap.finish_stock("000657", True)
    ap.finish_stock("000831", False, "数据源超时")
    ap.end_run()

    snap = ap.progress_snapshot()
    assert snap["running"] is False
    assert snap["completed_count"] == 1
    assert snap["failed_count"] == 1
    assert snap["error"] == "数据源超时"
    assert snap["finished_at"] is not None
    failed = [t for t in snap["tasks"] if t["status"] == "failed"][0]
    assert failed["stage_label"] == "失败"


def test_update_stock_ignores_unknown_code():
    ap.begin_run(["000657"])
    ap.update_stock("999999", 50, "不存在：正在分析")
    snap_tasks = ap._run_tasks()
    assert [t["code"] for t in snap_tasks] == ["000657"]
    assert snap_tasks[0]["status"] == "pending"
