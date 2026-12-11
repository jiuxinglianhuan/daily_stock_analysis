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
