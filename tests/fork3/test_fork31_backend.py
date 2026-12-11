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
        -- 真实账户中钨 9100 股：fifo/avg 两行，SUM 会双算成 18200
        INSERT INTO portfolio_positions VALUES
            (1, 1, 'fifo', '000657', 'cn', 'CNY', 9100, 36.5, 332150.0, 36.07, 328237.0, -3913.0, '2026-12-11 16:00'),
            (2, 1, 'avg',  '000657', 'cn', 'CNY', 9100, 36.323, 330539.3, 36.07, 328237.0, -2302.3, '2026-12-11 15:00');
        -- 模拟账户与已删账户（id=99 不存在）残留行不得计入真实
        INSERT INTO portfolio_positions VALUES
            (3, 2, 'avg', '000530', 'cn', 'CNY', 1000, 10.0, 10000.0, 11.0, 11000.0, 1000.0, '2026-12-11 16:00'),
            (4, 99, 'avg', '000678', 'cn', 'CNY', 2000, 5.0, 10000.0, 6.0, 12000.0, 2000.0, '2026-12-11 16:00'),
            (5, 3, 'avg', '600467', 'cn', 'CNY', 500, 8.0, 4000.0, 9.0, 4500.0, 500.0, '2026-12-11 16:00');
        INSERT INTO portfolio_daily_snapshots VALUES
            (1, 1, '2026-12-11', 'fifo', 27397.96, 355634.96),
            (2, 1, '2026-12-11', 'avg', 27397.96, 355634.96),
            (3, 2, '2026-12-11', 'avg', 50000.0, 61000.0);
        INSERT INTO analysis_history VALUES (1, '000657', '中钨高新', '2026-12-11 16:00');
        """
    )
    conn.commit()
    conn.close()


def test_overview_real_only_no_double_count(fork3_db):
    _seed_portfolio(fork3_db)
    from src.fork3.holdings import holdings_overview_with_reason, list_accounts, upsert_plan

    upsert_plan("000657", 6000, 3100, [
        {"label": "正T卖出", "price": 36.6, "action": "卖出", "shares": 1000},
    ])
    info = holdings_overview_with_reason()
    assert [h["code"] for h in info["holdings"]] == ["000657"]
    holding = info["holdings"][0]
    assert holding["name"] == "中钨高新"
    assert holding["shares"] == 9100  # 不是 18200
    assert holding["cost_price"] == pytest.approx(36.323, abs=0.001)  # avg 摊薄优先
    assert holding["market_value"] == pytest.approx(328237.0)
    assert info["totals"]["cash"] == pytest.approx(27397.96)
    assert info["totals"]["equity"] == pytest.approx(355634.96)
    assert holding["nearest_trigger"]["label"] == "正T卖出"
    assert holding["nearest_trigger"]["distance"] == pytest.approx(0.53, abs=0.001)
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

    plan = upsert_plan("000657", 6000, 3100, [
        {"label": "正T卖出", "price": 36.6, "action": "卖出老股", "shares": 1000},
        {"label": "反T卖区", "price_low": 37.99, "price_high": 39.23,
         "action": "卖出", "shares": 1000},
    ], note="做T计划")
    triggers = get_plan("000657")["triggers"]
    assert triggers[0] == {"label": "正T卖出", "price_low": 36.6, "price_high": 36.6,
                           "price": 36.6, "action": "卖出老股", "shares": 1000}
    assert triggers[1]["price"] is None
    assert triggers[1]["price_low"] == 37.99 and triggers[1]["price_high"] == 39.23
    assert plan["core_shares"] == 6000

    for bad, pattern in [
        ([{"label": "无价"}], "缺少价格"),
        ([{"price": 36.6}], "缺少 label"),
        ([{"label": "负价", "price": -1}], "必须大于 0"),
        ([{"label": "坏股数", "price": 36.6, "shares": "很多"}], "不是有效股数"),
        ([{"label": "不一致", "price": 40, "price_low": 35, "price_high": 36}], "不一致"),
        ("不是列表", "应为列表"),
    ]:
        with pytest.raises(ValueError, match=pattern):
            normalize_triggers(bad)


def test_sim_mapping_mock(monkeypatch):
    import src.fork3.sim_proxy as sim

    payload = {
        "total": {"equity": 921475.76, "initial_capital": 920000,
                  "cash": 800000, "market_value": 121475.76,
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
    assert result["total"]["equity"] == 921475.76
    assert result["total"]["principal"] == 920000
    assert result["total"]["pnl_pct"] == pytest.approx(0.16, abs=0.01)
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
