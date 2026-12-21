// QNX-Gate Jira issue panel (Custom UI). Source file: the bundled copy Jira loads is build/panel.js.
// Rebuild after editing (from qnx-gate-forge/, needs @forge/bridge and esbuild installed):
//   npx esbuild static/panel/src/panel.js --bundle --minify --format=iife --outfile=static/panel/build/panel.js
// No inline scripts or style attributes: Jira's Custom UI CSP blocks them. Text is set with textContent,
// sizes through the CSSOM (element.style.x = ...), which the CSP allows.
import { invoke, view, router } from "@forge/bridge";

const root = document.getElementById("app");
const SVG = "http://www.w3.org/2000/svg";

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
}
function svg(paths, cls, viewBox = "0 0 24 24") {
  const s = document.createElementNS(SVG, "svg");
  s.setAttribute("viewBox", viewBox);
  s.setAttribute("aria-hidden", "true");
  if (cls) s.setAttribute("class", cls);
  paths.forEach(([tag, attrs]) => {
    const p = document.createElementNS(SVG, tag);
    Object.entries(attrs).forEach(([k, v]) => p.setAttribute(k, v));
    s.append(p);
  });
  return s;
}
const ICONS = {
  shield: [["path", { d: "M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5l-8-3z", class: "i-fill" }],
    ["path", { d: "M8 12.5l2.7 2.7 5.5-5.5", class: "i-mark" }]],
  stop: [["circle", { cx: 12, cy: 12, r: 10, class: "i-fill" }], ["path", { d: "M8 12h8", class: "i-mark" }]],
  clock: [["circle", { cx: 12, cy: 12, r: 10, class: "i-fill" }], ["path", { d: "M12 7v5l3 2", class: "i-mark" }]],
  check: [["circle", { cx: 12, cy: 12, r: 10, class: "i-fill" }], ["path", { d: "M7.5 12.5l3 3 6-6", class: "i-mark" }]],
};

const us = (v) => `${Math.round(Number(v)).toLocaleString("en-US")} µs`;
const msNum = (v) => (Number(v) / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 });
const pct = (v, limit) => Math.round((Number(v) / Number(limit)) * 100);
const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

let firstPaint = true; // bars grow and the banner fades in once, not on every 5 s refresh

// One horizontal bar: how big the delay is compared with the deadline (dashed line).
function bar(label, value, limit, good) {
  const wrap = el("div", "bar-row");
  const head = el("div", "bar-head");
  head.append(el("span", "bar-label", label));
  head.append(el("span", `bar-value ${good ? "ok" : "bad"}`, `${us(value)} · ${pct(value, limit)}% of the limit`));
  wrap.append(head);
  const track = el("div", "track");
  const scale = Math.max(Number(value), Number(limit)) * 1.12;
  const fill = el("div", `fill ${good ? "ok" : "bad"}${firstPaint ? " grow" : ""}`);
  fill.style.width = `${Math.min(100, (Number(value) / scale) * 100)}%`; // CSSOM: allowed by the CSP
  const mark = el("div", "limit");
  mark.style.left = `${(Number(limit) / scale) * 100}%`;
  mark.append(el("span", "limit-label", `limit ${msNum(limit)} ms`));
  track.append(fill, mark);
  wrap.append(track);
  return wrap;
}

function stat(label, value, unit, cls, sub) {
  const s = el("div", `stat ${cls || ""}`);
  s.append(el("div", "stat-label", label));
  const v = el("div", "stat-value", value);
  if (unit) v.append(el("span", "stat-unit", unit));
  s.append(v);
  if (sub) s.append(el("div", "stat-sub", sub));
  return s;
}

function steps(category) {
  const list = el("ol", "stepper");
  const items = ["Problem found", "AI fix tested", "Human approved"];
  // How many steps are finished in each Jira column. A ticket exists only because the problem was found,
  // and QNX-Gate moves it to In Progress only after the AI fix passed the sandbox test.
  //   To Do: 1 finished · In Progress: 2 finished · Done: all 3
  const finishedCount = { new: 1, indeterminate: 2, done: 3 };
  const at = finishedCount[category] ?? 1;
  items.forEach((text, i) => {
    const finished = i < at;
    const li = el("li", finished ? "done" : i === at ? "now" : "");
    li.append(el("span", "dot", finished ? "✓" : String(i + 1)));
    li.append(el("span", "step-text", text));
    list.append(li);
  });
  return list;
}

function banner(cat, t, before, limit, after) {
  const m = t.metrics || {};
  const proc = m.safety_proc || "the safety task";
  const states = {
    new: ["bad", "stop", "OTA release blocked", `${proc} missed its ${msNum(limit)} ms deadline by ${msNum(before - limit)} ms.`],
    indeterminate: ["wait", "clock", "Fix tested · waiting for a human", after ? `The AI fix passed the QNX sandbox test at ${msNum(after)} ms. A human must approve it before release.` : "The AI fix passed the QNX sandbox test. A human must approve it before release."],
    done: ["ok", "check", "Safe to deploy", "A human approved the tested fix. The OTA release is unlocked."],
  };
  const [cls, icon, title, sub] = states[cat] || states.new;
  const b = el("div", `banner ${cls}${firstPaint ? " enter" : ""}`);
  b.append(svg(ICONS[icon], "banner-icon"));
  const txt = el("div", "banner-text");
  txt.append(el("div", "banner-title", title), el("div", "banner-sub", sub));
  b.append(txt);
  return b;
}

function render(d) {
  root.replaceChildren();
  if (!d || !d.found || !d.telemetry) {
    const e = el("div", "empty-state");
    e.append(svg(ICONS.shield, "empty-icon"));
    e.append(el("p", "empty", "No QNX-Gate measurement is linked to this ticket. QNX-Gate tickets are created by the QNX dashboard (or by asking the QNX-Gate Safety Engineer in Rovo for a sample incident)."));
    root.append(e);
    return;
  }
  const t = d.telemetry;
  const m = t.metrics || {};
  const c = t.culprit || {};
  const v = d.verified;
  const limit = Number(m.deadline_us ?? t.deadline_us ?? 16000);
  const before = Number(m.max_latency_us ?? t.max_latency_us ?? 0);
  const after = v && v.after_latency_us ? Number(v.after_latency_us) : null;
  const cat = d.statusCategory || "new";

  const head = el("div", "head");
  const brand = el("div", "brand");
  brand.append(svg(ICONS.shield, "brand-icon"), el("span", "brand-name", "QNX-Gate"), el("span", "brand-sub", "Real-time safety gate"));
  head.append(brand);
  const meta = el("div", "meta");
  if (t.sample) meta.append(el("span", "tag", "Sample incident"));
  if (d.status) meta.append(el("span", "tag status", d.status));
  head.append(meta);
  root.append(head);

  root.append(banner(cat, t, before, limit, after));

  // Show the last blocked move unless the fix was tested after it (then it is old news).
  const b = d.lastBlocked;
  if (b && !(v && v.at > b.at)) {
    const warn = el("div", "warn");
    warn.append(el("strong", null, `⛔ Move blocked · ${when(b.at)}`));
    warn.append(el("span", null, ` Someone moved this ticket from “${b.from}” to “${b.to}”. ${b.reverted ? `The safety gate moved it back to “${b.from}”` : "The safety gate could not move it back"} because ${b.reason}`));
    root.append(warn);
  }

  const stats = el("div", "stats");
  stats.append(stat("Measured on QNX", msNum(before), "ms", before > limit ? "bad" : "ok", `${pct(before, limit)}% of the limit`));
  stats.append(after != null
    ? stat(cat === "done" ? "After approved fix" : "After AI fix", msNum(after), "ms", after <= limit ? "ok" : "bad", `${pct(after, limit)}% of the limit`)
    : stat("After AI fix", "—", "", "muted", "not tested yet"));
  stats.append(after != null && after > 0
    ? stat("Speed-up", `${Math.round(before / after)}×`, "", "accent", "faster safety response")
    : stat("Hard deadline", msNum(limit), "ms", "muted", m.safety_proc || "safety task"));
  root.append(stats);

  const card = el("div", "card");
  card.append(el("div", "section-title plain", `${m.safety_proc || "Safety task"} must answer within ${us(limit)}`));
  card.append(bar("Before · slowest answer measured on QNX", before, limit, before <= limit));
  if (after != null) {
    card.append(bar(cat === "done" ? "After the approved fix" : "After the AI fix · tested in the QNX sandbox", after, limit, after <= limit));
  }
  root.append(card);

  root.append(steps(cat));

  const facts = el("dl", "facts");
  const add = (k, val) => { if (val !== undefined && val !== null && val !== "") { facts.append(el("dt", null, k), el("dd", null, val)); } };
  add("Program taking the CPU", c.name ? `${c.name}${c.pid ? ` (PID ${c.pid})` : ""}` : null);
  add("Its CPU use / priority", c.cpu_pct != null || c.priority != null ? `${c.cpu_pct ?? "?"}% CPU · priority ${c.priority ?? "?"}${c.runmask ? ` · cores ${c.runmask}` : ""}` : null);
  if (v && (v.strategy || v.proposalId)) {
    const changes = [
      v.new_priority != null ? `priority ${c.priority ?? "?"} → ${v.new_priority}` : null,
      v.cpu_runmask ? `cores ${c.runmask ? `${c.runmask} → ` : ""}${v.cpu_runmask}` : null,
      v.aps_budget_pct != null ? `${v.aps_budget_pct}% CPU budget` : null,
    ].filter(Boolean).join(" · ");
    add("Tested fix", [v.strategy, changes, v.proposalId].filter(Boolean).join(" — "));
    if (v.source) add("Fix tested on", v.source);
  }
  add("Business risk", t.risk || t.recall_risk_usd);
  add("Measured on", t.measured_on || "QNX 8.0 (QNX-Gate dashboard)");
  root.append(facts);

  if (past.length) root.append(pastSection(past));

  const next = cat === "done"
    ? "Done: the fix was approved by a human and applied on QNX. The release is unlocked."
    : cat === "indeterminate"
      ? "Next: a human approves the fix, with “Approve the Fix” in Rovo (QNX-Gate Safety Engineer) or the green button on the QNX dashboard."
      : "Next: click “AI Tune & Verify” on the QNX dashboard (or move this ticket to In Progress). The AI fix is tested in the QNX sandbox before anyone can approve it.";
  const n = el("p", "next");
  n.append(el("strong", null, "→ "), document.createTextNode(next));
  root.append(n);
  firstPaint = false;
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

// Redraw only when something changed, so the 5 s refresh never flickers.
let lastData = null;
let lastKey = "";
function draw(force) {
  const key = JSON.stringify([lastData, past]);
  if (!force && key === lastKey) return;
  lastKey = key;
  render(lastData);
}
async function load() {
  try {
    lastData = await invoke("getPanelData");
    draw();
  } catch (e) {
    root.replaceChildren(el("p", "empty", "Could not load the QNX-Gate data right now. It will try again in a few seconds."));
    lastKey = "";
  }
}
async function loadPast() {
  try {
    past = (await invoke("getPastIncidents")) || [];
    if (lastData) draw();
  } catch (e) {
    // The history is extra; the panel works without it.
  }
}

view.theme.enable().catch(() => {});
// First paint waits (briefly) for the history too, so the grow-in animation is not cut short by a redraw.
Promise.race([loadPast(), new Promise((r) => setTimeout(r, 1500))]).then(load);
setInterval(() => { if (!document.hidden) load(); }, 5000); // follows the ticket as it moves on the board
setInterval(() => { if (!document.hidden) loadPast(); }, 60000); // history changes rarely
