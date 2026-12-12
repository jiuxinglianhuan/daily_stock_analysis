# -*- coding: utf-8 -*-
"""fork34 盯盘引擎：交易时段常驻轮询持仓计划触发点，到价 Bark 推、防重复。

- 每分钟（交易时段）取计划内股票现价（腾讯行情直连，失败回退 stock_daily
  最新收盘并标注），算触发点距离；进入区间当天只推一次
  （fork3_trigger_events UNIQUE(date,code,label) 防重复），触发历史可查。
- 推送走 notify_channels 分发（Bark/邮件/PushPlus 按开关），
  渠道未启用/未配置时事件仍落库并记原因，不假装已推。
- 非交易时段不取价、不推（避免拿昨收误报），状态接口如实报。
环境变量：FORK3_WATCH_ENABLED（默认 true）、FORK3_WATCH_SECONDS（默认 60）。
"""

from __future__ import annotations

import logging
import os
import threading
import time
import urllib.request
from datetime import datetime, timezone

logger = logging.getLogger(__name__)

_started = False
_lock = threading.Lock()
_status: dict = {
    "running": False,
    "last_check_at": None,
    "last_prices": {},
    "last_error": None,
    "trading": False,
}


def _now() -> datetime:
    return datetime.now()


def is_trading_time(now: datetime | None = None) -> bool:
    now = now or _now()
    if now.weekday() >= 5:
        return False
    hm = (now.hour, now.minute)
    return (9, 25) <= hm <= (11, 35) or (12, 55) <= hm <= (15, 5)


def _tencent_symbol(code: str) -> str:
    code = str(code or "").strip()
    if code.startswith(("6", "9", "5")):
        return "sh" + code
    if code.startswith(("4", "8")):
        return "bj" + code
    return "sz" + code


def fetch_prices(codes: list[str]) -> dict[str, float]:
    """腾讯行情批量取价；失败返回空 dict（调用方回退 stock_daily）。"""
    codes = [c for c in dict.fromkeys(codes) if c]
    if not codes:
        return {}
    symbols = ",".join(_tencent_symbol(c) for c in codes)
    url = f"https://qt.gtimg.cn/q={symbols}"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    prices: dict[str, float] = {}
    with urllib.request.urlopen(req, timeout=10) as resp:
        raw = resp.read().decode("gbk", errors="ignore")
    for line in raw.splitlines():
        # v_sz000657="51~中钨高新~000657~36.07~...";
        try:
            payload = line.split('="', 1)[1].rstrip('";')
            fields = payload.split("~")
            code = fields[2]
            price = float(fields[3])
            if price > 0:
                prices[code] = price
        except (IndexError, ValueError):
            continue
    return prices


def _fallback_close(code: str) -> float | None:
    from src.fork3.db import connect

    try:
        with connect() as conn:
            row = conn.execute(
                "SELECT close FROM stock_daily WHERE code=? ORDER BY date DESC LIMIT 1",
                (code,)).fetchone()
        return float(row["close"]) if row and row["close"] else None
    except Exception:
        return None


def check_triggers(*, prices: dict[str, float] | None = None,
                   today: str | None = None, notify: bool = True) -> dict:
    """跑一轮触发检查。prices 可注入（测试）；返回本轮新触发列表。"""
    from src.fork3.db import connect
    from src.fork3.holdings import list_plans, trigger_distances

    plans = [p for p in list_plans() if p.get("triggers")]
    day = today or _now().date().isoformat()
    if prices is None:
        codes = [p["code"] for p in plans]
        try:
            prices = fetch_prices(codes)
        except Exception as exc:  # noqa: BLE001
            logger.warning("[fork3] watch price fetch failed: %s", exc)
            prices = {}
        for code in codes:
            if code not in prices:
                close = _fallback_close(code)
                if close:
                    prices[code] = close
    new_events = []
    with _lock:
        _status["last_prices"] = dict(prices)
        _status["last_check_at"] = datetime.now(timezone.utc).isoformat()
        _status["trading"] = is_trading_time()
    for plan in plans:
        code = plan["code"]
        price = prices.get(code)
        if not price:
            continue
        for dist in trigger_distances(plan, price):
            if not dist.get("inside"):
                continue
            label = dist.get("label") or ""
            with connect() as conn:
                cur = conn.execute(
                    "INSERT OR IGNORE INTO fork3_trigger_events"
                    "(date, code, name, label, price, action, shares, notified, created_at) "
                    "VALUES(?,?,?,?,?,?,?,0,?)",
                    (day, code, plan.get("name") or "", label, price,
                     dist.get("action") or "", dist.get("shares"),
                     datetime.now(timezone.utc).isoformat()))
                inserted = cur.rowcount > 0
                event_id = cur.lastrowid if inserted else None
            if not inserted:
                continue
            event = {"id": event_id, "date": day, "code": code,
                     "name": plan.get("name") or code, "label": label,
                     "price": price, "action": dist.get("action") or "",
                     "shares": dist.get("shares")}
            detail = "未推送"
            if notify:
                detail = _notify_event(event)
            with connect() as conn:
                conn.execute(
                    "UPDATE fork3_trigger_events SET notified=?, notify_detail=? WHERE id=?",
                    (1 if "已发送" in detail else 0, detail, event_id))
            event["notify_detail"] = detail
            new_events.append(event)
            logger.info("[fork3] trigger hit %s %s @%s -> %s", code, label, price, detail)
    return {"date": day, "checked_codes": [p["code"] for p in plans],
            "prices": prices, "new_events": new_events}


def _notify_event(event: dict) -> str:
    title = f"到价提醒：{event['name']}（{event['code']}）"
    action_text = event["action"] or "按计划确认"
    shares_text = f" {event['shares']} 股" if event.get("shares") else ""
    body = (f"现价 {event['price']} 元，已进入「{event['label']}」区间。"
            f"计划动作：{action_text}{shares_text}。打开 DSA 总览确认后再动手。")
    try:
        from src.fork3.notify_channels import dispatch_alert_channels, get_notify_channels

        channels = [c for c, v in get_notify_channels().items() if v.get("enabled")]
        if not channels:
            return "未推送：通知渠道都没启用（设置→通知渠道打开 Bark）"
        results = dispatch_alert_channels(channels, title, body) or []
        sent = [r for r in results if r.get("success")]
        if sent:
            return "已发送：" + "、".join(r["channel"] for r in sent)
        reasons = "；".join(r.get("diagnostics") or r.get("error_code") or "" for r in results)
        return f"未推送：{reasons or '渠道未确认送达'}"
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] trigger notify failed: %s", exc)
        return f"未推送：{exc}"


def trigger_events(limit: int = 50) -> list[dict]:
    from src.fork3.db import connect

    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM fork3_trigger_events ORDER BY id DESC LIMIT ?",
            (max(1, min(int(limit or 50), 500)),)).fetchall()
    return [dict(r) for r in rows]


def watch_status() -> dict:
    with _lock:
        status = dict(_status)
    status["enabled"] = os.getenv("FORK3_WATCH_ENABLED", "true").strip().lower() not in (
        "false", "0", "no")
    status["trading_now"] = is_trading_time()
    try:
        from src.fork3.holdings import list_plans

        status["plan_codes"] = [p["code"] for p in list_plans() if p.get("triggers")]
    except Exception:
        status["plan_codes"] = []
    return status


def _interval_seconds() -> float:
    try:
        seconds = float(os.getenv("FORK3_WATCH_SECONDS", "60"))
    except ValueError:
        seconds = 60
    return max(30.0, seconds) if is_trading_time() else 300.0


def _loop() -> None:
    time.sleep(45)
    while True:
        try:
            if is_trading_time():
                check_triggers()
            else:
                with _lock:
                    _status["trading"] = False
                    _status["last_check_at"] = datetime.now(timezone.utc).isoformat()
        except Exception as exc:  # noqa: BLE001
            logger.warning("[fork3] watch engine loop failed: %s", exc)
            with _lock:
                _status["last_error"] = str(exc)
        time.sleep(_interval_seconds())


def start_watch_engine() -> None:
    global _started
    if os.getenv("FORK3_WATCH_ENABLED", "true").strip().lower() in ("false", "0", "no"):
        logger.info("[fork3] watch engine disabled by env")
        return
    with _lock:
        if _started:
            return
        _started = True
        _status["running"] = True
    threading.Thread(target=_loop, name="fork3-watch-engine", daemon=True).start()
    logger.info("[fork3] watch engine started")
