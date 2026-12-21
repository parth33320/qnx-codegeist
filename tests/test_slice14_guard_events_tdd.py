"""Every board move the Jira safety gate blocks reaches the dashboard, even when the move-back is faster than the poll."""
import asyncio

from host_dashboard.server import app as app_module


def _event(n, at):
    return {"id": f"{at}-QNX-{n}", "at": at, "issueKey": f"QNX-{n}", "from": "To Do", "to": "Done",
            "reverted": True, "reason": "no sandbox-verified fix exists yet."}


def test_each_blocked_move_reaches_the_page_once(monkeypatch):
    feed = {"events": [_event(1, 1000)], "now": 1500}

    async def fake_fetch(since):
        return {"events": [e for e in feed["events"] if e["at"] > since], "now": feed["now"]}

    monkeypatch.setattr(app_module, "fetch_forge_guard_events", fake_fetch)
    app_module._GUARD.update({"since": None, "events": []})

    # First poll after a restart: the old blocked move is history and is not shown.
    asyncio.run(app_module._poll_guard_events())
    assert app_module._GUARD["events"] == []

    # Two illegal drags of the same ticket, both already moved back before the next poll.
    feed["events"] += [_event(2, 2000), _event(2, 2600)]
    asyncio.run(app_module._poll_guard_events())
    asyncio.run(app_module._poll_guard_events())  # polling again must not duplicate them
    ids = [e["id"] for e in app_module._GUARD["events"]]
    assert ids == ["2000-QNX-2", "2600-QNX-2"]

    out = app_module.jira_sync("automotive")
    assert [e["id"] for e in out["guard_events"]] == ids
    assert out["server_time"] >= max(e["seen_at"] for e in out["guard_events"])


def test_dashboard_remembers_its_jira_ticket(monkeypatch):
    from fastapi.testclient import TestClient

    async def fake_create(report):
        return "QNX-930"

    async def fake_true(*a, **k):
        return True

    jira = {"info": {"status": "In Progress", "category": "indeterminate",
                     "url": "https://example.atlassian.net/browse/QNX-930"}}

    async def fake_status(key):
        return jira["info"]

    monkeypatch.setattr(app_module, "notify_forge_webhook", fake_create)
    monkeypatch.setattr(app_module, "notify_forge_in_progress", fake_true)
    monkeypatch.setattr(app_module, "notify_forge_approval", fake_true)
    monkeypatch.setattr(app_module, "fetch_forge_issue_status", fake_status)
    client = TestClient(app_module.app)

    client.post("/api/chaos/inject", json={"profile": "automotive"})
    t = client.get("/api/telemetry", params={"profile": "automotive"}).json()["jira_ticket"]
    assert t == {"key": "QNX-930", "status": "To Do"}

    opt = client.post("/api/optimize", json={"profile": "automotive"}).json()
    assert client.get("/api/telemetry").json()["jira_ticket"]["status"] == "In Progress"

    # A server restart (state saved to disk and loaded again) keeps the ticket.
    app_module._save_state()
    app_module._STATE.clear()
    app_module._PROPOSALS.clear()
    app_module._load_state()
    assert client.get("/api/jira-sync").json()["jira_ticket"]["key"] == "QNX-930"

    # Approved because Jira says Done: the ticket stays visible, now as Done, with its link.
    jira["info"] = {"status": "Done", "category": "done", "url": "https://example.atlassian.net/browse/QNX-930"}
    asyncio.run(app_module._jira_sync_once("automotive"))
    t = client.get("/api/telemetry").json()["jira_ticket"]
    assert t["status"] == "Done" and t["url"].endswith("/browse/QNX-930")
    assert opt["proposal_id"]

    # Start over forgets it.
    client.post("/api/reset", json={"profile": "automotive"})
    assert client.get("/api/telemetry").json()["jira_ticket"] is None


def test_page_shows_guard_warnings_and_dropped_old_guess():
    html = (app_module.Path(app_module.__file__).resolve().parent.parent / "client" / "index.html").read_text(encoding="utf-8")
    assert "showGuardEvents(j)" in html
    assert "done_without_fix" not in html
