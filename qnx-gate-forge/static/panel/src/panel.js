// QNX-Gate Jira issue panel (Custom UI). Source file: the bundled copy Jira loads is build/panel.js.
// Rebuild after editing (from qnx-gate-forge/, needs @forge/bridge and esbuild installed):
//   npx esbuild static/panel/src/panel.js --bundle --minify --format=iife --outfile=static/panel/build/panel.js
// Jira's Custom UI CSP blocks inline scripts and style attributes: the markup below has neither, every value
// from Jira or QNX is HTML-escaped, and sizes are set through the CSSOM (element.style.x = ...), which is allowed.
import { invoke, view, router } from "@forge/bridge";

const root = document.getElementById("app");

// ---------- formatting ----------
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (v, decimals = 0) => Number(v).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const ms = (us) => fmt(Number(us) / 1000, 1).replace(/\.0$/, "");
const pct = (v, limit) => Math.round((Number(v) / Number(limit)) * 100);
const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// A number that counts up on first show: <span data-count="44.6" data-decimals="1">44.6</span>
const count = (value, decimals = 0) => `<span data-count="${Number(value)}" data-decimals="${decimals}">${fmt(value, decimals)}</span>`;

const ICON = {
  blocked: '<svg class="qg-ico qg-ico--blocked" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M7.5 12h9"/></svg>',
  clock: '<svg class="qg-ico qg-ico--clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path class="qg-ico__hour" d="M12 12l3 1.8"/><path class="qg-ico__hand" d="M12 12V6.8"/></svg>',
  check: '<svg class="qg-ico qg-ico--check" viewBox="0 0 24 24"><path class="qg-ico__tick" d="M6 12.6l4 4 8-9"/></svg>',
  tick: '<svg class="qg-step__check" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.6l4 4 8-9"/></svg>',
  history: '<svg class="qg-history__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7.5V12l3 2M4 12a8 8 0 1 0 2.6-5.9M4 4.5V8h3.5"/></svg>',
};
const LOGO = `<span class="qg-logo" aria-hidden="true"><svg viewBox="0 0 24 24">
  <path class="qg-logo__shield" d="M12 2.6l7.4 2.7v6.1c0 4.6-3 8.3-7.4 10-4.4-1.7-7.4-5.4-7.4-10V5.3z"/>
  <path class="qg-logo__pulse" d="M7.2 12.4h2.3l1.4-3.1 2.2 5.6 1.4-2.5h2.3"/></svg></span>`;
const LOZENGE = { new: "todo", indeterminate: "inprogress", done: "done" };

// ---------- illustrations (inline SVG: allowed by the CSP, unlike outside images) ----------
// A small repeatable pseudo-random series, so the "live" trace looks the same on every redraw.
function series(n, seed) {
  let s = seed;
  return Array.from({ length: n }, () => { s = (s * 9301 + 49297) % 233280; return s / 233280; });
}
// Header scene: the QNX chip with its two cores, circuit traces, and a timing trace against the deadline.
function hero(state, before, after, limit, coreHot) {
  const W = 560, H = 150, X0 = 222, X1 = 548, TOP = 22, BOT = 128;
  const max = Math.max(before, limit) * 1.08;
  const y = (v) => (BOT - (Math.min(v, max) / max) * (BOT - TOP)).toFixed(1);
  const deadlineY = y(limit);
  // One period of the trace is drawn twice side by side and slid left forever (a "live" signal).
  const period = X1 - X0;
  const wave = (level, spikes, seed) => {
    const r = series(48, seed);
    const pts = r.map((v, i) => {
      const x = (i / 47) * period;
      const spike = spikes && (i % 12 === 5 || i % 12 === 6) ? before * (0.86 + v * 0.14) : level * (0.55 + v * 0.45);
      return [x, y(spike)];
    });
    const one = pts.map(([x, yy]) => `${x.toFixed(1)},${yy}`);
    const two = pts.map(([x, yy]) => `${(x + period).toFixed(1)},${yy}`);
    return `M${one.join(" L")} L${two.join(" L")}`;
  };
  const bad = wave(limit * 0.55, true, 7);
  const good = wave(after || limit * 0.18, false, 11);
  const showBad = state === "todo" || state === "inprogress";
  const showGood = state !== "todo";
  const pins = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join("");
  return `<div class="qg-hero qg-reveal" aria-hidden="true"><svg class="qg-hero__svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="qgHeroBg" x1="0" y1="0" x2="1" y2="1"><stop class="qg-hero__s1" offset="0"/><stop class="qg-hero__s2" offset="1"/></linearGradient>
      <pattern id="qgDots" width="14" height="14" patternUnits="userSpaceOnUse"><circle class="qg-hero__dot" cx="2" cy="2" r="1"/></pattern>
      <radialGradient id="qgGlow"><stop class="qg-hero__g1" offset="0"/><stop class="qg-hero__g2" offset="1"/></radialGradient>
      <clipPath id="qgScope"><rect x="${X0}" y="8" width="${period}" height="${H - 16}" rx="8"/></clipPath>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#qgHeroBg)"/>
    <rect width="${W}" height="${H}" fill="url(#qgDots)"/>
    <circle class="qg-hero__halo" cx="104" cy="75" r="92" fill="url(#qgGlow)"/>
    <g class="qg-hero__traces">
      <path d="M170 52 H198 V40 H${X0}"/><path d="M170 75 H${X0}"/><path d="M170 98 H198 V110 H${X0}"/>
    </g>
    <g class="qg-hero__flow">
      <path d="M170 52 H198 V40 H${X0}"/><path d="M170 75 H${X0}"/><path d="M170 98 H198 V110 H${X0}"/>
    </g>
    <g class="qg-hero__chip">
      ${pins(6, (i) => `<path class="qg-hero__pin" d="M${52 + i * 20} 16 V26 M${52 + i * 20} 124 V134"/>`)}
      ${pins(5, (i) => `<path class="qg-hero__pin" d="M28 ${35 + i * 20} H38 M170 ${35 + i * 20} H180"/>`)}
      <rect class="qg-hero__body" x="38" y="26" width="132" height="98" rx="14"/>
      <text class="qg-hero__brand" x="104" y="46" text-anchor="middle">QNX 8.0</text>
      <rect class="qg-hero__core ${coreHot === 0 ? "is-hot" : "is-calm"}" x="52" y="56" width="48" height="52" rx="8"/>
      <rect class="qg-hero__core ${coreHot === 1 ? "is-hot" : "is-calm"}" x="108" y="56" width="48" height="52" rx="8"/>
      <text class="qg-hero__core-label" x="76" y="86" text-anchor="middle">CORE 0</text>
      <text class="qg-hero__core-label" x="132" y="86" text-anchor="middle">CORE 1</text>
    </g>
    <g clip-path="url(#qgScope)">
      <rect class="qg-hero__scope" x="${X0}" y="8" width="${period}" height="${H - 16}" rx="8"/>
      <path class="qg-hero__grid" d="${pins(8, (i) => `M${X0 + (i + 1) * (period / 9)} 8 V${H - 8}`)}"/>
      <rect class="qg-hero__over" x="${X0}" y="8" width="${period}" height="${Number(deadlineY) - 8}"/>
      ${showBad ? `<g class="qg-hero__wave-move ${state === "inprogress" ? "is-ghost" : ""}"><path class="qg-hero__wave qg-hero__wave--bad" d="${bad}" transform="translate(${X0} 0)"/></g>` : ""}
      ${showGood ? `<g class="qg-hero__wave-move qg-hero__wave-move--slow"><path class="qg-hero__wave qg-hero__wave--good" d="${good}" transform="translate(${X0} 0)"/></g>` : ""}
      <path class="qg-hero__deadline" d="M${X0} ${deadlineY} H${X1}"/>
    </g>
    <text class="qg-hero__tag" x="${X0 + 10}" y="24">● LIVE · ${state === "todo" ? "deadline missed" : state === "inprogress" ? "AI fix in the sandbox" : "fix applied"}</text>
    <text class="qg-hero__limit" x="${X1 - 8}" y="${Number(deadlineY) - 6}" text-anchor="end">deadline ${ms(limit)} ms</text>
  </svg></div>`;
}

// "What the fix does": the culprit program on the CPU cores, before and after the tested fix.
function coreOf(mask) {
  const n = parseInt(String(mask || ""), 16);
  return Number.isFinite(n) && n > 0 ? Math.log2(n & -n) : null;
}
function coresView(state, c, v) {
  const fromCore = coreOf(c.runmask) ?? 0;
  const toCore = v ? coreOf(v.cpu_runmask) : null;
  const fixed = v && toCore != null && state !== "todo";
  const name = esc(c.name || "contender");
  const title = fixed ? "What the fix does" : "Where the CPU time goes";
  const caption = fixed
    ? `${name} is moved from core ${fromCore} to core ${toCore}${v.aps_budget_pct != null ? ` and capped at ${esc(v.aps_budget_pct)}% CPU` : ""}${v.new_priority != null ? `, priority ${esc(c.priority ?? "?")} → ${esc(v.new_priority)}` : ""}. The safety task gets core ${fromCore} to itself.`
    : `${name} uses ${esc(c.cpu_pct ?? "?")}% of core ${fromCore} at priority ${esc(c.priority ?? "?")}, so the safety task waits and misses its deadline.`;
  const lane = (i) => `<div class="qg-core-lane"><span class="qg-core-lane__name">Core ${i}</span><span class="qg-core-lane__track">${i === fromCore ? '<span class="qg-core-safety">safety task</span>' : ""}</span></div>`;
  return `<div class="qg-cores qg-reveal" data-from="${fromCore}" data-to="${fixed ? toCore : fromCore}">
    <h3 class="qg-heading">${title}</h3>
    <div class="qg-cores__box"><div class="qg-cores__lanes">${lane(0)}${lane(1)}
      <span class="qg-culprit"><span class="qg-culprit__name">${name}</span><span class="qg-culprit__cpu"></span></span>
    </div><p class="qg-cores__caption">${caption}</p></div></div>`;
}

// ---------- markup ----------
function header(d, t) {
  const pills = [
    d.status ? `<span class="qg-lozenge qg-lozenge--${LOZENGE[d.statusCategory] || "todo"}">${esc(d.status.toUpperCase())}</span>` : "",
    t && t.sample ? '<span class="qg-pill">Sample incident</span>' : "",
  ].join("");
  return `<header class="qg-header">${LOGO}
    <div class="qg-header__text"><h1 class="qg-header__title">QNX-Gate</h1><p class="qg-header__sub">Real-time safety gate</p></div>
    <div class="qg-header__pills">${pills}</div></header>`;
}

function emptyState(d) {
  return `<section class="qg is-play" data-state="empty" aria-label="QNX-Gate status panel"><span class="qg__edge" aria-hidden="true"></span>
    ${header(d, null)}
    <div class="qg-empty">
      <div class="qg-empty__art" aria-hidden="true"><span class="qg-empty__halo"></span>
        <svg class="qg-empty__svg" viewBox="0 0 200 160">
          <ellipse class="qg-empty__orbit" cx="100" cy="80" rx="88" ry="30"/>
          <ellipse class="qg-empty__orbit qg-empty__orbit--b" cx="100" cy="80" rx="64" ry="62"/>
          <g class="qg-empty__shield">
            <path class="qg-empty__shield-back" d="M100 22l42 15v35c0 27-17 48-42 58-25-10-42-31-42-58V37z"/>
            <path class="qg-empty__shield-half" d="M100 22l42 15v35c0 27-17 48-42 58z"/>
            <path class="qg-empty__shield-line" d="M100 22l42 15v35c0 27-17 48-42 58-25-10-42-31-42-58V37z"/>
            <path class="qg-empty__flat" d="M76 78h14M110 78h14"/><path class="qg-empty__flat qg-empty__flat--dash" d="M94 78h12"/>
            <circle class="qg-empty__plug" cx="100" cy="100" r="3"/></g>
          <circle class="qg-empty__spark qg-empty__spark--a" cx="30" cy="48" r="3"/>
          <circle class="qg-empty__spark qg-empty__spark--b" cx="170" cy="60" r="2.5"/>
          <circle class="qg-empty__spark qg-empty__spark--c" cx="158" cy="124" r="3.5"/>
          <path class="qg-empty__spark qg-empty__plus qg-empty__spark--d" d="M38 112v10M33 117h10"/>
        </svg></div>
      <h2 class="qg-empty__title">No QNX data linked to this ticket</h2>
      <p class="qg-empty__desc">QNX-Gate tickets are created by the QNX dashboard when a safety deadline is missed. To try it, ask the QNX-Gate Safety Engineer in Rovo to create a sample incident.</p>
    </div></section>`;
}

function panel(d, past) {
  const t = d.telemetry;
  const m = t.metrics || {};
  const c = t.culprit || {};
  const v = d.verified || null;
  const proc = m.safety_proc || "the safety task";
  const limit = Number(m.deadline_us ?? t.deadline_us ?? 16000);
  const before = Number(m.max_latency_us ?? t.max_latency_us ?? 0);
  const after = v && v.after_latency_us ? Number(v.after_latency_us) : null;
  const state = LOZENGE[d.statusCategory] || "todo";

  const banner = {
    todo: [ICON.blocked, "OTA release blocked", before > limit ? `${proc} missed its ${ms(limit)} ms deadline by ${ms(before - limit)} ms` : `${proc} has a ${ms(limit)} ms hard deadline`],
    inprogress: [ICON.clock, "Fix tested · waiting for a human", after ? `The AI fix brings ${proc} down to ${ms(after)} ms in the QNX sandbox. A human must approve it.` : "The AI fix passed the QNX sandbox test. A human must approve it."],
    done: [ICON.check, "Safe to deploy", after && after <= limit ? `${proc} now runs in ${ms(after)} ms, well inside its ${ms(limit)} ms deadline` : "A human approved the tested fix. The OTA release is unlocked."],
  }[state];

  // The last blocked drag, unless the fix was tested after it (then it is old news).
  const b = d.lastBlocked;
  const showBlocked = b && !(v && v.at > b.at);
  const alert = showBlocked ? `
    <div class="qg-alert" role="alert">
      <svg class="qg-alert__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l9.2 16H2.8z"/><path d="M12 10v4.5M12 17.2v.1"/></svg>
      <div><p class="qg-alert__head"><strong>Move blocked</strong><span class="qg-alert__time"> · ${esc(when(b.at))}</span></p>
      <p class="qg-alert__body">Someone moved this ticket from ${esc(b.from)} to ${esc(b.to)}. ${b.reverted ? `The safety gate moved it back to ${esc(b.from)}` : "The safety gate could not move it back"} because ${esc(b.reason)}</p></div>
    </div>` : "";

  const afterTile = after != null
    ? `<p class="qg-tile__value">${count(after / 1000, 1)}<span class="qg-tile__unit">ms</span></p>
       <p class="qg-tile__sub ${after <= limit ? "qg-tile__sub--success" : "qg-tile__sub--danger"}">${count(pct(after, limit))}% of the limit</p>`
    : '<p class="qg-tile__value qg-tile__value--muted">—</p><p class="qg-tile__sub">not tested yet</p>';
  const featureTile = after != null && after > 0
    ? `<p class="qg-tile__label"><span class="qg-dot qg-dot--success"></span>Speed-up</p><p class="qg-tile__value qg-speed">${count(Math.round(before / after))}×</p>`
    : `<p class="qg-tile__label"><span class="qg-dot"></span>Hard deadline</p><p class="qg-tile__value">${count(limit / 1000, limit % 1000 ? 1 : 0)}<span class="qg-tile__unit">ms</span></p>`;

  const fixRow = v && (v.strategy || v.proposalId) ? (() => {
    const changes = [
      v.new_priority != null ? `priority ${c.priority ?? "?"} → ${v.new_priority}` : null,
      v.cpu_runmask ? `cores ${c.runmask ? `${c.runmask} → ` : ""}${v.cpu_runmask}` : null,
      v.aps_budget_pct != null ? `${v.aps_budget_pct}% CPU budget` : null,
    ].filter(Boolean).join(" · ");
    return `<div class="qg-details__row"><dt>Tested fix</dt><dd><strong>${esc(v.strategy || v.proposalId)}</strong>${changes ? `<span class="qg-details__sub">— ${esc(changes)}</span>` : ""}${v.source ? `<span class="qg-fix-source">Tested on ${esc(v.source)}${v.strategy && v.proposalId ? ` · ${esc(v.proposalId)}` : ""}</span>` : ""}</dd></div>`;
  })() : "";
  const row = (k, val) => (val ? `<div class="qg-details__row"><dt>${esc(k)}</dt><dd>${val}</dd></div>` : "");
  const details = [
    row("Program taking the CPU", c.name ? `<code class="qg-code">${esc(c.name)}</code>${c.pid ? ` (PID ${esc(c.pid)})` : ""}` : ""),
    row("CPU use / priority", c.cpu_pct != null || c.priority != null ? esc(`${c.cpu_pct ?? "?"}% CPU · priority ${c.priority ?? "?"}${c.runmask ? ` · cores ${c.runmask}` : ""}`) : ""),
    fixRow,
    row("Business risk", t.risk || t.recall_risk_usd ? `<span class="qg-risk">${esc(t.risk || t.recall_risk_usd)}</span>` : ""),
    row("Measured on", esc(t.measured_on || "QNX 8.0 (QNX-Gate dashboard)")),
  ].join("");

  const history = past.length ? `
    <div class="qg-reveal"><h3 class="qg-heading">Seen before</h3><ul class="qg-history">
      ${past.map((r) => {
        const bits = [`<a class="qg-link" href="#" data-key="${esc(r.key)}">${esc(r.key)}</a>`];
        if (r.sameProgram && r.program) bits.push(`<span class="qg-same">same program (${esc(r.program)})</span>`);
        if (r.latency_us) bits.push(`<span class="qg-num">${esc(fmt(r.latency_us))} µs</span>`);
        bits.push(`<span class="qg-lozenge qg-lozenge--${LOZENGE[r.statusCategory] || "todo"}">${esc(r.status || "?")}</span>`);
        if (r.decision) {
          const dec = r.decision;
          bits.push(`fix approved via ${esc(dec.via)} ${esc(when(dec.at))}${dec.after_latency_us ? ` → <span class="qg-num qg-num--success">${esc(fmt(dec.after_latency_us))} µs</span>` : ""}`);
        }
        return `<li class="qg-history__item">${ICON.history}<p class="qg-history__text">${bits.join(" · ")}</p></li>`;
      }).join("")}
    </ul></div>` : "";

  const next = {
    todo: "Next: move this ticket to In Progress (or click “AI Tune & Verify” on the QNX dashboard). The AI fix is tested in the QNX sandbox before anyone can approve it.",
    inprogress: "Next: a human approves the fix, with “Approve the Fix” in Rovo (QNX-Gate Safety Engineer) or the green button on the QNX dashboard.",
    done: "Nothing left to do: a human approved the tested fix and the OTA release can go out.",
  }[state];

  const steps = ["Problem found", "AI fix tested", "Human approved"].map((label, i) => `
    <li class="qg-step" data-status="todo">
      ${i ? '<span class="qg-step__line" aria-hidden="true"><span class="qg-step__fill"></span></span>' : ""}
      <span class="qg-step__node"><span class="qg-step__num">${i + 1}</span>${ICON.tick}</span>
      <span class="qg-step__label">${label}</span></li>`).join("");

  return `<section class="qg" data-state="${state}" aria-label="QNX-Gate status panel"><span class="qg__edge" aria-hidden="true"></span>
    ${header(d, t)}
    <div class="qg-data">
      ${hero(state, before, after, limit, state === "todo" ? coreOf(c.runmask) ?? 0 : null)}
      <div class="qg-banner qg-reveal" role="status">
        <span class="qg-banner__bubble" aria-hidden="true"><span class="qg-banner__glow"></span><span class="qg-banner__burst"></span><span class="qg-banner__burst qg-banner__burst--late"></span>${banner[0]}</span>
        <div class="qg-banner__text"><h2 class="qg-banner__title">${banner[1]}</h2><p class="qg-banner__desc">${esc(banner[2])}</p></div>
      </div>
      <div class="qg-collapse${showBlocked ? " is-open" : ""}"><div class="qg-collapse__inner">${alert}</div></div>
      <div class="qg-tiles qg-reveal">
        <div class="qg-tile"><p class="qg-tile__label"><span class="qg-dot qg-dot--danger"></span>Measured on QNX</p>
          <p class="qg-tile__value">${count(before / 1000, 1)}<span class="qg-tile__unit">ms</span></p>
          <p class="qg-tile__sub ${before > limit ? "qg-tile__sub--danger" : "qg-tile__sub--success"}">${count(pct(before, limit))}% of the limit</p></div>
        <div class="qg-tile"><p class="qg-tile__label"><span class="qg-dot qg-dot--fix"></span>${state === "done" ? "After approved fix" : "After AI fix"}</p>${afterTile}</div>
        <div class="qg-tile qg-tile--feature"><span class="qg-tile__glow" aria-hidden="true"></span>${featureTile}</div>
      </div>
      <div class="qg-card qg-reveal"><div class="qg-chart">
        <div class="qg-chart__limit"><span class="qg-chart__limit-label">limit ${ms(limit)} ms</span><span class="qg-chart__limit-clip"><span class="qg-chart__limit-line"></span></span></div>
        <div class="qg-bar qg-bar--before"><span class="qg-bar__name">Before</span>
          <span class="qg-bar__track"><span class="qg-bar__fill" data-bar="before"><span class="qg-bar__sheen"></span></span></span>
          <span class="qg-bar__value">${count(before)} µs</span></div>
        <div class="qg-bar qg-bar--after"><span class="qg-bar__name">After</span>
          <span class="qg-bar__track"><span class="qg-bar__fill" data-bar="after"></span></span>
          <span class="qg-bar__value">${after != null ? `${count(after)} µs` : '<span class="qg-bar__pending">not tested yet</span>'}</span></div>
      </div></div>
      ${c.name ? coresView(state, c, v) : ""}
      <ol class="qg-steps qg-reveal">${steps}</ol>
      <div class="qg-reveal"><h3 class="qg-heading">Details</h3><dl class="qg-details">${details}</dl></div>
      ${history}
      <div class="qg-next qg-reveal"><span class="qg-next__icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5"/></svg></span>
        <p class="qg-next__text">${esc(next)}</p></div>
    </div></section>`;
}

// ---------- motion ----------
function countUp(node) {
  const target = parseFloat(node.getAttribute("data-count"));
  const decimals = parseInt(node.getAttribute("data-decimals") || "0", 10);
  const finalText = node.textContent;
  if (reducedMotion.matches || !Number.isFinite(target)) return;
  const duration = 1100 + Math.min(500, target / 60);
  let start = null;
  node.textContent = fmt(0, decimals);
  const frame = (now) => {
    if (start === null) start = now;
    const p = Math.min(1, (now - start) / duration);
    node.textContent = p < 1 ? fmt(target * (1 - Math.pow(1 - p, 4)), decimals) : finalText;
    if (p < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// Bars, limit line and steps follow the data. With `animate`, they start empty and grow in after the reveal.
function applyData(section, d, animate) {
  if (!d.telemetry) return;
  const m = d.telemetry.metrics || {};
  const limit = Number(m.deadline_us ?? d.telemetry.deadline_us ?? 16000);
  const before = Number(m.max_latency_us ?? d.telemetry.max_latency_us ?? 0);
  const after = d.verified && d.verified.after_latency_us ? Number(d.verified.after_latency_us) : 0;
  const axis = Math.max(before, after, limit) * 1.08;
  const limitPct = `${(limit / axis) * 100}%`;
  section.querySelector(".qg-chart__limit-label").style.left = limitPct;
  section.querySelector(".qg-chart__limit-clip").style.left = limitPct;

  const finished = { new: 1, indeterminate: 2, done: 3 }[d.statusCategory] ?? 1;
  const steps = Array.from(section.querySelectorAll(".qg-step"));
  const setBar = (node, v) => { node.style.transform = v > 0 ? `translateX(${(Math.min(100, (v / axis) * 100) - 100.5).toFixed(2)}%)` : "translateX(-101%)"; };
  // Culprit block on the cores: starts where it was measured, then (fix tested) slides to its new core and shrinks.
  const cores = section.querySelector(".qg-cores");
  const culprit = cores && cores.querySelector(".qg-culprit");
  const c = d.telemetry.culprit || {};
  const v = d.verified || {};
  const placeCulprit = (core, share, text) => {
    culprit.style.setProperty("--qg-core", core);
    culprit.style.setProperty("--qg-share", Math.max(55, Math.min(100, share)) / 100);
    culprit.querySelector(".qg-culprit__cpu").textContent = text;
  };
  if (culprit) {
    const from = Number(cores.dataset.from), to = Number(cores.dataset.to);
    const startText = `${c.cpu_pct ?? "?"}% CPU · prio ${c.priority ?? "?"}`;
    placeCulprit(from, Number(c.cpu_pct) || 90, startText);
    if (to !== from) {
      const move = () => placeCulprit(to, Number(v.aps_budget_pct) || 20, `≤${v.aps_budget_pct ?? "?"}% · prio ${v.new_priority ?? "?"}`);
      if (animate && !reducedMotion.matches) setTimeout(move, 1400); else move();
    }
  }
  const go = () => {
    setBar(section.querySelector('[data-bar="before"]'), before);
    setBar(section.querySelector('[data-bar="after"]'), after);
    steps.forEach((s, i) => s.setAttribute("data-status", i < finished ? "done" : i === finished ? "current" : "todo"));
  };
  if (!animate || reducedMotion.matches) {
    // No motion on a quiet refresh: place everything at once, without transitions.
    section.querySelectorAll(".qg-bar__fill, .qg-step__fill, .qg-step__node, .qg-step__check, .qg-step__num, .qg-culprit").forEach((n) => { n.style.transition = "none"; });
    go();
    return;
  }
  section.querySelectorAll("[data-count]").forEach((n) => { n.dataset.final = n.textContent; n.textContent = fmt(0, parseInt(n.getAttribute("data-decimals") || "0", 10)); });
  setTimeout(() => {
    go();
    section.querySelectorAll("[data-count]").forEach((n) => { n.textContent = n.dataset.final; countUp(n); });
  }, 420);
}

// ---------- drawing ----------
let lastData = null;
let past = [];
let lastKey = "";
let lastState = "";

function draw() {
  const key = JSON.stringify([lastData, past]);
  if (key === lastKey) return; // nothing changed: the 5 s refresh never flickers
  lastKey = key;
  const d = lastData;
  if (!d || !d.found || !d.telemetry) {
    if (lastState !== "empty") { root.innerHTML = emptyState(d || {}); lastState = "empty"; }
    return;
  }
  const state = d.statusCategory || "new";
  const animate = state !== lastState; // first show, or the ticket moved to another column
  lastState = state;
  root.innerHTML = panel(d, past);
  const section = root.firstElementChild;
  if (animate) section.classList.add("is-play");
  applyData(section, d, animate);
  section.querySelectorAll(".qg-link[data-key]").forEach((a) =>
    a.addEventListener("click", (e) => { e.preventDefault(); router.navigate(`/browse/${a.dataset.key}`).catch(() => {}); }));
}

async function load() {
  try {
    lastData = await invoke("getPanelData");
    draw();
  } catch (e) {
    root.innerHTML = '<p class="qg-error">Could not load the QNX-Gate data right now. It will try again in a few seconds.</p>';
    lastKey = "";
    lastState = "";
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
// First paint waits (briefly) for the history too, so the entrance animation is not cut short by a redraw.
Promise.race([loadPast(), new Promise((r) => setTimeout(r, 1500))]).then(load);
setInterval(() => { if (!document.hidden) load(); }, 5000); // follows the ticket as it moves on the board
setInterval(() => { if (!document.hidden) loadPast(); }, 60000); // history changes rarely
