# -*- coding: utf-8 -*-
"""fork3 商品价格：钨精矿/APT/镨钕。主路 Muse 喂入，落 fork3_commodity_prices。"""

from __future__ import annotations

from datetime import date

from src.fork3.db import connect

COMMODITIES = {
    "tungsten_concentrate_65": "65%黑钨精矿",
    "apt": "APT",
    "praseodymium_neodymium_oxide": "氧化镨钕",
}

CODE_COMMODITY = {
    "000657": ["tungsten_concentrate_65", "apt"],
    "000831": ["praseodymium_neodymium_oxide"],
}

STALE_DAYS = 3


def commodity_overview() -> list[dict]:
    out = []
    with connect() as conn:
        for symbol, name in COMMODITIES.items():
            rows = conn.execute(
                "SELECT date, price, unit, source FROM fork3_commodity_prices "
                "WHERE symbol=? ORDER BY date DESC LIMIT 10",
                (symbol,),
            ).fetchall()
            if not rows:
                out.append({"symbol": symbol, "name": name, "price": None, "unit": "",
                            "date": None, "source": "", "week_change_pct": None,
                            "stale": True, "fed": False})
                continue
            latest = rows[0]
            week_change = None
            latest_date = date.fromisoformat(latest["date"])
            for row in rows[1:]:
                if (latest_date - date.fromisoformat(row["date"])).days >= 5:
                    if row["price"]:
                        week_change = round((latest["price"] - row["price"]) / row["price"] * 100, 2)
                    break
            stale = (date.today() - latest_date).days > STALE_DAYS
            out.append({
                "symbol": symbol,
                "name": name,
                "price": latest["price"],
                "unit": latest["unit"],
                "date": latest["date"],
                "source": latest["source"],
                "week_change_pct": week_change,
                "stale": stale,
                "fed": True,
            })
    return out


def commodity_prompt_section(code: str) -> str:
    symbols = CODE_COMMODITY.get(code, [])
    if not symbols:
        return ""
    overview = {c["symbol"]: c for c in commodity_overview()}
    lines = []
    for symbol in symbols:
        item = overview.get(symbol)
        if not item or item["price"] is None:
            lines.append(f"- {COMMODITIES[symbol]}：暂无数据（待外部补齐）")
            continue
        stale_note = "（数据已过期）" if item["stale"] else ""
        week = f"，周涨跌 {item['week_change_pct']:+.2f}%" if item["week_change_pct"] is not None else ""
        lines.append(
            f"- {item['name']} {item['price']} {item['unit']}（{item['date']}，来源 {item['source'] or '外部补齐'}"
            f"{week}）{stale_note}"
        )
    if not lines:
        return ""
    return "【商品价格（fork3）】\n" + "\n".join(lines)
