// node --import ./test/mock-loader.mjs --test test/sample-and-history.test.mjs   (run from qnx-gate-forge)
// 1. A judge's sample ticket gets the recorded sandbox fix when it is moved to In Progress.
// 2. Past incidents: the same program first, with what a human approved back then.
import { test } from "node:test";
import assert from "node:assert/strict";
import { jira, kvs, IDS } from "./fake-forge.mjs";

const { resolver, onIssueTransition, approveQnxPolicy, getQnxTicketContext } = await import("../src/index.js");
const panel = (key) => resolver.getPanelData({ context: { extension: { issue: { key } } } });
const moved = (key, from, to) =>
  onIssueTransition({
    issue: { key, fields: { summary: `[QNX-Gate] ${key}` } },
    changelog: { items: [{ field: "status", from: IDS[from], to: IDS[to], fromString: from, toString: to }] },
  });
const SAMPLE = { sample: true, metrics: { deadline_us: 16000, max_latency_us: 44591 }, culprit: { name: "driver_cam_ai", priority: 24, runmask: "0x01" } };

test("sample ticket moved to In Progress gets the recorded sandbox fix, then can be approved", async () => {
  const KEY = "QNX-701";
  jira.reset({ [KEY]: "To Do" });
  await kvs.set(`telemetry:${KEY}`, SAMPLE);
  jira.issues[KEY] = "In Progress";
  await moved(KEY, "To Do", "In Progress");

  const d = await panel(KEY);
  assert.equal(d.statusCategory, "indeterminate");
  assert.equal(d.verified.after_latency_us, 3136);
  assert.equal(d.verified.new_priority, 10);
  assert.ok(d.verified.after_latency_us < SAMPLE.metrics.deadline_us);
  assert.equal(jira.comments.length, 1);
  assert.match(JSON.stringify(jira.comments[0].body), /3136/);

  const r = await approveQnxPolicy({ issueKey: KEY, context: { jira: { issueKey: KEY } } });
  assert.equal(r.approved, true);
  assert.equal(jira.issues[KEY], "Done");
  const decision = await kvs.get(`decision:${KEY}`);
  assert.equal(decision.via, "Rovo");
  assert.equal(decision.after_latency_us, 3136);
});

test("moving to In Progress again does not add a second fix or comment", async () => {
  const KEY = "QNX-702";
  jira.reset({ [KEY]: "In Progress" });
  await kvs.set(`telemetry:${KEY}`, SAMPLE);
  await moved(KEY, "To Do", "In Progress");
  await moved(KEY, "To Do", "In Progress");
  assert.equal(jira.comments.length, 1);
});

test("real (non-sample) tickets are not given a recorded fix", async () => {
  const KEY = "QNX-703";
  jira.reset({ [KEY]: "In Progress" });
  await kvs.set(`telemetry:${KEY}`, { ...SAMPLE, sample: false });
  await moved(KEY, "To Do", "In Progress");
  assert.equal(await kvs.get(`verified:${KEY}`), undefined);
  assert.equal(jira.comments.length, 0);
});

test("past incidents: same program first, with the approved decision", async () => {
  jira.reset({ "QNX-801": "Done", "QNX-802": "Done", "QNX-803": "To Do" });
  await kvs.set("telemetry:QNX-801", { metrics: { max_latency_us: 43000 }, culprit: { name: "driver_cam_ai" } });
  await kvs.set("decision:QNX-801", { via: "Rovo", after_latency_us: 3136, at: 1 });
  await kvs.set("telemetry:QNX-802", { metrics: { max_latency_us: 52000 }, culprit: { name: "media_player" } });
  await kvs.set("telemetry:QNX-803", { metrics: { max_latency_us: 44000 }, culprit: { name: "driver_cam_ai" } });

  const ctx = await getQnxTicketContext({ issueKey: "QNX-803" });
  const past = ctx.similarPastTickets;
  assert.deepEqual(past.map((p) => p.key), ["QNX-801", "QNX-802"]);
  assert.equal(past[0].sameProgram, true);
  assert.equal(past[0].decision.after_latency_us, 3136);
  assert.equal(past[1].sameProgram, false);
  assert.equal(ctx.testedFix, null);

  const fromPanel = await resolver.getPastIncidents({ context: { extension: { issue: { key: "QNX-803" } } } });
  assert.equal(fromPanel[0].key, "QNX-801");
});
