# 🛡️ QNX-Gate: Real-Time Mixed-Criticality Safety Gatekeeper & AI Kernel Optimizer

[![License: MIT](https://shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Platform: QNX SDP 8.0](https://shields.io/badge/Platform-QNX%20SDP%208.0-blue.svg)](https://qnx.com)
[![Target: QEMU x86_64 / aarch64](https://shields.io/badge/Target-QEMU%20x86_64%20%2F%20aarch64-green.svg)](https://qemu.org)

## ⚡ Codegeist 2026 Judge Guide

**Forge app ID:** `4f7dd4d1-347b-4da0-80b0-f9b29c620213` · **Category:** Apps for Specialized Industries (automotive) · **Bonus:** Best Agents (Rovo)

### What the Forge app does in Jira
| Forge module | What it does |
| :--- | :--- |
| `webtrigger` | The QNX dashboard calls it: a real deadline miss on QNX creates a Jira Bug, a sandbox-verified fix moves it to In Progress, an approval moves it to Done. |
| `rovo:action` `create-qnx-sample-incident` | Creates one sample incident from a recorded real QNX measurement, so judges can test without the dashboard. |
| `rovo:agent` **QNX-Gate Safety Engineer** | Reads the ticket first, explains the root cause in plain English, lists similar past QNX-Gate tickets, and approves only when the ticket is In Progress. |
| `rovo:action` `get-qnx-ticket-context` | Read-only: status, measured latency, stored telemetry and similar past tickets (JQL). |
| `rovo:action` `approve-qnx-policy` | Write: refuses if the ticket is To Do (no tested fix) or already Done; otherwise approves and moves it to Done. |
| `rovo:mcp` | Exposes the three actions as MCP tools. |
| `trigger` (board guard) | Moves a QNX-Gate ticket back if it is dragged To Do → Done (no tested fix yet) or out of Done (fix already live), and comments why. |
| `jira:issuePanel` | Shows the QNX telemetry stored for the ticket. |

### The end-to-end flow (shown in the demo video)
1. **Send a bad update** on the dashboard: a real program saturates core 0 on QNX 8.0 and the safety loop misses its 16 ms deadline. A Jira Bug is created in **To Do**.
2. Drag the ticket to **In Progress** (or click **Let AI find a fix**): the AI proposes a scheduling fix, it is tested on a separate QNX **sandbox** VM, and the dashboard waits for a person.
3. In Jira, ask the **QNX-Gate Safety Engineer** agent to explain the issue, then **Approve the Fix** (or click **Approve the fix** on the dashboard, or drag the ticket to **Done**).
4. The fix is applied to production QNX, the dashboard turns green, and the ticket is **Done**. Jira and the dashboard stay in sync in both directions (the server polls Jira every 5 s).

### Try it on your own site (Jira only, about 3 minutes, nothing to install locally)
1. Install with the **installation link** on our Devpost page. Use a **Rovo-enabled** site (e.g. the Codegeist dev site from `forge site provision`); the agent needs Rovo.
2. Create a Jira project with key **`QNX`** (it uses the Bug issue type, or Task if the project has no Bug).
3. Open **Rovo Chat**, choose **QNX-Gate Safety Engineer**, and pick **Create a sample QNX incident**. A ticket appears in **To Do**, built from a recorded real QNX 8.0 measurement (44,591 µs against a 16,000 µs limit) and labelled as a sample.
4. Try dragging it straight to **Done**: the board guard moves it back and comments why.
5. Drag it to **In Progress**, open the ticket, ask the agent to explain the failure, then say **Approve the Fix**. The ticket moves to **Done**; dragging it out of Done is moved back too.

### Full flow with QNX (what the video shows)
The live part (real QNX 8.0 measurements, AI fix, sandbox test, applying the fix) runs in the local dashboard:
`.\start-local.ps1` (Windows) or `bash start-local.sh`. With no QNX VM it starts in **demo mode** (offline twin,
simulated numbers); with QNX 8.0 QEMU on ports 2222/2223 it uses real measurements. Connecting it to Jira needs a
webtrigger URL for the installation (`forge webtrigger` from the app owner) in `.env` as `JIRA_WEBHOOK_URL`, plus
`GEMINI_API_KEY` for the AI (without a key the fixed QNX playbook answers instead).

**Optional workflow rule:** the board guard moves illegal drags back after a few seconds. To block them before they happen, a project admin can edit the QNX workflow so Done is reachable only from In Progress and has no outgoing transitions.

---

**QNX-Gate** is an automated pre-deployment safety gatekeeper and closed-loop AI performance optimizer for **QNX SDP 8.0**. It prevents costly over-the-air (OTA) software regressions—such as a new AI driver-monitoring workload starving a safety-critical instrument cluster—by measuring sub-microsecond kernel latency on QNX 8.0, diagnosing contention from native QNX kernel traces, verifying resource-isolation fixes in a QEMU sandbox, and gating production release on **Human-in-the-Loop (HITL)** engineer approval.

> **🎓 Hands-On Developer Codelab:** New to QNX 8.0 real-time profiling? Follow our step-by-step tutorial in [`codelab/TUTORIAL.md`](codelab/TUTORIAL.md) to build and profile your first QNX 8.0 real-time workload on QEMU from scratch.

---

## 🎯 The Problem & Business Impact

Modern Software-Defined Vehicles (SDVs), medical devices, and industrial robots consolidate mixed-criticality workloads onto a single System-on-Chip (SoC) running QNX 8.0. When an over-the-air update to a non-critical AI or telemetry service saturates shared CPU cores or memory bandwidth, high-priority safety loops can miss hard real-time deadlines—triggering multi-million-vehicle recalls ($500M–$1B+ industry exposure) or unplanned factory downtime ($22,000+/minute).

**QNX-Gate solves this in three automated stages:**
1. **Sub-Microsecond Detection (`qnx-target/`):** Uses native QNX `ClockCycles()`, `SYSPAGE_ENTRY(qtime)->cycles_per_sec`, and `tracelogger` / `traceprinter` to catch deadline misses down to the microsecond.
2. **Closed-Loop AI Resource Tuning (`host_dashboard/server/optimizer.py`):** Anonymizes process telemetry so the AI generalizes across blind industry profiles (**Automotive SDV**, **ICU Ventilator**, **Factory Robot E-Stop**, **Avionics**, **Smart Grid**), outputting strict schema-validated JSON policies (`new_priority`, `cpu_runmask`, `aps_budget_pct`)—never fragile raw C rewrites.
3. **Sandbox Verification + Human-in-the-Loop Gate:** Applies native QNX CPU affinity (`on -C`) and scheduling priority (`-p`) on QEMU, verifies latency drops back below the hard deadline, and requires human sign-off before unlocking the release gate.

---


## ⚙️ Environment Configuration (.env.example)

Copy .env.example to .env if you want to connect live QNX 8.0 QEMU, Google Gemini (model set by GEMINI_MODEL, default gemini-3.5-flash-lite), or Atlassian Forge (all optional; defaults to zero-hardware deterministic twin mode):

```dotenv
DEMO_MODE=1
QNX_HOST=127.0.0.1
QNX_PORT=2222
QNX_USER=root
GEMINI_API_KEY=your_gemini_api_key_here
JIRA_WEBHOOK_URL=https://atlassian-dev.net...
```

---

## 🏗️ Repository Architecture

```text
qnx-gate/
├── LICENSE                             # MIT Open-Source License
├── README.md                           # Architecture, QNX 8.0 build & run guide
├── codelab/
│   └── TUTORIAL.md                     # Step-by-step beginner Codelab for QNX 8.0 + QEMU
├── qnx-target/                         # Native C programs compiled with QNX SDP 8.0 (qcc)
│   ├── Makefile                        # Cross-compiles for x86_64 or aarch64le QEMU
│   ├── safety_cluster.c                # Hard real-time loop using <sys/neutrino.h> & ClockCycles()
│   ├── chaos_workload.c                # Multi-mode contention: cpu_burn / mem_stream / micro_burst
│   └── trace_collector.sh              # Runs tracelogger + traceprinter & collects pidin metrics
├── host_dashboard/                     # Windows / Host Control Plane & Web UI
│   ├── server/
│   │   ├── app.py                      # FastAPI control plane & HITL release state machine
│   │   ├── optimizer.py                # Kernel trace analyzer & guardrailed AI JSON tuner
│   │   ├── qnx_bridge.py               # OpenSSH/SCP bridge to live QNX 8.0 QEMU target
│   │   ├── forge_bridge.py             # Optional Atlassian Jira/Rovo webhook integration
│   │   └── audit_store.py              # SQLite audit trace persistence (Layer 13)
│   └── client/
│       └── index.html                  # Real-time microsecond telemetry & HITL dashboard
├── qnx-gate-forge/                     # Optional Atlassian Forge + Rovo Agent + MCP integration
├── eval/                               # Frozen 20-scenario eval set + runner, graded on the real QNX sandbox
├── qnx-skill/                          # Agent skill playbook + failure rules from sandbox failures (lessons_learned.json)
│   ├── SKILL.md
│   └── lessons_learned.json
└── tests/                              # Red-Green TDD unit, API, and Playwright E2E test suites
```

---

## ⚡ Quickstart (Windows PowerShell)

### 1. Run the Host Dashboard & Automated Test Suite (Zero Hardware Required)
```powershell
git clone https://github.com/parth33320/qnx-codegeist.git
cd qnx-codegeist

pip install fastapi uvicorn httpx pytest playwright
python -m playwright install chromium

# Run full unit, integration, and Playwright E2E test suite
$env:PYTHONPATH = "."
$env:DEMO_MODE = "1"
pytest -v

# Start the QNX-Gate Control Plane at http://127.0.0.1:8000
python -m uvicorn host_dashboard.server.app:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Compile & Deploy to a Live QNX SDP 8.0 QEMU Target
1. Install **QNX SDP 8.0** and the **QNX SDP 8.0 Quick Start Target Image for QEMU** via QNX Software Center ([QNX Everywhere](https://qnx.com)).
2. Boot your QNX 8.0 QEMU VM with host port `2222` forwarded to guest port `22`.
3. Cross-compile the native QNX C binaries and deploy them to QEMU:

```powershell
# Load QNX SDP 8.0 compiler environment
& "$env:USERPROFILE\qnx800\qnxsdp-env.bat"

# Build safety_cluster and chaos_workload with qcc
cd qnx-target
make
cd ..

# Connect host dashboard to live QNX 8.0 QEMU target
$env:DEMO_MODE = "0"
$env:QNX_HOST = "127.0.0.1"
$env:QNX_PORT = "2222"
$env:QNX_USER = "root"

python -c "from host_dashboard.server.qnx_bridge import deploy_qnx_artifacts; print('Deployed:', deploy_qnx_artifacts())"
python -m uvicorn host_dashboard.server.app:app --host 127.0.0.1 --port 8000
```

---

## 🖥️ Run with Real QNX on Windows (One Command)

`start-local.ps1` does everything: it finds or boots the QNX 8.0 QEMU VM, boots a second **sandbox** VM for testing fixes, copies the QNX programs over, runs the tests and opens the dashboard.

```powershell
powershell -ExecutionPolicy Bypass -File .\start-local.ps1            # live QNX (prod VM on 2222 + sandbox VM on 2223)
powershell -ExecutionPolicy Bypass -File .\start-local.ps1 -SkipTests # same, but faster
powershell -ExecutionPolicy Bypass -File .\start-local.ps1 -Demo      # no QNX needed (digital twin)
```

Options: `-QnxImage <ifs.bin>`, `-DiskImage <disk.vmdk>` (default: `%USERPROFILE%\qnx-vm\output\`), `-NoSandbox` (one VM only).

**What is real in live mode**

| Dashboard number | Live QNX source |
|---|---|
| Reaction Latency, Deadline Misses | `safety_cluster` on Core 0 (30 real wake-ups) |
| Timing Wobble | slowest wake-up − fastest wake-up |
| Process CPU / Prio / Mask | `pidin times`, `pidin`, `pidin rmasks` for `chaos_workload` |
| AI fix check | the fix runs on the sandbox VM (port 2223) before you approve |
| Approve | the same fix runs on the main VM (port 2222) |
| CPU budget (APS-style) | QNX 8.0 has no APS, so the fix enforces the budget with sporadic scheduling: `on -C 1 -p 10s:5:4:20:5` (priority 10 for 5 ms of every 20 ms, then priority 5). `pidin` shows the priority as `10s` |
| CPU reserve, Prio Inversions | not measured on live QNX: shown as "—" |

To see on QNX itself exactly what the dashboard got, open an SSH window and run
`while :; do clear; cat /tmp/latest_probe.txt; sleep 1; done` (each dashboard check saves its result there).
Running `/tmp/trace_collector.sh` by hand starts a separate test, so its numbers differ slightly.

Only the **Automotive** scenario runs on real QNX. The other industries and the Blind Stress Test are marked *demo mode only*.

**Gotchas on Windows**

- Windows OpenSSH needs `-c aes128-ctr -m hmac-sha2-256` to talk to QNX (otherwise: `Corrupted MAC`). The start script adds these flags.
- Windows refuses an SSH key that other users can read (`Bad permissions`). Fix: `icacls $HOME\.ssh\qnx_vm_ed25519 /inheritance:r /grant:r "$($env:USERNAME):F"`
- QEMU runs without hardware acceleration, so times jump around a bit (a few ms) when the PC is busy.
- Keys go in `.env` (never committed): `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), `JIRA_WEBHOOK_URL` (from `forge webtrigger create` on your own Forge install). Without them the app uses the offline playbook and skips Jira.

## 🧪 Multi-Industry Blind Test Modes

QNX-Gate strips application-specific names before AI analysis so the same trace-optimization engine works across blind safety-critical profiles:

| Profile | Safety-Critical Loop | Contender Workload | Hard Deadline | Workload Mode |
| :--- | :--- | :--- | :--- | :--- |
| **Automotive SDV** | `safety_cluster` (ADAS / Cluster Alert) | `driver_cam_ai` (OTA Vision Update) | `16,000 µs` (16 ms) | `cpu_burn` |
| **Medical Device** | `vent_pressure_ctl` (ICU Ventilator) | `ehr_telemetry_sync` (Hospital Upload) | `5,000 µs` (5 ms) | `mem_stream` |
| **Industrial Robotics** | `joint_estop_guard` (Robot Collision Stop) | `vision_defect_net` (Part Inspection) | `2,000 µs` (2 ms) | `micro_burst` |
| **Aerospace** | `fly_by_wire_loop` (Flight Control) | `cabin_satcom_sync` (Satcom) | `4,000 µs` (4 ms) | `micro_burst` |
| **Energy** | `grid_fault_trip` (Substation Breaker) | `scada_analytics_ml` (ML Analytics) | `3,000 µs` (3 ms) | `micro_burst` |

---

## 📏 Does the AI get better from its failures? (eval on real QNX)

When a fix fails on the sandbox, QNX-Gate stores **one rule per system type and failure type** in
`qnx-skill/lessons_learned.json` (with how often it was seen), and the AI only receives the rules for the
current system type. These are failure notes fed back to the AI, **not model training**.

We measured whether they help with a frozen eval set (`eval/scenarios.json`: 12 training and 8 held-out
scenarios; held-out cases use contender counts and profile/fault-mode pairings never seen in training).
Every case runs for real on the QNX 8.0 sandbox VM: one `chaos_workload` process per contender, measured by
`safety_cluster`. Run it with `.venv\Scripts\python.exe eval\run_eval.py` (about 10 minutes).

Result of one run (`eval/results/latest.md`):

| Split | Rules | Cases | Pass rate | First-try pass | Avg attempts |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Held-out | off | 6 | 67% | 50% | 1.83 |
| Held-out | on | 6 | 67% | 67% | 1.67 |
| Train | off | 9 | 78% | 78% | 1.44 |
| Train | on | 9 | 78% | 67% | 1.67 |

**What this shows, honestly:**
- The failure rules give **no measurable gain** over the `SKILL.md` playbook: one held-out case improved and one
  training case got worse, both within a few hundred µs of the 3 ms Smart Grid deadline (single run, so noise).
- The **2 ms robotics deadline cannot be met on this QEMU VM**: even fully isolated, the best result was about
  2,600 µs. All robotics cases correctly **escalate to a human** instead of shipping a fix.
- The eval caught a misleading rule ("also lower the CPU budget" for robotics, when the real cause is the VM's
  latency floor). Gating new rules on this eval is the next step.
- 5 scenarios were excluded because their baseline did not actually miss the deadline.

## ⚠️ Known limits
- **Demo mode is scripted:** without the sandbox VM, the offline twin fails the first attempt and passes the
  second regardless of the fix. Real verification needs QNX 8.0 QEMU on port 2223.
- **Live QNX covers the Automotive scenario;** the other industries and the Blind Stress Test run in demo mode.
- **Runtime and recovery:** the Jira sync runs inside the dashboard process; waiting fixes and the linked ticket
  are saved to `.qnx_state.json` and survive a restart, but there are no idempotency keys or retries for Jira calls.
- **Observability:** History stores every attempt, latency and decision (SQLite), but not per-step tool timing or cost.
- The dashboard's approve endpoint has no authentication; run it on localhost only.

## 📄 License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.


