# -*- coding: utf-8 -*-
"""fork33 Bark 配置：写 .env、密钥不回显、留空沿用、地址校验人话。"""

import os

import pytest


@pytest.fixture()
def bark_env(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text("OTHER_KEY=keep-me\n# BARK_URL=https://old.example.top\n", encoding="utf-8")
    monkeypatch.setenv("ENV_FILE", str(env_file))
    monkeypatch.delenv("BARK_URL", raising=False)
    monkeypatch.delenv("BARK_KEY", raising=False)
    return env_file


def test_save_writes_env_and_status_never_echoes_key(bark_env):
    from src.fork3.bark_config import bark_config_status, save_bark_config

    status = save_bark_config("https://api.day.app/", "test-device-key-123")
    assert status == {"configured": True, "server_url": "https://api.day.app", "key_set": True}
    assert "test-device-key-123" not in str(status)
    assert "test-device-key-123" not in str(bark_config_status())
    content = bark_env.read_text(encoding="utf-8")
    assert "OTHER_KEY=keep-me" in content
    assert "BARK_URL=https://api.day.app" in content
    assert "BARK_KEY=test-device-key-123" in content
    # 保存后立刻生效，不用重启
    assert os.environ["BARK_KEY"] == "test-device-key-123"


def test_blank_key_keeps_saved_key(bark_env):
    from src.fork3.bark_config import save_bark_config

    save_bark_config("https://api.day.app", "first-key")
    status = save_bark_config("https://push.example.top", "")
    assert status["configured"] is True
    assert os.environ["BARK_KEY"] == "first-key"
    assert "BARK_URL=https://push.example.top" in bark_env.read_text(encoding="utf-8")


def test_validation_messages_are_plain_chinese(bark_env):
    from src.fork3.bark_config import save_bark_config

    with pytest.raises(ValueError, match="服务器地址"):
        save_bark_config("", "k")
    with pytest.raises(ValueError, match="设备密钥.*下面一栏|设备密钥.*一栏"):
        save_bark_config("https://api.day.app/somekey", "k")
    with pytest.raises(ValueError, match="设备密钥"):
        save_bark_config("https://api.day.app", "")
    with pytest.raises(ValueError, match="空格或斜杠"):
        save_bark_config("https://api.day.app", "bad key")
