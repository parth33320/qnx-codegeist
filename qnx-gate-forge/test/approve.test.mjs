// node --test --import ./test/mock-loader.mjs test/   (run from qnx-gate-forge)
// Checks that the Rovo approve action never reports a success that Jira did not make.
import { test } from "node:test";
import assert from "node:assert/strict";
import { jira } from "./fake-forge.mjs";

const { approveQnxPolicy } = await import("../src/index.js");

test("uses the ticket open in Jira, not a wrong key Rovo filled in", async () => {
  jira.reset({ "QNX-930": "In Progress" });
  const res = await approveQnxPolicy({ issueKey: "QNX-884", context: { jira: { issueKey: "QNX-930" } } });
  assert.equal(res.approved, true);
  assert.equal(res.issueKey, "QNX-930");
  assert.equal(jira.status("QNX-930"), "Done");
  assert.match(res.message, /used the open ticket QNX-930, not QNX-884/);
});

test("refuses a key that does not exist and changes nothing", async () => {
  jira.reset({ "QNX-930": "In Progress" });
  const res = await approveQnxPolicy({ issueKey: "QNX-884" });
  assert.equal(res.approved, false);
  assert.match(res.message, /does not exist/);
  assert.equal(jira.comments.length, 0);
});

test("does not say Done when Jira refuses the move", async () => {
  jira.reset({ "QNX-930": "In Progress" }, { refuseMove: true });
  const res = await approveQnxPolicy({ issueKey: "QNX-930" });
  assert.equal(res.approved, false);
  assert.match(res.message, /refused/);
  assert.equal(jira.status("QNX-930"), "In Progress");
  assert.equal(jira.comments.length, 0);
});

test("refuses To Do and Done tickets", async () => {
  jira.reset({ "QNX-1": "To Do", "QNX-2": "Done" });
  assert.equal((await approveQnxPolicy({ issueKey: "QNX-1" })).approved, false);
  assert.equal((await approveQnxPolicy({ issueKey: "QNX-2" })).approved, false);
  assert.equal(jira.status("QNX-1"), "To Do");
});

test("approves an In Progress ticket and comments once", async () => {
  jira.reset({ "QNX-930": "In Progress" });
  const res = await approveQnxPolicy({ issueKey: "qnx-930" });
  assert.equal(res.approved, true);
  assert.equal(jira.status("QNX-930"), "Done");
  assert.equal(jira.comments.length, 1);
});
