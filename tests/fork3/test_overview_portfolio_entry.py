# -*- coding: utf-8 -*-
"""总览刷新+持仓录入整改后端测试：中文名来源/快照 name/账户 kind/交易日。"""

import sqlite3


def test_resolve_stock_name_zhongwu_all_forms():
    from src.data.stock_index_loader import resolve_stock_name

    for code in ("000657", "000657.SZ", "sz000657", "SZ000657"):
        assert resolve_stock_name(code) == "中钨高新", code
    assert resolve_stock_name("999999") is None


def test_holdings_stock_name_prefix_form_without_history():
    from src.fork3.holdings import _stock_name

    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    # 无 analysis_history/证券表时靠代码映射/股票索引，sz 前缀也要认
    assert _stock_name(conn, "sz000657") == "中钨高新"
    assert _stock_name(conn, "000657") == "中钨高新"


def test_portfolio_position_schema_carries_name_and_account_kind():
    from api.v1.schemas.portfolio import PortfolioAccountItem, PortfolioPositionItem

    position = PortfolioPositionItem(
        symbol="000657", name="中钨高新", market="cn", currency="CNY",
        quantity=1000, avg_cost=35.0, total_cost=35000.0, last_price=36.07,
        market_value_base=36070.0, unrealized_pnl_base=1070.0,
        valuation_currency="CNY",
    )
    assert position.name == "中钨高新"
    account = PortfolioAccountItem(
        id=1, name="真实持仓", kind="real", market="cn",
        base_currency="CNY", is_active=True,
    )
    assert account.kind == "real"


def test_position_name_resolver_in_portfolio_service():
    from src.services.portfolio_service import _resolve_position_name

    assert _resolve_position_name("000657") == "中钨高新"
    assert _resolve_position_name("sz000657") == "中钨高新"


def test_trading_day_weekend_is_not_trading():
    from api.v1.endpoints.stocks import get_trading_day

    # 2026-12-12 周六、2026-12-13 周日：不依赖交易日历包
    assert get_trading_day(date="2026-12-12").is_trading_day is False
    assert get_trading_day(date="2026-12-13").is_trading_day is False
