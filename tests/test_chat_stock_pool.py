# -*- coding: utf-8 -*-
"""问股股票池：自选 + 真实持仓 + 模拟持仓放行，内部错误不外露。"""

from types import SimpleNamespace

import pytest

from src.agent.tools.execution import public_guard_result_text
from src.config import Config
from src.services.agent_chat_session_service import AgentChatSessionService
from src.services.chat_stock_pool import collect_chat_stock_pool
from src.storage import DatabaseManager, PortfolioAccount, PortfolioPosition


@pytest.fixture(autouse=True)
def _isolated(monkeypatch):
    DatabaseManager.reset_instance()
    Config.reset_instance()
    monkeypatch.delenv("STOCK_LIST", raising=False)
    monkeypatch.delenv("SIM_LEDGER_BASE_URL", raising=False)
    yield
    DatabaseManager.reset_instance()
    Config.reset_instance()


@pytest.fixture
def db(tmp_path):
    return DatabaseManager(db_url=f"sqlite:///{tmp_path / 'pool.db'}")


def _add_position(db, account_name, symbol, *, is_active=True):
    session = db.get_session()
    try:
        account = PortfolioAccount(name=account_name, market="cn", is_active=is_active)
        session.add(account)
        session.flush()
        session.add(PortfolioPosition(
            account_id=account.id, symbol=symbol, market="cn", quantity=100,
        ))
        session.commit()
    finally:
        session.close()


def test_pool_collects_watchlist_real_and_sim_holdings(db, monkeypatch):
    _add_position(db, "真实持仓", "000657")
    _add_position(db, "模拟盘A", "600519")
    _add_position(db, "已停用账户", "300750", is_active=False)
    monkeypatch.setenv("STOCK_LIST", "002594,000657")
    monkeypatch.setenv("SIM_LEDGER_BASE_URL", "http://ledger.invalid")
    monkeypatch.setattr(
        "src.fork3.sim_proxy.sim_overview",
        lambda: {"accounts": [{"positions": [{"code": "000001", "name": "平安银行"}]}]},
    )

    pool = collect_chat_stock_pool(SimpleNamespace(stock_list=["688981"]), db)

    codes = {entry["code"] for entry in pool}
    assert codes == {"688981", "002594", "000657", "600519", "000001"}
    assert "300750" not in codes
    # 只带代码+名称，不带股数/成本等持仓隐私
    assert all(set(entry) == {"code", "name", "source"} for entry in pool)


def test_pool_source_failure_does_not_break_collection(db, monkeypatch):
    monkeypatch.setenv("SIM_LEDGER_BASE_URL", "http://ledger.invalid")

    def boom():
        raise RuntimeError("ledger down")

    monkeypatch.setattr("src.fork3.sim_proxy.sim_overview", boom)
    pool = collect_chat_stock_pool(SimpleNamespace(stock_list=["000657"]), db)
    assert [entry["code"] for entry in pool] == ["000657"]


def test_ask_holding_by_name_is_confirmed_from_pool(db):
    _add_position(db, "真实持仓", "000657")
    service = AgentChatSessionService(db)
    config = SimpleNamespace(stock_list=[], report_language="zh", agent_skills=[])

    turn = service.prepare_session_turn(
        config, "pool-ask", "我持仓里的中钨高新最近什么情况", [],
    )

    assert turn.clarification is None
    assert turn.active_stock_context["stock_code"] == "000657"
    assert turn.active_stock_context["stock_name"] == "中钨高新"
    assert "000657" in turn.stock_scope.allowed_stock_codes
    assert turn.effective_context["chat_stock_pool"] == [
        {"code": "000657", "name": "中钨高新"},
    ]


def test_denied_holding_mention_is_not_promoted(db):
    _add_position(db, "真实持仓", "000657")
    service = AgentChatSessionService(db)
    config = SimpleNamespace(stock_list=[], report_language="zh", agent_skills=[])

    turn = service.prepare_session_turn(config, "pool-denied", "不要分析中钨高新", [])

    assert turn.active_stock_context is None
    # 仍在可查池里（用户自己的股票），只是不设为本次讨论对象
    assert "000657" in turn.stock_scope.allowed_stock_codes


def test_pool_allowed_even_without_confirmed_target(db):
    service = AgentChatSessionService(db)
    config = SimpleNamespace(stock_list=["600519", "000657"], report_language="zh", agent_skills=[])

    turn = service.prepare_session_turn(config, "pool-general", "什么是止损策略", [])

    assert turn.active_stock_context is None
    assert {"600519", "000657"} <= set(turn.stock_scope.allowed_stock_codes)


def test_empty_pool_general_question_stays_plain(db):
    service = AgentChatSessionService(db)
    config = SimpleNamespace(stock_list=[], report_language="zh", agent_skills=[])

    turn = service.prepare_session_turn(config, "pool-empty", "什么是止损策略", [])

    assert turn.clarification is None
    assert turn.stock_scope.allowed_stock_codes == frozenset()


def test_public_guard_text_hides_internal_codes():
    text = public_guard_result_text({
        "error": "stock_scope_violation",
        "expected_stock_code": "",
        "requested_stock_code": "000657",
        "allowed_stock_codes": [],
        "retriable": False,
    })
    assert "没确认要查哪只股票" in text
    for internal in ("stock_scope_violation", "allowed_stock_codes",
                     "expected_stock_code", "requested_stock_code", "股票池越界"):
        assert internal not in text
