# -*- coding: utf-8 -*-
"""fork3 管线钩子：pipeline 只留一行调用，全部逻辑在此。

- enrich_news_context：把喂入公告/新闻、公告监控、NewsNow 热点、持仓计划、
  商品价格、同行对比拼成段落追加到 news_context（LLM 可见、报告可引用）。
- record_analysis_outcome：分析完成后写判断账本 + 数据完整度。
任何异常都降级为无注入，绝不阻塞主流程。
"""

from __future__ import annotations

import logging
from datetime import date
from typing import Optional

logger = logging.getLogger(__name__)


def enrich_news_context(code: str, stock_name: str, news_context: Optional[str],
                        current_price: Optional[float] = None) -> Optional[str]:
    try:
        from src.fork3.announcements import announcement_prompt_section
        from src.fork3.commodity import commodity_prompt_section
        from src.fork3.feed_store import feed_items_for_code, feed_label
        from src.fork3.holdings import plan_prompt_section
        from src.fork3.newsnow import newsnow_prompt_section
        from src.fork3.peers import peer_prompt_section

        sections: list[str] = []
        feed_items = feed_items_for_code(code)
        if feed_items:
            lines = ["【外部补齐数据（fork3 数据喂入）】"]
            for item in feed_items:
                title = item["title"] or item["content"][:80]
                lines.append(f"- {title}（{feed_label(item)}）")
                if item["content"] and item["content"] != title:
                    lines.append(f"  {item['content'][:300]}")
            sections.append("\n".join(lines))
        for builder in (
            lambda: announcement_prompt_section(code),
            lambda: newsnow_prompt_section(code, stock_name),
            lambda: plan_prompt_section(code, current_price),
            lambda: commodity_prompt_section(code),
            lambda: peer_prompt_section(code),
        ):
            try:
                section = builder()
            except Exception as exc:  # noqa: BLE001
                logger.warning("[fork3] context section failed for %s: %s", code, exc)
                section = ""
            if section:
                sections.append(section)
        if not sections:
            return news_context
        joined = "\n\n".join(sections)
        return f"{news_context}\n\n{joined}" if news_context else joined
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] enrich_news_context failed for %s: %s", code, exc)
        return news_context


def record_analysis_outcome(code: str, result, *, news_count: Optional[int] = None,
                            chip_available: bool = False, chip_estimate: bool = False,
                            financials_available: bool = False,
                            quote_available: bool = True,
                            technical_available: bool = True) -> None:
    """写判断账本（DSA 结论）与数据完整度。result 为 AnalysisResult 或鸭子类型。"""
    try:
        from src.fork3.completeness import record_completeness
        from src.fork3.feed_store import feed_items_for_code, latest_feed
        from src.fork3.ledger import record_dsa_verdict
        from src.fork3.newsnow import newsnow_status

        today = date.today().isoformat()
        verdict = str(getattr(result, "operation_advice", "") or "")
        score = getattr(result, "sentiment_score", None)
        close = getattr(result, "current_price", None) or getattr(result, "close_price", None)
        record_dsa_verdict(today, code, verdict, int(score) if score is not None else None,
                           float(close) if close else None)

        feed_announcements = feed_items_for_code(code, types=("announcement",))
        sector_feed = latest_feed("sector_rankings")
        breadth_feed = latest_feed("market_breadth")
        commodity_feed = latest_feed("commodity_price")
        peer_feed = latest_feed("peer_snapshot", code=code)
        chip_feed = latest_feed("chip_distribution", code=code)
        fin_feed = latest_feed("financials", code=code)
        newsnow = newsnow_status()
        newsnow_ok = any(s["count"] > 0 for s in newsnow["sources"])

        items = {
            "quote": {"status": "measured" if quote_available else "missing", "source": "fetcher"},
            "news": {
                "status": "measured" if (news_count or 0) > 0 else ("feed" if newsnow_ok else "missing"),
                "source": "search" if (news_count or 0) > 0 else ("NewsNow" if newsnow_ok else ""),
                "detail": f"count={news_count}" if news_count is not None else "",
            },
            "announcement": {
                "status": "feed" if feed_announcements else "measured",
                "source": "外部补齐" if feed_announcements else "公告监控",
            },
            "chip": {
                "status": "measured" if chip_available else (
                    "feed" if chip_feed else ("estimate" if chip_estimate else "missing")),
                "source": "外部补齐" if chip_feed and not chip_available else "",
            },
            "financials": {
                "status": "measured" if financials_available else ("feed" if fin_feed else "missing"),
                "source": "外部补齐" if fin_feed and not financials_available else "",
            },
            "technical": {"status": "measured" if technical_available else "missing", "source": "fetcher"},
            "sector": {"status": "feed" if sector_feed else "measured",
                       "source": "外部补齐" if sector_feed else "fetcher"},
            "breadth": {"status": "feed" if breadth_feed else "measured",
                        "source": "外部补齐" if breadth_feed else "fetcher"},
            "commodity": {"status": "feed" if commodity_feed else "missing",
                          "source": "外部补齐" if commodity_feed else ""},
            "peers": {"status": "feed" if peer_feed else "measured",
                      "source": "外部补齐" if peer_feed else "stock_daily"},
        }
        record_completeness(today, code, items)
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] record_analysis_outcome failed for %s: %s", code, exc)
