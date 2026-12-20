import { createHash } from 'node:crypto';

// The Forge actions behind the rovo:mcp module. A site admin exposes each one.
export const toolNames = ['plan','apply','list','status','report','triage','extend','destroy','workflow','change',
  'exercise','compare','review','deploy','watch'];

// Do not silently discard flags or an item selection when a site still
// exposes a previous tool schema.
export function parameters(tool,input) {
  const args = Object.fromEntries(Object.entries(input).filter(([,v]) => v !== undefined));
  const properties = tool.inputSchema?.properties || {};
  for (const key of Object.keys(args)) if (!Object.hasOwn(properties,key))
    throw Error(tool.name + ' does not support ' + key + '. Update the app before continuing.');
  for (const key of tool.inputSchema?.required || []) if (!Object.hasOwn(args,key))
    throw Error(tool.name + ' requires ' + key + '.');
  return args;
}

export function selection(plan,selected) {
  if (selected === undefined) return plan.planId;
  const keys = selected.split(',').map(k => k.trim());
  if (plan.continuing) throw Error('Resume the already confirmed selection without --only.');
  const valid = [...plan.parts.filter(k => ['workflows','screens','types','permissions'].includes(k)),
    ...(plan.changes || []).map(c => c.key)];
  if (new Set(keys).size !== keys.length || !keys.every(k => valid.includes(k)))
    throw Error('Choose distinct change keys from the current deployment preview.');
  return createHash('sha256').update(JSON.stringify([plan.planId,keys.sort()])).digest('hex');
}

// Keep the server token bound to the complete live plan. The client token
// also pins the exact subset the caller saw and approved.
export function previewSelection(plan,selected) {
  const planId = selection(plan,selected);
  if (selected === undefined) return plan;
  const keys = selected.split(',').map(k => k.trim());
  const changes = (plan.changes || []).filter(c => keys.includes(c.key));
  const parts = plan.parts.filter(k => keys.includes(k) || changes.some(c => c.kind === k));
  const preview = {...plan,changes,parts,planId,selected:keys.join(',')};
  if (!parts.includes('permissions')) delete preview.permissionWarning;
  if (!parts.includes('workflows')) { delete preview.reviewWarning; delete preview.restore; }
  return preview;
}

export async function toolClient(rpc,environment) {
  const tools = [];
  const seen = new Set();
  let cursor;
  do {
    const page = await rpc('tools/list',cursor ? {cursor} : {});
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) throw Error('MCP returned a repeated page of tools.');
    seen.add(cursor);
  } while (cursor);
  // Forge adds an environment suffix. Do not mix actions from different
  // installations when a user has access to more than one environment.
  const known = tools.map(t => ({tool:t,match:t.name.replaceAll('_','-').match(
    /(?:^|[^a-zA-Z0-9])space-([a-z]+)(?:-(development|staging|production))?$/)})).filter(t => t.match);
  const environments = new Set(known.map(t => t.match[2] || 'production'));
  if (!environment && environments.size > 1)
    throw Error('Multiple ScratchSpace environments are available. Set SCRATCHSPACE_ENVIRONMENT to one of ' + [...environments].join(', ') + '.');
  if (environment && !environments.has(environment))
    throw Error('No ScratchSpace tools are enabled for ' + environment + '.');
  const call = async (op, input = {}) => {
    let tool = op;
    if (op === 'resume') tool = 'apply';
    if (op === 'test') {
      tool = 'exercise';
      input = {...input,operation:'test'};
    }
    if (['save','workflow','deployPlan'].includes(op) || (op === 'change' && input.consent)) {
      tool = ['workflow','deployPlan'].includes(op) ? 'workflow' : 'review';
      input = { ...input, operation: op };
    }
    if (['watch','scan'].includes(op)) {
      tool = 'watch';
      input = { ...input, operation:op };
    }
    const matches = known.filter(({match}) => match[1] === tool && (!environment || (match[2] || 'production') === environment));
    if (matches.length !== 1) throw Error('Enable the space-' + tool + ' tool in Atlassian Administration.');
    const t = matches[0].tool;
    const args = parameters(t,input);
    const result = await rpc('tools/call',{name:t.name,arguments:args});
    const text = result.content?.find(c => c.type === 'text')?.text;
    if (result.isError) throw Error(text || 'Tool failed.');
    let value = result.structuredContent;
    if (value == null) {
      try { value = JSON.parse(text); } catch { throw Error(text || 'Unexpected MCP result.'); }
    }
    // Forge wraps array results in a content object. Other tools return
    // their result directly, including application-level error messages.
    if (op === 'list' && !value?.errorMessage) {
      const rows = Array.isArray(value) ? value : value?.content;
      if (!Array.isArray(rows)) throw Error('Atlassian did not return a ScratchSpace list.');
      return rows;
    }
    return value;
  };
  const selected = environment || [...environments][0] || null;
  call.environment = selected;
  call.exposed = known.filter(({match}) => (match[2] || 'production') === selected).map(({match}) => match[1]);
  return call;
}
