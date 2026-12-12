# -*- coding: utf-8 -*-
"""fork33 Bark 配置：设置页填服务器地址 + 设备密钥，后端写入 .env。

密钥只写不读：读取接口只回「是否已配置 / 服务器地址」，永不回显密钥明文，
也不进仓库（.env 本就在 .gitignore）。保存后同步 os.environ，
测试推送立刻生效，不用重启。
"""

from __future__ import annotations

import logging
import os
import re
import urllib.parse
from pathlib import Path

logger = logging.getLogger(__name__)

_KEYS = ("BARK_URL", "BARK_KEY")


def env_path() -> Path:
    env_file = os.getenv("ENV_FILE")
    if env_file:
        return Path(env_file)
    return Path(__file__).resolve().parents[2] / ".env"


def bark_config_status() -> dict:
    """只回状态与服务器地址，密钥永不回显。"""
    url = (os.getenv("BARK_URL") or "").strip()
    key_set = bool((os.getenv("BARK_KEY") or "").strip())
    return {
        "configured": bool(url and key_set),
        "server_url": url,
        "key_set": key_set,
    }


def _validate_server_url(raw: str) -> str:
    url = str(raw or "").strip().rstrip("/")
    if not url:
        raise ValueError("请填写 Bark 服务器地址，例如 https://api.day.app 或你自建的地址")
    if any(ch.isspace() for ch in url):
        raise ValueError("服务器地址里不能有空格，请检查后重新填写")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("服务器地址要以 http:// 或 https:// 开头，例如 https://api.day.app")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("服务器地址只填域名部分，不要带账号、参数；设备密钥填在下面一栏")
    if parsed.path not in ("", "/"):
        raise ValueError(
            "服务器地址只填到域名为止（例如 https://api.day.app），"
            "后面那串设备密钥请填到「设备密钥」一栏，不要拼在地址里"
        )
    return url


def _validate_key(raw: str) -> str:
    key = str(raw or "").strip()
    if any(ch.isspace() for ch in key) or "/" in key:
        raise ValueError("设备密钥里不能有空格或斜杠，请从 Bark App 里重新复制")
    return key


def _write_env(values: dict[str, str]) -> None:
    path = env_path()
    lines: list[str] = []
    if path.exists():
        lines = path.read_text(encoding="utf-8").splitlines()
    remaining = dict(values)
    out: list[str] = []
    for line in lines:
        match = re.match(r"^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=", line)
        if match and match.group(1) in remaining:
            key = match.group(1)
            out.append(f"{key}={remaining.pop(key)}")
        else:
            out.append(line)
    for key in _KEYS:
        if key in remaining:
            out.append(f"{key}={remaining.pop(key)}")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text("\n".join(out) + "\n", encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    tmp.replace(path)


def save_bark_config(server_url: str, device_key: str = "") -> dict:
    """保存 Bark 配置。device_key 留空表示沿用已保存的密钥（不回显、不用重填）。"""
    url = _validate_server_url(server_url)
    key = _validate_key(device_key)
    if not key:
        key = (os.getenv("BARK_KEY") or "").strip()
    if not key:
        raise ValueError("请填写设备密钥：在 Bark App 里点服务器地址下方那串字符即可复制")
    _write_env({"BARK_URL": url, "BARK_KEY": key})
    os.environ["BARK_URL"] = url
    os.environ["BARK_KEY"] = key
    logger.info("[fork3] Bark config saved (server=%s, key updated=%s)",
                url, bool(str(device_key or "").strip()))
    return bark_config_status()
