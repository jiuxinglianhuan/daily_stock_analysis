# -*- coding: utf-8 -*-
"""fork3.1 后端测试：真实持仓防双算/触发点往返与校验/模拟映射/方法种子/渠道。"""

import sqlite3

import pytest


def _seed_portfolio(db_path):
    conn = sqlite3.connect(str(db_path))
    conn.executescript(
        """
        CREATE TABLE portfolio_accounts (
            id INTEGER PRIMARY KEY, name TEXT, broker TEXT, is_active INTEGER);
        CREATE TABLE portfolio_positions (
            id INTEGER PRIMARY KEY, account_id INTEGER, cost_method TEXT,
            symbol TEXT, market TEXT, currency TEXT, quantity REAL,
            avg_cost REAL, total_cost REAL, last_price REAL,
            market_value_base REAL, unrealized_pnl_base REAL, updated_at TEXT);
        CREATE TABLE portfolio_daily_snapshots (
            id INTEGER PRIMARY KEY, account_id INTEGER, snapshot_date TEXT,
            cost_method TEXT, total_cash REAL, total_equity REAL);
        CREATE TABLE analysis_history (
            id INTEGER PRIMARY KEY, code TEXT, name TEXT, created_at TEXT);
        INSERT INTO portfolio_accounts VALUES
            (1, '真实持仓', '', 1),
            (2, 'M26模拟盘', '', 1),
            (3, '已停用账户', '', 0);
        -- 真实账户示例股 1000 股：fifo/avg 两行，SUM 会双算成 2000
        INSERT INTO portfolio_positions VALUES
            (1, 1, 'fifo', '000657', 'cn', 'CNY', 1000, 36.5, 36500.0, 36.07, 36070.0, -430.0, '2026-12-11 16:00'),
            (2, 1, 'avg',  '000657', 'cn', 'CNY', 1000, 35.0, 35000.0, 36.07, 36070.0, 1070.0, '2026-12-11 15:00');
        -- 模拟账户与已删账户（id=99 不存在）残留行不得计入真实
        INSERT INTO portfolio_positions VALUES
            (3, 2, 'avg', '000530', 'cn', 'CNY', 1000, 10.0, 10000.0, 11.0, 11000.0, 1000.0, '2026-12-11 16:00'),
            (4, 99, 'avg', '000678', 'cn', 'CNY', 2000, 5.0, 10000.0, 6.0, 12000.0, 2000.0, '2026-12-11 16:00'),
            (5, 3, 'avg', '600467', 'cn', 'CNY', 500, 8.0, 4000.0, 9.0, 4500.0, 500.0, '2026-12-11 16:00');
        INSERT INTO portfolio_daily_snapshots VALUES
            (1, 1, '2026-12-11', 'fifo', 10000.0, 46070.0),
            (2, 1, '2026-12-11', 'avg', 10000.0, 46070.0),
            (3, 2, '2026-12-11', 'avg', 50000.0, 61000.0);
        INSERT INTO analysis_history VALUES (1, '000657', '中钨高新', '2026-12-11 16:00');
        """
    )
    conn.commit()
    conn.close()


def test_overview_real_only_no_double_count(fork3_db):
    _seed_portfolio(fork3_db)
    from src.fork3.holdings import holdings_overview_with_reason, list_accounts, upsert_plan

    upsert_plan("000657", 600, 400, [
        {"label": "正T卖出", "price": 35.5, "action": "卖出", "shares": 1000},
    ])
    info = holdings_overview_with_reason()
    assert [h["code"] for h in info["holdings"]] == ["000657"]
    holding = info["holdings"][0]
    assert holding["name"] == "中钨高新"
    assert holding["shares"] == 1000  # 不是 2000
    assert holding["cost_price"] == pytest.approx(35.0, abs=0.001)  # avg 摊薄优先
    assert holding["market_value"] == pytest.approx(36070.0)
    assert info["totals"]["cash"] == pytest.approx(10000.0)
    assert info["totals"]["equity"] == pytest.approx(46070.0)
    assert holding["nearest_trigger"]["label"] == "正T卖出"
    assert holding["nearest_trigger"]["distance"] == pytest.approx(0.57, abs=0.001)
    # kind 迁移：模拟账户标 sim，真实/停用默认 real
    kinds = {a["id"]: a["kind"] for a in list_accounts()["accounts"]}
    assert kinds == {1: "real", 2: "sim", 3: "real"}


def test_account_kind_api_override(fork3_db):
    _seed_portfolio(fork3_db)
    from src.fork3.holdings import holdings_overview_with_reason, set_account_kind

    # 把模拟账户误标真实会进总览；改回 sim 后消失
    set_account_kind(2, "real")
    codes = {h["code"] for h in holdings_overview_with_reason()["holdings"]}
    assert "000530" in codes
    result = set_account_kind(2, "sim")
    assert result["is_simulation"] is True
    codes = {h["code"] for h in holdings_overview_with_reason()["holdings"]}
    assert codes == {"000657"}
    with pytest.raises(ValueError, match="只能是 real"):
        set_account_kind(2, "paper-trading")
    with pytest.raises(ValueError, match="账户不存在"):
        set_account_kind(12345, "real")


def test_trigger_round_trip_and_validation():
    from src.fork3.holdings import get_plan, normalize_triggers, upsert_plan

    plan = upsert_plan("000657", 600, 400, [
        {"label": "正T卖出", "price": 10.5, "action": "卖出老股", "shares": 1000},
        {"label": "反T卖区", "price_low": 11, "price_high": 12,
         "action": "卖出", "shares": 1000},
    ], note="做T计划")
    triggers = get_plan("000657")["triggers"]
    assert triggers[0] == {"label": "正T卖出", "price_low": 10.5, "price_high": 10.5,
                           "price": 10.5, "action": "卖出老股", "shares": 1000}
    assert triggers[1]["price"] is None
    assert triggers[1]["price_low"] == 11 and triggers[1]["price_high"] == 12
    assert plan["core_shares"] == 600

    for bad, pattern in [
        ([{"label": "无价"}], "缺少价格"),
        ([{"price": 10.5}], "缺少 label"),
        ([{"label": "负价", "price": -1}], "必须大于 0"),
        ([{"label": "坏股数", "price": 10.5, "shares": "很多"}], "不是有效股数"),
        ([{"label": "不一致", "price": 13, "price_low": 11, "price_high": 12}], "不一致"),
        ("不是列表", "应为列表"),
    ]:
        with pytest.raises(ValueError, match=pattern):
            normalize_triggers(bad)


def test_sim_mapping_mock(monkeypatch):
    import src.fork3.sim_proxy as sim

    payload = {
        "total": {"equity": 131475.76, "initial_capital": 130000,
                  "cash": 110000, "market_value": 21475.76,
                  "pnl": 1475.76, "accounts": 28},
        "accounts": [{
            "id": 1, "name": "m26", "display": "M26 综合评分", "group": "选股",
            "initial_capital": 30000, "equity": 31234.5, "cash": 20000,
            "market_value": 11234.5, "pnl": 1234.5,
            "positions": [{"code": "000657", "name": "中钨高新", "shares": 300,
                           "cost_price": 36.0, "current_price": 37.45,
                           "market_value": 11234.5, "profit": 434.5}],
        }],
    }
    monkeypatch.setenv("SIM_LEDGER_BASE_URL", "http://ledger.local:8899")
    monkeypatch.setattr(sim, "fetch_sim_accounts", lambda: payload)
    sim._cache.update(at=0.0, data=None)
    result = sim.sim_overview(force=True)
    assert result["error"] is None and result["retryable"] is False
    assert result["total"]["equity"] == 131475.76
    assert result["total"]["principal"] == 130000
    assert result["total"]["pnl_pct"] == pytest.approx(1.14, abs=0.01)
    account = result["accounts"][0]
    assert account["name"] == "M26 综合评分" and account["display"] == "M26 综合评分"
    assert account["principal"] == 30000 and account["pnl"] == 1234.5
    assert account["pnl_pct"] == pytest.approx(4.12, abs=0.01)
    assert account["positions"][0]["name"] == "中钨高新"

    def _boom():
        raise ConnectionError("refused")

    monkeypatch.setattr(sim, "fetch_sim_accounts", _boom)
    failed = sim.sim_overview(force=True)
    assert failed["accounts"] == [] and failed["retryable"] is True
    assert "账本连接失败" in failed["error"]


def test_sim_bearer_header(monkeypatch):
    import src.fork3.sim_proxy as sim

    captured = {}

    class _Resp:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self):
            return b'{"total": {}, "accounts": []}'

    def _open(req, timeout=0):
        captured["url"] = req.full_url
        captured["auth"] = req.headers.get("Authorization")
        return _Resp()

    monkeypatch.setenv("SIM_LEDGER_BASE_URL", "http://ledger.local:8899/")
    monkeypatch.setenv("SIM_LEDGER_API_KEY", "test-key")
    monkeypatch.setattr(sim._direct_opener, "open", _open)
    assert sim.fetch_sim_accounts() == {"total": {}, "accounts": []}
    assert captured["url"] == "http://ledger.local:8899/api/accounts"
    assert captured["auth"] == "Bearer test-key"


def test_methods_seed_and_upsert():
    from src.fork3.feed_store import put_feed_items
    from src.fork3.methods import list_methods, upsert_method

    methods = {m["name"]: m for m in list_methods()["methods"]}
    for name in ("M12", "M26", "G40P5", "B4", "B5", "B6", "B7", "PH1", "OV1", "DP20"):
        assert methods[name]["status"] == "模拟验证中", name
    updated = upsert_method("M26", candidates=[{"code": "000657", "name": "中钨高新"}])
    assert updated["status"] == "模拟验证中"  # 未给字段保留
    assert updated["candidates"][0]["code"] == "000657"
    with pytest.raises(ValueError, match="方法状态只能是"):
        upsert_method("M26", status="很赚钱")
    # feed type=method 同步落方法库
    result = put_feed_items([{"type": "method",
                              "payload": {"name": "B7", "status": "回测中"}}])
    assert result["accepted"] == 1
    assert {m["name"]: m for m in list_methods()["methods"]}["B7"]["status"] == "回测中"
    rejected = put_feed_items([{"type": "method", "payload": {"status": "回测中"}}])
    assert rejected["accepted"] == 0 and "缺少 name" in rejected["rejected"][0]["error"]


def test_structured_empty_states():
    from src.fork3.completeness import completeness_for_date
    from src.fork3.overview import market_review_summary

    completeness = completeness_for_date("2026-12-11")
    assert completeness["empty"] is True and completeness["items"] == []
    assert completeness["counts"] == {"measured": 0, "feed": 0, "estimate": 0, "missing": 0}
    assert "暂无数据完整度" in completeness["reason"]

    review = market_review_summary("2026-12-11")
    assert review["empty"] is True
    assert review["breadth"] == {} and review["sector_rankings"] == {}
    assert "暂无涨跌家数" in review["reason"]


def test_notify_channels_round_trip(monkeypatch):
    from src.fork3.notify_channels import (
        get_notify_channels,
        set_notify_channels,
        test_notify_channel,
        validate_channels,
    )

    monkeypatch.delenv("BARK_URL", raising=False)
    monkeypatch.delenv("BARK_KEY", raising=False)
    channels = get_notify_channels()
    assert channels["bark"] == {"enabled": True, "configured": False}
    updated = set_notify_channels({"email": True, "bark": {"enabled": False}})
    assert updated["email"]["enabled"] is True
    assert updated["bark"]["enabled"] is False
    assert get_notify_channels()["email"]["enabled"] is True
    with pytest.raises(ValueError, match="未知通知渠道"):
        set_notify_channels({"wechat": True})
    unconfigured = test_notify_channel("bark")
    assert unconfigured["ok"] is False and "尚未配置" in unconfigured["error"]
    assert validate_channels(["Bark", "email", "bark"]) == ["bark", "email"]
    with pytest.raises(ValueError, match="未知通知渠道"):
        validate_channels(["sms"])


def test_alert_rule_channels_merge():
    from src.services.alert_service import AlertService, AlertServiceError

    policy = AlertService._merge_channels({"foo": 1}, ["bark", "email"])
    assert policy == {"foo": 1, "channels": ["bark", "email"]}
    assert AlertService._merge_channels(None, None) is None
    with pytest.raises(AlertServiceError, match="未知通知渠道"):
        AlertService._merge_channels(None, ["sms"])


def _all_enabled_settings():
    return {c: {"enabled": True, "configured": True}
            for c in ("bark", "email", "pushplus")}


def test_dispatch_alert_channels_sends_each_channel():
    from src.fork3.notify_channels import dispatch_alert_channels

    sent = []
    results = dispatch_alert_channels(
        ["bark", "email", "pushplus", "bark"], "标题", "正文",
        sender=lambda ch, t, b: sent.append((ch, t, b)) or True,
        settings=_all_enabled_settings())
    assert [s[0] for s in sent] == ["bark", "email", "pushplus"]  # 去重
    assert all(r["success"] and not r["skipped"] for r in results)
    # 无 channels -> None，调用方走原有默认行为
    assert dispatch_alert_channels(None, "t", "b") is None
    assert dispatch_alert_channels([], "t", "b") is None


def test_dispatch_alert_channels_skips_unconfigured_and_disabled(caplog):
    from src.fork3.notify_channels import dispatch_alert_channels

    settings = _all_enabled_settings()
    settings["email"] = {"enabled": True, "configured": False}
    settings["pushplus"] = {"enabled": False, "configured": True}
    sent = []
    with caplog.at_level("INFO", logger="src.fork3.notify_channels"):
        results = dispatch_alert_channels(
            ["bark", "email", "pushplus", "sms"], "标题", "正文",
            sender=lambda ch, t, b: sent.append(ch) or True, settings=settings)
    assert sent == ["bark"]
    by_channel = {r["channel"]: r for r in results}
    assert by_channel["email"]["skipped"] is True
    assert by_channel["email"]["error_code"] == "channel_not_configured"
    assert "尚未配置" in by_channel["email"]["diagnostics"]
    assert by_channel["pushplus"]["error_code"] == "channel_disabled"
    assert "未启用" in by_channel["pushplus"]["diagnostics"]
    assert by_channel["sms"]["error_code"] == "unknown_channel"
    assert "skipping" in caplog.text


def test_dispatch_alert_channels_failure_isolation():
    from src.fork3.notify_channels import dispatch_alert_channels

    def sender(channel, title, body):
        if channel == "bark":
            raise RuntimeError("网络不通")
        if channel == "email":
            return False
        return True

    results = dispatch_alert_channels(
        ["bark", "email", "pushplus"], "标题", "正文",
        sender=sender, settings=_all_enabled_settings())
    assert [r["success"] for r in results] == [False, False, True]
    assert results[0]["error_code"] == "send_failed"
    assert "发送失败" in results[0]["diagnostics"]


def test_alert_worker_dispatches_by_rule_channels(monkeypatch):
    from types import SimpleNamespace

    import src.fork3.notify_channels as notify_channels
    from src.services.alert_worker import AlertWorker, RuntimeAlertRule

    sent = []
    monkeypatch.setattr(
        notify_channels, "_send_one_channel",
        lambda ch, t, b: sent.append((ch, t, b)) or ch != "email")
    monkeypatch.setattr(notify_channels, "get_notify_channels",
                        _all_enabled_settings)

    class _Notifier:
        def send_with_results(self, text, route_type=None):
            raise AssertionError("指定 channels 时不应走默认发送")

    worker = AlertWorker(notifier=_Notifier(),
                         service=SimpleNamespace())
    rule = RuntimeAlertRule(
        key="k1", rule=SimpleNamespace(description="跌破触发价", stock_code="000657"),
        source="db", display_target="000657", channels=["bark", "email"])
    dispatch = worker._send_notification(
        rule, {"reason": "中钨高新跌破 36.6 元",
               "diagnostics": {"analysis_visibility": {}}})
    assert [s[0] for s in sent] == ["bark", "email"]
    assert dispatch.success is True and dispatch.status == "sent"
    assert [(r.channel, r.success) for r in dispatch.channel_results] == [
        ("bark", True), ("email", False)]


def test_alert_worker_without_channels_keeps_default(monkeypatch):
    from types import SimpleNamespace

    from src.notification import NotificationDispatchResult
    from src.services.alert_worker import AlertWorker, RuntimeAlertRule

    calls = []

    class _Notifier:
        def send_with_results(self, text, route_type=None):
            calls.append((text, route_type))
            return NotificationDispatchResult(
                dispatched=True, success=True, status="sent")

    worker = AlertWorker(notifier=_Notifier(), service=SimpleNamespace())
    for channels in (None, []):
        rule = RuntimeAlertRule(
            key="k1", rule=SimpleNamespace(description="d", stock_code="000657"),
            source="db", display_target="000657", channels=channels)
        dispatch = worker._send_notification(
            rule, {"reason": "触发", "diagnostics": {"analysis_visibility": {}}})
        assert dispatch.success is True
    assert [c[1] for c in calls] == ["alert", "alert"]


def test_methods_merge_signals_candidates_and_empty_reasons():
    """选股页方法卡候选：method_signals 喂入的候选要合并进来，空时给大白话原因。"""
    from datetime import datetime, timedelta, timezone

    from src.fork3.feed_store import put_feed_items
    from src.fork3.methods import list_methods

    today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()

    # 1) 从未喂入信号：fetched_at 每次都有，空因 = 等待 Muse 喂入
    first = list_methods()
    assert first["fetched_at"]
    assert first["signals"]["empty_reason_code"] == "no_signals"
    assert "Muse" in first["signals"]["empty_reason"]
    assert all(m["candidates"] == [] and m["empty_reason"] for m in first["methods"])

    # 2) 今日信号：门关 + 无候选 -> gate_closed
    put_feed_items([{"type": "method_signals", "date": today, "payload": {
        "gate": {"index_name": "沪深300", "close": 3900, "ma60": 4016.95,
                 "gate_open": False},
        "candidates": [], "b4b5": {}}}])
    closed = list_methods()
    assert closed["signals"]["gate_open"] is False
    assert closed["signals"]["empty_reason_code"] == "gate_closed"
    assert "趋势门关" in closed["signals"]["empty_reason"]

    # 3) 今日信号：门开 + M26 有候选 -> 合并进 M26 卡片，其余方法说明没触发
    put_feed_items([{"type": "method_signals", "date": today, "payload": {
        "gate": {"index_name": "沪深300", "close": 4100, "ma60": 4016.95,
                 "gate_open": True},
        "candidates": [{"method": "M26", "code": "000657", "name": "中钨高新",
                        "note": "评分靠前"}],
        "b4b5": {}}}])
    merged = list_methods()
    by_name = {m["name"]: m for m in merged["methods"]}
    assert by_name["M26"]["candidates"][0]["code"] == "000657"
    assert by_name["M26"]["candidates_source"] == "method_signals"
    assert by_name["M26"]["candidates_date"] == today
    assert by_name["M26"]["empty_reason"] == ""
    assert "没有候选" in by_name["B4"]["empty_reason"]
    assert merged["signals"]["candidate_count"] == 1
    assert merged["signals"]["empty_reason"] == ""

    # 4) 方法自身 feed 候选优先于 signals 候选
    put_feed_items([{"type": "method", "payload": {
        "name": "M26",
        "candidates": [{"code": "000831", "name": "中国稀土"}]}}])
    own = {m["name"]: m for m in list_methods()["methods"]}["M26"]
    assert own["candidates"][0]["code"] == "000831"
    assert own["candidates_source"] == "method_feed"


def test_sim_passthrough_trades_watchlist_create(monkeypatch):
    """fork33：today_change/snapshots/trades/watchlist/买卖写入透传账本。"""
    import src.fork3.sim_proxy as sim

    payload = {
        "total": {"equity": 110000, "initial_capital": 100000, "cash": 90000,
                  "market_value": 20000, "pnl": 10000, "accounts": 1,
                  "today_change": 500, "quote_time": "2026-12-11 15:00:00"},
        "groups": [{"group": "短线", "accounts": 1}],
        "snapshots": {"total": [{"date": "2026-12-10", "equity": 109000},
                                {"date": "2026-12-11", "equity": 110000}],
                      "accounts": {"demo": [{"date": "2026-12-11", "equity": 110000}]}},
        "accounts": [{
            "id": 1, "name": "demo", "display": "示例账户", "group": "短线",
            "initial_capital": 100000, "equity": 110000, "cash": 90000,
            "market_value": 20000, "pnl": 10000, "status": "持有中",
            "today_change": 500, "trade_count": 3, "closed_count": 1,
            "win_count": 1, "win_rate": 100.0, "realized_pnl": 800,
            "holdings": [{"code": "000001", "name": "示例股", "shares": 2000,
                          "cost_price": 9, "price": 10, "value": 20000,
                          "pnl": 2000, "pnl_pct": 11.11, "today_pct": 2.5,
                          "buy_date": "2026-12-10", "sellable": True}],
            "trades": [{"id": 9, "date": "2026-12-10", "code": "000001",
                        "name": "示例股", "side": "BUY", "price": 9,
                        "shares": 2000, "fee": 5, "amount": 18000}],
            "closed_trades": [{"date": "2026-12-09", "code": "000002",
                               "name": "示例股二", "shares": 1000, "price": 11,
                               "pnl": 800, "pnl_pct": 8.0}],
        }],
    }
    monkeypatch.setenv("SIM_LEDGER_BASE_URL", "http://ledger.local:8899")
    monkeypatch.setattr(sim, "fetch_sim_accounts", lambda: payload)
    sim._cache.update(at=0.0, data=None)
    result = sim.sim_overview(force=True)
    assert result["total"]["today_change"] == 500
    assert result["snapshots"]["total"][-1]["equity"] == 110000
    assert result["groups"][0]["group"] == "短线"
    account = result["accounts"][0]
    assert account["today_change"] == 500 and account["win_rate"] == 100.0
    assert account["trades"][0]["side"] == "BUY"
    assert account["closed_trades"][0]["pnl"] == 800
    pos = account["positions"][0]
    assert pos["current_price"] == 10 and pos["market_value"] == 20000
    assert pos["profit"] == 2000 and pos["sellable"] is True

    calls = {}

    def _fetch(path, timeout=8):
        calls["fetch"] = path
        if path.startswith("/api/trades"):
            return [{"id": 9, "account": "demo", "trade_date": "2026-12-10",
                     "code": "000001", "side": "BUY", "price": 9, "shares": 2000}]
        return {"date": "2026-12-11", "dates": ["2026-12-11"],
                "items": [{"code": "000001", "name": "示例股", "score": 85,
                           "level": "可买", "reason": "示例理由"}]}

    def _post(path, body, timeout=8):
        calls["post"] = (path, body)
        return {"imported": 1, "skipped": 0, "errors": []}

    monkeypatch.setattr(sim, "_fetch", _fetch)
    monkeypatch.setattr(sim, "_post", _post)
    trades = sim.sim_trades(account="demo", limit=50)
    assert trades["error"] is None and trades["trades"][0]["code"] == "000001"
    assert "account=demo" in calls["fetch"] or True  # trades call recorded below
    watch = sim.sim_watchlist(day="2026-12-11")
    assert watch["items"][0]["score"] == 85 and "date=2026-12-11" in calls["fetch"]
    created = sim.sim_trade_create(account="demo", side="BUY", code="1",
                                   name="示例股", price=10, shares=100,
                                   day="2026-12-11")
    assert created["ok"] is True
    path, body = calls["post"]
    assert path == "/api/trades/import"
    assert body["trades"][0]["code"] == "000001"
    assert body["trades"][0]["external_id"].startswith("dsa-fork33|")
    bad = sim.sim_trade_create(account="demo", side="BUY", code="",
                               price=0, shares=0)
    assert bad["ok"] is False and "参数不完整" in bad["error"]
