import { requireThat, MAX_ITEMS } from './definition.js';
import { incidents } from './demo.js';
import { workflowClient } from './workflow.js';
import { projectResources } from './resources.js';
import { settingsClient } from './settings.js';

const KANBAN = 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic';
const SUPPORTED = ['business', 'service_desk', 'software'];
const encode = encodeURIComponent;

export async function readResponse(response) {
  if (response.status === 303) {
    const taskId = response.headers.get('location')?.match(/\/task\/([\w-]+)/)?.[1];
    if (!taskId) throw Error('Jira returned an unknown workflow task.');
    return { taskId };
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = [...(body.errorMessages || []), ...Object.values(body.errors || {})]
      .map(v => typeof v === 'string' ? v : v?.message || JSON.stringify(v)).join(' ').slice(0, 460);
    const error = new Error(detail || body.message || 'Jira returned HTTP ' + response.status + '.');
    error.status = response.status;
    throw error;
  }
  return body;
}

function textOf(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text;
  const text = (node.content || []).map(textOf).join('');
  return ['paragraph', 'hardBreak', 'heading'].includes(node.type) ? text + '\n' : text;
}

function seedItem(issue, seed) {
  const f = issue.fields;
  const item = {
    summary: f.summary, description: textOf(f.description), type: f.issuetype?.id,
    priority: f.priority?.id, labels: f.labels || [],
  };
  if (seed.asOf === 'created') {
    const changes = [...(issue.changelog?.histories || [])].sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
    item.approximate = !issue.changelog || issue.changelog.total > changes.length;
    for (const change of changes) {
      for (const edit of change.items) {
        const field = (edit.fieldId || edit.field).toLowerCase();
        if (field === 'summary') item.summary = edit.fromString || item.summary;
        if (field === 'description') item.description = edit.fromString || '';
        if (field === 'issuetype') item.type = edit.from || item.type;
        if (field === 'priority') item.priority = edit.from;
        if (field === 'labels') item.labels = (edit.fromString || '').split(/\s+/).filter(Boolean);
      }
    }
  }
  for (const key of seed.withhold) delete item[key];
  return item;
}

function createFields(project, item) {
  const types = project.issueTypes.filter(t => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const type = item.type ? types.find(t => t.id === item.type) : types.find(t => t.name === 'Task') || types[0];
  requireThat(type, 'The target project is missing a required work type.');
  const fields = { project: { id: project.id }, issuetype: { id: type.id }, summary: item.summary.slice(0, 255) };
  const text = item.description?.trim().slice(0, 4000);
  if (text) fields.description = {
    version: 1, type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  };
  if (item.labels?.length) fields.labels = item.labels;
  if (item.priority) fields.priority = { id: String(item.priority) };
  return fields;
}

// These POSTs are queries. Do not replay mutations when a gateway has
// dropped the response after Jira may already have accepted a write.
const readQueries = new Set(['workflows','workflowscheme/read','issue/bulkfetch','search/jql']
  .map(endpoint => '/rest/api/3/' + endpoint));

// All resource paths are built here. YAML and tool inputs never supply a URL.
export function jiraClient(send) {
  async function request(method,path,body) {
    const read = method === 'GET' || (method === 'POST' && readQueries.has(path));
    for (let attempt = 0; ; attempt++) {
      try { return await send(method,path,body); }
      catch (error) {
        const upstream = [502,503,504].includes(error.status) ||
          /Forge platform failed to process runtime HTTP request - 50[234] - UPSTREAM_FAILURE/.test(error.message);
        if (!read || !upstream || attempt >= 2) throw error;
        await new Promise(resolve => setTimeout(resolve,attempt ? 750 : 250));
      }
    }
  }
  const get = path => request('GET', '/rest/api/3/' + path);
  const post = (path, body) => request('POST', '/rest/api/3/' + path, body);
  const project = id => get('project/' + encode(id));

  async function actor() {
    const [me, rights] = await Promise.all([
      get('myself'), get('mypermissions?permissions=ADMINISTER'),
    ]);
    requireThat(me.accountId, 'Sign into Jira to use ScratchSpace.');
    return { id: me.accountId, name: me.displayName, admin: !!rights.permissions?.ADMINISTER?.havePermission };
  }

  async function projects() {
    const projects = [];
    for (let start = 0; ; ) {
      const page = await get('project/search?status=live&maxResults=100&startAt=' + start);
      for (const p of page.values) {
        if (p.style === 'classic' && SUPPORTED.includes(p.projectTypeKey) && !p.name.startsWith('[Scratch]')) {
          projects.push({ key: p.key, name: p.name });
        }
      }
      start += page.values.length;
      if (page.isLast || !page.values.length || start >= page.total) break;
    }
    return projects;
  }

  async function source(key) {
    const p = await project(key);
    requireThat(p.style === 'classic' && SUPPORTED.includes(p.projectTypeKey),
      'Choose a company-managed software, business or service project.');
    const asId = (value, label) => {
      const id = Number(value);
      requireThat(/^\d+$/.test(String(value)) && Number.isSafeInteger(id),
        'Jira did not return a valid ' + label + ' ID for ' + p.key + '.');
      return id;
    };
    const scheme = (path, field) => get(path + '/project?projectId=' + encode(p.id))
      .then(r => asId(r.values?.[0]?.[field]?.id, field));
    const [workflowScheme, issueTypeScheme, issueTypeScreenScheme, permissions] = await Promise.all([
      scheme('workflowscheme', 'workflowScheme'),
      scheme('issuetypescheme', 'issueTypeScheme'),
      scheme('issuetypescreenscheme', 'issueTypeScreenScheme'),
      get('project/' + encode(p.id) + '/permissionscheme'),
    ]);
    const schemes = { workflowScheme, issueTypeScheme, issueTypeScreenScheme, permissionScheme: asId(permissions.id, 'permission scheme') };
    return { key: p.key, name: p.name, id: p.id, type: p.projectTypeKey, schemes };
  }

  async function pick(seed, source) {
    if (!seed) return [];
    if (seed.scenario) return incidents.map(({ summary, description }) => ({ summary, description }));
    if (seed.items) return seed.items;
    const result = await post('search/jql', {
      jql: 'project = ' + source.id + ' AND issuetype not in subTaskIssueTypes() AND (' +
        seed.jql + ') ORDER BY created DESC, key DESC',
      maxResults: MAX_ITEMS,
      fields: ['project', 'issuetype', 'security', 'summary', 'description', 'labels', 'priority'],
      ...(seed.asOf === 'created' && { expand: 'changelog' }),
    });
    const items = [];
    for (const issue of result.issues) {
      const f = issue.fields;
      requireThat(String(f.project.id) === String(source.id), 'Jira returned an item outside the mirror.');
      if (f.security || f.issuetype.subtask || (f.issuetype.hierarchyLevel ?? 0) !== 0) continue;
      items.push(seedItem(issue, seed));
      if (items.length === seed.limit) break;
    }
    return items;
  }

  // A gateway can lose the project creation receipt after Jira commits it.
  // A key alone must never authorize adopting or deleting a project.
  async function findCreated({key,marker},owner) {
    let p;
    try { p = await project(key); }
    catch (error) { if (error.status === 404) return null; throw error; }
    requireThat(/^\d+$/.test(String(p.id)) && p.key === key && owner && p.lead?.accountId === owner &&
      marker && p.description?.includes(marker),
      'Could not verify the project key, creator and ScratchSpace marker. Check Jira before continuing.');
    return String(p.id);
  }

  async function create({ name, key, owner, marker, source }) {
    let p;
    try {
      p = await post('project', {
        key, name: '[Scratch] ' + name + ' · ' + key, leadAccountId: owner,
        description: 'Temporary test project managed by ScratchSpace. ' + marker,
        projectTypeKey: source?.type || 'software',
        ...(source ? source.schemes : { projectTemplateKey: KANBAN }),
      });
    } catch (error) {
      if (marker && owner && (!error.status || error.status >= 500 || error.status === 408)) {
        const id = await findCreated({key,marker},owner);
        if (id) return id;
      }
      throw error;
    }
    requireThat(p.id && p.key === key, 'Jira did not confirm the expected project key.');
    return String(p.id);
  }

  async function verify(space) {
    const p = await project(space.id);
    requireThat(String(p.id) === space.id && p.key === space.key && p.description?.includes(space.marker),
      'Project ID, key or ScratchSpace marker changed. Check the project in Jira before continuing.');
    return p;
  }

  async function seed(project, items) {
    const issueUpdates = items.map(item => ({ fields: createFields(project, item) }));
    const result = await post('issue/bulk', { issueUpdates });
    const ids = (result.issues || []).map(issue => String(issue.id));
    const errors = (result.errors || []).map(e => {
      const detail = e.elementErrors || {};
      return [...(detail.errorMessages || []), ...Object.values(detail.errors || {})].join(' ') || 'Jira rejected an item.';
    });
    return { ids, errors: [...new Set(errors)] };
  }

  async function readItems(space) {
    const fields = ['project', 'summary', 'status', 'priority', 'labels', 'issuetype'];
    if (space.def.seed?.scenario) fields.push('description');
    const res = space.ids.length ? await post('issue/bulkfetch', { issueIdsOrKeys: space.ids, fields }) :
      await post('search/jql', { jql: 'project = ' + space.id + ' ORDER BY created DESC', fields, maxResults: MAX_ITEMS });
    const issues = res.issues || [];
    // Jira can return a moved issue by its old ID. Never write labels in its new project.
    requireThat(issues.every(i => String(i.fields.project.id) === space.id), 'A work item moved out of this project.');
    const byId = new Map(issues.map(i => [String(i.id), i]));
    const ordered = space.ids.length ? space.ids.map(id => byId.get(id)) : issues;
    requireThat(ordered.every(Boolean), 'Some seeded issues are missing or inaccessible. Check the project in Jira.');
    return ordered.map(({ id, key, fields: f }) => ({
      id: String(id), key, summary: f.summary, type: f.issuetype.name,
      status: f.status.name, priority: f.priority?.name || '', labels: f.labels || [],
      ...(space.def.seed?.scenario && { description: textOf(f.description).trim() }),
    }));
  }

  async function check(space, check) {
    const result = await post('search/jql', {
      jql: 'project = ' + space.id + ' AND (' + check.jql + ')',
      maxResults: 100, fields: ['project'],
      ...(space.ids.length && { reconcileIssues: space.ids.map(Number) }),
    });
    requireThat(result.issues.every(i => String(i.fields.project.id) === space.id),
      'Check matched an issue outside the scratch project.');
    const actual = result.issues.length;
    return { ...check, actual, more: !!result.nextPageToken, pass: !result.nextPageToken && actual === check.expect };
  }

  const workflows = workflowClient(get, post, request);
  return {
    workflows,
    resources: projectResources(request),
    settings: settingsClient({ get, post, request, workflows, source }),
    ticket: key => get('issue/' + encode(key) + '?fields=project,issuetype,security'),
    accessible: async () => {
      const ids = new Set();
      for (let start = 0; ; ) {
        const page = await get('project/search?action=browse&maxResults=100&startAt=' + start);
        for (const p of page.values) ids.add(p.id);
        start += page.values.length;
        if (page.isLast || !page.values.length || start >= page.total) return ids;
      }
    },
    async rights(key) {
      const p = await project(key);
      const r = await get('mypermissions?projectId=' + encode(p.id) + '&permissions=BROWSE_PROJECTS,ADMINISTER_PROJECTS');
      return { id:p.id, key:p.key, browse:!!r.permissions?.BROWSE_PROJECTS?.havePermission,
        maintain:!!r.permissions?.ADMINISTER_PROJECTS?.havePermission };
    },
    actor, projects, source, pick, create, findCreated, verify, seed, readItems, check,
    // The site address lets a terminal print links. It is never used to route a request.
    site: async () => (await get('serverInfo')).baseUrl,
    setLabels: (id, edits) => request('PUT', '/rest/api/3/issue/' + encode(id), { update: { labels: edits } }),
    trash: id => request('DELETE', '/rest/api/3/project/' + encode(id) + '?enableUndo=true'),
  };
}
