// Local Vite preview only. No Atlassian credentials or external calls.
import { gitSync } from '../src/sync.js';
import { spaces } from '../src/spaces.js';
import { incidents } from '../src/demo.js';
import { memory } from './store.js';
import { workflowPreview } from './workflow-preview.js';

export function simulatedJira() {
  const projects = new Map();
  let nextId = 10000;
  const user = { name: 'Local preview', id: 'local', admin: true };
  const examples = [{ key: 'PLAT', name: 'Platform' }, { key: 'OPS', name: 'Operations' }];
  const jira = {
    simulated:true,
    rights:async key => ({id:key,key,browse:user.browse !== false,maintain:!!user.maintain}),
    resources: { list:async () => [],write:async () => { throw Error('Missing preview fixture.'); } },
    actor: async () => user,
    projects: async () => examples,
    source: async key => ({ key, name: examples.find(p => p.key === key)?.name || key }),
    pick: async seed => seed?.scenario ? incidents.map(({ summary, description }) => ({ summary, description })) :
      seed?.jql ? ['Sign-in timeout', 'Payment retry', 'Update billing details']
      .slice(0, seed.limit).map(summary => ({ summary, type:'story' })) : seed?.items || [],
    create: async data => {
      const id = String(nextId++);
      projects.set(id, { ...data, id, items: [] });
      return id;
    },
    verify: async s => {
      const p = projects.get(s.id);
      if (!p || p.marker !== s.marker) throw new Error('Missing project or marker.');
      return p;
    },
    seed: async (p, items) => {
      p.items = items.map((item, i) => ({
        ...item, key: p.key + '-' + (i + 1), id: p.id + '-' + i,
        labels: [], priority: 'Medium', status: 'To Do', type:item.type === 'story' ? 'Story' : 'Task',
      }));
      return { ids: p.items.map(i => i.id), errors: [] };
    },
    readItems: async s => structuredClone(projects.get(s.id).items),
    check: async (s, check) => {
      const rows = projects.get(s.id).items;
      const query = check.jql.match(/^\s*(statusCategory|issuetype|status)\s*(!?=)\s*"?([^"]+?)"?\s*$/i);
      if (!query) return {...check,simulated:true,pass:false,error:'Use Jira for this JQL expression.'};
      const [,field,op,expected] = query;
      const actual = rows.filter(item => {
        const value = field.toLowerCase() === 'issuetype' ? item.type :
          field.toLowerCase() === 'status' ? item.status : item.status === 'Done' ? 'Done' :
            item.status === 'To Do' ? 'To Do' : 'In Progress';
        return (value.toLowerCase() === expected.toLowerCase()) === (op === '=');
      }).length;
      return { ...check, simulated:true, actual, pass: actual === check.expect };
    },
    setLabels: async (id, edits) => {
      const item = projects.get(id.split('-')[0]).items.find(i => i.id === id);
      for (const { add, remove } of edits) {
        if (add) item.labels.push(add);
        if (remove) item.labels = item.labels.filter(l => l !== remove);
      }
    },
    trash: async id => projects.delete(id),
  };
  workflowPreview(jira, projects);
  return { jira, user, projects };
}

const { jira } = simulatedJira();
const store = memory();
// Private repositories in memory, used only in the local Vite preview.
// Any pasted token of the right kind connects. Nothing leaves this process.
const repositories = new Map();
const git = gitSync({store,app:{installationId:45},client:async link => {
  if (link.discover) return {repositories:['team/config']};
  const repoId = link.provider + ':' + link.repo;
  if (!repositories.has(repoId)) {
    const base = '0'.repeat(40);
    const branches = new Map([['main',base]]);
    const commits = new Map([[base,new Map()]]);
    repositories.set(repoId,{
      repo:link.repo, repoId, installationId:45,
      head:async branch => branches.get(branch),
      branch:async (name,sha) => { branches.set(name,sha); },
      read:async (sha,path) => commits.get(sha).get(path),
      commit:async (name,head,changes) => {
        if (branches.get(name) !== head) throw Error('Branch changed.');
        const sha = commits.size.toString(16).padStart(40,'0');
        commits.set(sha,new Map([...commits.get(head),...changes]));
        branches.set(name,sha);
        return sha;
      },
    });
  }
  return repositories.get(repoId);
}});
const { run } = spaces({ jira, store, git });
export async function preview(req, res) {
  res.setHeader('Content-Type', 'application/json');
  try {
    let data = '';
    for await (const chunk of req) data += chunk;
    const { op, input } = JSON.parse(data);
    res.end(JSON.stringify(await run(op, input)));
  } catch (e) {
    res.end(JSON.stringify({ errorMessage: e.message }));
  }
}
