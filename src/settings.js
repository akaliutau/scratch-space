import { digest } from './workflow.js';
import { requireThat as check, schemes as kinds } from './definition.js';
export { kinds };
export const schemeKey = { workflows: 'workflowScheme', screens: 'issueTypeScreenScheme',
  types: 'issueTypeScheme', permissions: 'permissionScheme' };

const entries = Object.entries;
const mapValues = (object, fn) => Object.fromEntries(entries(object).map(([k,v]) => [k, fn(v, k)]));
const unique = values => [...new Set(values.map(String))];
const sorted = values => values.sort((a,b) => digest(a).localeCompare(digest(b)));
function normalizeGrants(grants) {
  return sorted(grants.map(({permission,holder}) => ({
    permission, holder:{type:holder.type, ...(holder.type === 'group' && holder.value != null ?
      {value:holder.value} : holder.parameter != null ? {parameter:holder.parameter} : {})},
  })));
}
const screenRef = t => t.transitionScreen?.parameters?.screenId;
const usedBy = workflows => workflows.flatMap(w => w.transitions.map(screenRef).filter(Boolean));
// JSM returns this legacy grant but rejects it on a new permission scheme.
export const copyableGrant = grant => !(grant.holder.type === 'sd.customer.portal.only' &&
  grant.permission === 'VIEW_AGGREGATED_DATA');
const idOf = resource => {
  const id = resource?.id ?? resource?.issueTypeSchemeId;
  check(/^\d+$/.test(String(id)), 'Jira did not confirm a configuration ID.');
  return String(id);
};

export async function batches(values, fn, size = 5) {
  const all = [];
  for (let i = 0; i < values.length; i += size) {
    const results = await Promise.allSettled(values.slice(i, i + size).map(fn));
    const error = results.find(r => r.status === 'rejected');
    if (error) throw error.reason;
    all.push(...results.map(r => r.value));
  }
  return all;
}

// Ignore regenerated rule IDs and diagram coordinates. Preserve rule order,
// field order, status identities and the effective content of every screen.
function rules(value) {
  if (Array.isArray(value)) return value.map(rules);
  if (!value || typeof value !== 'object') return value;
  const result = Object.fromEntries(entries(value).filter(([k]) => k !== 'id' && k !== 'layout').map(([k,v]) => [k,rules(v)]));
  // Jira fills these defaults when recreating legacy JSM rules.
  if (result.ruleKey === 'system:update-field' && result.parameters?.field === 'resolution' && result.parameters.mode === '')
    result.parameters.mode = 'replace';
  if (result.approvalConfiguration?.exclude?.length === 0) delete result.approvalConfiguration.exclude;
  return result;
}

function workflowModel(w, screens) {
  return {
    statuses: sorted(w.statuses.map(s => rules({ ...s, properties:s.properties || {} }))),
    transitions: sorted(w.transitions.map(t => {
      const result = rules(t);
      if (screenRef(t)) result.transitionScreen.parameters.screenId = screens[screenRef(t)];
      result.links = (t.links || []).map(l => l.fromStatusReference).sort();
      return result;
    })),
  };
}

export function snapshot(data) {
  const { screens, screenSchemes, screenMap, workflowMap, workflows, types, permissions } = data;
  const screenModel = mapValues(screenMap, id => mapValues(screenSchemes[id], sid => screens[sid]));
  const workflowModels = mapValues(workflows, w => workflowModel(w, screens));
  const workflowSettings = mapValues(workflowMap, id => digest(workflowModels[id]));
  const hashes = mapValues({ workflows: workflowSettings, screens: screenModel, types, permissions }, digest);
  const fingerprint = digest([hashes, data.schemes, data.workflowScheme.version,
    mapValues(workflows, w => w.version), workflowMap, screenMap, screenSchemes]);
  return { hashes, fingerprint };
}

// Keep identities, arbitrary rule parameters and issue text on the Jira site.
// Opaque references let a reviewer spot changes without exporting identities.
export function exportSettings(data) {
  const { screens, screenMap, screenSchemes, workflows, workflowMap, statusNames } = data;
  const paths = {};
  for (const [type, id] of entries(workflowMap)) {
    const wf = workflows[id];
    paths[type] = { fingerprint:digest(workflowModel(wf,screens)), transitions: wf.transitions.map(t => ({
      name: t.name, from: t.type === 'INITIAL' ? 'start' : t.type === 'GLOBAL' ? 'any' :
        t.links.map(l => statusNames[l.fromStatusReference]),
      to: statusNames[t.toStatusReference],
      actions:(t.actions || []).map(r => r.ruleKey), validators:(t.validators || []).map(r => r.ruleKey),
      ...(screenRef(t) && { screen: screens[screenRef(t)] }),
    })) };
  }
  const grants = {};
  for (const {permission,holder} of data.permissions) {
    const reference = holder.parameter == null && holder.value == null ? holder.type :
      holder.type + '-' + digest(holder).slice(0,16);
    (grants[permission] ||= []).push(reference);
  }
  const resources = data.resources || {};
  return { ...Object.fromEntries(entries(resources).filter(([,v]) => v).map(([k,v]) => [k + '.yml',v])), 'workflows.yml': paths, 'work-types.yml': data.types, 'permissions.yml':grants,
    'screens.yml': mapValues(screenMap, id => mapValues(screenSchemes[id], sid => screens[sid])) };
}

export function settingsClient({ get, post, request, workflows, source }) {
  const put = (path, body) => request('PUT', '/rest/api/3/' + path, body);
  async function pages(path) {
    const values = [];
    for (;;) {
      const r = await get(path + '&maxResults=100&startAt=' + values.length);
      values.push(...r.values);
      if (r.isLast || !r.values.length || values.length >= r.total) return values;
    }
  }
  async function read(project, prior) {
    const p = await source(project.key);
    check(p.id === project.id && p.key === project.key, 'Project identity changed. Refresh before continuing.');
    if (prior) p.schemes = { ...p.schemes, ...prior };
    const { issueTypeScheme: types, issueTypeScreenScheme: screens, permissionScheme: permissions } = p.schemes;
    const [scheme, typeInfo, typeMap, mapping, grants] = await Promise.all([
      prior?.workflowScheme != null ? workflows.scheme(prior.workflowScheme,true) : workflows.scheme(p.id), get('issuetypescheme?id=' + types),
      pages('issuetypescheme/mapping?issueTypeSchemeId=' + types),
      pages('issuetypescreenscheme/mapping?issueTypeScreenSchemeId=' + screens),
      get('permissionscheme/' + permissions + '?expand=permissions'),
    ]);
    check(String(scheme.id) === String(p.schemes.workflowScheme) && typeMap.length && mapping.length &&
      typeInfo.values[0]?.id === String(types) && Array.isArray(grants.permissions), 'Incomplete Jira configuration.');
    const wfMap = { default: scheme.defaultWorkflow.id };
    for (const g of scheme.workflowsForIssueTypes) for (const type of g.issueTypeIds) wfMap[type] = g.workflow.id;
    const names = unique([scheme.defaultWorkflow.name,...scheme.workflowsForIssueTypes.map(g => g.workflow.name)]);
    const schemeIds = unique(mapping.map(m => m.screenSchemeId));
    const [graph, screenData] = await Promise.all([
      post('workflows', { workflowNames:names }),
      pages('screenscheme?' + schemeIds.map(id => 'id=' + id).join('&')),
    ]);
    const workflowTable = Object.fromEntries(graph.workflows.map(w => [w.id,w]));
    const schemes = Object.fromEntries(screenData.map(s => [s.id,s.screens]));
    check(Object.values(wfMap).every(id => workflowTable[id]) && schemeIds.every(id => schemes[id]?.default != null),
      'Jira did not return every workflow and screen scheme.');
    const ids = unique([...Object.values(schemes).flatMap(Object.values), ...usedBy(graph.workflows)]);
    const tabs = await batches(ids, async id => {
      const url = 'screens/' + id + '/tabs';
      const rows = await get(url);
      check(rows.length, 'A screen has no accessible tabs.');
      return [id, await Promise.all(rows.map(async tab => ({ name:tab.name,
        fields:(await get(url + '/' + tab.id + '/fields')).map(f => f.id) })))];
    });
    const type = typeInfo.values[0];
    return {
      schemes:p.schemes, workflowScheme:scheme, workflowMap:wfMap, workflows:workflowTable,
      statuses:graph.statuses, statusNames:Object.fromEntries(graph.statuses.map(s => [s.statusReference,s.name])),
      types:{ issueTypeIds:typeMap.map(t => t.issueTypeId), ...(type.defaultIssueTypeId && {defaultIssueTypeId:type.defaultIssueTypeId}) },
      screenMap:Object.fromEntries(mapping.map(m => [m.issueTypeId,m.screenSchemeId])),
      screens:Object.fromEntries(tabs), screenSchemes:schemes,
      permissions:normalizeGrants(grants.permissions),
    };
  }

  // Preserve the prefix of a partially built tab. This also makes a retry
  // safe if Jira accepted a field addition before the network failed.
  async function fillScreen(id, tabs, budget) {
    const url = 'screens/' + id + '/tabs';
    const existing = await get(url);
    for (const [i, tab] of tabs.entries()) {
      let row = existing[i];
      if (!row) row = await post(url, { name:tab.name });
      else if (row.name !== tab.name) await put(url + '/' + row.id, {name:tab.name});
      const path = url + '/' + row.id + '/fields';
      const fields = await get(path);
      check(fields.every((f,j) => f.id === tab.fields[j]), 'Screen fields changed during setup. Recreate the mirror.');
      for (const fieldId of tab.fields.slice(fields.length)) {
        if (budget-- <= 0) return false;
        await post(path + '?skipFieldAssociation=true', { fieldId });
      }
    }
    return true;
  }

  // Jira can inject extra app grants on POST, notably for service projects.
  // Only reconcile a scheme we just created, before it can be attached.
  // Never widen the expected list or rewrite a scheme found on resume.
  async function buildPermissions(data, job, props) {
    const permissions = data.permissions.filter(copyableGrant);
    if (permissions.length !== data.permissions.length)
      job.warning = 'Jira excludes the legacy portal grant for viewing aggregated data from new permission schemes.';
    const out = job.schemes;
    const fresh = out.permissionScheme == null;
    const body = { ...props, permissions };
    if (fresh) out.permissionScheme = Number(idOf(await post('permissionscheme',body)));
    const path = 'permissionscheme/' + out.permissionScheme;
    const readBack = () => get(path + '?expand=permissions');
    const saved = await readBack();
    let actual = normalizeGrants(saved.permissions);
    if (fresh && actual.length > permissions.length && saved.name === props.name &&
        saved.description === props.description && String(saved.id) === String(out.permissionScheme) &&
        String(saved.id) !== String(data.schemes.permissionScheme)) {
      const expected = new Set(permissions.map(digest));
      const extras = actual.filter(g => !expected.has(digest(g)));
      const roleId = extras[0]?.holder.parameter;
      if (/^\d+$/.test(roleId) && extras.every(g => g.holder.type === 'projectRole' && g.holder.parameter === roleId) &&
          digest(actual.filter(g => expected.has(digest(g)))) === digest(permissions)) {
        const role = await get('role/' + roleId);
        if (String(role.id) === String(roleId) && role.name === 'atlassian-addons-project-access') {
          await put(path,body);
          actual = normalizeGrants((await readBack()).permissions);
        }
      }
    }
    check(digest(actual) === digest(permissions),
      'Jira changed the proposed grants. Check mandatory app access roles before retrying. No project was switched.');
    job.permissionsVerified = true;
  }

  async function build(data, job) {
    const { parts, label, marker } = job;
    const props = suffix => ({name:'ScratchSpace ' + label + ' ' + suffix, description:marker});
    const out = job.schemes ||= {};
    const screens = job.screens ||= {};
    const groups = job.groups ||= {};
    const copies = job.workflows ||= {};
    const ids = unique([...(parts.includes('screens') ? Object.values(data.screenSchemes).flatMap(Object.values) : []),
      ...(parts.includes('workflows') ? usedBy(Object.values(data.workflows)) : [])]);
    const remaining = ids.filter(id => !screens[id]?.ready);
    if (remaining.length) {
      await batches(remaining.slice(0,5), async id => {
        if (!screens[id]) screens[id] = { id:idOf(await post('screens', props('screen ' + id))) };
        const screen = screens[id];
        screen.ready = await fillScreen(screen.id, data.screens[id], 10);
      });
      const done = ids.filter(id => screens[id]?.ready).length;
      job.progress = done < ids.length ? 'Copying screens · ' + done + ' of ' + ids.length :
        parts.includes('screens') ? 'Copying screen schemes' : 'Copying project schemes';
      return false;
    }
    if (parts.includes('screens') && !out.issueTypeScreenScheme) {
      const missing = Object.keys(data.screenSchemes).filter(id => !groups[id]);
      await batches(missing.slice(0,5), async id => {
        const result = await post('screenscheme', { ...props('screens ' + id),
          screens:mapValues(data.screenSchemes[id], sid => Number(screens[sid].id)) });
        groups[id] = idOf(result);
      });
      if (missing.length > 5) return false;
      out.issueTypeScreenScheme = Number(idOf(await post('issuetypescreenscheme', {
        ...props('screen mapping'), issueTypeMappings:entries(data.screenMap).map(([issueTypeId,id]) =>
          ({issueTypeId,screenSchemeId:groups[id]})),
      })));
      job.progress = 'Copying project schemes';
      return false;
    }
    if (parts.includes('types') && !out.issueTypeScheme)
      out.issueTypeScheme = Number(idOf(await post('issuetypescheme', { ...props('work types'), ...data.types })));
    if (parts.includes('permissions') && !job.permissionsVerified)
      await buildPermissions(data,job,props('permissions'));
    if (parts.includes('workflows') && !out.workflowScheme) {
      const missing = Object.keys(data.workflows).filter(id => !copies[id]);
      if (missing.length) {
        const selected = missing.slice(0,4);
        const payload = { scope:{type:'GLOBAL'}, workflows:selected.map(id => {
          const w = data.workflows[id];
          const transitions = structuredClone(w.transitions);
          for (const t of transitions) if (screenRef(t)) t.transitionScreen.parameters.screenId = screens[screenRef(t)].id;
          return { ...props('workflow ' + Object.keys(data.workflows).indexOf(id)), statuses:w.statuses, transitions,
            ...(w.startPointLayout && { startPointLayout:w.startPointLayout }) };
        }) };
        const refs = new Set(payload.workflows.flatMap(w => w.statuses.map(s => s.statusReference)));
        payload.statuses = data.statuses.filter(s => refs.has(s.statusReference));
        check(payload.statuses.every(s => s.id), 'Only existing Jira statuses can be reused.');
        const saved = await post('workflows/create', payload);
        for (const w of saved.workflows) {
          const index = payload.workflows.findIndex(row => row.name === w.name);
          check(index >= 0 && w.id && !data.workflows[w.id], 'Jira did not confirm an independent workflow.');
          copies[selected[index]] = {id:w.id,name:w.name};
        }
        check(selected.every(id => copies[id]), 'Jira returned an incomplete workflow copy.');
        job.progress = missing.length === selected.length ? 'Creating the workflow scheme' :
          'Copying workflows · ' + Object.keys(copies).length + ' of ' + Object.keys(data.workflows).length;
        return false;
      }
      const { default:standard, ...rest } = data.workflowMap;
      out.workflowScheme = Number(idOf(await post('workflowscheme', { ...props('workflow scheme'),
        defaultWorkflow:copies[standard].name, issueTypeMappings:mapValues(rest, id => copies[id].name) })));
    }
    return true;
  }

  async function attach(project, part, job, original) {
    check(kinds.includes(part), 'Unknown scheme type.');
    const id = job.schemes[schemeKey[part]];
    const projectId = project.id;
    if (part === 'types') return put('issuetypescheme/project', { projectId, issueTypeSchemeId:String(id) });
    if (part === 'screens') return put('issuetypescreenscheme/project', { projectId, issueTypeScreenSchemeId:String(id) });
    if (part === 'permissions') return put('project/' + projectId + '/permissionscheme', {id});
    const { default:standard, ...rest } = original.workflowMap;
    const groups = {};
    for (const [type, workflowId] of entries(rest)) (groups[job.workflows[workflowId].id] ||= []).push(type);
    const restore = job.preview?.restore;
    return workflows.switchProject(projectId, String(id), {
      id:project.schemes.workflowScheme.toString(), defaultWorkflowId:job.workflows[standard].id,
      workflowsForIssueTypes:entries(groups).map(([workflowId,issueTypeIds]) => ({ workflowId,issueTypeIds })),
    },restore && {...restore,to:job.workflows[original.workflowMap[restore.typeId] || standard].id});
  }

  async function cleanup(job) {
    const retained = [];
    if (!job) return retained;
    const { schemes = {}, workflows = {}, groups = {}, screens = {} } = job;
    async function remove(type, id) {
      if (id == null) return;
      try { await request('DELETE','/rest/api/3/' + type + '/' + id); }
      catch { retained.push(type + '/' + id); }
    }
    for (const [type,key] of [['workflowscheme','workflowScheme'],['issuetypescreenscheme','issueTypeScreenScheme'],
      ['issuetypescheme','issueTypeScheme'],['permissionscheme','permissionScheme']]) await remove(type,schemes[key]);
    await batches(Object.values(workflows), w => remove('workflow',w.id));
    await batches(Object.values(groups), id => remove('screenscheme',id));
    await batches(Object.values(screens), s => remove('screens',s.id));
    return retained;
  }
  return { read, build, attach, cleanup };
}
