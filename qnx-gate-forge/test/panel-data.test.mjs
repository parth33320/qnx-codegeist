// node --import ./test/mock-loader.mjs test/panel-data.test.mjs   (run from qnx-gate-forge)
// The issue panel's getPanelData resolver: saved QNX numbers + live status + tested fix + last blocked drag.
import { test } from "node:test";
import assert from "node:assert/strict";
import { jira, kvs, IDS } from "./fake-forge.mjs";

const { resolver, onQnxWebhook, onIssueTransition } = await import("../src/index.js");
const panel = (key) => resolver.getPanelData({ context: { extension: { issue: { key } } } });
const KEY = "QNX-960";

test("ticket with no QNX-Gate data says so", async () => {
  jira.reset({ "KAN-1": "To Do" });
  const d = await panel("KAN-1");
  assert.equal(d.found, true);
  assert.equal(d.telemetry, null);
});

test("shows status, blocked drag, then the tested fix", async () => {
  jira.reset({ [KEY]: "To Do" });
  await kvs.set(`telemetry:${KEY}`, { metrics: { deadline_us: 16000, max_latency_us: 43599 }, culprit: { name: "driver_cam_ai" } });
  let d = await panel(KEY);
  assert.equal(d.statusCategory, "new");
  assert.equal(d.telemetry.metrics.max_latency_us, 43599);
  assert.equal(d.verified, null);

  jira.issues[KEY] = "Done"; // blocked drag To Do -> Done
  await onIssueTransition({
    issue: { key: KEY, fields: { summary: "[QNX-Gate] test" } },
    changelog: { items: [{ field: "status", from: IDS["To Do"], to: IDS.Done, fromString: "To Do", toString: "Done" }] },
  });
  d = await panel(KEY);
  assert.equal(d.status, "To Do");
  assert.equal(d.lastBlocked.issueKey, KEY);
  assert.equal(d.lastBlocked.to, "Done");

  await onQnxWebhook({ body: JSON.stringify({ event: "QNX_POLICY_VERIFIED", issueKey: KEY, proposalId: "QNX-7F3A21", after_latency_us: 3412 }) });
  d = await panel(KEY);
  assert.equal(d.statusCategory, "indeterminate");
  assert.equal(d.verified.after_latency_us, 3412);
  assert.equal(d.verified.proposalId, "QNX-7F3A21");
  assert.ok(d.verified.at >= d.lastBlocked.at); // the panel hides the old warning after this
});

test("blocked drags of other tickets are not shown", async () => {
  jira.reset({ "QNX-961": "To Do" });
  const d = await panel("QNX-961");
  assert.equal(d.lastBlocked, null);
});
