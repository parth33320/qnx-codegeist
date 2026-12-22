// QNX-Gate Jira issue panel (Custom UI). Source file: the bundled copy Jira loads is build/panel.js.
// Rebuild after editing (from qnx-gate-forge/, needs @forge/bridge and esbuild installed):
//   npx esbuild static/panel/src/panel.js --bundle --minify --format=iife --outfile=static/panel/build/panel.js
// The panel markup (all states, illustrations, motion) lives in build/index.html and build/panel.css. The state
// shown is .qg[data-state]; this script fills in the live numbers and texts (elements marked data-f="...").
// Jira's Custom UI CSP blocks inline scripts and style attributes: text is set with textContent, generated
// markup is HTML-escaped, and sizes are set through the CSSOM (element.style.x = ...), which is allowed.
import { invoke, view, router } from "@forge/bridge";

const panel = document.querySelector(".qg");
const $ = (f) => panel.querySelector(`[data-f="${f}"]`);
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// ---------- formatting ----------
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (v, decimals = 0) => Number(v).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const ms = (us) => fmt(Number(us) / 1000, 1).replace(/\.0$/, "");
const pct = (v, limit) => Math.round((Number(v) / Number(limit)) * 100);
const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const STATE = { new: "todo", indeterminate: "inprogress", done: "done" };
const GRAPH_ICON = '<svg class="qg-history__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>';
const HISTORY_ICON = '<svg class="qg-history__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7.5V12l3 2M4 12a8 8 0 1 0 2.6-5.9M4 4.5V8h3.5"/></svg>';

function setText(f, text) { const n = $(f); if (n) n.textContent = text; }
// A number that counts up when its state is shown: the final text is kept in data-final.
function setCount(f, value, decimals = 0) {
  const n = $(f);
  if (!n) return;
  n.setAttribute("data-count", String(value));
  n.setAttribute("data-decimals", String(decimals));
  n.setAttribute("data-final", fmt(value, decimals));
  n.textContent = fmt(value, decimals);
}

// ---------- count-up numbers ----------
function countUp(el) {
  const target = parseFloat(el.getAttribute("data-count"));
  const decimals = parseInt(el.getAttribute("data-decimals") || "0", 10);
  const finalText = el.getAttribute("data-final") || el.textContent;
  cancelAnimationFrame(el._qgFrame || 0);
  if (reducedMotion.matches || !Number.isFinite(target)) { el.textContent = finalText; return; }
  const duration = 1100 + Math.min(500, target / 60);
  let start = null;
  el.textContent = fmt(0, decimals);
  const frame = (now) => {
    if (start === null) start = now;
    const t = Math.min(1, (now - start) / duration);
    if (t < 1) { el.textContent = fmt(target * (1 - Math.pow(1 - t, 4)), decimals); el._qgFrame = requestAnimationFrame(frame); }
    else el.textContent = finalText;
  };
  el._qgFrame = requestAnimationFrame(frame);
}
const isFor = (item, state) => !!state && ` ${item.getAttribute("data-for")} `.includes(` ${state} `);
function runCounters(state, previous) {
  const fresh = !previous || previous === "empty" || previous === "loading";
  panel.querySelectorAll("[data-count]").forEach((el) => {
    const item = el.closest(".qg-swap__item");
    if (item) { if (isFor(item, state) && (fresh || !isFor(item, previous))) countUp(el); }
    else if (fresh) countUp(el);
  });
}

// ---------- fill the live values ----------
let model = null; // numbers the bars and steps need
function fill(d, past, graph) {
  const t = d.telemetry;
  const m = t.metrics || {};
  const c = t.culprit || {};
  const v = d.verified || null;
  const proc = m.safety_proc || "the safety task";
  const limit = Number(m.deadline_us ?? t.deadline_us ?? 16000);
  const before = Number(m.max_latency_us ?? t.max_latency_us ?? 0);
  const after = v && v.after_latency_us ? Number(v.after_latency_us) : 0;

  $("sample").hidden = !t.sample;
  ["todo", "inprogress", "done"].forEach((s) => setText(`status-${s}`, (d.status || s).toUpperCase()));

  setText("banner-todo", before > limit ? `${proc} missed its ${ms(limit)} ms deadline by ${ms(before - limit)} ms` : `${proc} has a ${ms(limit)} ms hard deadline`);
  setText("banner-inprogress", after ? `The AI fix brings ${proc} down to ${ms(after)} ms in the QNX sandbox. A human must approve it.` : "The AI fix passed the QNX sandbox test. A human must approve it.");
  setText("banner-done", after && after <= limit ? `${proc} now runs in ${ms(after)} ms, well inside its ${ms(limit)} ms deadline` : "A human approved the tested fix. The OTA release is unlocked.");

  // The last blocked drag, unless the fix was tested after it (then it is old news).
  const b = d.lastBlocked;
  const showBlocked = Boolean(b && !(v && v.at > b.at));
  panel.classList.toggle("has-alert", showBlocked);
  if (showBlocked) {
    setText("alert-time", ` · ${when(b.at)}`);
    setText("alert-body", `Someone moved this ticket from ${b.from} to ${b.to}. ${b.reverted ? `The safety gate moved it back to ${b.from}` : "The safety gate could not move it back"} because ${b.reason}`);
  }

  setCount("before-ms", Number(ms(before)), 1);
  setCount("before-pct", pct(before, limit));
  setCount("after-ms", Number(ms(after || 0)), 1);
  setCount("after-pct", after ? pct(after, limit) : 0);
  setCount("limit-ms", Number(ms(limit)), limit % 1000 ? 1 : 0);
  setCount("speedup", after ? Math.round(before / after) : 0);
  setCount("before-us", before);
  setCount("after-us", after);
  setText("limit-label", `limit ${ms(limit)} ms`);

  const cpu = $("cpu");
  cpu.hidden = !c.name;
  setText("cpu-busy", `${c.name || "contender"} · ${c.cpu_pct ?? "?"}% CPU · prio ${c.priority ?? "?"}`);
  setText("cpu-capped", v && (v.aps_budget_pct != null || v.new_priority != null)
    ? `${c.name || "contender"} · ≤${v.aps_budget_pct ?? "?"}% · prio ${v.new_priority ?? "?"}`
    : `${c.name || "contender"} · moved off core 0`);

  const row = (k, val) => (val ? `<div class="qg-details__row"><dt>${esc(k)}</dt><dd>${val}</dd></div>` : "");
  let fixRow = "";
  if (v && (v.strategy || v.proposalId)) {
    const changes = [
      v.new_priority != null ? `priority ${c.priority ?? "?"} → ${v.new_priority}` : null,
      v.cpu_runmask ? `cores ${c.runmask ? `${c.runmask} → ` : ""}${v.cpu_runmask}` : null,
      v.aps_budget_pct != null ? `${v.aps_budget_pct}% CPU budget` : null,
    ].filter(Boolean).join(" · ");
    fixRow = row("Tested fix", `<strong>${esc(v.strategy || v.proposalId)}</strong>${changes ? ` <span class="qg-details__sub">— ${esc(changes)}</span>` : ""}${v.source ? `<span class="qg-fix-source">Tested on ${esc(v.source)}${v.strategy && v.proposalId ? ` · ${esc(v.proposalId)}` : ""}</span>` : ""}`);
  }
  $("details").innerHTML = [
    row("Program taking the CPU", c.name ? `<code class="qg-code">${esc(c.name)}</code>${c.pid ? ` (PID ${esc(c.pid)})` : ""}` : ""),
    row("CPU use / priority", c.cpu_pct != null || c.priority != null ? esc(`${c.cpu_pct ?? "?"}% CPU · priority ${c.priority ?? "?"}${c.runmask ? ` · cores ${c.runmask}` : ""}`) : ""),
    fixRow,
    row("Business risk", t.risk || t.recall_risk_usd ? `<span class="qg-risk">${esc(t.risk || t.recall_risk_usd)}</span>` : ""),
    row("Measured on", esc(t.measured_on || "QNX 8.0 (QNX-Gate dashboard)")),
  ].join("");

  $("history-box").hidden = !past.length;
  $("history").innerHTML = past.map((r) => {
    const bits = [`<a class="qg-link" href="#" data-key="${esc(r.key)}">${esc(r.key)}</a>`];
    if (r.sameProgram && r.program) bits.push(`<span class="qg-same">same program (${esc(r.program)})</span>`);
    if (r.latency_us) bits.push(`<span class="qg-num">${esc(fmt(r.latency_us))} µs</span>`);
    bits.push(`<span class="qg-lozenge qg-lozenge--${STATE[r.statusCategory] || "todo"}">${esc(r.status || "?")}</span>`);
    if (r.decision) {
      const dec = r.decision;
      bits.push(`fix approved via ${esc(dec.via)} ${esc(when(dec.at))}${dec.after_latency_us ? ` → <span class="qg-num qg-num--success">${esc(fmt(dec.after_latency_us))} µs</span>` : ""}`);
    }
    return `<li class="qg-history__item">${HISTORY_ICON}<p class="qg-history__text">${bits.join(" · ")}</p></li>`;
  }).join("");
  // Teamwork Graph: Jira work connected to this ticket (linked, blocking, parent, child).
  const linked = graph.items || [];
  $("graph-box").hidden = !linked.length;
  $("graph").innerHTML = linked.map((r) => {
    const bits = [r.key ? `<a class="qg-link" href="#" data-key="${esc(r.key)}">${esc(r.key)}</a>` : esc(r.title || "work item")];
    bits.push(`<span class="qg-same">${esc(r.relation)}</span>`);
    if (r.key && r.title) bits.push(esc(r.title.length > 70 ? `${r.title.slice(0, 67)}…` : r.title));
    if (r.status) bits.push(`<span class="qg-lozenge qg-lozenge--${STATE[r.statusCategory] || "todo"}">${esc(r.status)}</span>`);
    return `<li class="qg-history__item">${GRAPH_ICON}<p class="qg-history__text">${bits.join(" · ")}</p></li>`;
  }).join("");
  [...$("history").querySelectorAll(".qg-link[data-key]"), ...$("graph").querySelectorAll(".qg-link[data-key]")].forEach((a) =>
    a.addEventListener("click", (e) => { e.preventDefault(); router.navigate(`/browse/${a.dataset.key}`).catch(() => {}); }));

  setText("next-todo", "Next: move this ticket to In Progress (or click “AI Tune & Verify” on the QNX dashboard). The AI fix is tested in the QNX sandbox before anyone can approve it.");
  setText("next-inprogress", "Next: a human approves the fix, with “Approve the Fix” in Rovo (QNX-Gate Safety Engineer) or the green button on the QNX dashboard.");
  setText("next-done", "Nothing left to do: a human approved the tested fix and the OTA release can go out.");

  // Bars and the limit line on one scale, so the line sits where the deadline really is.
  const axis = Math.max(before, after, limit) * 1.08;
  const limitPct = `${(limit / axis) * 100}%`;
  panel.querySelector(".qg-chart__limit-label").style.left = limitPct;
  panel.querySelector(".qg-chart__limit-clip").style.left = limitPct;
  model = { before, after, axis, finished: { new: 1, indeterminate: 2, done: 3 }[d.statusCategory] ?? 1 };
}

function setBar(el, micros, axis) {
  el.style.transform = micros > 0 ? `translateX(${(Math.min(100, (micros / axis) * 100) - 100.5).toFixed(2)}%)` : "translateX(-101%)";
}
function applyModel() {
  if (!model) return;
  setBar(panel.querySelector('[data-bar="before"]'), model.before, model.axis);
  setBar(panel.querySelector('[data-bar="after"]'), model.after, model.axis);
  panel.querySelectorAll(".qg-step").forEach((s, i) =>
    s.setAttribute("data-status", i < model.finished ? "done" : i === model.finished ? "current" : "todo"));
}

// ---------- state switching (entrance animations replay only when the state changes) ----------
let current = "loading";
let pending = 0;
function show(state) {
  if (state === current) { applyModel(); return; }
  const previous = current;
  current = state;
  panel.classList.remove("is-play");
  panel.setAttribute("data-state", state);
  void panel.offsetWidth; // restart the one-shot animations
  panel.classList.add("is-play");
  fitTags();
  clearTimeout(pending);
  if (state === "empty") return;
  const fromBlank = previous === "loading" || previous === "empty";
  if (fromBlank && !reducedMotion.matches) {
    // let the sections fade in first, then grow the bars and count the numbers
    panel.querySelectorAll("[data-count]").forEach((el) => { el.textContent = fmt(0, parseInt(el.getAttribute("data-decimals") || "0", 10)); });
    pending = setTimeout(() => { applyModel(); runCounters(state, previous); }, 420);
  } else {
    applyModel();
    runCounters(state, previous);
  }
}

// Hero status labels: fit the dark plate behind each label to its text.
function fitTags() {
  panel.querySelectorAll(".qg-hero__tag").forEach((tag) => {
    const text = tag.querySelector(".qg-hero__tag-text");
    const plate = tag.querySelector(".qg-hero__tag-bg");
    if (!text || !plate || !text.getComputedTextLength) return;
    const length = text.getComputedTextLength();
    if (length > 0) plate.setAttribute("width", (length + 22).toFixed(1));
  });
}

// Rest the ambient motion when nobody can see it.
let onScreen = true;
const updatePaused = () => panel.classList.toggle("is-paused", document.hidden || !onScreen);
document.addEventListener("visibilitychange", updatePaused);
if ("IntersectionObserver" in window) {
  new IntersectionObserver((entries) => { onScreen = entries[entries.length - 1].isIntersecting; updatePaused(); }).observe(panel);
}

// ---------- data ----------
let lastData = null;
let past = [];
let graph = { items: [] };
let lastKey = "";
function draw() {
  const key = JSON.stringify([lastData, past, graph]);
  if (key === lastKey) return; // nothing changed: the 5 s refresh never flickers or replays animations
  lastKey = key;
  const d = lastData;
  if (!d || !d.found || !d.telemetry) {
    setText("empty-desc", "QNX-Gate tickets are created by the QNX dashboard when a safety deadline is missed. To try it, ask the QNX-Gate Safety Engineer in Rovo to create a sample incident.");
    show("empty");
    return;
  }
  fill(d, past, graph);
  show(STATE[d.statusCategory] || "todo");
}
async function load() {
  try {
    lastData = await invoke("getPanelData");
    draw();
  } catch (e) {
    if (current === "loading") {
      setText("empty-desc", "Could not load the QNX-Gate data right now. It will try again in a few seconds.");
      show("empty");
      lastKey = "";
    }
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
async function loadGraph() {
  try {
    graph = (await invoke("getConnectedWork")) || { items: [] };
    if (lastData) draw();
  } catch (e) {
    // Connected work is extra; the panel works without it.
  }
}

view.theme.enable().catch(() => {});
// First paint waits (briefly) for the history too, so the entrance animation is not cut short by a redraw.
Promise.race([Promise.all([loadPast(), loadGraph()]), new Promise((r) => setTimeout(r, 1500))]).then(load);
setInterval(() => { if (!document.hidden) load(); }, 5000); // follows the ticket as it moves on the board
setInterval(() => { if (!document.hidden) { loadPast(); loadGraph(); } }, 60000); // history and links change rarely
requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.remove("qg-preload")));
