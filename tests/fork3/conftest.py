# -*- coding: utf-8 -*-
"""fork3 测试夹具：每测试独立临时 SQLite 库。"""

import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


@pytest.fixture(autouse=True)
def fork3_db(tmp_path, monkeypatch):
    db_path = tmp_path / "stock_analysis.db"
    monkeypatch.setenv("DATABASE_PATH", str(db_path))
    monkeypatch.setenv("STOCK_LIST", "000657,000831,603867")
    from src.fork3.db import reset_schema_cache
    from src.fork3.apikey import reset_rate_limits

    reset_schema_cache()
    reset_rate_limits()
    yield db_path
    reset_schema_cache()
    reset_rate_limits()
