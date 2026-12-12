# -*- coding: utf-8 -*-
"""fork3 API 端点组（新增文件）：密钥/TOTP/喂入/账本/持仓计划/公告/模拟盘/完整度/总览。

权限模型：中间件负责会话或 API 密钥双通道与 scope；密钥管理与 TOTP 管理
在此再校验「必须是网页会话」，API 密钥不能管理密钥。
"""

from __future__ import annotations

import logging
import os
from datetime import date
from typing import Any, Optional

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from src.auth import COOKIE_NAME, is_auth_enabled, verify_session, verify_stored_password

logger = logging.getLogger(__name__)
router = APIRouter()


def _require_session(request: Request) -> Optional[JSONResponse]:
    if not is_auth_enabled():
        return None
    cookie_val = request.cookies.get(COOKIE_NAME)
    if cookie_val and verify_session(cookie_val):
        return None
    return JSONResponse(status_code=403, content={
        "error": "session_required",
        "message": "此操作仅限网页登录会话，API 密钥不可用",
    })


# ---- 请求模型 ------------------------------------------------------------

class ApiKeyCreate(BaseModel):
    name: str = ""
    scope: str = "read"


class FeedRequest(BaseModel):
    items: list[dict[str, Any]] = Field(default_factory=list)


class ClaudeViewRequest(BaseModel):
    date: str
    code: str
    view: str
    direction: str = ""


class SettleRequest(BaseModel):
    date: str
    code: str
    next_change_pct: float


class HoldingPlanRequest(BaseModel):
    code: str
    core_shares: float = 0
    active_shares: float = 0
    triggers: list[dict[str, Any]] = Field(default_factory=list)
    note: str = ""


class WatchlistRequest(BaseModel):
    codes: list[str] = Field(default_factory=list)


class TotpCodeRequest(BaseModel):
    code: str = ""


class TotpDisableRequest(BaseModel):
    password: str = ""
    code: str = ""


class HomeSettingRequest(BaseModel):
    default_home: str = "overview"


class PeerGroupRequest(BaseModel):
    code: str
    peers: list[dict[str, Any]] = Field(default_factory=list)


class AccountKindRequest(BaseModel):
    kind: str
    note: str = ""


class MethodRequest(BaseModel):
    name: str = ""
    status: Optional[str] = None
    description: Optional[str] = None
    candidates: Optional[list[Any]] = None
    methods: Optional[list[dict[str, Any]]] = None


class NotifyChannelsRequest(BaseModel):
    channels: dict[str, Any] = Field(default_factory=dict)


class NotifyTestRequest(BaseModel):
    channel: str = ""


class BarkConfigRequest(BaseModel):
    server_url: str = ""
    # 留空 = 沿用已保存的密钥；密钥只写不读，接口永不回显
    device_key: str = ""


def _unprocessable(message: str) -> JSONResponse:
    return JSONResponse(status_code=422, content={
        "error": "validation_error", "message": message, "detail": message})


# ---- API 密钥管理（仅会话） ----------------------------------------------

@router.post("/api-keys", summary="生成 API 密钥（明文只返回一次）")
async def create_key(request: Request, body: ApiKeyCreate):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.apikey import create_api_key

    try:
        return create_api_key(body.name, body.scope)
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"error": "invalid_scope", "message": str(exc)})


@router.get("/api-keys", summary="API 密钥列表（不含明文）")
async def list_keys(request: Request):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.apikey import list_api_keys

    return {"keys": list_api_keys()}


@router.delete("/api-keys/{key_id}", summary="吊销 API 密钥")
async def delete_key(request: Request, key_id: int):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.apikey import revoke_api_key

    return {"ok": revoke_api_key(key_id)}


# ---- TOTP 二次认证（仅会话） ----------------------------------------------

@router.get("/totp/status", summary="Authenticator 状态")
async def totp_status(request: Request):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.totp import totp_status as _status

    return _status()


@router.post("/totp/setup", summary="生成 Authenticator 绑定密钥")
async def totp_setup(request: Request):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.totp import setup_totp

    try:
        return setup_totp()
    except ValueError:
        return JSONResponse(status_code=400, content={
            "error": "totp_already_enabled", "message": "已启用二次认证，请先禁用再重新绑定"})


@router.post("/totp/enable", summary="校验验证码并启用二次认证（返回备用码）")
async def totp_enable(request: Request, body: TotpCodeRequest):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.totp import enable_totp

    backup_codes = enable_totp(body.code)
    if backup_codes is None:
        return JSONResponse(status_code=400, content={
            "error": "totp_invalid", "message": "验证码不正确，请确认 Authenticator 时间同步"})
    return {"ok": True, "backup_codes": backup_codes}


@router.post("/totp/disable", summary="禁用二次认证（需密码+验证码）")
async def totp_disable(request: Request, body: TotpDisableRequest):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.totp import disable_totp, verify_login_code

    if is_auth_enabled() and not verify_stored_password(body.password):
        return JSONResponse(status_code=401, content={"error": "invalid_password", "message": "密码错误"})
    if not verify_login_code(body.code):
        return JSONResponse(status_code=400, content={"error": "totp_invalid", "message": "验证码不正确"})
    disable_totp()
    try:
        from src.fork3.trusted_devices import revoke_all_trusted_devices

        revoke_all_trusted_devices()
    except Exception:
        pass
    return {"ok": True}


@router.get("/trusted-devices", summary="可信设备列表（仅会话）")
async def trusted_devices(request: Request):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.trusted_devices import COOKIE_NAME as TRUSTED_COOKIE, list_trusted_devices

    return {"devices": list_trusted_devices(request.cookies.get(TRUSTED_COOKIE))}


@router.delete("/trusted-devices/{device_id}", summary="撤销可信设备（立即失效，仅会话）")
async def delete_trusted_device(request: Request, device_id: str):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.trusted_devices import revoke_trusted_device

    return {"ok": revoke_trusted_device(device_id)}


# ---- 数据喂入 --------------------------------------------------------------

@router.post("/feed", summary="数据喂入（公告/板块/涨跌家数/商品价/新闻/方法信号等）")
async def feed(body: FeedRequest):
    from src.fork3.feed_store import put_feed_items

    return put_feed_items(body.items)


# ---- 判断对照账本 ----------------------------------------------------------

@router.get("/ledger", summary="判断对照账本（DSA vs Muse vs 实际）")
async def ledger(limit: int = 30):
    from src.fork3.ledger import ledger_overview

    return ledger_overview(limit=limit)


@router.post("/ledger/claude-view", summary="写入 Muse 当日判断")
async def claude_view(body: ClaudeViewRequest):
    from src.fork3.ledger import record_claude_view

    record_claude_view(body.date, body.code, body.view, body.direction)
    return {"ok": True}


@router.post("/ledger/settle", summary="结算次日涨跌命中")
async def settle(body: SettleRequest):
    from src.fork3.ledger import settle_next_change

    return settle_next_change(body.date, body.code, body.next_change_pct)


# ---- 持仓计划 --------------------------------------------------------------

@router.get("/holdings/plans", summary="做 T 计划列表")
async def holding_plans():
    from src.fork3.holdings import list_plans

    return {"plans": list_plans()}


@router.put("/holdings/plan", summary="维护做 T 计划触发点")
@router.post("/holdings/plan", summary="维护做 T 计划触发点（同 PUT）")
async def holding_plan(body: HoldingPlanRequest):
    from src.fork3.holdings import upsert_plan

    try:
        return upsert_plan(body.code, body.core_shares, body.active_shares, body.triggers, body.note)
    except ValueError as exc:
        return _unprocessable(str(exc))


@router.get("/holdings/accounts", summary="组合账户列表（含真实/模拟标记）")
async def holding_accounts():
    from src.fork3.holdings import list_accounts

    return list_accounts()


@router.put("/holdings/accounts/{account_id}/kind", summary="标记账户真实/模拟")
async def holding_account_kind(account_id: int, body: AccountKindRequest):
    from src.fork3.holdings import set_account_kind

    try:
        return set_account_kind(account_id, body.kind, body.note)
    except ValueError as exc:
        return _unprocessable(str(exc))


@router.put("/peers/group", summary="维护同行组")
async def peer_group(body: PeerGroupRequest):
    from src.fork3.peers import set_peer_group

    return {"code": body.code, "peers": set_peer_group(body.code, body.peers)}


# ---- 自选股 ----------------------------------------------------------------

@router.get("/watchlist", summary="自选股清单")
async def watchlist():
    from src.fork3.overview import watchlist_codes

    return {"codes": watchlist_codes()}


@router.put("/watchlist", summary="更新自选股（写回 STOCK_LIST）")
async def update_watchlist(body: WatchlistRequest):
    codes = [c.strip() for c in body.codes if c and c.strip()]
    if not codes:
        return JSONResponse(status_code=400, content={"error": "empty_watchlist", "message": "自选股不能为空"})
    value = ",".join(codes)
    try:
        from src.core.config_manager import ConfigManager

        ConfigManager().apply_updates(updates=[("STOCK_LIST", value)], sensitive_keys=set())
    except Exception as exc:  # noqa: BLE001
        logger.warning("[fork3] watchlist persist via ConfigManager failed: %s", exc)
        os.environ["STOCK_LIST"] = value
    os.environ["STOCK_LIST"] = value
    return {"ok": True, "codes": codes}


# ---- 公告监控 --------------------------------------------------------------

@router.get("/announcements", summary="公告监控记录")
async def announcements(code: str = "", days: int = 7, limit: int = 50):
    from src.fork3.announcements import recent_announcements

    return {"announcements": recent_announcements(code=code, days=days, limit=limit)}


@router.post("/announcements/poll", summary="立即轮询自选股公告")
async def announcements_poll():
    from src.fork3.announcements import poll_announcements
    from src.fork3.overview import watchlist_codes

    return poll_announcements(watchlist_codes())


# ---- 模拟盘 / 方法 ----------------------------------------------------------

@router.get("/sim/overview", summary="模拟盘总览（只读代理账本，全部账户）")
async def sim_overview():
    from src.fork3.sim_proxy import sim_overview as _overview

    return _overview()


class SimTradeRequest(BaseModel):
    account: str = ""
    side: str = ""
    code: str = ""
    name: str = ""
    price: float = 0
    shares: int = 0
    date: str = ""


@router.get("/sim/trades", summary="模拟盘交易流水（代理账本）")
async def sim_trades(account: str = "", limit: int = 200):
    from src.fork3.sim_proxy import sim_trades as _trades

    return _trades(account=account, limit=limit)


@router.post("/sim/trades", summary="模拟买卖记账（代理账本，自动扣现金算费率）")
async def sim_trade_create(body: SimTradeRequest):
    from src.fork3.sim_proxy import sim_trade_create as _create

    return _create(account=body.account, side=body.side, code=body.code,
                   name=body.name, price=body.price, shares=body.shares, day=body.date)


@router.get("/sim/watchlist", summary="模拟盘关注列表详情（代理账本 14:30 候选）")
async def sim_watchlist(day: str = ""):
    from src.fork3.sim_proxy import sim_watchlist as _watchlist

    return _watchlist(day=day)


@router.get("/sim/methods", summary="方法信号/趋势门/B4B5 成交率")
async def sim_methods():
    from src.fork3.sim_proxy import sim_methods as _methods

    return _methods()


# ---- 模拟盘设置/账户直通账本（fork34） --------------------------------------

class SimSettingsRequest(BaseModel):
    quote_source: Optional[str] = None
    refresh_seconds: Optional[int] = None


class SimFeeRateRequest(BaseModel):
    effective_date: str = ""
    buy_rate: float = 0
    sell_rate: float = 0
    note: str = ""


class SimPasswordRequest(BaseModel):
    password: str = ""


class SimApiKeyRequest(BaseModel):
    name: str = ""


class SimAccountRequest(BaseModel):
    display: str = ""
    group: str = "短线"
    initial_capital: float = 30000
    name: str = ""
    cash: Optional[float] = None


class SimTradeEditRequest(BaseModel):
    date: str = ""
    side: str = ""
    price: float = 0
    shares: int = 0


@router.get("/sim/settings", summary="模拟盘设置（直通账本：行情源/费率历史/刷新间隔）")
async def sim_settings_get():
    from src.fork3.sim_proxy import sim_settings_get as _get

    return _get()


@router.post("/sim/settings", summary="保存模拟盘设置（直通账本）")
async def sim_settings_save(request: Request, body: SimSettingsRequest):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_settings_save as _save

    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    return _save(updates)


@router.post("/sim/fee-rates", summary="新增一档费率（直通账本）")
async def sim_fee_rate_add(request: Request, body: SimFeeRateRequest):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_fee_rate_add as _add

    return _add(body.model_dump())


@router.post("/sim/fee-rates/{rate_id}/activate", summary="费率设为当前（直通账本）")
async def sim_fee_rate_activate(request: Request, rate_id: int):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_fee_rate_activate as _activate

    return _activate(rate_id)


@router.delete("/sim/fee-rates/{rate_id}", summary="删一档费率（直通账本）")
async def sim_fee_rate_delete(request: Request, rate_id: int):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_fee_rate_delete as _delete

    return _delete(rate_id)


@router.post("/sim/settings/password", summary="模拟账本登录密码（直通账本）")
async def sim_password_save(request: Request, body: SimPasswordRequest):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_password_save as _save

    return _save(body.password)


@router.get("/sim/api-keys", summary="模拟账本 API 密钥列表（直通账本）")
async def sim_api_keys_list(request: Request):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_api_keys_list as _list

    return _list()


@router.post("/sim/api-keys", summary="生成模拟账本 API 密钥（直通账本，只返回一次）")
async def sim_api_key_create(request: Request, body: SimApiKeyRequest):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_api_key_create as _create

    return _create(body.name)


@router.delete("/sim/api-keys/{key_id}", summary="吊销模拟账本 API 密钥（直通账本）")
async def sim_api_key_revoke(request: Request, key_id: int):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_api_key_revoke as _revoke

    return _revoke(key_id)


@router.post("/sim/accounts", summary="新增模拟账户（直通账本）")
async def sim_account_create(request: Request, body: SimAccountRequest):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_account_create as _create

    return _create({"display": body.display, "group": body.group,
                    "initial_capital": body.initial_capital})


@router.put("/sim/accounts/{name}", summary="编辑模拟账户（直通账本）")
async def sim_account_update(request: Request, name: str, body: SimAccountRequest):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_account_update as _update

    updates = {"display": body.display, "group": body.group,
               "initial_capital": body.initial_capital}
    if body.cash is not None:
        updates["cash"] = body.cash
    return _update(name, updates)


@router.delete("/sim/accounts/{name}", summary="删除模拟账户（直通账本）")
async def sim_account_delete(request: Request, name: str):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_account_delete as _delete

    return _delete(name)


@router.put("/sim/trades/{trade_id}", summary="编辑模拟交易（直通账本）")
async def sim_trade_update(request: Request, trade_id: int, body: SimTradeEditRequest):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_trade_update as _update

    return _update(trade_id, body.model_dump())


@router.delete("/sim/trades/{trade_id}", summary="删除模拟交易（直通账本）")
async def sim_trade_delete(request: Request, trade_id: int):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_trade_delete as _delete

    return _delete(trade_id)


@router.delete("/sim/watchlist/{item_id}", summary="删除关注条目（直通账本）")
async def sim_watch_delete(request: Request, item_id: int):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.sim_proxy import sim_watch_delete as _delete

    return _delete(item_id)


@router.get("/sim/kline", summary="关注详情日K（直通账本）")
async def sim_kline(code: str = ""):
    from src.fork3.sim_proxy import sim_kline as _kline

    return _kline(code)


@router.get("/sim/minute", summary="关注详情分时（直通账本）")
async def sim_minute(code: str = ""):
    from src.fork3.sim_proxy import sim_minute as _minute

    return _minute(code)


@router.get("/sim/quote", summary="模拟盘行情查询（直通账本）")
async def sim_quote(codes: str = ""):
    from src.fork3.sim_proxy import sim_quote as _quote

    return _quote(codes)


@router.get("/sim/backup", summary="下载模拟账本数据库备份（直通账本）")
async def sim_backup(request: Request):
    denied = _require_session(request)
    if denied:
        return denied
    from fastapi.responses import Response

    from src.fork3.sim_proxy import sim_download

    try:
        data, ctype, filename = sim_download("/api/backup")
    except Exception as exc:  # noqa: BLE001
        return JSONResponse(status_code=502, content={
            "error": "ledger_unavailable", "message": f"账本备份下载失败：{exc}"})
    return Response(content=data, media_type=ctype, headers={
        "Content-Disposition": f'attachment; filename="{filename}"'})


@router.get("/sim/export.csv", summary="导出模拟交易 CSV（直通账本）")
async def sim_export_csv(request: Request):
    denied = _require_session(request)
    if denied:
        return denied
    from fastapi.responses import Response

    from src.fork3.sim_proxy import sim_download

    try:
        data, ctype, filename = sim_download("/api/export.csv")
    except Exception as exc:  # noqa: BLE001
        return JSONResponse(status_code=502, content={
            "error": "ledger_unavailable", "message": f"账本 CSV 导出失败：{exc}"})
    return Response(content=data, media_type="text/csv; charset=utf-8", headers={
        "Content-Disposition": f'attachment; filename="{filename}"'})


# ---- 盯盘引擎 / 盘中结论（fork34） ------------------------------------------

class IntradayNoteRequest(BaseModel):
    content: str = ""
    code: str = ""
    name: str = ""
    title: str = ""
    verdict: str = ""


@router.get("/analysis-progress", summary="分析执行进度（当前股票/阶段/已完成数/失败原因）")
async def analysis_progress():
    from src.fork3.analysis_progress import progress_snapshot

    return progress_snapshot()


@router.get("/watch/status", summary="盯盘引擎状态（触发点轮询）")
async def watch_status():
    from src.fork3.watch_engine import watch_status as _status

    return _status()


@router.get("/watch/events", summary="触发点到价历史")
async def watch_events(limit: int = 50):
    from src.fork3.watch_engine import trigger_events

    return {"events": trigger_events(limit=limit)}


@router.post("/watch/check", summary="立即跑一轮触发点检查")
async def watch_check():
    from src.fork3.watch_engine import check_triggers

    return check_triggers()


@router.post("/intraday-note", summary="写入盘中结论（Muse 盘中检查，总览显示）")
async def intraday_note_create(body: IntradayNoteRequest):
    from src.fork3.intraday import add_intraday_note

    try:
        return {"ok": True, **add_intraday_note(
            body.content, code=body.code, name=body.name,
            title=body.title, verdict=body.verdict)}
    except ValueError as exc:
        return _unprocessable(str(exc))


@router.get("/intraday-note", summary="最新盘中结论")
async def intraday_note_latest(limit: int = 5):
    from src.fork3.intraday import latest_intraday_notes

    notes = latest_intraday_notes(limit=limit)
    return {"notes": notes, "latest": notes[0] if notes else None}


# ---- 完整度 / 摘要 / 总览 ----------------------------------------------------

@router.get("/completeness/{day}", summary="数据完整度矩阵")
async def completeness(day: str):
    from src.fork3.completeness import completeness_for_date

    return completeness_for_date(day)


@router.get("/reports/{day}/summary", summary="当日结论结构化摘要")
async def reports_summary(day: str):
    from src.fork3.overview import reports_summary as _summary

    reports = _summary(day)
    return {"date": day, "reports": reports, "empty": not reports,
            "reason": "" if reports else f"{day} 暂无分析结论：当日分析未运行或尚未落库。"}


@router.get("/market-review/{day}", summary="大盘复盘结构化（涨跌家数/板块）")
async def market_review(day: str):
    from src.fork3.overview import market_review_summary

    return market_review_summary(day)


@router.get("/overview", summary="fork3 总览页数据")
async def overview(day: Optional[str] = None):
    from src.fork3.overview import build_overview

    return build_overview(day or date.today().isoformat())


# ---- 默认首页设置 ------------------------------------------------------------

@router.get("/settings/home", summary="默认首页设置")
async def home_setting():
    from src.fork3.overview import get_setting

    return {"default_home": get_setting("default_home", "overview")}


@router.put("/settings/home", summary="设置默认首页（overview/home）")
async def update_home_setting(request: Request, body: HomeSettingRequest):
    denied = _require_session(request)
    if denied:
        return denied
    if body.default_home not in ("overview", "home"):
        return JSONResponse(status_code=400, content={"error": "invalid_value", "message": "只能是 overview 或 home"})
    from src.fork3.overview import set_setting

    set_setting("default_home", body.default_home)
    return {"ok": True, "default_home": body.default_home}


# ---- 方法库 ----------------------------------------------------------------

@router.get("/methods", summary="方法库（验证状态，空库自动 seed）")
async def methods_list():
    from src.fork3.methods import list_methods

    return list_methods()


@router.post("/methods", summary="新增/更新方法（单条或 methods 列表，经 feed 落库）")
async def methods_upsert(body: MethodRequest):
    from src.fork3.feed_store import put_feed_items
    from src.fork3.methods import list_methods

    items = body.methods if body.methods else [{
        "name": body.name, "status": body.status,
        "description": body.description, "candidates": body.candidates,
    }]
    feed_items = [{"type": "method",
                   "payload": {k: v for k, v in item.items() if v is not None}}
                  for item in items if isinstance(item, dict)]
    if not feed_items:
        return _unprocessable("方法条目不能为空：请给 name 或 methods 列表")
    result = put_feed_items(feed_items)
    if result["rejected"]:
        return _unprocessable(result["rejected"][0]["error"])
    return list_methods()


# ---- 通知渠道 --------------------------------------------------------------

def _notify_channels_payload(channels: dict) -> dict:
    # channels 为正式契约；顶层同名键为兼容已上线前端解析
    # （其 parseNotifyChannels 只认 channels 数组或顶层 bark/email/pushplus，
    # 认不出 channels 对象时会误报「读不到已保存的渠道设置」）。
    return {"channels": channels, **channels}


@router.get("/notify/channels", summary="通知渠道开关（Bark/邮件/PushPlus）")
async def notify_channels_get():
    from src.fork3.notify_channels import get_notify_channels

    return _notify_channels_payload(get_notify_channels())


@router.put("/notify/channels", summary="设置通知渠道开关")
async def notify_channels_put(body: NotifyChannelsRequest):
    from src.fork3.notify_channels import set_notify_channels

    try:
        return _notify_channels_payload(set_notify_channels(body.channels))
    except ValueError as exc:
        return _unprocessable(str(exc))


@router.post("/notify/test", summary="发送渠道测试通知")
@router.post("/notify/channels/test", summary="发送渠道测试通知（同 /notify/test）")
async def notify_test(body: NotifyTestRequest):
    from src.fork3.notify_channels import test_notify_channel

    return test_notify_channel(body.channel)


@router.get("/notify/bark", summary="Bark 配置状态（只回是否已配置与服务器地址，不回显密钥）")
async def bark_config_get():
    from src.fork3.bark_config import bark_config_status

    return bark_config_status()


@router.put("/notify/bark", summary="保存 Bark 配置到数据库（仅网页会话，密钥不回显）")
async def bark_config_put(request: Request, body: BarkConfigRequest):
    denied = _require_session(request)
    if denied:
        return denied
    from src.fork3.bark_config import save_bark_config

    try:
        return save_bark_config(body.server_url, body.device_key)
    except ValueError as exc:
        return _unprocessable(str(exc))
    except Exception:
        logger.exception("[fork3] failed to save Bark config to DB")
        return JSONResponse(status_code=500, content={
            "error": "bark_save_failed",
            "message": "Bark 配置没存进去：数据库写入失败，请稍后重试；反复失败看服务器日志",
        })
