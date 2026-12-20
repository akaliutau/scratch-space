import { actions } from './actions.js';
import { asApp, asUser, assumeTrustedRoute, NeedsAuthenticationError, getAppContext, fetch } from '@forge/api';
import { automation } from './automation.js';
import { gitSync } from './sync.js';
import { github } from './github.js';
import { bitbucket, bearer } from './bitbucket.js';
import { kvs, WhereConditions } from '@forge/kvs';
import { makeResolver } from '@forge/resolver';
import { jiraClient, readResponse } from './jira.js';
import { spaces } from './spaces.js';

const store = {
  get: key => kvs.get(key),
  put: (key, value) => kvs.set(key, value),
  delete: key => kvs.delete(key),
  // Encrypted at rest and readable only through getSecret. Never listed or returned to a client.
  secret: { get: key => kvs.getSecret(key), set: (key, value) => kvs.setSecret(key, value), delete: key => kvs.deleteSecret(key) },
  async list(prefix) {
    const records = [];
    let cursor;
    do {
      let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
      if (cursor) q = q.cursor(cursor);
      const page = await q.getMany();
      records.push(...page.results.map(row => row.value));
      cursor = page.nextCursor;
    } while (cursor);
    return records;
  },
  async lock(key, work) {
    const lock = 'lock:' + key;
    try {
      await kvs.set(lock, true, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 2, unit: 'MINUTES' } });
    } catch (e) {
      if (await kvs.get(lock)) throw new Error('This space is busy. Try again in a moment.');
      throw e;
    }
    try { return await work(); }
    finally { await kvs.delete(lock); }
  },
};

// An optional operator GitHub App, pinned to one site. Other sites connect with a repository token.
function binding() {
  if (!process.env.SS_GITHUB_BINDING) return null;
  const config = JSON.parse(process.env.SS_GITHUB_BINDING);
  const contexts = getAppContext().installation?.contexts || [];
  return contexts.some(c => c.cloudId === config.cloudId) ? config : null;
}

function adapter(client) {
  return jiraClient(async (method, path, body) => {
    // The Jira adapter builds paths from constant endpoints and encoded path segments.
    const result = await client.requestJira(assumeTrustedRoute(path), {
      method, redirect: 'manual', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
    return readResponse(result);
  });
}

function app(client) {
  const jira = adapter(client);
  const operator = binding();
  const git = gitSync({ store, app:operator, client:(link, token) => link.provider === 'bitbucket'
    ? bitbucket(link, bearer(token, fetch))
    : github(token ? { ...link, token } : { ...link, clientId:operator.clientId,
      pem:Buffer.from(process.env.SS_GITHUB_KEY, 'base64') }, fetch) });
  return { ...spaces({ jira, platform:adapter(asApp()), store, git }), git };
}

async function invoke(operation, input) {
  try { return await app(asUser()).run(operation, input); }
  catch (error) {
    // Forge launches the user consent flow only when this reaches the platform.
    if (error instanceof NeedsAuthenticationError) throw error;
    return { errorMessage: error.message };
  }
}

const operations = ['home', 'quickPlan', 'quickStart', 'access', 'share', 'compare', 'exercise', 'undoPlan', 'undo', 'snapshot', 'get', 'projects', 'save', 'unsave', 'plan', 'apply', 'extend', 'report', 'triage', 'destroy',
  'resume', 'change', 'test', 'deploy', 'deployPlan', 'cancelDeploy', 'connect', 'connections', 'workflow', 'watch', 'scan'];
export const handler = makeResolver(Object.fromEntries(
  operations.map(op => [op, ({ payload }) => invoke(op, payload)]),
));
const tools = actions(invoke);
export const plan = input => tools.plan(input);
export const apply = input => tools.apply(input);
export const list = input => tools.list(input);
export const status = input => tools.status(input);
export const extend = input => tools.extend(input);
export const destroy = input => tools.destroy(input);
export const report = input => tools.report(input);
export const compare = input => tools.compare(input);
export const change = input => tools.change(input);
export const exercise = input => tools.exercise(input);
export const workflow = input => tools.workflow(input);
export const deploy = input => tools.deploy(input);
export const review = input => tools.review(input);
export const triage = input => tools.triage(input);
export const watch = input => tools.watch(input);

export async function operator(event) {
  try {
    if (event.method !== 'POST' || !process.env.SS_AUTOMATION) return { statusCode:404 };
    const config = JSON.parse(process.env.SS_AUTOMATION);
    if (!getAppContext().installation?.contexts?.some(c => c.cloudId === config.cloudId)) return { statusCode:403 };
    const response = await automation(store).exchange(config,JSON.parse(event.body));
    return { statusCode:200, headers:{ 'Content-Type':['application/json'] }, body:JSON.stringify(response) };
  } catch { return { statusCode:403 }; }
}
export const sweep = async () => {
  const summary = await app(asApp()).sweep();
  console.info('ScratchSpace cleanup', summary);
};
