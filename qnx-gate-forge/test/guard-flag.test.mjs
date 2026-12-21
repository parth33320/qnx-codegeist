// node --import ./test/mock-loader.mjs test/guard-flag.test.mjs   (run from qnx-gate-forge)
// A blocked To Do -> Done drag is moved back, gets a ⛔ comment AND a red flag on the card, every time.
// The flag goes away once the AI fix is sandbox-verified (ticket moves to In Progress).
import { test } from "node:test";
import assert from "node:assert/strict";
import { jira, IDS } from "./fake-forge.mjs";

const { onIssueTransition, onQnxWebhook } = await import("../src/index.js");

const KEY = "QNX-955";
async function dragToDone() {
  jira.issues[KEY] = "Done"; // the person's drag
  await onIssueTransition({
    issue: { key: KEY, fields: { summary: "[QNX-Gate] Automotive SDV" } },
    changelog: { items: [{ field: "status", from: IDS["To Do"], to: IDS.Done, fromString: "To Do", toString: "Done" }] },
  });
  // Jira then reports the app's own move back; the guard must ignore it
  await onIssueTransition({
    issue: { key: KEY, fields: { summary: "[QNX-Gate] Automotive SDV" } },
    changelog: { items: [{ field: "status", from: IDS.Done, to: IDS["To Do"], fromString: "Done", toString: "To Do" }] },
  });
}

test("every blocked To Do -> Done drag: moved back, ⛔ comment, red flag", async () => {
  jira.reset({ [KEY]: "To Do" });
  for (let n = 1; n <= 3; n++) {
    await dragToDone();
    assert.equal(jira.status(KEY), "To Do", `drag ${n} moved back`);
    assert.equal(jira.comments.length, n, `drag ${n} one comment`);
    assert.equal(jira.flagged[KEY], true, `drag ${n} card flagged`);
  }
});

test("flag is cleared when the AI fix is verified (In Progress)", async () => {
  jira.reset({ [KEY]: "To Do" });
  await dragToDone();
  assert.equal(jira.flagged[KEY], true);
  await onQnxWebhook({ body: JSON.stringify({ event: "QNX_POLICY_VERIFIED", issueKey: KEY, proposalId: "QNX-ABC123" }) });
  assert.equal(jira.status(KEY), "In Progress");
  assert.equal(jira.flagged[KEY], false);
});

test("a site without a Flagged field still gets the move-back and comment", async () => {
  jira.reset({ [KEY]: "To Do" }, { noFlaggedField: true });
  await dragToDone();
  assert.equal(jira.status(KEY), "To Do");
  assert.equal(jira.comments.length, 1);
  assert.equal(jira.flagged[KEY], undefined);
});
