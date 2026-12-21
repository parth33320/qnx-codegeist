// QNX-Gate Jira issue panel (Custom UI). Source file: the bundled copy Jira loads is build/panel.js.
// Rebuild after editing (from qnx-gate-forge/, needs @forge/bridge and esbuild installed):
//   npx esbuild static/panel/src/panel.js --bundle --minify --format=iife --outfile=static/panel/build/panel.js
// No inline scripts or style attributes: Jira's Custom UI CSP blocks them. Text is set with textContent.
import { invoke, view, router } from "@forge/bridge";

const root = document.getElementById("app");

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
}
const us = (v) => `${Math.round(Number(v)).toLocaleString("en-US")} µs`;
const ms = (v) => `${(Number(v) / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })} ms`;
const pct = (v, limit) => Math.round((Number(v) / Number(limit)) * 100);
const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

// One horizontal bar: how big the delay is compared with the deadline (dashed line).
function bar(label, value, limit, good) {
  const wrap = el("div", "bar-row");
  const head = el("div", "bar-head");
  head.append(el("span", "bar-label", label));
  const p = pct(value, limit);
  head.append(el("span", `bar-value ${good ? "ok" : "bad"}`, `${us(value)} · ${p}% of the limit`));
  wrap.append(head);
  const track = el("div", "track");
  const scale = Math.max(Number(value), Number(limit)) * 1.1;
  const fill = el("div", `fill ${good ? "ok" : "bad"}`);
  fill.style.width = `${Math.min(100, (Number(value) / scale) * 100)}%`; // CSSOM: allowed by the CSP
  const mark = el("div", "limit");
  mark.style.left = `${(Number(limit) / scale) * 100}%`;
  mark.title = `Limit ${us(limit)}`;
  track.append(fill, mark);
  wrap.append(track);
  return wrap;
}

function steps(category) {
  const list = el("ol", "steps");
  const items = [
    ["Problem found", "new"],
    ["AI fix tested", "indeterminate"],
    ["Human approved", "done"],
  ];
  // How many steps are finished in each Jira column. A ticket exists only because the problem was found,
  // and QNX-Gate moves it to In Progress only after the AI fix passed the sandbox test.
  //   To Do:       ✓ problem found,  -> AI fix tested (next)
  //   In Progress: ✓ problem found,  ✓ AI fix tested,  -> human approved (next)
  //   Done:        all three finished
  const finishedCount = { new: 1, indeterminate: 2, done: 3 };
  const at = finishedCount[category] ?? 1;
  items.forEach(([text], i) => {
    const finished = i < at;
    const li = el("li", finished ? "done" : i === at ? "now" : "", `${finished ? "✓ " : ""}${i + 1}. ${text}`);
    list.append(li);
  });
  return list;
}

function render(d) {
  root.replaceChildren();
  if (!d || !d.found || !d.telemetry) {
    root.append(el("p", "empty", "No QNX-Gate measurement is linked to this ticket. QNX-Gate tickets are created by the QNX dashboard (or by asking the QNX-Gate Safety Engineer in Rovo for a sample incident)."));
    return;
  }
  const t = d.telemetry;
  const m = t.metrics || {};
  const c = t.culprit || {};
  const limit = Number(m.deadline_us ?? t.deadline_us ?? 16000);
  const before = Number(m.max_latency_us ?? t.max_latency_us ?? 0);
  const cat = d.statusCategory || "new";

  const top = el("div", "top");
  const badge = cat === "done" ? ["SAFE TO DEPLOY", "ok"] : cat === "indeterminate" ? ["FIX TESTED · WAITING FOR APPROVAL", "wait"] : ["OTA BLOCKED · DEADLINE MISSED", "bad"];
  top.append(el("span", `badge ${badge[1]}`, badge[0]));
  if (d.status) top.append(el("span", "status", `Jira: ${d.status}`));
  if (t.sample) top.append(el("span", "tag", "Sample incident"));
  root.append(top);

  // Show the last blocked move unless the fix was tested after it (then it is old news).
  const b = d.lastBlocked;
  if (b && !(d.verified && d.verified.at > b.at)) {
    const warn = el("div", "warn");
    warn.append(el("strong", null, `⛔ Move blocked (${when(b.at)})`));
    warn.append(el("span", null, ` Someone moved this ticket from “${b.from}” to “${b.to}”. ${b.reverted ? `The safety gate moved it back to “${b.from}”` : "The safety gate could not move it back"} because ${b.reason}`));
    root.append(warn);
  }

  const card = el("div", "card");
  card.append(el("div", "section-title", `Safety check: ${m.safety_proc || "safety task"} must answer within ${us(limit)} (${ms(limit)})`));
  card.append(bar("Before (slowest answer measured on QNX)", before, limit, before <= limit));
  if (d.verified && d.verified.after_latency_us) {
    const after = Number(d.verified.after_latency_us);
    card.append(bar(cat === "done" ? "After the approved fix" : "After the AI fix (tested in the QNX sandbox)", after, limit, after <= limit));
  }
  root.append(card);

  const facts = el("dl", "facts");
  const add = (k, v) => { if (v !== undefined && v !== null && v !== "") { facts.append(el("dt", null, k), el("dd", null, v)); } };
  add("Program taking the CPU", c.name ? `${c.name}${c.pid ? ` (PID ${c.pid})` : ""}` : null);
  add("Its CPU use / priority", c.cpu_pct != null || c.priority != null ? `${c.cpu_pct ?? "?"}% CPU · priority ${c.priority ?? "?"}${c.runmask ? ` · cores ${c.runmask}` : ""}` : null);
  add("Business risk", t.risk || t.recall_risk_usd);
  add("Measured on", t.measured_on || "QNX 8.0 (QNX-Gate dashboard)");
  const v = d.verified;
  if (v && (v.strategy || v.proposalId)) {
    const changes = [
      v.new_priority != null ? `priority ${c.priority ?? "?"} → ${v.new_priority}` : null,
      v.cpu_runmask ? `cores ${c.runmask ? `${c.runmask} → ` : ""}${v.cpu_runmask}` : null,
      v.aps_budget_pct != null ? `${v.aps_budget_pct}% CPU budget` : null,
    ].filter(Boolean).join(" · ");
    add("Tested fix", [v.strategy, changes, v.proposalId].filter(Boolean).join(" — "));
    if (v.source) add("Fix tested on", v.source);
  }
  root.append(facts);
  if (past.length) root.append(pastSection(past));

  root.append(steps(cat));
  const next = cat === "done"
    ? "Done: the fix was approved by a human and applied on QNX. The release is unlocked."
    : cat === "indeterminate"
      ? "Next: a human approves the fix, with “Approve the Fix” in Rovo (QNX-Gate Safety Engineer) or the green button on the QNX dashboard."
      : "Next: click “AI Tune & Verify” on the QNX dashboard (or move this ticket to In Progress). The AI fix is tested in the QNX sandbox before anyone can approve it.";
  root.append(el("p", "next", next));
}

// Earlier QNX-Gate tickets: the same program first, with what a human approved back then.
let past = [];
function pastSection(rows) {
  const box = el("div", "past");
  box.append(el("div", "section-title", "Seen before"));
  const list = el("ul", "past-list");
  rows.forEach((r) => {
    const li = el("li", r.sameProgram ? "same" : "");
    const link = el("a", "key", r.key);
    link.href = "#";
    link.addEventListener("click", (e) => { e.preventDefault(); router.navigate(`/browse/${r.key}`).catch(() => {}); });
    li.append(link);
    const bits = [];
    if (r.sameProgram && r.program) bits.push(`same program (${r.program})`);
    if (r.latency_us) bits.push(`${us(r.latency_us)} measured`);
    bits.push(r.status || "?");
    if (r.decision) {
      const dec = r.decision;
      bits.push(`fix approved via ${dec.via} ${when(dec.at)}${dec.after_latency_us ? ` → ${us(dec.after_latency_us)}` : ""}`);
    }
    li.append(el("span", "past-text", ` ${bits.join(" · ")}`));
    list.append(li);
  });
  box.append(list);
  return box;
}

let lastData = null;
async function load() {
  try {
    lastData = await invoke("getPanelData");
    render(lastData);
  } catch (e) {
    root.replaceChildren(el("p", "empty", "Could not load the QNX-Gate data right now. It will try again in a few seconds."));
  }
}
async function loadPast() {
  try {
    past = (await invoke("getPastIncidents")) || [];
    if (lastData) render(lastData);
  } catch (e) {
    // The history is extra; the panel works without it.
  }
}

view.theme.enable().catch(() => {});
load().then(loadPast);
setInterval(() => { if (!document.hidden) load(); }, 5000); // follows the ticket as it moves on the board
setInterval(() => { if (!document.hidden) loadPast(); }, 60000); // history changes rarely
