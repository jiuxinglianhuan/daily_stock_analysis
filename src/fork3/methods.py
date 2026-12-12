# -*- coding: utf-8 -*-
"""fork3 方法库：选股/交易方法的验证状态登记（回测中/模拟验证中/已验证/已停用）。

无数据时 seed 现有方法为「模拟验证中」；Muse 通过 feed type=method
更新单条（见 feed_store），界面读 GET /api/v1/fork3/methods。

候选有两条喂入链路，list_methods 负责合并展示（否则卡片永远是空的）：
1. feed type=method 的 candidates —— 落 fork3_methods.candidates_json；
2. feed type=method_signals 的 candidates（带 method 字段）+ 趋势门 gate
   —— 落 fork3_method_signals，此前只有模拟盘页读，选股页方法卡读不到。
方法自身候选非空时优先用自身的；为空时用最近一次 method_signals 里
同名方法的候选补上，并标注来源与信号日期。

list_methods 还返回 fetched_at（本次读取的服务器时间，每次刷新都变，
界面据此显示「已刷新 HH:MM:SS」；方法 updated_at 只在喂入时变，
不能拿它当刷新反馈）和 signals 摘要（门开/门关/今日未喂入/数据过期），
让界面能大白话说明「候选为什么是空的」。
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Optional

from src.fork3.db import connect

METHOD_STATUSES = ("回测中", "模拟验证中", "已验证", "已停用")

# 现有方法 seed：一句中文说明，状态统一模拟验证中（证据未攒够不标已验证）
SEED_METHODS = [
    ("M12", "趋势门内动量选股方法，模拟盘验证中。"),
    ("M26", "趋势门内综合评分选股方法，模拟盘验证中。"),
    ("G40P5", "成长因子选股方法，模拟盘验证中。"),
    ("B4", "涨停板次日承接类短线方法，成交率与胜率模拟验证中。"),
    ("B5", "涨停板次日承接类短线方法（另一参数版），成交率与胜率模拟验证中。"),
    ("B6", "情绪周期打板方法，模拟盘验证中。"),
    ("B7", "B6 加市场温度甜点过滤的情绪周期打板方法，模拟盘验证中。"),
    ("PH1", "阶段轮动方法：每周阶段判断选股持有数日，模拟盘验证中。"),
    ("OV1", "超跌反弹方法：恐慌后买超跌权重股，模拟盘验证中。"),
    ("DP20", "DP20 选股方法，模拟盘验证中。"),
]

_CN_TZ = timezone(timedelta(hours=8))


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _today_cn() -> str:
    return datetime.now(_CN_TZ).date().isoformat()


def _ensure_seed(conn) -> None:
    now = _now_iso()
    for name, description in SEED_METHODS:
        conn.execute(
            "INSERT OR IGNORE INTO fork3_methods(name, status, description, candidates_json, updated_at) "
            "VALUES(?,?,?,?,?)",
            (name, "模拟验证中", description, "[]", now))


def _row_to_method(row) -> dict:
    try:
        candidates = json.loads(row["candidates_json"] or "[]")
    except json.JSONDecodeError:
        candidates = []
    if not isinstance(candidates, list):
        candidates = []
    return {"name": row["name"], "status": row["status"],
            "description": row["description"], "candidates": candidates,
            "updated_at": row["updated_at"]}


def _latest_signals(conn) -> dict:
    """最近一次 method_signals：{date, updated_at, gate, candidates_by_method}。"""
    row = conn.execute(
        "SELECT date, payload_json, updated_at FROM fork3_method_signals "
        "ORDER BY date DESC LIMIT 1").fetchone()
    if row is None:
        return {"date": "", "updated_at": "", "gate": {},
                "candidates_by_method": {}, "candidate_count": 0}
    try:
        payload = json.loads(row["payload_json"] or "{}")
    except json.JSONDecodeError:
        payload = {}
    if not isinstance(payload, dict):
        payload = {}
    by_method: dict[str, list] = {}
    raw_candidates = payload.get("candidates")
    for item in raw_candidates if isinstance(raw_candidates, list) else []:
        if not isinstance(item, dict):
            continue
        method = str(item.get("method") or "").strip()
        if not method:
            continue
        by_method.setdefault(method.upper(), []).append(
            {k: item.get(k) for k in ("code", "name", "note")
             if item.get(k) is not None})
    gate = payload.get("gate") if isinstance(payload.get("gate"), dict) else {}
    return {"date": row["date"] or "", "updated_at": row["updated_at"] or "",
            "gate": gate, "candidates_by_method": by_method,
            "candidate_count": sum(len(v) for v in by_method.values())}


def _signals_summary(signals: dict, total_candidates: int) -> dict:
    """把信号状态翻译成界面能直接用的空因说明（大白话 + 机器可读 code）。"""
    gate = signals["gate"]
    gate_open = gate.get("gate_open")
    if not isinstance(gate_open, bool):
        gate_open = None
    date = signals["date"]
    today = _today_cn()
    if not date:
        code = "no_signals"
        reason = ("还没有收到过方法信号：方法候选由 Muse 每日喂入，"
                  "DSA 本地不会自己生成 B4/M26 这些方法的候选。"
                  "等 Muse 喂入后点「刷新方法库」就能看到；"
                  "想先看个大概，可以运行下面的手动选股（本地近似筛选）。")
    elif date < today:
        code = "stale_signals"
        reason = (f"今日的方法信号还没喂入（最近一次是 {date}）。"
                  "候选为空多半是今天还没运行/还没推送，不是坏了；"
                  "等 Muse 喂入后刷新即可，也可以先运行手动选股或去模拟盘看方法表现。")
    elif gate_open is False:
        code = "gate_closed"
        reason = ("趋势门关着：大盘没站上均线，按纪律只观察、不新开仓，"
                  "所以今天方法候选为空是正常的，不是没运行。"
                  "门开了、Muse 喂入候选后，这里会自动出现。")
    elif total_candidates == 0:
        code = "ran_no_candidates"
        reason = ("今日信号已喂入、趋势门也开着，但各方法今天都没有选出候选"
                  "（条件没触发或数据不全）。可以去模拟盘看方法最近表现，"
                  "或运行手动选股看本地近似结果。")
    else:
        code = "has_candidates"
        reason = ""
    return {
        "date": date,
        "updated_at": signals["updated_at"],
        "gate": gate,
        "gate_open": gate_open,
        "candidate_count": total_candidates,
        "empty_reason_code": code if total_candidates == 0 else "",
        "empty_reason": reason if total_candidates == 0 else "",
    }


def _method_empty_reason(method_name: str, summary: dict) -> str:
    code = summary["empty_reason_code"]
    if code == "no_signals":
        return "暂无候选：还没收到 Muse 喂入的方法信号。"
    if code == "stale_signals":
        return f"暂无候选：今日信号还没喂入（最近一次 {summary['date']}）。"
    if code == "gate_closed":
        return "暂无候选：趋势门关着，按纪律今天不选股。"
    if code == "ran_no_candidates":
        return "今日信号里这个方法没有候选（条件没触发）。"
    # 有别的方法选出了候选、唯独这个没有
    return "今日信号里这个方法没有候选（条件没触发），其他方法有候选可看。"


def list_methods() -> dict:
    with connect() as conn:
        _ensure_seed(conn)
        rows = conn.execute(
            "SELECT * FROM fork3_methods ORDER BY name").fetchall()
        signals = _latest_signals(conn)
    methods = [_row_to_method(r) for r in rows]
    for method in methods:
        if method["candidates"]:
            method["candidates_source"] = "method_feed"
            method["candidates_date"] = (method["updated_at"] or "")[:10]
        else:
            from_signals = signals["candidates_by_method"].get(
                method["name"].upper(), [])
            if from_signals:
                method["candidates"] = from_signals
                method["candidates_source"] = "method_signals"
                method["candidates_date"] = signals["date"]
            else:
                method["candidates_source"] = ""
                method["candidates_date"] = ""
    total_candidates = sum(len(m["candidates"]) for m in methods)
    summary = _signals_summary(signals, total_candidates)
    for method in methods:
        method["empty_reason"] = (
            "" if method["candidates"]
            else _method_empty_reason(method["name"], summary))
    return {"methods": methods,
            "fetched_at": _now_iso(),
            "signals": summary,
            "reason": "" if methods else "方法库暂无条目。"}


def upsert_method(name: str, status: Optional[str] = None,
                  description: Optional[str] = None,
                  candidates: Optional[list] = None,
                  updated_at: Optional[str] = None) -> dict:
    """新增/更新单条方法；未给的字段保留原值（新条目用缺省）。非法抛 ValueError。"""
    name = str(name or "").strip()
    if not name:
        raise ValueError("方法条目缺少 name（方法名）")
    if status is not None and str(status).strip() not in METHOD_STATUSES:
        raise ValueError(
            f"方法状态只能是 {'/'.join(METHOD_STATUSES)}，收到：{status!r}")
    if candidates is not None and not isinstance(candidates, list):
        raise ValueError("方法 candidates 应为列表")
    with connect() as conn:
        _ensure_seed(conn)
        row = conn.execute(
            "SELECT * FROM fork3_methods WHERE name=?", (name,)).fetchone()
        current = _row_to_method(row) if row else {
            "name": name, "status": "模拟验证中", "description": "",
            "candidates": [], "updated_at": ""}
        merged = {
            "name": name,
            "status": str(status).strip() if status is not None else current["status"],
            "description": str(description) if description is not None else current["description"],
            "candidates": candidates if candidates is not None else current["candidates"],
            "updated_at": str(updated_at) if updated_at else _now_iso(),
        }
        conn.execute(
            "INSERT INTO fork3_methods(name, status, description, candidates_json, updated_at) "
            "VALUES(?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET status=excluded.status, "
            "description=excluded.description, candidates_json=excluded.candidates_json, "
            "updated_at=excluded.updated_at",
            (merged["name"], merged["status"], merged["description"],
             json.dumps(merged["candidates"], ensure_ascii=False), merged["updated_at"]))
    return merged
