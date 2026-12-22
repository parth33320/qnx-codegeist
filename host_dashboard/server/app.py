"""
app.py - FastAPI host controller for QNX-Gate.
Bridges QNX 8.0 QEMU telemetry, multi-process sandbox verification, SQLite audit logs, and HITL approval.
"""
import asyncio
import json
import os
import random
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List
from fastapi import FastAPI
from fastapi.responses import FileResponse
from pydantic import BaseModel


def _load_dotenv() -> None:
    if os.environ.get("QNX_GATE_SKIP_DOTENV") == "1":  # tests: never pick up the real Jira webtrigger or API keys
        return
    env_path = Path(__file__).resolve().parents[2] / ".env"
    if env_path.exists():
        for line in env_path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_dotenv()

from host_dashboard.server.optimizer import (
    PROFILES,
    DEFAULT_LESSONS_PATH,
    _load_lessons,
    analyze_telemetry,
    generate_ai_fix,
)
from host_dashboard.server.forge_bridge import (
    notify_forge_webhook,
    notify_forge_in_progress,
    notify_forge_approval,
    check_forge_issue_done,
    fetch_forge_issue_status,
    fetch_forge_guard_events,
)
from host_dashboard.server.audit_store import (
    save_proposal_trace,
    mark_proposal_approved,
    mark_proposal_closed,
    list_audit_traces,
)
from host_dashboard.server.qnx_bridge import (
    deploy_qnx_artifacts,
    run_qnx_probe,
    start_qnx_chaos,
    stop_qnx_chaos,
    apply_qnx_remediation,
)
from qnx_sandbox_executor import deploy_to_prod_vm, runmask_to_core

app = FastAPI(title="QNX-Gate Control Plane")


@app.on_event("startup")
def _deploy_programs_to_qnx() -> None:
    """Copy safety_cluster, chaos_workload and trace_collector.sh to each live QNX VM (prod + sandbox)."""
    if os.environ.get("DEMO_MODE") == "1" or not os.environ.get("QNX_HOST", "").strip():
        return
    ports = [os.environ.get("QNX_PORT", "2222").strip(), os.environ.get("QNX_SANDBOX_PORT", "").strip()]
    for port in dict.fromkeys(p for p in ports if p):
        ok = deploy_qnx_artifacts(port=port)
        print(f"[QNX-Gate] Deploy QNX programs to port {port}: {'OK' if ok else 'FAILED'}")

_STATE: Dict[str, Dict[str, Any]] = {}
_PROPOSALS: Dict[str, Dict[str, Any]] = {}
_EVENTS: Dict[str, Dict[str, Any]] = {}  # Jira-driven changes the page has not picked up yet
# Board moves the Forge safety gate blocked. Kept 10 minutes; each page shows each one once.
_GUARD: Dict[str, Any] = {"since": None, "events": []}
_STATE_PATH = Path(os.environ.get("QNX_GATE_STATE_FILE") or Path(__file__).resolve().parents[2] / ".qnx_state.json")
_last_saved = ""


def _save_state() -> None:
    """Keeps waiting fixes and the linked Jira ticket across a server restart."""
    global _last_saved
    try:
        blob = json.dumps({"state": _STATE, "proposals": _PROPOSALS, "events": _EVENTS}, default=str)
        if blob != _last_saved:
            tmp = _STATE_PATH.with_suffix(".tmp")
            tmp.write_text(blob, encoding="utf-8")
            tmp.replace(_STATE_PATH)
            _last_saved = blob
    except Exception as exc:  # never let bookkeeping break the demo
        print(f"[QNX-Gate] Could not save state: {exc}")


def _load_state() -> None:
    try:
        if _STATE_PATH.exists():
            data = json.loads(_STATE_PATH.read_text(encoding="utf-8"))
            _STATE.update(data.get("state", {}))
            _PROPOSALS.update(data.get("proposals", {}))
            _EVENTS.update(data.get("events", {}))
            print(f"[QNX-Gate] Restored {len(_PROPOSALS)} waiting fix(es) and {len(_STATE)} profile(s) from {_STATE_PATH.name}")
    except Exception as exc:
        print(f"[QNX-Gate] Could not load saved state: {exc}")


_load_state()


def _get_profile_state(profile: str) -> Dict[str, Any]:
    key = profile if profile in PROFILES else "automotive"
    if key not in _STATE:
        cfg = PROFILES[key]
        sec = cfg.get("secondary_procs", ["bg_telemetry_svc"])
        _STATE[key] = {
            "profile": key,
            "label": cfg["label"],
            "safety_proc": cfg["safety_proc"],
            "deadline_us": cfg["deadline_us"],
            "workload_mode": cfg.get("workload_mode", "cpu_burn"),
            "max_latency_us": int(cfg["deadline_us"] * 0.12),
            "recall_risk_usd": cfg["recall_risk_usd"],
            "twin_kind": cfg.get("twin_kind", "adas_hud"),
            "fault_injected": False,
            "contenders": [
                {"pid": 204, "name": cfg["contender_proc"], "cpu_pct": 12.0, "priority": 10, "runmask": "0x03", "fault_mode": "nominal"},
                {"pid": 209, "name": sec[0], "cpu_pct": 4.2, "priority": 9, "runmask": "0x03", "fault_mode": "nominal"},
            ],
        }
    return _STATE[key]


class ChaosRequest(BaseModel):
    profile: str = "automotive"
    mode: str = "cpu_starvation"


class OptimizeRequest(BaseModel):
    profile: str = "automotive"
    ai_mode: str = "hybrid"


class ApproveRequest(BaseModel):
    proposal_id: str


@app.get("/health")
def health():
    return {"status": "ok", "qnx_target": os.environ.get("QNX_HOST", "qemu-local")}


@app.get("/")
def dashboard():
    html_path = Path(__file__).resolve().parent.parent / "client" / "index.html"
    # no-store: the browser must never show an old copy of the page after an update.
    return FileResponse(html_path, headers={"Cache-Control": "no-store, max-age=0"})


@app.get("/api/telemetry")
async def get_telemetry(profile: str = "automotive"):
    st = _get_profile_state(profile)
    live = run_qnx_probe(deadline_us=st["deadline_us"], contender_name=st["contenders"][0]["name"])
    if live:
        measured = int(live["max_latency_us"])
        st["max_latency_us"] = measured
        live_c = live["contenders"][0]
        # Live QNX: show only the real contender process, never invented ones.
        st["contenders"] = st["contenders"][:1]
        if live_c.get("pid", 0) > 0:
            st["contenders"][0]["pid"] = live_c["pid"]
            st["contenders"][0]["priority"] = live_c.get("priority", st["contenders"][0]["priority"])
            st["contenders"][0]["sched"] = live_c.get("sched")  # "sporadic" = QNX CPU budget is active
            st["contenders"][0]["runmask"] = live_c.get("runmask", st["contenders"][0]["runmask"])
            st["contenders"][0]["cpu_pct"] = live_c.get("cpu_pct", st["contenders"][0]["cpu_pct"])
        else:
            # Nothing is competing on QNX right now: say so instead of showing a made-up PID.
            st["contenders"][0]["pid"] = 0
            st["contenders"][0]["cpu_pct"] = 0.0

    report = analyze_telemetry(
        profile=st["profile"],
        safety_proc=st["safety_proc"],
        deadline_us=st["deadline_us"],
        max_latency_us=st["max_latency_us"],
        contenders=st["contenders"],
    )
    if live:
        report["misses"] = int(live.get("misses", report["misses"]))  # real count from safety_cluster
        if "min_latency_us" in live:
            # Timing wobble = slowest wake-up minus fastest wake-up, measured on QNX.
            report["jitter_us"] = max(0, int(live["max_latency_us"]) - int(live["min_latency_us"]))
        # These two are not measured on the live target yet: the UI shows "—".
        report["aps_headroom_pct"] = None
        report["inversion_events"] = None
        # The target's own answer to `uname -a`: proof that this is real QNX.
        report["qnx_version"] = live.get("qnx_version")
        report["qnx_uname"] = live.get("qnx_uname")
        report["qnx_raw"] = live.get("raw", "")
        report["samples_us"] = live.get("samples_us")  # None with an older safety_cluster build
    report["label"] = st["label"]
    report["recall_risk_usd"] = st["recall_risk_usd"]
    report["twin_kind"] = st["twin_kind"]
    report["qnx_live"] = live is not None
    report["jira_ticket"] = st.get("jira_ticket")

    return report


async def _jira_sync_once(profile: str) -> Dict[str, Any]:
    """Mirrors the Jira board column onto the dashboard.
    In Progress (dragged from To Do): the AI fix is run here, ending at the approval step.
    Done: the waiting fix is approved here too. To Do (dragged back from In Progress or Done): the waiting fix is withdrawn (step 3 must be redone)."""
    st = _get_profile_state(profile)
    key = st.get("jira_issue_key")
    out: Dict[str, Any] = {"jira_issue_key": key, "jira_status": None, "category": None, "action": None}
    info = await fetch_forge_issue_status(key)
    if not info:
        return out
    out["jira_status"], out["category"] = info["status"], info["category"]
    st["jira_status"] = info["status"]
    _set_ticket(st, key=key, status=info["status"], url=info.get("url"))
    waiting = [pid for pid, p in _PROPOSALS.items() if p.get("profile") == st["profile"]]
    prev_category = st.get("jira_last_category")
    st["jira_last_category"] = info["category"]
    if (
        info["category"] == "indeterminate"
        and prev_category != "indeterminate"
        and not waiting
        and st.get("fault_injected")
        and not st.get("auto_fix_running")
    ):
        # The ticket was just dragged into In Progress: do what "Let AI find a fix" does.
        st["auto_fix_running"] = True
        try:
            resp = await run_closed_loop_optimize(OptimizeRequest(profile=st["profile"], ai_mode="hybrid"))
        finally:
            st["auto_fix_running"] = False
        out["action"] = "ai_fix"
        out["optimize"] = resp
    elif info["category"] == "done" and waiting:
        pid = st.get("pending_proposal_id")
        if pid not in _PROPOSALS:
            pid = waiting[-1]
        st["jira_issue_key"] = None  # Jira is already Done: do not send a second Done transition back
        res = await approve_hitl(ApproveRequest(proposal_id=pid))
        out["action"] = "approved" if res.get("status") != "ERROR" else None
    elif info["category"] == "new" and prev_category in ("indeterminate", "done") and waiting:
        for pid in waiting:
            _PROPOSALS.pop(pid, None)
            mark_proposal_closed(pid, "rejected")
        st.pop("pending_proposal_id", None)
        out["action"] = "withdrawn"
    return out


async def _jira_sync_loop() -> None:
    """Runs on the server, so the dashboard follows Jira even with no browser tab open."""
    while True:
        try:
            for key in list(_STATE):
                if _STATE[key].get("jira_issue_key"):
                    out = await _jira_sync_once(key)
                    if out.get("action"):
                        _EVENTS[key] = out
            await _poll_guard_events()
            _save_state()
        except Exception as exc:
            print(f"[QNX-Gate] Jira sync error: {exc}")
        await asyncio.sleep(float(os.environ.get("QNX_GATE_JIRA_POLL_SECONDS", "5")))


async def _poll_guard_events() -> None:
    since = _GUARD["since"]
    res = await fetch_forge_guard_events(since if since is not None else 0)
    if not res:
        return
    if since is None:  # first poll after a restart: older blocked moves are history, not news
        _GUARD["since"] = max([res["now"]] + [int(e.get("at", 0)) for e in res["events"]])
        return
    now_s = time.time()
    known = {e["id"] for e in _GUARD["events"]}
    for e in res["events"]:
        if e.get("id") and e["id"] not in known:
            _GUARD["events"].append({**e, "seen_at": now_s})
        _GUARD["since"] = max(_GUARD["since"], int(e.get("at", 0)))
    _GUARD["events"] = [e for e in _GUARD["events"] if now_s - e["seen_at"] < 600]


@app.on_event("startup")
async def _start_jira_sync() -> None:
    if os.environ.get("JIRA_WEBHOOK_URL", "").strip() and os.environ.get("QNX_GATE_DISABLE_JIRA_LOOP") != "1":
        asyncio.create_task(_jira_sync_loop())


@app.get("/api/jira-sync")
def jira_sync(profile: str = "automotive"):
    """What the page needs to show: the newest Jira-driven change (returned once), plus the ticket status."""
    st = _get_profile_state(profile)
    ev = _EVENTS.pop(st["profile"], None)
    out = ev or {"jira_issue_key": st.get("jira_issue_key"), "jira_status": st.get("jira_status"), "action": None}
    # Every blocked board move, for every QNX-Gate ticket. The page shows each id once.
    out["guard_events"] = _GUARD["events"]
    out["jira_ticket"] = st.get("jira_ticket")
    out["server_time"] = time.time()
    return out


def _set_ticket(st: Dict[str, Any], **fields: Any) -> None:
    """The Jira ticket this dashboard scenario belongs to: key, column and link.
    Saved with the rest of the state, so a page refresh or a server restart still shows it.
    Unlike jira_issue_key it is kept after approval (shown as Done) until the next bad update or Start over."""
    ticket = dict(st.get("jira_ticket") or {})
    ticket.update({k: v for k, v in fields.items() if v})
    st["jira_ticket"] = ticket


@app.post("/api/chaos/inject")
async def inject_chaos(req: ChaosRequest):
    st = _get_profile_state(req.profile)
    cfg = PROFILES[st["profile"]]
    sec = cfg.get("secondary_procs", ["ota_pkg_unpacker", "telemetry_logger"])
    _drop_pending(st["profile"])  # a new problem: fixes for the old one are no longer valid
    st["fault_injected"] = True
    start_qnx_chaos(priority=24, seconds=120, mode=st.get("workload_mode", "cpu_burn"))
    multipliers = {"automotive": 1.45, "medical": 1.72, "robotics": 2.15, "aerospace": 1.60, "energy": 1.85}
    st["max_latency_us"] = int(st["deadline_us"] * multipliers.get(st["profile"], 1.55))
    st["contenders"] = [
        {"pid": 204, "name": cfg["contender_proc"], "cpu_pct": 95.4, "priority": 24, "runmask": "0x01", "fault_mode": st["workload_mode"]},
        {"pid": 209, "name": sec[0], "cpu_pct": 68.0, "priority": 22, "runmask": "0x01", "fault_mode": "priority_inversion"},
        {"pid": 215, "name": sec[-1], "cpu_pct": 54.5, "priority": 20, "runmask": "0x01", "fault_mode": "mem_stream"},
    ]
    report = await get_telemetry(req.profile)
    issue_key = await notify_forge_webhook(report)
    st.pop("jira_ticket", None)
    if issue_key:
        st["jira_issue_key"] = issue_key
        if issue_key != "SYNCED":
            _set_ticket(st, key=issue_key, status="To Do")
    report["forge_synced"] = bool(issue_key)
    report["jira_issue_key"] = issue_key
    return report


@app.post("/api/reset")
async def reset_demo(req: ChaosRequest):
    """Start over: stop the bad update on QNX and forget this scenario's fault and waiting fixes.
    The History (audit log) is kept."""
    key = req.profile if req.profile in PROFILES else "automotive"
    stop_qnx_chaos()
    _STATE.pop(key, None)
    _drop_pending(key)
    return await get_telemetry(key)


def _drop_pending(profile: str) -> None:
    for pid in [k for k, p in _PROPOSALS.items() if p.get("profile") == profile]:
        _PROPOSALS.pop(pid, None)


@app.post("/api/chaos/blind-random")
async def inject_blind_random_stress(req: ChaosRequest):
    st = _get_profile_state(req.profile)
    _drop_pending(st["profile"])
    st["fault_injected"] = True
    blind_id = f"BLIND-{random.randint(1000, 9999)}"
    n_procs = random.randint(2, 4)
    modes = ["cpu_burn", "mem_stream", "micro_burst", "priority_inversion"]

    contenders: List[Dict[str, Any]] = []
    for i in range(n_procs):
        r_pid = random.randint(300 + i * 150, 440 + i * 150)
        r_cpu = round(random.uniform(86.5, 98.8) if i == 0 else random.uniform(52.0, 82.0), 1)
        r_prio = random.randint(21, 29)
        contenders.append({
            "pid": r_pid,
            "name": f"anon_proc_{r_pid}",
            "cpu_pct": r_cpu,
            "priority": r_prio,
            "runmask": "0x01",
            "fault_mode": random.choice(modes),
        })

    start_qnx_chaos(priority=contenders[0]["priority"], seconds=120, mode=st.get("workload_mode", "cpu_burn"))
    st["max_latency_us"] = int(st["deadline_us"] * random.uniform(2.2, 4.6))
    st["contenders"] = contenders
    report = await get_telemetry(req.profile)
    report["blind_test_id"] = blind_id
    return report


@app.post("/api/optimize")
async def run_closed_loop_optimize(req: OptimizeRequest):
    before = await get_telemetry(req.profile)
    fix = await generate_ai_fix(before, ai_mode=req.ai_mode)
    attempts = fix.pop("attempts", [])
    verified_latency = int(fix.pop("verified_latency_us", int(before["deadline_us"] * 0.14)))
    sandbox_verified = bool(fix.pop("sandbox_verified", verified_latency < before["deadline_us"]))
    escalated = bool(fix.pop("escalated", not sandbox_verified))

    st = _get_profile_state(req.profile)
    proposal_id = f"QNX-{uuid.uuid4().hex[:6].upper()}"

    if sandbox_verified:
        _PROPOSALS[proposal_id] = {
            "proposal_id": proposal_id,
            "profile": st["profile"],
            "fix": fix,
            "verified_latency_us": verified_latency,
        }
        st["pending_proposal_id"] = proposal_id

    save_proposal_trace(
        proposal_id=proposal_id,
        profile=st["profile"],
        before_us=before["max_latency_us"],
        after_us=verified_latency,
        deadline_us=st["deadline_us"],
        attempts=attempts,
        # History shows whether these numbers came from real QNX or from the demo twin.
        fix=dict(fix, measured_on=(f"real QNX {before.get('qnx_version') or ''}".strip() if before.get("qnx_live") else "demo (simulated)")),
    )
    resp = {
        "proposal_id": proposal_id,
        "before_latency_us": before["max_latency_us"],
        "after_latency_us": verified_latency,
        "deadline_us": st["deadline_us"],
        "sandbox_verified": sandbox_verified,
        "escalated": escalated,
        "awaiting_hitl": sandbox_verified,
        "attempts": attempts,
        "fix": fix,
    }
    jira_issue_key = st.get("jira_issue_key")
    jira_in_progress = False
    if sandbox_verified and jira_issue_key:
        jira_in_progress = await notify_forge_in_progress(
            issue_key=jira_issue_key,
            proposal_id=proposal_id,
            profile=st["profile"],
            after_latency_us=verified_latency,
        )
    resp["jira_issue_key"] = jira_issue_key
    resp["jira_in_progress"] = jira_in_progress
    if jira_in_progress:
        _set_ticket(st, status="In Progress")
    if sandbox_verified and proposal_id in _PROPOSALS:
        _PROPOSALS[proposal_id]["opt"] = resp
    return resp


@app.post("/api/hitl/reject")
async def reject_hitl(req: ApproveRequest):
    """A person says no: the fix is never applied to the real QNX, and History records the rejection."""
    prop = _PROPOSALS.pop(req.proposal_id, None)
    if not prop:
        return {"status": "ERROR", "detail": "Proposal not found"}
    mark_proposal_closed(req.proposal_id, "rejected")
    return {"status": "REJECTED", "proposal_id": req.proposal_id}


@app.get("/api/pending")
def pending_fixes(profile: str = "automotive"):
    """Tested fixes still waiting for a person to approve (so a page refresh does not lose them)."""
    key = profile if profile in PROFILES else "automotive"
    return {"pending": [p["opt"] for p in _PROPOSALS.values() if p.get("profile") == key and p.get("opt")]}


@app.post("/api/hitl/approve")
async def approve_hitl(req: ApproveRequest):
    prop = _PROPOSALS.pop(req.proposal_id, None)
    if not prop:
        return {"status": "ERROR", "detail": "Proposal not found"}
    st = _get_profile_state(prop["profile"])
    fix = prop["fix"]
    policies = fix.get("policies") or [fix]
    for pol in policies:
        apply_qnx_remediation(pol)

    deploy_to_prod_vm(
        {
            "target_pid": fix.get("target_pid", 204),
            "new_priority": fix.get("new_priority", 10),
            "contender_priority": fix.get("new_priority", 10),
            "contender_core": runmask_to_core(fix.get("cpu_runmask", "0x02")),
            "aps_budget_pct": fix.get("aps_budget_pct", 25),
        },
        float(st["deadline_us"]),
    )

    by_pid = {int(p["target_pid"]): p for p in policies}
    for idx, c in enumerate(st["contenders"]):
        pol = by_pid.get(int(c["pid"])) or (fix if idx == 0 else None)
        if pol:
            c["priority"] = pol["new_priority"]
            c["runmask"] = pol["cpu_runmask"]
            c["cpu_pct"] = float(pol["aps_budget_pct"])
            c["fault_mode"] = "isolated"

    st["fault_injected"] = False
    st["max_latency_us"] = prop["verified_latency_us"]
    mark_proposal_approved(req.proposal_id)
    # Only one fix can be applied: other waiting fixes for this problem are closed as "replaced".
    for other in [k for k, p in _PROPOSALS.items() if p.get("profile") == prop["profile"]]:
        _PROPOSALS.pop(other, None)
        mark_proposal_closed(other, "replaced")

    st.pop("pending_proposal_id", None)
    jira_issue_key = st.pop("jira_issue_key", None)
    jira_done = await notify_forge_approval(
        issue_key=jira_issue_key,
        proposal_id=req.proposal_id,
        profile=prop["profile"],
        after_latency_us=prop["verified_latency_us"],
    )
    if jira_done or (st.get("jira_ticket") and not jira_issue_key):
        _set_ticket(st, status="Done")
    report = await get_telemetry(prop["profile"])
    report["jira_issue_key"] = jira_issue_key
    report["jira_transitioned_done"] = jira_done
    return report


@app.get("/api/audit-log")
def get_audit_log():
    return {"traces": list_audit_traces(limit=20)}


@app.get("/api/lessons")
def get_learned_lessons():
    return {"lessons": _load_lessons(DEFAULT_LESSONS_PATH)}
