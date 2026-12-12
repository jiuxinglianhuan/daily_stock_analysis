# -*- coding: utf-8 -*-
"""fork3 API 集成测试：中间件双通道/scope/文档收紧/喂入/账本/TOTP 登录。"""

import os

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setenv("ADMIN_AUTH_ENABLED", "true")
    # 写 .env 供 is_auth_enabled 读取
    from pathlib import Path

    env_path = Path(os.environ["DATABASE_PATH"]).parent / ".env"
    env_path.write_text("ADMIN_AUTH_ENABLED=true\n", encoding="utf-8")
    monkeypatch.setenv("ENV_FILE", str(env_path))

    from api.middlewares.auth import add_auth_middleware
    from api.v1.endpoints import auth as auth_endpoint
    from api.v1.endpoints import fork3 as fork3_endpoint
    from src.auth import refresh_auth_state, set_initial_password

    refresh_auth_state()
    set_initial_password("test-password-123")

    app = FastAPI(title="fork3-test")
    add_auth_middleware(app)
    app.include_router(auth_endpoint.router, prefix="/api/v1/auth")
    app.include_router(fork3_endpoint.router, prefix="/api/v1/fork3")

    @app.get("/api/v1/history/daily")
    async def _history():
        return {"ok": True}

    with TestClient(app) as test_client:
        yield test_client
    refresh_auth_state()


def _login(client, **extra):
    return client.post("/api/v1/auth/login", json={"password": "test-password-123", **extra})


def test_unauthenticated_and_docs_locked(client):
    assert client.get("/api/v1/fork3/overview").status_code == 401
    assert client.get("/docs").status_code == 401
    assert client.get("/openapi.json").status_code == 401
    assert client.get("/api/v1/auth/status").status_code == 200


def test_session_flow_and_key_management(client):
    resp = _login(client)
    assert resp.status_code == 200
    # 会话可生成密钥
    created = client.post("/api/v1/fork3/api-keys", json={"name": "claude", "scope": "write"})
    assert created.status_code == 200
    api_key = created.json()["api_key"]
    # 密钥通道读/写（新客户端无会话 cookie）
    client = TestClient(client.app)
    headers = {"X-API-Key": api_key}
    assert client.get("/api/v1/fork3/watchlist", headers=headers).status_code == 200
    feed = client.post(
        "/api/v1/fork3/feed",
        json={"items": [{"type": "market_breadth", "date": "2026-12-11",
                         "payload": {"up": 2896, "down": 2425}, "source": "示例"}]},
        headers=headers,
    )
    assert feed.status_code == 200 and feed.json()["accepted"] == 1
    # 密钥不能管理密钥
    assert client.get("/api/v1/fork3/api-keys", headers=headers).status_code == 403
    # 文档带密钥可看
    assert client.get("/openapi.json", headers=headers).status_code == 200


def test_read_scope_cannot_write(client):
    _login(client)
    created = client.post("/api/v1/fork3/api-keys", json={"name": "ro", "scope": "read"})
    api_key = created.json()["api_key"]
    client = TestClient(client.app)
    headers = {"Authorization": f"Bearer {api_key}"}
    assert client.get("/api/v1/fork3/ledger", headers=headers).status_code == 200
    assert client.post("/api/v1/fork3/feed", json={"items": []}, headers=headers).status_code == 403
    assert client.get("/api/v1/fork3/overview", headers={"X-API-Key": "dsa_invalid"}).status_code == 401


def test_totp_login_flow(client):
    _login(client)
    setup = client.post("/api/v1/fork3/totp/setup")
    assert setup.status_code == 200
    secret = setup.json()["secret"]
    from src.fork3.totp import totp_code

    enabled = client.post("/api/v1/fork3/totp/enable", json={"code": totp_code(secret)})
    assert enabled.status_code == 200
    assert len(enabled.json()["backup_codes"]) == 8
    status = client.get("/api/v1/auth/status").json()
    assert status["totpEnabled"] is True
    client = TestClient(client.app)
    # 无验证码被拒
    resp = _login(client)
    assert resp.status_code == 401 and resp.json()["error"] == "totp_required"
    # 带验证码通过
    resp = _login(client, totpCode=totp_code(secret))
    assert resp.status_code == 200


def test_trusted_device_remember_revoke_and_unchecked(client):
    _login(client)
    secret = client.post("/api/v1/fork3/totp/setup").json()["secret"]
    from src.fork3.totp import totp_code

    assert client.post("/api/v1/fork3/totp/enable", json={"code": totp_code(secret)}).status_code == 200

    ua = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36"}
    device = TestClient(client.app)
    resp = device.post("/api/v1/auth/login", headers=ua,
                       json={"password": "test-password-123", "totpCode": totp_code(secret), "rememberDevice": True})
    assert resp.status_code == 200
    set_cookie = resp.headers.get("set-cookie", "")
    assert "dsa_trusted_device=" in set_cookie
    assert "HttpOnly" in set_cookie and "Max-Age=2592000" in set_cookie
    trusted_cookie = device.cookies.get("dsa_trusted_device")
    assert trusted_cookie

    # 同设备只输密码免验证码；状态接口标记可信
    assert device.get("/api/v1/auth/status", headers=ua).json()["trustedDevice"] is True
    device.cookies.delete("dsa_session")
    assert device.post("/api/v1/auth/login", headers=ua, json={"password": "test-password-123"}).status_code == 200

    # 换浏览器指纹不认
    other = TestClient(client.app)
    other.cookies.set("dsa_trusted_device", trusted_cookie)
    resp = other.post("/api/v1/auth/login",
                      headers={"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X) Firefox/140.0"},
                      json={"password": "test-password-123"})
    assert resp.status_code == 401 and resp.json()["error"] == "totp_required"

    # 篡改签名不认
    tampered = TestClient(client.app)
    tampered.cookies.set("dsa_trusted_device", trusted_cookie[:-2] + "xx")
    assert tampered.post("/api/v1/auth/login", headers=ua,
                         json={"password": "test-password-123"}).status_code == 401

    # 设置里可见并可撤销，撤销立即失效
    devices = device.get("/api/v1/fork3/trusted-devices").json()["devices"]
    assert len(devices) == 1 and devices[0]["current"] is True
    assert "Windows" in devices[0]["label"] and "Chrome" in devices[0]["label"]
    assert device.delete(f"/api/v1/fork3/trusted-devices/{devices[0]['id']}").json()["ok"] is True
    device.cookies.delete("dsa_session")
    resp = device.post("/api/v1/auth/login", headers=ua, json={"password": "test-password-123"})
    assert resp.status_code == 401 and resp.json()["error"] == "totp_required"

    # 未勾选记住：验证码通过但不发可信 Cookie
    resp = device.post("/api/v1/auth/login", headers=ua,
                       json={"password": "test-password-123", "totpCode": totp_code(secret), "rememberDevice": False})
    assert resp.status_code == 200
    assert "dsa_trusted_device=" not in resp.headers.get("set-cookie", "")
    assert device.get("/api/v1/fork3/trusted-devices").json()["devices"] == []


def test_notify_channels_session_and_key_access(client, monkeypatch):
    """渠道设置：未登录 401；网页会话可读可写；read 密钥只读。

    响应须同时带 channels 对象与顶层 bark/email/pushplus，
    已上线前端解析器只认后者，缺了会误报「读不到已保存的渠道设置」。
    """
    monkeypatch.delenv("BARK_URL", raising=False)
    monkeypatch.delenv("BARK_KEY", raising=False)
    assert client.get("/api/v1/fork3/notify/channels").status_code == 401

    assert _login(client).status_code == 200
    resp = client.get("/api/v1/fork3/notify/channels")
    assert resp.status_code == 200
    data = resp.json()
    assert data["channels"]["bark"] == {"enabled": True, "configured": False}
    assert data["bark"] == data["channels"]["bark"]
    assert data["email"] == data["channels"]["email"]
    assert data["pushplus"] == data["channels"]["pushplus"]

    put = client.put("/api/v1/fork3/notify/channels",
                     json={"channels": {"email": True, "bark": False}})
    assert put.status_code == 200
    assert put.json()["channels"]["email"]["enabled"] is True
    assert put.json()["bark"]["enabled"] is False
    assert client.get("/api/v1/fork3/notify/channels").json()["email"]["enabled"] is True

    created = client.post("/api/v1/fork3/api-keys", json={"name": "ro", "scope": "read"})
    key_client = TestClient(client.app)
    headers = {"X-API-Key": created.json()["api_key"]}
    assert key_client.get("/api/v1/fork3/notify/channels", headers=headers).status_code == 200
    assert key_client.put("/api/v1/fork3/notify/channels",
                          json={"channels": {"bark": True}},
                          headers=headers).status_code == 403
