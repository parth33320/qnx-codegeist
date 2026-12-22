// node --import ./test/mock-loader.mjs --test test/teamwork-graph.test.mjs   (run from qnx-gate-forge)
// 1. A new incident caused by the same program as an earlier one is linked to it in Jira.
// 2. The panel and Rovo read the connected work from the Teamwork Graph, as the signed-in user.
import { test } from "node:test";
import assert from "node:assert/strict";
import { jira, kvs } from "./fake-forge.mjs";

const { resolver, createSampleIncident, getQnxTicketContext } = await import("../src/index.js");
const CLOUD = "11111111-2222-3333-4444-555555555555";
const node = (id, title, status) => ({ node: { __typename: "JiraWorkItem", id: `ari:cloud:jira:${CLOUD}:issue/${id}`, title, status: { name: status } } });

test("a new incident from the same program is linked to the earlier one", async () => {
  jira.reset({ "QNX-40": "Done", "QNX-41": "To Do" });
  await kvs.set("telemetry:QNX-40", { culprit: { name: "driver_cam_ai" } });
  await kvs.set("telemetry:QNX-41", { culprit: { name: "other_task" } });

  const r = await createSampleIncident();
  assert.equal(r.issueKey, "QNX-42");
  assert.equal(jira.links.length, 1);
  assert.equal(jira.links[0].inwardIssue.key, "QNX-40"); // same program, not just the newest
  assert.equal(jira.links[0].outwardIssue.key, "QNX-42");
});

test("no earlier incident from the same program: no link", async () => {
  jira.reset({ "QNX-50": "Done" });
  await kvs.set("telemetry:QNX-50", { culprit: { name: "other_task" } });
  await createSampleIncident();
  assert.equal(jira.links.length, 0);
});

test("the panel shows the connected work from the Teamwork Graph, with keys and status", async () => {
  jira.reset({ "QNX-60": "To Do", "QNX-61": "Done", "QNX-62": "In Progress" });
  jira.graph = {
    data: {
      linked: { edges: [node(61, "Earlier incident", "Done"), node(60, "itself", "To Do")] },
      blocks: { edges: [] },
      blockedBy: { edges: [node(62, "Brake ECU release", "In Progress"), node(61, "Earlier incident", "Done")] },
      parent: { edges: [] },
      child: { edges: [] },
    },
  };
  const g = await resolver.getConnectedWork({ context: { cloudId: CLOUD, extension: { issue: { key: "QNX-60", id: "60" } } } });
  assert.equal(g.available, true);
  assert.deepEqual(
    g.items.map((i) => [i.key, i.relation, i.statusCategory]),
    [["QNX-61", "linked", "done"], ["QNX-62", "blocked by", "indeterminate"]] // no duplicates, not itself
  );
  assert.equal(jira.graphCalls[0].variables.id, `ari:cloud:jira:${CLOUD}:issue/60`);
  assert.match(jira.graphCalls[0].query, /jiraWorkItemHierarchy\(id: \$id, kinds: \[BLOCKED_BY\]/);
});

test("Rovo ticket context includes the connected work; the site comes from the install context", async () => {
  jira.reset({ "QNX-70": "To Do", "QNX-71": "Done" });
  jira.graph = { data: { linked: { edges: [node(71, "Earlier incident", "Done")] } } };
  const ctx = await getQnxTicketContext({ issueKey: "QNX-70" }, { installContext: `ari:cloud:jira::site/${CLOUD}` });
  assert.deepEqual(ctx.connectedWork.map((i) => i.key), ["QNX-71"]);
});

test("Teamwork Graph unavailable (no data or a failure): empty list, nothing breaks", async () => {
  jira.reset({ "QNX-80": "To Do" });
  const ctx = await getQnxTicketContext({ issueKey: "QNX-80" }, {});
  assert.deepEqual(ctx.connectedWork, []); // no site id: the graph is not even asked
  assert.equal(jira.graphCalls.length, 0);
  const g = await resolver.getConnectedWork({ context: { cloudId: CLOUD, extension: { issue: { key: "QNX-80", id: "80" } } } });
  assert.deepEqual(g, { source: "Teamwork Graph", available: false, items: [] });
});
