// Operator-side only. Full Jira rule payloads never cross the Forge boundary.
import { digest } from '../src/workflow.js';

function requireJob(condition, code) {
  if (!condition) throw Object.assign(Error(code), { code });
}

const only = (values, item) => values?.length === 1 && values[0] === item;
const walk = node => [node, ...(node.conditions || []).flatMap(walk), ...(node.children || []).flatMap(walk)];
function summarize({rule,connections}, scope) {
  requireJob(only(rule.ruleScopeARIs,scope),'drift');
  const {uuid:id,name,state} = rule;
  const components = [rule.trigger,...rule.components].flatMap(walk).map(c => c.type);
  return {id,name,state,components,hash:digest({rule,connections})};
}

export function ruleClient({ request, jira, cloudId }) {
  const base = '/gateway/api/automation/public/jira/' + cloudId + '/rest/v1/rule';
  const scope = p => 'ari:cloud:jira:' + cloudId + ':project/' + p.id;
  const read = id => request('GET',base + '/' + encodeURIComponent(id) + '?redactSensitiveFields=true');

  async function scan(copy) {
    const ari = scope(copy);
    const ids = new Set();
    const seen = new Set();
    let cursor;
    do {
      const page = await request('POST',base + '/summary',{scope:ari,limit:100,...(cursor && {cursor})});
      for (const row of page.data) if (only(row.ruleScopeARIs,ari)) ids.add(row.uuid);
      cursor = page.links?.next && new URL(page.links.next,'https://cursor.invalid').searchParams.get('cursor');
      requireJob(ids.size <= 100 && !seen.has(cursor) && (!page.links?.next || cursor),'limit');
      seen.add(cursor);
    } while (cursor);
    const rules = [];
    for (const id of ids) rules.push(summarize(await read(id),ari));
    return rules;
  }

  async function execute(job) {
    const admin = await jira.actor();
    requireJob(admin.admin && admin.id === job.owner && job.expires > Date.now(),'identity');
    await jira.verify(job.copy);
    requireJob(['save','scan'].includes(job.operation),'identity');
    return {rules:await scan(job.copy)};
  }
  return { scan, execute };
}
