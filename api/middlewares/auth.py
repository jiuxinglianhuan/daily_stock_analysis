# -*- coding: utf-8 -*-
"""
Auth middleware: protect /api/v1/* when admin auth is enabled.

fork3: 会话 Cookie 或 API 密钥（X-API-Key / Bearer）双通道；
read scope 密钥只能调 GET，写端点要求 write；触发类端点限流；
/docs、/redoc、/openapi.json 不再公网免登录（需会话或密钥）。
"""

from __future__ import annotations

import logging
from typing import Callable

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from src.auth import COOKIE_NAME, is_auth_enabled, verify_session

logger = logging.getLogger(__name__)

EXEMPT_PATHS = frozenset({
    "/api/v1/auth/login",
    "/api/v1/auth/status",
    "/api/health",
    "/api/v1/health",
    "/health",
})

# fork3: 文档路径改为需认证
DOC_PATHS = frozenset({"/docs", "/redoc", "/openapi.json"})

# fork3: 触发类写端点（限流 6 次/小时/密钥）
_TRIGGER_PATHS = (
    "/api/v1/analysis/analyze",
    "/api/v1/system/scheduler/run-now",
)


def _path_exempt(path: str) -> bool:
    """Check if path is exempt from auth."""
    normalized = path.rstrip("/") or "/"
    return normalized in EXEMPT_PATHS


def _extract_api_key(request: Request) -> str:
    key = request.headers.get("X-API-Key") or ""
    if key:
        return key.strip()
    auth = request.headers.get("Authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return ""


class AuthMiddleware(BaseHTTPMiddleware):
    """Require valid session or API key for /api/v1/* when auth is enabled."""

    async def dispatch(
        self,
        request: Request,
        call_next: Callable,
    ):
        if not is_auth_enabled():
            return await call_next(request)

        path = request.url.path
        if _path_exempt(path):
            return await call_next(request)

        is_doc_path = (path.rstrip("/") or "/") in DOC_PATHS
        if not path.startswith("/api/v1/") and not is_doc_path:
            return await call_next(request)

        cookie_val = request.cookies.get(COOKIE_NAME)
        if cookie_val and verify_session(cookie_val):
            return await call_next(request)

        # fork3: API 密钥通道
        api_key = _extract_api_key(request)
        if api_key:
            try:
                from src.fork3.apikey import check_rate_limit, scope_allows, verify_api_key

                identity = verify_api_key(api_key)
            except Exception as exc:  # noqa: BLE001
                logger.warning("[fork3] api key verification error: %s", exc)
                identity = None
            if identity is not None:
                if not scope_allows(identity["scope"], request.method):
                    return JSONResponse(
                        status_code=403,
                        content={
                            "error": "insufficient_scope",
                            "message": "API key scope does not allow this operation",
                        },
                    )
                bucket = f"key:{identity['id']}"
                if not check_rate_limit(bucket):
                    return JSONResponse(
                        status_code=429,
                        content={"error": "rate_limited", "message": "Too many requests"},
                    )
                if path.startswith(_TRIGGER_PATHS) and not check_rate_limit(bucket, trigger=True):
                    return JSONResponse(
                        status_code=429,
                        content={"error": "rate_limited", "message": "Trigger rate limit exceeded"},
                    )
                request.state.fork3_api_key = identity
                return await call_next(request)

        return JSONResponse(
            status_code=401,
            content={
                "error": "unauthorized",
                "message": "Login required",
            },
        )


def add_auth_middleware(app):
    """Add auth middleware to protect API routes.

    The middleware is always registered; whether auth is enforced is determined
    at request time by is_auth_enabled() so the decision stays consistent across
    any runtime configuration reload.
    """
    app.add_middleware(AuthMiddleware)
