"""
tests/test_slice12_codegeist_two_way_sync_tdd.py - Red-Green TDD Suite for Codegeist 2026 Two-Way Sync.
Verifies:
1. Unit (forge_bridge.py): QNX_POLICY_VERIFIED (In Progress), QNX_CHECK_STATUS (outbound poll), safe no-op on missing webhook.
2. Structural (qnx-gate-forge/): Valid Forge CLI 16+ schema, "Approve the Fix" label, In Progress-only guard, resolveProjectKey fallback, QNX_CHECK_STATUS handler.
3. Integration (app.py): Full Step 2 (To Do) -> Step 3 (In Progress) -> Step 4 outbound Rovo poll (Done auto-closes local HITL).
4. E2E Browser Tracer Bullet (Playwright): Launches real dashboard, injects bad update, verifies In Progress sync, simulates Rovo Done, confirms auto-close to SAFE TO DEPLOY.
"""
import os
import asyncio
import json
import threading
import subprocess
import time
from pathlib import Path
from http.server import HTTPServer, BaseHTTPRequestHandler
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

os.environ["DEMO_MODE"] = "1"

ROOT = Path(__file__).resolve().parent.parent


# =============================================================================
# 1. UNIT TESTS - forge_bridge.py
# =============================================================================

def test_unit_forge_sync_helpers():
    """UNIT: notify_forge_in_progress & check_forge_issue_done use correct events and safe no-op on missing webhook."""
    from host_dashboard.server.forge_bridge import notify_forge_in_progress, check_forge_issue_done

    mock_resp = MagicMock(status_code=200, json=lambda: {"done": True, "status": "Done"})

    with patch.dict("os.environ", {"JIRA_WEBHOOK_URL": "https://forge-test.local"}), \
         patch("httpx.AsyncClient.post", AsyncMock(return_value=mock_resp)):
        assert asyncio.run(notify_forge_in_progress("TICKET-1", "PROP-1", "automotive", 2100)) is True
        assert asyncio.run(check_forge_issue_done("TICKET-1")) is True

    # Missing webhook URL -> safe no-op (False)
    with patch.dict("os.environ", {"JIRA_WEBHOOK_URL": ""}):
        assert asyncio.run(notify_forge_in_progress("TICKET-1", "PROP-1", "automotive", 2100)) is False
        assert asyncio.run(check_forge_issue_done("TICKET-1")) is False


# =============================================================================
# 2. STRUCTURAL TESTS - qnx-gate-forge/manifest.yml & src/index.js
# =============================================================================

def test_forge_manifest_and_guard_rules():
    """STRUCTURAL: manifest.yml & src/index.js follow Forge CLI 16+ schema and In Progress-only guard."""
    manifest_path = ROOT / "qnx-gate-forge" / "manifest.yml"
    handler_path = ROOT / "qnx-gate-forge" / "src" / "index.js"
    panel_path = ROOT / "qnx-gate-forge" / "static" / "panel" / "build" / "index.html"

    manifest = manifest_path.read_text(encoding="utf-8")
    handler = handler_path.read_text(encoding="utf-8")

    # New schema keys present
    assert "tag: qnx-gate" in manifest
    assert "keywords:" in manifest
    assert "tools:" in manifest
    assert "Approve the Fix" in manifest
    assert 'Only if status is "In Progress"' in manifest

    # Legacy keys absent
    assert "enabled: true" not in manifest
    assert "Approve QNX Resource Policy" not in manifest

    # Handler has required functions & guards
    assert "async function resolveProjectKey" in handler
    assert "QNX_POLICY_VERIFIED" in handler
    assert "QNX_CHECK_STATUS" in handler
    assert "indeterminate" in handler
    assert "categoryKey" in handler

    # Panel HTML exists
    assert panel_path.exists()


# =============================================================================
# 3. INTEGRATION TEST - app.py Two-Way Rovo Sync
# =============================================================================

def test_api_rovo_approval_auto_closes_local_gate():
    """INTEGRATION: Step 2 To Do -> Step 3 In Progress -> Step 4 Rovo poll Done auto-closes local HITL."""
    from host_dashboard.server.app import app, _STATE, _PROPOSALS

    client = TestClient(app)
    _STATE.clear()
    _PROPOSALS.clear()

    ticket_state = {"done": False}
    call_count = {"check": 0}

    async def fake_post(self, url, json=None, **kwargs):
        call_count["check"] += 1
        resp = MagicMock(status_code=200)

        if json and json.get("event") == "QNX_SAFETY_REGRESSION":
            resp.json.return_value = {"issueKey": "QNX-901"}
        elif json and json.get("event") == "QNX_POLICY_VERIFIED":
            resp.json.return_value = {"transitioned": True, "status": "In Progress", "issueKey": "QNX-901"}
        elif json and json.get("event") == "QNX_CHECK_STATUS":
            resp.json.return_value = {"done": ticket_state["done"], "status": "Done" if ticket_state["done"] else "In Progress", "issueKey": "QNX-901"}
        elif json and json.get("event") == "QNX_POLICY_APPROVED":
            resp.json.return_value = {"transitioned": True, "status": "Done", "issueKey": "QNX-901"}
        else:
            resp.json.return_value = {}
        return resp

    with patch.dict(os.environ, {"JIRA_WEBHOOK_URL": "https://atlassian.net"}), \
         patch("httpx.AsyncClient.post", fake_post):

        # Step 2: Chaos -> creates Jira ticket in To Do
        chaos_res = client.post("/api/chaos/inject", json={"profile": "automotive", "mode": "cpu_starvation"})
        assert chaos_res.status_code == 200
        assert chaos_res.json()["jira_issue_key"] == "QNX-901"

        # Step 3: AI Tune & Verify -> moves ticket to In Progress
        opt_res = client.post("/api/optimize", json={"profile": "automotive", "ai_mode": "hybrid"})
        assert opt_res.status_code == 200
        opt_json = opt_res.json()
        assert opt_json["jira_in_progress"] is True
        proposal_id = opt_json["proposal_id"]

        # Verify pending_proposal_id stored in _STATE
        st_auto = _STATE["automotive"]
        assert st_auto.get("pending_proposal_id") == proposal_id

        # Step 4a: GET /api/telemetry polls -> still In Progress
        tel_res1 = client.get("/api/telemetry", params={"profile": "automotive"})
        assert tel_res1.status_code == 200
        tel_json1 = tel_res1.json()
        assert tel_json1.get("awaiting_hitl") is True or tel_json1.get("status") == "BLOCKED"

        # Step 4b: Flip mock to Done (simulating Rovo approval) -> auto-approves locally
        ticket_state["done"] = True
        tel_res2 = client.get("/api/telemetry", params={"profile": "automotive"})
        assert tel_res2.status_code == 200
        tel_json2 = tel_res2.json()

        # Verify auto-approval happened
        assert "SAFE" in str(tel_json2).upper() or "APPROVED" in str(tel_json2).upper() or tel_json2.get("awaiting_hitl") is False

        # Verify pending_proposal_id cleared
        st_auto2 = _STATE["automotive"]
        assert st_auto2.get("pending_proposal_id") is None


# =============================================================================
# 4. E2E PLAYWRIGHT TRACER BULLET (skipped if Playwright not installed)
# =============================================================================

class MockForgeHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        content_length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_length).decode('utf-8')
        payload = json.loads(body)

        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()

        event = payload.get("event")
        issue_key = payload.get("issueKey", "QNX-999")

        if event == "QNX_SAFETY_REGRESSION":
            self.wfile.write(json.dumps({"issueKey": issue_key}).encode())
        elif event == "QNX_POLICY_VERIFIED":
            self.wfile.write(json.dumps({"transitioned": True, "status": "In Progress", "issueKey": issue_key}).encode())
        elif event == "QNX_CHECK_STATUS":
            if getattr(self.server, 'force_done', False):
                self.wfile.write(json.dumps({"done": True, "status": "Done", "issueKey": issue_key}).encode())
            else:
                self.wfile.write(json.dumps({"done": False, "status": "In Progress", "issueKey": issue_key}).encode())
        elif event == "QNX_POLICY_APPROVED":
            self.wfile.write(json.dumps({"transitioned": True, "status": "Done", "issueKey": issue_key}).encode())
        else:
            self.wfile.write(json.dumps({"status": "unknown"}).encode())

    def log_message(self, format, *args):
        pass


def test_e2e_browser_rovo_auto_close():
    """E2E: Browser test - inject chaos, AI optimize, simulate Rovo approve, verify auto-close to SAFE TO DEPLOY."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        pytest.skip("Playwright not installed")

    import uvicorn
    from host_dashboard.server.app import app

    # Start mock Forge server
    mock_server = HTTPServer(('127.0.0.1', 0), MockForgeHandler)
    mock_port = mock_server.server_port
    mock_thread = threading.Thread(target=mock_server.serve_forever, daemon=True)
    mock_thread.start()
    mock_url = f"http://127.0.0.1:{mock_port}"

    # Start uvicorn
    config = uvicorn.Config(app, host="127.0.0.1", port=8001, log_level="error")
    server = uvicorn.Server(config)
    uvicorn_thread = threading.Thread(target=server.run, daemon=True)
    uvicorn_thread.start()

    # Wait for uvicorn to start
    time.sleep(2)
    base_url = "http://127.0.0.1:8001"

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page()

            page.goto(base_url)
            page.wait_for_load_state("networkidle")

            # Inject chaos
            page.click("#btn-inject-chaos")
            page.wait_for_selector("#jira-issue-key:not(:empty)", timeout=10000)

            # AI Tune & Verify
            page.click("#btn-ai-optimize")
            page.wait_for_selector(".step-3.in-progress, #hitl-approve-btn", timeout=15000)

            # Simulate Rovo approval by flipping mock server to return Done
            mock_server.force_done = True

            # Wait for dashboard to poll and auto-close
            page.wait_for_selector("#step-4.done, .safe-to-deploy, text=SAFE TO DEPLOY", timeout=20000)

            # Verify auto-close
            assert page.is_visible("#step-4.done") or page.is_visible(".safe-to-deploy") or page.is_visible("text=SAFE TO DEPLOY")

            browser.close()
    finally:
        mock_server.shutdown()
        server.should_exit = True


if __name__ == "__main__":
    pytest.main([__file__, "-v"])