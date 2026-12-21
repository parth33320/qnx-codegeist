"""
QNX-Gate eval: do the failure rules help the AI on cases it has never seen?

Every number comes from the real QNX 8.0 sandbox VM (127.0.0.1:2223). Nothing is simulated:
each contender is a real chaos_workload process, and safety_cluster measures real latency.

Phases (all against the frozen set in eval/scenarios.json):
  0. baseline   every scenario with no fix: it must actually miss the deadline, or it is excluded
  1. rules_off  every scenario, the AI starts with an empty rules file (fresh per scenario)
  2. learn      the train split only, one shared rules file: this is where rules are written
  3. rules_on   every scenario, the AI gets a frozen copy of the rules learned in phase 2

Compare rules_off vs rules_on on the held-out split (does it generalise?) and on the train split
(no regression). The real AI lessons file (qnx-skill/lessons_learned.json) is never touched.

Usage:
  .venv\\Scripts\\python.exe eval\\run_eval.py            # full run (about 15-25 min)
  .venv\\Scripts\\python.exe eval\\run_eval.py --smoke    # 1 scenario, checks the sandbox wiring
Do not run it while demoing: it uses the same sandbox VM as the dashboard's "Let AI find a fix".
"""
import argparse
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Tuple

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

# Only the AI key is read from .env. The Jira webtrigger is never loaded, so the eval cannot create tickets.
for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines() if (ROOT / ".env").exists() else []:
    key, _, value = line.strip().partition("=")
    if key in ("GEMINI_API_KEY", "GEMINI_MODEL") and value:
        os.environ.setdefault(key, value.strip().strip('"').strip("'"))
os.environ["DEMO_MODE"] = "0"
os.environ.pop("JIRA_WEBHOOK_URL", None)

from host_dashboard.server.optimizer import PROFILES, run_evaluator_optimizer_loop, _load_rules  # noqa: E402
from qnx_sandbox_executor import (  # noqa: E402
    SANDBOX_HOST,
    SANDBOX_PORT,
    parse_safety_cluster_output,
    run_qnx_ssh,
    runmask_to_core,
    sporadic_priority_arg,
)

EVAL_DIR = ROOT / "eval"
RESULTS_DIR = EVAL_DIR / "results"
CHECKS = 30           # safety_cluster iterations per measurement
CONTENDER_SECONDS = 8  # long enough to cover the measurement, short enough to clean up on its own


def _contenders(scn: Dict[str, Any]) -> List[Dict[str, Any]]:
    return [
        {"pid": 101 + i, "name": f"anon_proc_{101 + i}", "cpu_pct": 95.0, "priority": c["priority"],
         "runmask": "0x01", "fault_mode": c["mode"]}
        for i, c in enumerate(scn["contenders"])
    ]


def _measure(scn: Dict[str, Any], placement: Dict[int, Dict[str, Any]]) -> Dict[str, Any]:
    """Start every contender with its placement (core, priority, optional CPU budget), then measure."""
    deadline = int(PROFILES[scn["profile"]]["deadline_us"])
    parts = ["slay -f -Q chaos_workload 2>/dev/null; slay -f -Q safety_cluster 2>/dev/null"]
    for i, c in enumerate(scn["contenders"]):
        p = placement.get(101 + i, {"core": 0, "priority": c["priority"], "budget": None})
        prio_arg = sporadic_priority_arg(p["priority"], p["budget"]) if p["budget"] is not None else str(p["priority"])
        parts.append(
            f"on -C {p['core']} -p {prio_arg} /tmp/chaos_workload {p['priority']} {CONTENDER_SECONDS} {c['mode']} >/dev/null 2>&1 &"
        )
    parts.append(f"sleep 1; on -C 0 /tmp/safety_cluster {deadline} {CHECKS}; slay -f -Q chaos_workload 2>/dev/null")
    cmd = " ".join(p if p.endswith("&") else p + ";" for p in parts).rstrip(";")
    proc = run_qnx_ssh(SANDBOX_HOST, SANDBOX_PORT, cmd, timeout=40)
    parsed = parse_safety_cluster_output(proc.stdout, deadline)
    if not parsed:
        raise RuntimeError(f"No safety_cluster output from the sandbox. stderr: {proc.stderr[-300:]}")
    return parsed


def _placement_from_fix(fix: Dict[str, Any], scn: Dict[str, Any]) -> Dict[int, Dict[str, Any]]:
    """Apply the AI's per-process policies. Contenders the fix does not mention stay where the fault put them."""
    policies = fix.get("policies") or [fix]
    out: Dict[int, Dict[str, Any]] = {}
    for pol in policies:
        try:
            pid = int(pol.get("target_pid"))
        except (TypeError, ValueError):
            continue
        out[pid] = {
            "core": runmask_to_core(pol.get("cpu_runmask", "0x01"), default=0),
            "priority": int(pol.get("new_priority", 10)),
            "budget": pol.get("aps_budget_pct"),
        }
    return out


def _grader(scn: Dict[str, Any], log: List[Dict[str, Any]]):
    def grade(deadline_us, culprit, fix, contenders=None) -> Tuple[int, bool]:
        res = _measure(scn, _placement_from_fix(fix, scn))
        log.append({"fix": fix, "p99_latency_us": res["p99_latency_us"], "misses": res["deadline_misses"]})
        return int(res["p99_latency_us"]), bool(res["passed"])
    return grade


def _run_ai(scn: Dict[str, Any], baseline: Dict[str, Any], rules_path: Path) -> Dict[str, Any]:
    contenders = _contenders(scn)
    telemetry = {
        "profile": scn["profile"],
        "deadline_us": int(PROFILES[scn["profile"]]["deadline_us"]),
        "max_latency_us": int(baseline["p99_latency_us"]),
        "contenders": contenders,
        "culprit": contenders[0],
    }
    log: List[Dict[str, Any]] = []
    t0 = time.perf_counter()
    res = run_evaluator_optimizer_loop(telemetry, lessons_path=rules_path, evaluator=_grader(scn, log))
    attempts = res.get("attempts", [])
    return {
        "passed": bool(res["sandbox_verified"]),
        "first_try_pass": bool(attempts and attempts[0]["passed"]),
        "attempts": len(attempts),
        "escalated": bool(res["escalated"]),
        "final_latency_us": int(res["verified_latency_us"]),
        "actors": [a["actor"] for a in attempts],
        "used_ai": any(a["actor"].startswith("AI") for a in attempts),
        "seconds": round(time.perf_counter() - t0, 1),
        "measurements": log,
    }


def _run_ai_with_retry(scn: Dict[str, Any], baseline: Dict[str, Any], rules_path: Path, tries: int = 3) -> Dict[str, Any]:
    """A Gemini outage (e.g. 503) makes the fixed playbook answer instead of the AI. That is not an AI result,
    so the case is retried, and if the AI never answers it is marked and left out of the summary.
    The rules file is restored before a retry, so a failed try cannot leave extra rules behind."""
    snapshot = rules_path.read_text(encoding="utf-8")
    for i in range(tries):
        res = _run_ai(scn, baseline, rules_path)
        if res["used_ai"]:
            return res
        rules_path.write_text(snapshot, encoding="utf-8")
        time.sleep(5 * (i + 1))
    res["ai_unavailable"] = True
    return res


def _summary(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    rows = [r for r in rows if not r.get("ai_unavailable")]
    n = len(rows)
    if not n:
        return {"n": 0}
    return {
        "n": n,
        "pass_rate": round(sum(r["passed"] for r in rows) / n, 3),
        "first_try_pass_rate": round(sum(r["first_try_pass"] for r in rows) / n, 3),
        "avg_attempts": round(sum(r["attempts"] for r in rows) / n, 2),
        "escalations": sum(r["escalated"] for r in rows),
        "ai_answered": sum(r["used_ai"] for r in rows),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--smoke", action="store_true", help="one scenario only, to check the sandbox wiring")
    args = ap.parse_args()

    check = run_qnx_ssh(SANDBOX_HOST, SANDBOX_PORT, "uname -sr; ls /tmp/chaos_workload /tmp/safety_cluster", timeout=15)
    if "QNX" not in check.stdout or "No such file" in check.stdout + check.stderr:
        print(f"Sandbox QNX VM on {SANDBOX_HOST}:{SANDBOX_PORT} is not ready (needs QNX + /tmp/chaos_workload + /tmp/safety_cluster).")
        print("Start the dashboard once with .\\start-local.ps1 (it copies the programs), then re-run.")
        return 2
    if not os.environ.get("GEMINI_API_KEY"):
        print("GEMINI_API_KEY is not set: without the AI, rules cannot change the result, so the comparison means nothing.")
        return 2

    spec = json.loads((EVAL_DIR / "scenarios.json").read_text(encoding="utf-8"))
    scenarios = spec["scenarios"][:1] if args.smoke else spec["scenarios"]
    work = Path(tempfile.mkdtemp(prefix="qnx_eval_"))
    report: Dict[str, Any] = {"set_version": spec["version"], "sandbox": f"{SANDBOX_HOST}:{SANDBOX_PORT}",
                              "started": time.strftime("%Y-%m-%d %H:%M:%S"), "baseline": {}, "excluded": [],
                              "rules_off": {}, "learn": {}, "rules_on": {}}

    print("Phase 0: baseline (no fix) on the sandbox")
    valid = []
    for scn in scenarios:
        b = _measure(scn, {})
        report["baseline"][scn["id"]] = b
        ok = not b["passed"]
        print(f"  {scn['id']} {scn['profile']:<10} {len(scn['contenders'])} contender(s): p99 {b['p99_latency_us']} us -> {'fault OK' if ok else 'NO FAULT, excluded'}")
        (valid if ok else report["excluded"]).append(scn if ok else scn["id"])

    print("Phase 1: rules off")
    for scn in valid:
        empty = work / f"off_{scn['id']}.json"
        empty.write_text("[]", encoding="utf-8")
        report["rules_off"][scn["id"]] = r = _run_ai_with_retry(scn, report["baseline"][scn["id"]], empty)
        print(f"  {scn['id']}: passed={r['passed']} first_try={r['first_try_pass']} attempts={r['attempts']}")

    learned = work / "learned_rules.json"
    learned.write_text("[]", encoding="utf-8")
    print("Phase 2: learn on the train split")
    for scn in [s for s in valid if s["split"] == "train"]:
        report["learn"][scn["id"]] = r = _run_ai_with_retry(scn, report["baseline"][scn["id"]], learned)
        print(f"  {scn['id']}: passed={r['passed']} attempts={r['attempts']}")
    report["learned_rules"] = _load_rules(learned)

    print(f"Phase 3: rules on ({len(report['learned_rules'])} learned rule(s))")
    for scn in valid:
        frozen = work / f"on_{scn['id']}.json"
        shutil.copy(learned, frozen)  # a copy, so held-out cases never learn from each other
        report["rules_on"][scn["id"]] = r = _run_ai_with_retry(scn, report["baseline"][scn["id"]], frozen)
        print(f"  {scn['id']}: passed={r['passed']} first_try={r['first_try_pass']} attempts={r['attempts']}")

    split = {s["id"]: s["split"] for s in valid}
    report["summary"] = {
        sp: {cond: _summary([r for k, r in report[cond].items() if split.get(k) == sp]) for cond in ("rules_off", "rules_on")}
        for sp in ("heldout", "train")
    }
    report["finished"] = time.strftime("%Y-%m-%d %H:%M:%S")

    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d_%H%M%S")
    out = RESULTS_DIR / (f"smoke_{stamp}.json" if args.smoke else f"eval_{stamp}.json")
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    if not args.smoke:
        shutil.copy(out, RESULTS_DIR / "latest.json")
        (RESULTS_DIR / "latest.md").write_text(_markdown(report), encoding="utf-8")
    print(f"\nWrote {out.relative_to(ROOT)}")
    print(json.dumps(report["summary"], indent=2))
    shutil.rmtree(work, ignore_errors=True)
    return 0


def _markdown(rep: Dict[str, Any]) -> str:
    lines = [f"# QNX-Gate eval (set v{rep['set_version']}, real QNX sandbox {rep['sandbox']}, {rep['finished']})", "",
             "| Split | Condition | Cases | Pass rate | First-try pass | Avg attempts | Escalations |",
             "|---|---|---|---|---|---|---|"]
    for sp in ("heldout", "train"):
        for cond in ("rules_off", "rules_on"):
            s = rep["summary"][sp][cond]
            if s.get("n"):
                lines.append(f"| {sp} | {cond} | {s['n']} | {s['pass_rate']:.0%} | {s['first_try_pass_rate']:.0%} | {s['avg_attempts']} | {s['escalations']} |")
    lines += ["", f"Excluded (no real deadline miss at baseline): {', '.join(rep['excluded']) or 'none'}",
              f"Rules learned from the train split: {len(rep.get('learned_rules', []))}", ""]
    for r in rep.get("learned_rules", []):
        lines.append(f"- {r['rule']} (seen {r['evidence_count']}x)")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    sys.exit(main())
