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


def test_page_shows_guard_warnings_and_dropped_old_guess():
    html = (app_module.Path(app_module.__file__).resolve().parent.parent / "client" / "index.html").read_text(encoding="utf-8")
    assert "showGuardEvents(j)" in html
    assert "done_without_fix" not in html
