"""Keeps tests away from the real History (qnx_audit.db) and AI lessons (lessons_learned.json).

Without this, every test run added fake "demo" entries to the History the dashboard shows.
Tests that need their own database still set QNX_AUDIT_DB themselves.
"""
import os
import shutil
from pathlib import Path

import pytest

# Set before any test module imports the app, so .env (real Jira webtrigger, API keys) is never loaded.
# Without this, every test that sends a "bad update" created a real ticket in Jira.
os.environ["QNX_GATE_SKIP_DOTENV"] = "1"
os.environ.pop("JIRA_WEBHOOK_URL", None)

REAL_LESSONS = Path(__file__).resolve().parents[1] / "qnx-skill" / "lessons_learned.json"


@pytest.fixture(autouse=True)
def _isolated_history_and_lessons(tmp_path, monkeypatch):
    lessons = tmp_path / "lessons_learned.json"
    if REAL_LESSONS.exists():
        shutil.copy(REAL_LESSONS, lessons)  # same starting lessons, but changes stay in the temp copy
    monkeypatch.setenv("QNX_AUDIT_DB", str(tmp_path / "audit.db"))
    monkeypatch.setenv("QNX_LESSONS_PATH", str(lessons))  # for test servers started as a subprocess
    from host_dashboard.server import optimizer, app
    monkeypatch.setattr(optimizer, "DEFAULT_LESSONS_PATH", lessons)
    monkeypatch.setattr(app, "DEFAULT_LESSONS_PATH", lessons)
    # Never read or write the live dashboard state, and never poll the real Jira from a test.
    monkeypatch.setattr(app, "_STATE_PATH", tmp_path / "qnx_state.json")
    monkeypatch.setenv("QNX_GATE_DISABLE_JIRA_LOOP", "1")
    monkeypatch.delenv("JIRA_WEBHOOK_URL", raising=False)  # tests that need it patch in a fake URL themselves
    for store in (app._STATE, app._PROPOSALS, app._EVENTS):
        store.clear()
    yield
