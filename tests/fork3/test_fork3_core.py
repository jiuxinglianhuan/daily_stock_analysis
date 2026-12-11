# -*- coding: utf-8 -*-
"""fork3 核心测试：密钥/scope/限流、喂入、账本口径、TOTP、持仓距离、公告分级。"""

import time

import pytest


def test_api_key_lifecycle_and_scope():
    from src.fork3.apikey import create_api_key, list_api_keys, revoke_api_key, scope_allows, verify_api_key

    created = create_api_key("claude-read", "read")
    assert created["api_key"].startswith("dsa_")
    identity = verify_api_key(created["api_key"])
    assert identity is not None and identity["scope"] == "read"
    assert scope_allows("read", "GET") is True
    assert scope_allows("read", "POST") is False
    assert scope_allows("write", "DELETE") is True
    # 列表不含明文/哈希
    listed = list_api_keys()
    assert listed and "api_key" not in listed[0] and "key_hash" not in listed[0]
    assert verify_api_key("dsa_wrong") is None
    assert revoke_api_key(created["id"]) is True
    assert verify_api_key(created["api_key"]) is None
    with pytest.raises(ValueError):
        create_api_key("bad", "admin")


def test_rate_limit():
    from src.fork3.apikey import check_rate_limit

    for _ in range(6):
        assert check_rate_limit("key:99", trigger=True) is True
    assert check_rate_limit("key:99", trigger=True) is False
    # 一般桶不受触发桶影响
    assert check_rate_limit("key:99") is True


def test_feed_put_latest_and_expiry():
    from src.fork3.feed_store import feed_items_for_code, latest_feed, put_feed_items

    result = put_feed_items([
        {"type": "announcement", "code": "000657", "title": "示例公告", "source": "巨潮资讯",
         "published_at": "2026-12-11T17:30:00+08:00"},
        {"type": "unknown_type", "code": "000657"},
        {"type": "commodity_price", "symbol": "apt", "price": 57.5, "unit": "万元/吨",
         "date": "2026-12-11", "source": "示例来源"},
        {"type": "method_signals", "date": "2026-12-11",
         "payload": {"gate": {"gate_open": False}, "candidates": [], "b4b5": None}},
    ])
    assert result["accepted"] == 3
    assert len(result["rejected"]) == 1
    items = feed_items_for_code("000657")
    assert len(items) == 1 and items[0]["title"] == "示例公告"
    # 后写覆盖先写
    put_feed_items([{"type": "market_breadth", "date": "2026-12-11",
                     "payload": {"up": 100, "down": 200}, "source": "示例"}])
    put_feed_items([{"type": "market_breadth", "date": "2026-12-11",
                     "payload": {"up": 2896, "down": 2425}, "source": "腾讯行情"}])
    latest = latest_feed("market_breadth", date="2026-12-11")
    assert latest["payload"]["up"] == 2896
    # 过期条目不消费
    put_feed_items([{"type": "sector_rankings", "date": "2026-12-01",
                     "payload": {"top": []}, "source": "示例",
                     "published_at": "2026-12-01T00:00:00+08:00",
                     "expires_at": "2026-12-02T00:00:00+08:00"}])
    assert latest_feed("sector_rankings", date="2026-12-01") is None
    # 商品价格与方法信号落表
    from src.fork3.commodity import commodity_overview
    from src.fork3.sim_proxy import sim_methods

    apt = [c for c in commodity_overview() if c["symbol"] == "apt"][0]
    assert apt["price"] == 57.5
    assert sim_methods()["gate"]["gate_open"] is False


def test_ledger_tolerance_and_settle():
    from src.fork3.ledger import (
        judge_hit,
        ledger_overview,
        record_claude_view,
        record_dsa_verdict,
        settle_next_change,
        verdict_direction,
    )

    assert verdict_direction("观望") == "neutral"
    assert verdict_direction("买入") == "bullish"
    assert verdict_direction("减仓") == "bearish"
    # 观望 ±1.5% 口径
    assert judge_hit("neutral", 1.5) is True
    assert judge_hit("neutral", -1.5) is True
    assert judge_hit("neutral", 1.51) is False
    assert judge_hit("bullish", 0.1) is True
    assert judge_hit("bullish", -0.1) is False

    record_dsa_verdict("2026-12-11", "000657", "观望", 48, 36.07)
    record_claude_view("2026-12-11", "000657", "观望，36附近企稳再看")
    result = settle_next_change("2026-12-11", "000657", -1.2)
    assert result == {"settled": True, "hit_dsa": True, "hit_claude": True}
    overview = ledger_overview()
    assert overview["tolerance_pct"] == 1.5
    assert overview["summary"]["dsa_hit_rate"] == 1.0
    assert overview["recent"][0]["next_change_pct"] == -1.2


def test_totp_flow_and_backup_codes():
    from src.fork3.totp import (
        disable_totp,
        enable_totp,
        is_totp_enabled,
        setup_totp,
        totp_code,
        totp_status,
        verify_login_code,
        verify_totp,
    )

    assert totp_status() == {"enabled": False, "pending": False}
    setup = setup_totp()
    assert setup["secret"] and setup["otpauth_url"].startswith("otpauth://totp/")
    assert totp_status()["pending"] is True
    code = totp_code(setup["secret"])
    assert verify_totp(setup["secret"], code) is True
    assert verify_totp(setup["secret"], "000000") is False or code == "000000"
    assert enable_totp("000000") is None or code == "000000"
    backup = enable_totp(code)
    assert backup is not None and len(backup) == 8
    assert is_totp_enabled() is True
    # 登录校验：当前 TOTP 码与备用码（一次性）
    assert verify_login_code(totp_code(setup["secret"])) is True
    assert verify_login_code(backup[0]) is True
    assert verify_login_code(backup[0]) is False  # 用后即焚
    with pytest.raises(ValueError):
        setup_totp()
    disable_totp()
    assert is_totp_enabled() is False


def test_holdings_trigger_distances():
    from src.fork3.holdings import nearest_trigger, plan_prompt_section, trigger_distances, upsert_plan

    plan = upsert_plan("000657", 6000, 2100, [
        {"label": "反T卖区", "price_low": 37.99, "price_high": 39.23},
        {"label": "正T买区", "price_low": 35.5, "price_high": 36.0},
        {"label": "减仓线", "price_low": 32.06, "price_high": 32.06},
    ], note="示例计划")
    distances = trigger_distances(plan, 36.07)
    by_label = {d["label"]: d for d in distances}
    assert by_label["正T买区"]["inside"] is False
    assert by_label["正T买区"]["distance"] == pytest.approx(0.07, abs=0.001)
    assert by_label["反T卖区"]["distance"] == pytest.approx(1.92, abs=0.001)
    assert nearest_trigger(distances)["label"] == "正T买区"
    inside = trigger_distances(plan, 35.8)
    assert {d["label"]: d for d in inside}["正T买区"]["inside"] is True
    section = plan_prompt_section("000657", 36.07)
    assert "持仓与计划" in section and "反T卖区" in section


def test_announcement_classify_and_store():
    from src.fork3.announcements import classify_announcement, recent_announcements, store_announcements
    from src.fork3.feed_store import feed_items_for_code

    priority, keywords = classify_announcement("关于筹划重大资产重组暨资产注入的公告")
    assert priority == "high" and "重大资产重组" in keywords
    priority, _ = classify_announcement("2026年第三次临时股东大会决议公告")
    assert priority == "normal"

    result = store_announcements([
        {"code": "000657", "title": "示例：股东减持计划公告", "url": "https://example.com/a.pdf",
         "published_at": "2026-12-11T18:00:00+08:00"},
    ], push=False)
    assert result["new"] == 1
    # 去重
    again = store_announcements([
        {"code": "000657", "title": "示例：股东减持计划公告", "url": "https://example.com/a.pdf",
         "published_at": "2026-12-11T18:00:00+08:00"},
    ], push=False)
    assert again["new"] == 0
    assert len(recent_announcements(code="000657")) == 1
    # 自动转喂入
    assert len(feed_items_for_code("000657")) == 1


def test_completeness_roundtrip():
    from src.fork3.completeness import completeness_for_date, record_completeness

    record_completeness("2026-12-11", "000657", {
        "quote": {"status": "measured", "source": "fetcher"},
        "chip": {"status": "estimate"},
        "commodity": {"status": "feed", "source": "外部补齐"},
        "bogus": {"status": "weird"},
    })
    data = completeness_for_date("2026-12-11")
    statuses = {i["item"]: i["status"] for i in data["items"]}
    assert statuses["quote"] == "measured"
    assert statuses["chip"] == "estimate"
    assert statuses["bogus"] == "missing"
