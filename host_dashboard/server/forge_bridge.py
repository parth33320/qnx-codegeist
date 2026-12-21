"""
forge_bridge.py - Optional Atlassian Forge Webtrigger emitter for Codegeist 2026.
Creates a Jira Bug on Step 2 regression and transitions it to Done on Step 4 HITL approval.
When JIRA_WEBHOOK_URL is unset, all calls are no-ops so QNX judges need zero Atlassian setup.
"""
import os
from typing import Any, Dict, Optional
import httpx


def build_forge_incident_payload(telemetry: Dict[str, Any]) -> Dict[str, Any]:
    """Formats QNX 8.0 timing violation metrics into a structured payload for Forge + Rovo."""
    culprit = telemetry.get("culprit") or {}
    return {
        "event": "QNX_SAFETY_REGRESSION",
        "profile": telemetry.get("profile", "automotive"),
        "summary": (
            f"[QNX-Gate] {telemetry.get('label', 'Real-Time')} Deadline Missed: "
            f"{telemetry.get('max_latency_us')}us > {telemetry.get('deadline_us')}us"
        ),
        "risk": telemetry.get("recall_risk_usd", "High Safety Risk"),
        "metrics": {
            "safety_proc": telemetry.get("safety_proc"),
            "deadline_us": telemetry.get("deadline_us"),
            "max_latency_us": telemetry.get("max_latency_us"),
        },
        "culprit": {
            "pid": culprit.get("pid"),
            "name": culprit.get("name"),
            "cpu_pct": culprit.get("cpu_pct"),
            "priority": culprit.get("priority"),
            "runmask": culprit.get("runmask"),
        },
    }


async def notify_forge_webhook(telemetry: Dict[str, Any]) -> Optional[str]:
    """Sends QNX regression context to Atlassian Forge webtrigger and returns created Jira issueKey."""
    webhook_url = os.environ.get("JIRA_WEBHOOK_URL", "").strip()
    if not webhook_url:
        return None

    payload = build_forge_incident_payload(telemetry)
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(webhook_url, json=payload)
            if resp.status_code >= 300:
                return None
            try:
                data = resp.json()
                if isinstance(data, dict) and data.get("issueKey"):
                    return str(data["issueKey"])
            except Exception:
                pass
            return "SYNCED"
    except Exception:
        return None


async def notify_forge_in_progress(
    issue_key: Optional[str],
    proposal_id: str,
    profile: str,
    after_latency_us: int,
) -> bool:
    """Notifies Forge webtrigger on Step 3 AI Tune & Verify to move the Jira issue to In Progress."""
    webhook_url = os.environ.get("JIRA_WEBHOOK_URL", "").strip()
    if not webhook_url or not issue_key or issue_key == "SYNCED":
        return False

    payload = {
        "event": "QNX_POLICY_VERIFIED",
        "issueKey": issue_key,
        "proposalId": proposal_id,
        "profile": profile,
        "after_latency_us": int(after_latency_us),
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(webhook_url, json=payload)
            return resp.status_code < 300
    except Exception:
        return False


async def notify_forge_approval(
    issue_key: Optional[str],
    proposal_id: str,
    profile: str,
    after_latency_us: int,
) -> bool:
    """Notifies Forge webtrigger on Step 4 HITL approval to transition the Jira issue to Done."""
    webhook_url = os.environ.get("JIRA_WEBHOOK_URL", "").strip()
    if not webhook_url or not issue_key or issue_key == "SYNCED":
        return False

    payload = {
        "event": "QNX_POLICY_APPROVED",
        "issueKey": issue_key,
        "proposalId": proposal_id,
        "profile": profile,
        "after_latency_us": int(after_latency_us),
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(webhook_url, json=payload)
            return resp.status_code < 300
    except Exception:
        return False


async def check_forge_issue_done(issue_key: Optional[str]) -> bool:
    """Polls Forge webtrigger to see if the linked Jira issue was moved to Done via Rovo/Jira."""
    webhook_url = os.environ.get("JIRA_WEBHOOK_URL", "").strip()
    if not webhook_url or not issue_key or issue_key == "SYNCED":
        return False

    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                webhook_url,
                json={"event": "QNX_CHECK_STATUS", "issueKey": issue_key},
            )
            if resp.status_code >= 300:
                return False
            data = resp.json()
            return bool(isinstance(data, dict) and data.get("done"))
    except Exception:
        return False


async def fetch_forge_issue_status(issue_key: Optional[str]) -> Optional[Dict[str, Any]]:
    """Returns {"status": name, "category": "new"|"indeterminate"|"done"} for the linked Jira issue, or None."""
    webhook_url = os.environ.get("JIRA_WEBHOOK_URL", "").strip()
    if not webhook_url or not issue_key or issue_key == "SYNCED":
        return None
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(webhook_url, json={"event": "QNX_CHECK_STATUS", "issueKey": issue_key})
            if resp.status_code >= 300:
                return None
            data = resp.json()
            if not isinstance(data, dict) or data.get("status") in (None, "UNKNOWN"):
                return None
            category = str(data.get("category") or "").lower()
            if not category:
                name = str(data.get("status", "")).lower()
                category = "done" if data.get("done") else ("new" if name in ("to do", "todo", "open", "backlog") else "indeterminate")
            return {"status": data.get("status"), "category": category, "url": data.get("url") or ""}
    except Exception:
        return None


async def fetch_forge_guard_events(since_ms: int) -> Optional[Dict[str, Any]]:
    """Board moves the Forge safety gate blocked (on any QNX-Gate ticket) after since_ms.
    Returns {"events": [...], "now": forge_time_ms}, or None if Jira is not reachable."""
    webhook_url = os.environ.get("JIRA_WEBHOOK_URL", "").strip()
    if not webhook_url:
        return None
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(webhook_url, json={"event": "QNX_GUARD_EVENTS", "since": int(since_ms)})
            if resp.status_code >= 300:
                return None
            data = resp.json()
            if not isinstance(data, dict) or not isinstance(data.get("events"), list):
                return None
            return {"events": data["events"], "now": int(data.get("now") or 0)}
    except Exception:
        return None
