"""A fix found while the Jira ticket is still in To Do must survive the Jira sync.
Only a ticket dragged BACK to To Do (from In Progress or Done) withdraws the waiting fix."""
import asyncio

from host_dashboard.server import app as app_module


def _setup(monkeypatch, statuses):
    calls = iter(statuses)

    async def fake_status(key):
        category = next(calls)
        return {"status": {"new": "To Do", "indeterminate": "In Progress", "done": "Done"}[category], "category": category}

    monkeypatch.setattr(app_module, "fetch_forge_issue_status", fake_status)
    monkeypatch.setattr(app_module, "mark_proposal_closed", lambda *a, **k: None)
    st = app_module._get_profile_state("automotive")
    st["jira_issue_key"] = "QNX-TEST"
    st.pop("jira_last_category", None)
    app_module._PROPOSALS.clear()
    app_module._PROPOSALS["QNX-FIX1"] = {"proposal_id": "QNX-FIX1", "profile": st["profile"]}
    return st


def test_fix_survives_while_ticket_stays_in_todo(monkeypatch):
    _setup(monkeypatch, ["new", "new", "new"])
    for _ in range(3):
        out = asyncio.run(app_module._jira_sync_once("automotive"))
        assert out["action"] is None
    assert "QNX-FIX1" in app_module._PROPOSALS


def test_fix_withdrawn_when_ticket_dragged_back_to_todo(monkeypatch):
    _setup(monkeypatch, ["indeterminate", "new"])
    asyncio.run(app_module._jira_sync_once("automotive"))  # ticket is In Progress
    out = asyncio.run(app_module._jira_sync_once("automotive"))  # dragged back to To Do
    assert out["action"] == "withdrawn"
    assert "QNX-FIX1" not in app_module._PROPOSALS
