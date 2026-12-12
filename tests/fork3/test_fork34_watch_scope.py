# -*- coding: utf-8 -*-
"""fork34：盯盘引擎触发/防重复、盘中结论、问股中文名认股。"""

from src.fork3 import watch_engine
from src.fork3.intraday import add_intraday_note, latest_intraday_notes


def test_intraday_note_roundtrip():
    note = add_intraday_note("今天不动，等 36.6 上方再卖 1000 股", code="000657", name="中钨高新", verdict="今天不动")
    assert note["id"] > 0
    latest = latest_intraday_notes(limit=1)
    assert latest and latest[0]["code"] == "000657"
    assert "今天不动" in latest[0]["content"]


def test_watch_trigger_dedupes_same_day(monkeypatch):
    from src.fork3 import holdings

    monkeypatch.setattr(
        holdings, "list_plans",
        lambda: [{
            "code": "000657", "name": "中钨高新",
            "triggers": [{"label": "反T买回", "price_low": 36.0, "price_high": 36.5,
                          "action": "买回", "shares": 1000}],
        }],
    )
    monkeypatch.setattr(watch_engine, "_notify_event", lambda event: "已发送：bark")
    first = watch_engine.check_triggers(prices={"000657": 36.2}, today="2026-12-14")
    second = watch_engine.check_triggers(prices={"000657": 36.2}, today="2026-12-14")
    assert len(first["new_events"]) == 1
    assert len(second["new_events"]) == 0  # 同日同触发点只推一次
    events = watch_engine.trigger_events(limit=5)
    assert events and events[0]["label"] == "反T买回"
    assert events[0]["notified"] == 1


def test_stock_scope_recognizes_chinese_name():
    from src.agent.stock_scope import resolve_stock_scope

    resolution = resolve_stock_scope(
        message="中钨高新今天走势如何？",
        context={},
        strict_initial_scope=False,
    )
    assert resolution.stock_scope is not None
    assert resolution.stock_scope.expected_stock_code == "000657"
    assert resolution.effective_context.get("stock_code") == "000657"
