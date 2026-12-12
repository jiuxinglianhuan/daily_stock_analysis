# -*- coding: utf-8 -*-
"""fork34 分析执行进度：阶段映射 + 定时/批量流水线进度登记 + 聚合快照。

手动点「分析」走任务队列（src.services.task_queue），队列本身已有
progress/message；定时 18:00 的批量流水线（pipeline.run）不进队列，
这里给它一个内存登记表。聚合接口把两边合成一份「现在分析到哪了」：
当前股票、阶段（排队/取数据/新闻公告/指标/AI分析/生成报告/完成/失败）、
已完成数/总数、失败原因。
"""

from __future__ import annotations

import logging
import threading
from datetime import datetime, timedelta
from typing import Any, Optional

logger = logging.getLogger(__name__)

# 阶段顺序（前端步骤条按这个顺序点亮）
STAGES: list[tuple[str, str]] = [
    ("queued", "排队"),
    ("data", "取数据"),
    ("news", "新闻公告"),
    ("indicators", "指标"),
    ("ai", "AI分析"),
    ("report", "生成报告"),
    ("done", "完成"),
]
STAGE_LABELS = dict(STAGES)
STAGE_LABELS["failed"] = "失败"
STAGE_LABELS["cancelled"] = "已取消"

_ACTIVE_STATUSES = ("pending", "processing", "cancel_requested")
# 聚合窗口：最近 3 小时内提交的任务算同一批（手动批量/定时一轮都在内）
_BATCH_WINDOW = timedelta(hours=3)


def stage_for(status: str, progress: int, message: Optional[str] = None) -> str:
    """把任务状态+进度+流水线文案映射到用户看得懂的阶段。"""
    status = (status or "").lower()
    if status == "completed":
        return "done"
    if status == "failed":
        return "failed"
    if status in ("cancelled", "cancel_requested"):
        return "cancelled"
    if status == "pending":
        return "queued"
    msg = message or ""
    if any(k in msg for k in ("新闻", "舆情", "公告")):
        return "news"
    if any(k in msg for k in ("LLM", "AI 分析", "AI分析", "请求 LLM", "生成分析")):
        return "ai"
    if any(k in msg for k in ("保存分析报告", "校验并整理", "生成报告", "保存报告")):
        return "report"
    if any(k in msg for k in ("趋势", "指标", "聚合", "上下文", "Agent", "基本面")):
        return "indicators"
    if any(k in msg for k in ("行情", "筹码", "获取", "准备")):
        return "data"
    # 文案对不上时按流水线进度分段兜底（12 准备/18 取数/32 指标/46 新闻/58 整理/64 AI/94 报告）
    p = int(progress or 0)
    if p < 25:
        return "data"
    if p < 45:
        return "indicators"
    if p < 58:
        return "news"
    if p < 64:
        return "indicators"
    if p < 94:
        return "ai"
    return "report"


def stage_label(stage: str) -> str:
    return STAGE_LABELS.get(stage, stage or "")


def _latest_report_id(code: Optional[str], query_id: Optional[str] = None) -> Optional[int]:
    """报告记录 id（前端「看报告」直达详情）；查不到返回 None，绝不抛错。"""
    try:
        from src.storage import DatabaseManager

        db = DatabaseManager.get_instance()
        if query_id:
            records = db.get_analysis_history(query_id=query_id, limit=1)
            if records:
                return int(records[0].id)
        if code:
            records = db.get_analysis_history(code=code, days=3, limit=1)
            if records:
                return int(records[0].id)
    except Exception:  # noqa: BLE001
        pass
    return None


def _task_payload(task: Any) -> dict[str, Any]:
    status = getattr(task.status, "value", str(task.status))
    stage = stage_for(status, int(task.progress or 0), task.message)
    return {
        "task_id": task.task_id,
        "code": task.stock_code,
        "name": task.stock_name,
        "status": status,
        "stage": stage,
        "stage_label": stage_label(stage),
        "progress": 100 if status == "completed" else int(task.progress or 0),
        "message": task.message,
        "error": task.error,
        # 队列任务的 task_id 即分析 query_id，可精确对到报告记录
        "report_id": _latest_report_id(task.stock_code, task.task_id) if status == "completed" else None,
        "source": getattr(task, "query_source", None) or "api",
        "created_at": task.created_at.isoformat() if task.created_at else None,
        "started_at": task.started_at.isoformat() if task.started_at else None,
        "completed_at": task.completed_at.isoformat() if task.completed_at else None,
    }


# ---- 定时/批量流水线登记表（pipeline.run 路径，不进任务队列） -------------

_lock = threading.Lock()
_run: Optional[dict[str, Any]] = None


def begin_run(codes: list[str], source: str = "scheduled") -> None:
    """流水线一轮开始：登记待分析股票（同代码去重保序）。"""
    global _run
    seen: list[str] = []
    for code in codes or []:
        text = str(code or "").strip()
        if text and text not in seen:
            seen.append(text)
    now = datetime.now()
    with _lock:
        _run = {
            "source": source,
            "started_at": now,
            "finished_at": None,
            "stocks": {
                code: {
                    "code": code,
                    "name": None,
                    "status": "pending",
                    "progress": 0,
                    "message": None,
                    "error": None,
                    "started_at": None,
                    "completed_at": None,
                }
                for code in seen
            },
        }


def update_stock(code: Optional[str], progress: int, message: Optional[str]) -> None:
    """流水线阶段回调：更新某只股票的进度（不在本轮登记表里则忽略）。"""
    if not code:
        return
    with _lock:
        if not _run or code not in _run["stocks"]:
            return
        item = _run["stocks"][code]
        if item["status"] in ("completed", "failed"):
            return
        item["status"] = "processing"
        item["started_at"] = item["started_at"] or datetime.now()
        item["progress"] = max(int(item["progress"] or 0), max(0, min(99, int(progress or 0))))
        if message:
            item["message"] = message
            # 文案形如「中钨高新：正在…」，顺手记下中文名
            prefix = message.split("：", 1)[0].strip() if "：" in message else ""
            if prefix and prefix != code and not prefix.isdigit():
                item["name"] = prefix


def finish_stock(code: str, success: bool, error: Optional[str] = None) -> None:
    with _lock:
        if not _run or code not in _run["stocks"]:
            return
        item = _run["stocks"][code]
        item["status"] = "completed" if success else "failed"
        item["progress"] = 100 if success else int(item["progress"] or 0)
        item["error"] = None if success else (error or "分析未成功，详情见运行日志")
        item["message"] = "分析完成" if success else f"分析失败：{item['error']}"
        item["completed_at"] = datetime.now()


def end_run() -> None:
    with _lock:
        if _run and _run["finished_at"] is None:
            _run["finished_at"] = datetime.now()


def _run_tasks() -> list[dict[str, Any]]:
    with _lock:
        if not _run:
            return []
        started = _run["started_at"]
        # 上一轮登记超过窗口就不再展示，避免旧进度挂在页面上
        if _run["finished_at"] is not None and datetime.now() - _run["finished_at"] > _BATCH_WINDOW:
            return []
        if _run["finished_at"] is None and datetime.now() - started > _BATCH_WINDOW:
            return []
        tasks = []
        for item in _run["stocks"].values():
            stage = stage_for(item["status"], int(item["progress"] or 0), item["message"])
            tasks.append({
                "task_id": f"run-{item['code']}",
                "code": item["code"],
                "name": item["name"],
                "status": item["status"],
                "stage": stage,
                "stage_label": stage_label(stage),
                "progress": int(item["progress"] or 0),
                "message": item["message"],
                "error": item["error"],
                "report_id": _latest_report_id(item["code"]) if item["status"] == "completed" else None,
                "source": _run["source"],
                "created_at": started.isoformat(),
                "started_at": item["started_at"].isoformat() if item["started_at"] else None,
                "completed_at": item["completed_at"].isoformat() if item["completed_at"] else None,
            })
        return tasks


def reset_for_tests() -> None:
    global _run
    with _lock:
        _run = None


# ---- 聚合快照 ------------------------------------------------------------


def progress_snapshot(now: Optional[datetime] = None) -> dict[str, Any]:
    """合成「现在分析到哪了」：任务队列 + 流水线登记表。"""
    now = now or datetime.now()
    tasks: list[dict[str, Any]] = []
    try:
        from src.services.task_queue import get_task_queue

        queue = get_task_queue()
        cutoff = now - _BATCH_WINDOW
        for task in queue.list_all_tasks(limit=100):
            status = getattr(task.status, "value", str(task.status))
            if status in _ACTIVE_STATUSES or (task.created_at and task.created_at >= cutoff):
                tasks.append(_task_payload(task))
    except Exception as exc:  # noqa: BLE001 - 进度接口不能因队列异常挂掉
        logger.warning("[fork34] analysis progress queue read failed: %s", exc)

    # 流水线登记表补上队列里没有的（定时一轮）；同代码以队列为准
    queued_codes = {t["code"] for t in tasks}
    for item in _run_tasks():
        if item["code"] not in queued_codes:
            tasks.append(item)

    tasks.sort(key=lambda t: (t["created_at"] or "", t["code"] or ""))
    active = [t for t in tasks if t["status"] in _ACTIVE_STATUSES]
    completed = [t for t in tasks if t["status"] == "completed"]
    failed = [t for t in tasks if t["status"] == "failed"]
    current = next((t for t in tasks if t["status"] == "processing"), None) or (active[0] if active else None)
    running = bool(active)
    total = len(tasks)
    overall = round(sum(int(t["progress"] or 0) for t in tasks) / total) if total else 0
    if not running and total and not failed:
        overall = 100
    finished_at = None
    if not running and tasks:
        stamps = [t["completed_at"] for t in tasks if t["completed_at"]]
        finished_at = max(stamps) if stamps else None
    stage = current["stage"] if current else ("failed" if failed and not running else ("done" if total else "queued"))
    latest_report = None
    for item in reversed(tasks):
        if item["status"] == "completed" and item.get("report_id"):
            latest_report = {
                "report_id": item["report_id"],
                "code": item["code"],
                "name": item["name"] or item["code"],
            }
            break
    return {
        "running": running,
        "stage": stage,
        "stage_label": stage_label(stage),
        "progress": overall,
        "current_code": current["code"] if current else None,
        "current_name": (current["name"] or current["code"]) if current else None,
        "message": current["message"] if current else None,
        "total": total,
        "completed_count": len(completed),
        "failed_count": len(failed),
        "active_count": len(active),
        "finished_at": finished_at,
        "latest_report": latest_report,
        "error": failed[0]["error"] if failed else None,
        "stages": [{"key": k, "label": v} for k, v in STAGES],
        "tasks": tasks,
    }
