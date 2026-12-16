import api, { route, storage } from "@forge/api";
import Resolver from "@forge/resolver";

const resolverDef = new Resolver();

async function resolveProjectKey(preferredKey) {
  const check = await api.asApp().requestJira(route`/rest/api/3/project/${preferredKey}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (check.ok) return preferredKey;

  const listRes = await api.asApp().requestJira(route`/rest/api/3/project/search?maxResults=1`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (listRes.ok) {
    const data = await listRes.json();
    if (data.values && data.values.length > 0) {
      return data.values[0].key;
    }
  }
  return preferredKey;
}

async function transitionIssueToStatus(issueKey, targetPattern, categoryKey, commentText) {
  if (!issueKey) return false;

  const transRes = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (transRes.ok) {
    const transData = await transRes.json();
    const transitions = transData.transitions || [];
    const matched =
      transitions.find((t) => targetPattern.test(t.name || "")) ||
      transitions.find((t) => (t.to?.statusCategory?.key || "").toLowerCase() === categoryKey);

    if (matched) {
      await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ transition: { id: matched.id } }),
      });
    }
  }

  await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      body: {
        type: "doc",
        version: 1,
        content: [{ type: "paragraph", content: [{ type: "text", text: commentText }] }],
      },
    }),
  });
  return true;
}

export async function onQnxWebhook(req) {
  const payload = JSON.parse(req.body || "{}");

  // Outbound poll from local QNX dashboard -> check if Rovo/Jira moved ticket to Done
  if (payload.event === "QNX_CHECK_STATUS" && payload.issueKey) {
    const issueRes = await api.asApp().requestJira(route`/rest/api/3/issue/${payload.issueKey}?fields=status`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!issueRes.ok) {
      return { statusCode: 200, body: JSON.stringify({ done: false, status: "UNKNOWN" }) };
    }
    const issueData = await issueRes.json();
    const statusName = issueData.fields?.status?.name || "Unknown";
    const categoryKey = (issueData.fields?.status?.statusCategory?.key || "").toLowerCase();
    return {
      statusCode: 200,
      body: JSON.stringify({
        issueKey: payload.issueKey,
        status: statusName,
        done: categoryKey === "done",
      }),
    };
  }

  // Step 3 AI Tune & Sandbox Verify -> move Jira ticket to In Progress
  if (payload.event === "QNX_POLICY_VERIFIED" && payload.issueKey) {
    const afterNote = payload.after_latency_us ? ` (Sandbox latency: ${payload.after_latency_us} µs)` : "";
    await transitionIssueToStatus(
      payload.issueKey,
      /in progress|progress|review/i,
      "indeterminate",
      `🔧 QNX-Gate AI Policy (${payload.proposalId || "VERIFIED"}) passed sandbox verification${afterNote}. Moved to In Progress awaiting HITL approval.`
    );
    return {
      statusCode: 200,
      body: JSON.stringify({ transitioned: true, status: "In Progress", issueKey: payload.issueKey }),
    };
  }

  // Step 4 HITL Approval callback -> move Jira ticket to Done
  if (payload.event === "QNX_POLICY_APPROVED" && payload.issueKey) {
    const afterNote = payload.after_latency_us ? ` (Verified latency: ${payload.after_latency_us} µs)` : "";
    await transitionIssueToStatus(
      payload.issueKey,
      /^done$|complete|resolve|close/i,
      "done",
      `✅ QNX-Gate Policy (${payload.proposalId || "VERIFIED"}) approved via HITL Gate${afterNote}. Issue moved to Done and OTA release unlocked.`
    );
    return {
      statusCode: 200,
      body: JSON.stringify({ transitioned: true, status: "Done", issueKey: payload.issueKey }),
    };
  }

  // Step 2 Regression Alert -> create new Jira Bug ticket
  const projectKey = await resolveProjectKey(process.env.JIRA_PROJECT_KEY || "QNX");
  const safetyProc = payload.metrics?.safety_proc || payload.safety_proc || "safety_cluster";
  const maxLatency = payload.metrics?.max_latency_us ?? payload.max_latency_us ?? 49600;
  const deadlineUs = payload.metrics?.deadline_us ?? payload.deadline_us ?? 16000;
  const riskText = payload.risk || payload.recall_risk_usd || "$650M Recall Exposure";
  const culprit = payload.culprit || {};
  const culpritName = culprit.name || "driver_cam_ai";
  const culpritPid = culprit.pid ?? 204;
  const culpritCpu = culprit.cpu_pct ?? 95.4;
  const culpritPrio = culprit.priority ?? 24;
  const summaryText =
    payload.summary ||
    `[QNX-Gate] ${payload.label || "Automotive SDV"} Deadline Missed: ${maxLatency}us > ${deadlineUs}us`;

  const descriptionText = [
    `Safety-Critical Process: ${safetyProc}`,
    `Measured Latency: ${maxLatency} µs (Hard Deadline: ${deadlineUs} µs)`,
    `Business Exposure: ${riskText}`,
    `Top Contender: ${culpritName} (PID ${culpritPid}, CPU ${culpritCpu}%, Priority ${culpritPrio})`,
  ].join("\n");

  const res = await api.asApp().requestJira(route`/rest/api/3/issue`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        summary: summaryText,
        issuetype: { name: "Bug" },
        description: {
          type: "doc",
          version: 1,
          content: [{ type: "paragraph", content: [{ type: "text", text: descriptionText }] }],
        },
      },
    }),
  });

  const created = await res.json();
  if (created.key) {
    await storage.set(`telemetry:${created.key}`, payload);
  }
  return { statusCode: 200, body: JSON.stringify({ issueKey: created.key || "CREATED" }) };
}

export async function approveQnxPolicy({ issueKey, proposalId }) {
  if (!issueKey) {
    return { approved: false, error: "Missing Jira issueKey." };
  }

  const issueRes = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=status`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (issueRes.ok) {
    const issueData = await issueRes.json();
    const statusName = issueData.fields?.status?.name || "Unknown";
    const categoryKey = (issueData.fields?.status?.statusCategory?.key || "").toLowerCase();

    if (categoryKey === "done") {
      return {
        approved: false,
        status: statusName,
        message: `Blocked: ${issueKey} is already Done—no duplicate approval needed.`,
      };
    }
    if (categoryKey !== "indeterminate") {
      return {
        approved: false,
        status: statusName,
        message: `Blocked: ${issueKey} is still in "${statusName}". Run AI Tune & Verify (In Progress) before approving.`,
      };
    }
  }

  const qnxHostUrl = process.env.QNX_GATE_PUBLIC_URL;
  if (qnxHostUrl && proposalId) {
    await api.fetch(`${qnxHostUrl.replace(/\/$/, "")}/api/hitl/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proposal_id: proposalId }),
    });
  }

  await transitionIssueToStatus(
    issueKey,
    /^done$|complete|resolve|close/i,
    "done",
    `✅ QNX-Gate Policy (${proposalId || "VERIFIED"}) approved via Rovo/Jira. Issue moved to Done and OTA release unlocked.`
  );
  return { approved: true, status: "Done", issueKey, proposalId };
}

resolverDef.define("getTelemetry", async ({ context }) => {
  const issueKey = context.extension.issue.key;
  return (await storage.get(`telemetry:${issueKey}`)) || null;
});

export const resolver = resolverDef.getDefinitions();