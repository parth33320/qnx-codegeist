// A tiny in-memory Jira used by the tests in place of @forge/api, @forge/kvs and @forge/resolver.
const CATEGORY = { "To Do": "new", "In Progress": "indeterminate", Done: "done" };
const IDS = { "To Do": "1", "In Progress": "3", Done: "10001" };

export const jira = {
  issues: {},
  comments: [],
  opts: {},
  reset(issues, opts = {}) {
    this.issues = { ...issues };
    this.comments = [];
    this.opts = opts;
  },
  status(key) {
    return this.issues[key];
  },
};

function reply(status, body) {
  return { ok: status < 300, status, json: async () => body };
}

async function requestJira(path, init = {}) {
  const method = init.method || "GET";
  let m = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)(\/transitions|\/comment)?/);
  if (!m) return reply(404, {});
  const [, key, sub] = m;
  const cur = jira.issues[key];
  if (cur === undefined) return reply(404, { errorMessages: ["Issue does not exist"] });
  if (!sub) {
    return reply(200, { key, fields: { status: { name: cur, statusCategory: { key: CATEGORY[cur] } } } });
  }
  if (sub === "/comment") {
    jira.comments.push({ key, body: JSON.parse(init.body) });
    return reply(201, {});
  }
  if (method === "GET") {
    const targets = Object.keys(IDS).filter((s) => s !== cur);
    return reply(200, {
      transitions: targets.map((s) => ({ id: `t-${s}`, name: s, to: { id: IDS[s], statusCategory: { key: CATEGORY[s] } } })),
    });
  }
  if (jira.opts.refuseMove) return reply(400, { errorMessages: ["Workflow validator refused the transition"] });
  const id = JSON.parse(init.body).transition.id;
  jira.issues[key] = id.replace(/^t-/, "");
  return reply(204, {});
}

export const route = (strings, ...values) => strings.reduce((acc, s, i) => acc + s + (i < values.length ? values[i] : ""), "");
const api = { asApp: () => ({ requestJira }), fetch: async () => reply(200, {}) };
export default api;

const store = new Map();
export const kvs = {
  get: async (k) => store.get(k),
  set: async (k, v) => void store.set(k, v),
  delete: async (k) => void store.delete(k),
};
