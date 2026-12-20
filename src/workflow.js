import { createHash, randomUUID } from 'node:crypto';
import { requireThat as ensure } from './definition.js';

const ordered = v => Array.isArray(v) ? v.map(ordered) : v && typeof v === 'object' ?
  Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, ordered(v[k])])) : v;
export const digest = value => createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex');
const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const one = (list, message) => { ensure(list.length === 1, message); return list[0]; };

export function sampleTypes(project) {
  const available = project.issueTypes.filter(t => !t.subtask && t.hierarchyLevel === 0);
  const story = available.find(t => t.name === 'Story') || available.find(t => t.name !== 'Bug');
  const bug = available.find(t => t.name === 'Bug') || available.find(t => t !== story);
  ensure(story && bug && story.id !== bug.id, 'Two standard work types are required for this demo.');
  return { story: { id: story.id, name: story.name }, bug: { id: bug.id, name: bug.name } };
}

// The first editable subset is a simplified Jira workflow. Reject integrations
// we cannot preserve, including screens, app actions and transition conditions.
export function describe(data) {
  const workflow = one(data.workflows, 'Expected one workflow.');
  const statuses = data.statuses.filter(s => workflow.statuses.some(w => w.statusReference === s.statusReference));
  const identify = (ref) => one(statuses.filter(s => s.statusReference === ref), 'Unknown status reference.');
  const progress = one(statuses.filter(s => /^(in progress|wip)$/i.test(s.name) && s.statusCategory === 'IN_PROGRESS'),
    'Expected one In Progress status.');
  const done = one(statuses.filter(s => s.statusCategory === 'DONE'), 'Expected one completed status.');
  const review = statuses.find(s => s.name === 'Code Review');
  ensure(!review || review.statusCategory === 'IN_PROGRESS', 'Code Review belongs to a different status category.');
  const rules = list => (list || []).map(({ ruleKey, parameters }) => {
    ensure(ruleKey === 'system:update-field' && parameters?.field === 'resolution' ||
      ruleKey === 'system:check-permission-validator' && parameters?.permissionKey === 'CREATE_ISSUES',
    'Only standard permission and resolution rules are supported.');
    const params = { ...parameters };
    if (ruleKey === 'system:update-field' && params.value) params.value = 'resolved';
    return { ruleKey, parameters: params };
  });
  const keys = statuses.map(s => slug(s.name));
  ensure(keys.every(Boolean) && new Set(keys).size === keys.length, 'Ambiguous status names.');
  const model = { version: 1, statuses: {}, transitions: {} };
  for (const s of workflow.statuses) {
    const status = identify(s.statusReference);
    ensure(!Object.keys(s.properties || {}).length, 'Custom status properties cannot be copied safely.');
    model.statuses[slug(status.name)] = { name: status.name, category: status.statusCategory };
  }
  for (const t of workflow.transitions) {
    ensure(['INITIAL', 'GLOBAL', 'DIRECTED'].includes(t.type) && !t.triggers?.length && !t.conditions &&
      !t.customFields?.length && !t.transitionScreen && !t.screen && !t.screenId &&
      Object.keys(t.properties || {}).every(k => k === 'jira.i18n.title'), 'Unsupported transition rules or screen.');
    const target = identify(t.toStatusReference);
    const key = t.type === 'INITIAL' ? 'create' : target === done ? 'finish' :
      target === review ? 'submit-for-review' : slug(t.name);
    ensure(key && !(key in model.transitions), 'Ambiguous or duplicate transition to ' + target.name + '.');
    model.transitions[key] = {
      name: t.name, to: slug(target.name),
      from: t.type === 'INITIAL' ? 'start' : t.type === 'GLOBAL' ? 'any' :
        t.links.map(l => slug(identify(l.fromStatusReference).name)).sort(),
      actions: rules(t.actions), validators: rules(t.validators), properties: t.properties || {},
    };
  }
  ensure(model.transitions.finish && model.transitions.create, 'Missing Create or Done transition.');
  return { workflow, statuses, progress, review, done, model: ordered(model), hash: digest(model) };
}

export function requireReview(graph) {
  const { model, progress, done, review } = graph;
  const incoming = target => Object.values(model.transitions).filter(t => t.to === slug(target.name)).map(t => t.from);
  ensure(review && digest(incoming(review)) === digest([[slug(progress.name)]]) &&
    digest(incoming(done)) === digest([[slug(review.name)]]),
  'Expected In Progress → Code Review → Done with no shortcuts.');
}

// Construct requests from trusted Jira objects. Imported files never supply
// rule IDs, status IDs, a deployment destination or arbitrary Jira payloads.
export function createPayload(graph, name, marker, addReview = false, existingStatus = null) {
  const { workflow, progress, done } = graph;
  const statuses = graph.statuses.map(({ id, statusReference, statusCategory, name, description }) =>
    ({ id, statusReference, statusCategory, name, description: description || '' }));
  const nodes = workflow.statuses.map(({ statusReference, properties }) => ({ statusReference, properties: properties || {} }));
  const transitions = structuredClone(workflow.transitions);
  if (addReview) {
    ensure(!graph.review && graph.model.transitions.finish.from === 'any', 'The baseline must allow Done from any status.');
    const ref = existingStatus?.id || randomUUID();
    statuses.push({ ...(existingStatus && { id: ref }), statusReference: ref, statusCategory: 'IN_PROGRESS',
      name: 'Code Review', description: existingStatus?.description || '' });
    nodes.push({ statusReference: ref, properties: {} });
    const links = from => [{ fromStatusReference: from, fromPort: 0, toPort: 1 }];
    const finish = transitions.find(t => t.toStatusReference === done.statusReference);
    Object.assign(finish, { type: 'DIRECTED', links: links(ref) });
    transitions.push({
      id: String(Math.max(...transitions.map(t => Number(t.id))) + 10),
      type: 'DIRECTED', name: 'Submit for code review', description: '',
      toStatusReference: ref, links: links(progress.statusReference), actions: [], validators: [], triggers: [], properties: {},
    });
  }
  return { scope: { type: 'GLOBAL' }, statuses, workflows: [{ name, description: marker, statuses: nodes, transitions }] };
}

export function mapping(scheme, typeId, target) {
  const mappings = scheme.workflowsForIssueTypes.map(group => ({
    workflowId: group.workflow.id, issueTypeIds: group.issueTypeIds.filter(id => id !== typeId),
  })).filter(group => group.issueTypeIds.length);
  if (target.id !== scheme.defaultWorkflow.id) {
    const group = mappings.find(g => g.workflowId === target.id);
    if (group) group.issueTypeIds.push(typeId);
    else mappings.push({ workflowId: target.id, issueTypeIds: [typeId] });
  }
  return { id: scheme.id, defaultWorkflowId: scheme.defaultWorkflow.id, workflowsForIssueTypes: mappings };
}

// Scheme and workflow IDs may change for the selected type only.
export function otherMappings(scheme, typeId) {
  const byType = {};
  for (const group of scheme.workflowsForIssueTypes)
    for (const id of group.issueTypeIds) if (id !== typeId) byType[id] = group.workflow.id;
  return digest({ default: scheme.defaultWorkflow.id, byType });
}

// Jira asks for destinations even if no issues currently use a removed status.
// The only automatic migration is the inverse of our private review edit.
export function reviewMappings(migration, typeId, workflow, undo) {
  const byType = migration.statusMappingsByIssueTypes || [];
  const byWorkflow = migration.statusMappingsByWorkflows || [];
  if (!byType.length && !byWorkflow.length) return {};
  const onlyReview = row => row.statusIds?.length === 1 && row.statusIds[0] === undo.oldStatusId;
  ensure(undo?.oldStatusId && undo.newStatusId && undo.from !== workflow.id &&
    byType.every(row => row.issueTypeId === typeId && onlyReview(row)) &&
    byWorkflow.every(row => row.sourceWorkflowId === undo.from && row.targetWorkflowId === workflow.id && onlyReview(row)),
    'This change requires another status migration. Review the workflow in Jira.');
  const statusMappings = [{oldStatusId:undo.oldStatusId, newStatusId:undo.newStatusId}];
  return {
    ...(byType.length && { statusMappingsByIssueTypeOverride:[{issueTypeId:typeId,statusMappings}] }),
    ...(byWorkflow.length && { statusMappingsByWorkflows:[{oldWorkflowId:undo.from,newWorkflowId:workflow.id,statusMappings}] }),
  };
}

export function workflowClient(get, post, request) {
  async function reviewStatus() {
    const { values } = await get('statuses/search?searchString=Code%20Review');
    const found = values.filter(s => s.name === 'Code Review' && s.scope?.type === 'GLOBAL');
    ensure(found.length <= 1 && (!found.length || found[0].statusCategory === 'IN_PROGRESS'),
      'Jira needs an unambiguous global Code Review status in the In Progress category.');
    return found[0] || null;
  }
  async function scheme(id, byScheme = false) {
    const [value] = await post('workflowscheme/read', { [byScheme ? 'workflowSchemeIds' : 'projectIds']: [String(id)] });
    ensure(value?.defaultWorkflow && !value.taskId, 'Workflow scheme is unavailable or still updating. Retry shortly.');
    return value;
  }
  async function graph(workflow) {
    const result = describe(await post('workflows', { workflowNames: [workflow.name] }));
    ensure(result.workflow.id === workflow.id, 'Jira workflow identity changed.');
    return result;
  }
  async function read(id, typeId) {
    const s = await scheme(id);
    const selected = s.workflowsForIssueTypes.find(g => g.issueTypeIds.includes(typeId))?.workflow || s.defaultWorkflow;
    const g = await graph(selected);
    return { scheme: s, ...g, fingerprint: digest([s.id, s.version, selected.id, selected.version, g.hash]) };
  }
  async function create(workflow, name, marker, addReview, consent) {
    const status = addReview ? await reviewStatus() : null;
    ensure(!addReview || status || consent, 'Confirm adding the site-wide Code Review status first.');
    const payload = createPayload(workflow, name, marker, addReview, status);
    const result = await post('workflows/create/validation', { payload, validationOptions: { levels: ['ERROR','WARNING'] } });
    ensure(!result.errors?.length, 'Workflow validation failed. ' + JSON.stringify(result.errors || []).slice(0, 360));
    const saved = await post('workflows/create', payload);
    const created = one(saved.workflows, 'Jira did not confirm the created workflow.');
    return { id: created.id, name: created.name };
  }
  async function cloneScheme(source, typeId, workflow, name, marker) {
    const issueTypeMappings = {};
    for (const group of source.workflowsForIssueTypes)
      for (const type of group.issueTypeIds) issueTypeMappings[type] = group.workflow.name;
    if (workflow) issueTypeMappings[typeId] = workflow.name;
    const result = await post('workflowscheme', {
      name, description: marker, defaultWorkflow: source.defaultWorkflow.name, issueTypeMappings,
    });
    return String(result.id);
  }
  async function exclusive(id, schemeId, marker) {
    const current = await scheme(id);
    ensure(current.id === schemeId && current.description === marker, 'Workflow scheme ownership changed.');
    const usage = await get('workflowscheme/' + schemeId + '?returnDraftIfExists=true');
    ensure(!usage.draft && !usage.hasDraftWorkflowScheme, 'An unreviewed scheme draft exists.');
    // A lookup with one project only reports that subset. Check all classic
    // projects before editing a scheme, even one originally created by us.
    const ids = [];
    for (let start = 0; ; ) {
      const page = await get('project/search?maxResults=100&startAt=' + start);
      ids.push(...page.values.filter(p => p.style === 'classic').map(p => p.id));
      start += page.values.length;
      if (page.isLast || !page.values.length || start >= page.total) break;
    }
    let matched = false;
    for (let i = 0; i < ids.length; i += 40) {
      const result = await get('workflowscheme/project?' + ids.slice(i, i + 40).map(p => 'projectId=' + p).join('&'));
      for (const group of result.values) if (String(group.workflowScheme.id) === schemeId) {
        ensure(group.projectIds.every(p => String(p) === id), 'Another project uses this scheme. Deployment stopped.');
        matched = true;
      }
    }
    ensure(matched, 'Could not verify scheme ownership.');
    return current;
  }
  async function assign(project, current, typeId, workflow, undo) {
    const s = await exclusive(project.id, project.schemeId, project.marker);
    ensure(s.version.id === current.version.id, 'Workflow changed. Refresh before continuing.');
    const body = mapping(s, typeId, workflow);
    const migration = await post('workflowscheme/update/mappings', body);
    const mappings = reviewMappings(migration, typeId, workflow, undo);
    return post('workflowscheme/update', { ...body, ...mappings, version:s.version, name:s.name, description:s.description });
  }
  async function options(project, issueId) {
    const [issue, choices] = await Promise.all([get('issue/' + issueId + '?fields=status,project,issuetype'),
      get('issue/' + issueId + '/transitions')]);
    ensure(issue.fields.project.id === project.id && issue.id === issueId, 'Work item moved outside the demo.');
    return { key: issue.key, status: issue.fields.status, type: issue.fields.issuetype.id, transitions: choices.transitions };
  }
  async function move(project, issueId, to) {
    const state = await options(project, issueId);
    if (state.status.id === to) return;
    const t = one(state.transitions.filter(t => t.to.id === to), 'Cannot transition ' + state.key + ' as the current user.');
    await post('issue/' + issueId + '/transitions', { transition: { id: t.id } });
  }
  return { reviewStatus, scheme, graph, read, create, cloneScheme, assign, options, move,
    async transition(project, issueId, statusId, transition) {
      const state = await options(project,issueId);
      ensure(state.status.id === statusId && state.transitions.some(t => t.id === transition.id &&
        t.to.id === transition.to.id), 'Transition changed. Inspect the item again.');
      await post('issue/' + issueId + '/transitions', {transition:{id:transition.id}});
    },
    async switchProject(projectId, targetSchemeId, map, restore) {
      let mappings;
      try {
        const migration = await post('workflowscheme/update/mappings', map);
        mappings = reviewMappings(migration,restore?.typeId,{id:restore?.to},restore);
      } catch (error) {
        // The switch endpoint has not been called. It is safe to cancel.
        error.beforeSwitch = true;
        throw error;
      }
      const overrides = Object.keys(mappings).length ? [{issueTypeId:restore.typeId,
        statusMappings:[{oldStatusId:restore.oldStatusId,newStatusId:restore.newStatusId}]}] : [];
      return post('workflowscheme/project/switch', { projectId, targetSchemeId, mappingsByIssueTypeOverride:overrides });
    },
    attach: (projectId, workflowSchemeId) => request('PUT', '/rest/api/3/workflowscheme/project', { projectId, workflowSchemeId }),
    task: id => get('task/' + encodeURIComponent(id)),
    dropScheme: id => request('DELETE', '/rest/api/3/workflowscheme/' + id),
    dropWorkflow: id => request('DELETE', '/rest/api/3/workflow/' + id),
  };
}
