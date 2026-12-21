import { randomUUID } from 'node:crypto';
import { createPayload, describe, digest } from '../src/workflow.js';

const types = [{ id:'story', name:'Story', hierarchyLevel:0 }, { id:'bug', name:'Bug', hierarchyLevel:0 }];
const status = (id, name, category) => ({ id, name, statusCategory: category, statusReference:id });
const progress = status('progress','In Progress','IN_PROGRESS');
const done = status('done','Done','DONE');
const review = status('review','Code Review','IN_PROGRESS');
const data = {
  statuses:[progress,done],
  workflows:[{ id:'default',name:'Default',statuses:[progress,done].map(s=>({statusReference:s.id})),
    transitions:[{id:'1',type:'INITIAL',name:'Create',toStatusReference:progress.id},
      {id:'11',type:'GLOBAL',name:'In Progress',toStatusReference:progress.id},
      {id:'21',type:'GLOBAL',name:'Done',toStatusReference:done.id}] }],
};

// Local preview keeps the same orchestration, graph transformation and checks as Jira.
export function workflowPreview(jira, projects) {
  const schemes = new Map();
  const graphs = new Map([['default',describe(data)]]);
  const defaults = { id:'original', defaultWorkflow:{id:'default',name:'Default'},workflowsForIssueTypes:[] };
  const sources = new Map();
  const project = id => projects.get(id) || sources.get(id);
  const scheme = id => schemes.get(String(project(id).source?.schemes?.workflowScheme)) || defaults;
  function read(id,type) {
    const s = scheme(id);
    const value = graphs.get(s.workflowsForIssueTypes.find(t=>t.issueTypeIds.includes(type))?.workflow.id || s.defaultWorkflow.id);
    return { ...value, scheme:structuredClone(s), fingerprint:digest([s.id,s.version,value.hash]) };
  }
  function lookup(p,id) {
    const item = projects.get(p.id)?.items.find(i=>i.id===id);
    if (!item) throw Error('Missing sample.');
    const graph = read(p.id,item.typeId);
    const current = graph.statuses.find(s=>s.name===item.status);
    const mapped = graph.workflow.transitions.filter(t => t.type==='GLOBAL' ||
      t.links?.some(l=>l.fromStatusReference===current.id)).map(t=>({ to:graph.statuses.find(s=>s.id===t.toStatusReference) }));
    const value = s => ({ ...s, statusCategory:{key:s.id==='done'?'done':'indeterminate'} });
    return { item, status:value(current), transitions:mapped.map((t,i)=>({id:String(i+1),to:value(t.to)})) };
  }
  jira.workflows = {
    reviewStatus:async()=>review,
    scheme:async id=>scheme(id), read:async(id,type)=>read(id,type),
    graph:async w=>graphs.get(w.id),
    create:async(g,name,marker,add)=>{
      const payload=createPayload(g,name,marker,add,review);
      const id=randomUUID();
      payload.workflows[0].id=id;
      graphs.set(id,describe(payload));
      return {id,name};
    },
    cloneScheme:async(s,type,workflow,name,marker)=>{
      const id=String(schemes.size+1);
      schemes.set(id,{...structuredClone(defaults),id,name,description:marker,version:1,
        workflowsForIssueTypes:workflow?[{issueTypeIds:[type],workflow}]:[]});
      return id;
    },
    attach:async(id,workflowScheme)=>{projects.get(id).source={schemes:{workflowScheme}};},
    assign:async(p,original,type,workflow)=>{
      const s=scheme(p.id);
      if(s.id!==p.schemeId || s.version!==original.version) throw Error('Source drift.');
      s.workflowsForIssueTypes=workflow.id===s.defaultWorkflow.id ? [] : [{issueTypeIds:[type],workflow}];
      s.version++;
    },
    options:async(p,id)=>{
      const {item,status,transitions}=lookup(p,id);
      return {key:item.key,status,transitions,type:item.typeId};
    },
    transition:async(p,id,start,t)=>{
      const {item,status,transitions}=lookup(p,id);
      if (start!==status.id || !transitions.some(v=>v.id===t.id && v.to.id===t.to.id)) throw Error('Transition changed.');
      item.status=t.to.name;
    },
    move:async(p,id,target)=>{
      const {item,status,transitions}=lookup(p,id);
      if(status.id===target)return;
      const next=transitions.find(t=>t.to.id===target);
      if(!next)throw Error('Unavailable transition.');
      item.status=next.to.name;
    },
    dropScheme:async id=>schemes.delete(id),
    dropWorkflow:async id=>graphs.delete(id),
  };
  const create=jira.create, source=jira.source, seed=jira.seed;
  jira.accessible=async()=>new Set([...projects.keys(),...sources.keys()]);
  jira.create=async data=>{
    const id=await create(data);
    projects.get(id).issueTypes=types;
    return id;
  };
  jira.source=async key=>{
    const p=[...projects.values()].find(p=>p.key===key);
    if (p) return { id:p.id,key,schemes:{...p.source?.schemes} };
    if (!sources.has(key)) sources.set(key,{key,id:key,source:{schemes:{
      workflowScheme:'original',issueTypeScreenScheme:'standard',issueTypeScheme:'types',permissionScheme:0,
    }}});
    return {...await source(key),id:key,schemes:{...sources.get(key).source.schemes}};
  };
  jira.settings = {
    async read(p, prior) {
      const associations = {workflowScheme:'original',...project(p.id).source?.schemes,...prior};
      const ws = associations.workflowScheme === 'original' ? defaults : schemes.get(associations.workflowScheme);
      const workflowMap = { default:ws.defaultWorkflow.id };
      for (const g of ws.workflowsForIssueTypes) for (const t of g.issueTypeIds) workflowMap[t] = g.workflow.id;
      const workflows = Object.fromEntries(Object.values(workflowMap).map(id => [id,graphs.get(id).workflow]));
      return structuredClone({ workflowMap, workflows, workflowScheme:ws, schemes:associations,
        statuses:[progress,review,done], statusNames:{progress:progress.name,done:done.name,review:review.name},
        screenMap:{default:'main'}, screenSchemes:{main:{default:'screen'}}, screens:{screen:[{name:'Fields',fields:['summary']}]},
        types:{issueTypeIds:['story','bug']}, permissions:[] });
    },
    async build(src, job) {
      job.workflows = {};
      for (const id of Object.keys(src.workflows))
        job.workflows[id] = await jira.workflows.create(graphs.get(id), job.label + id, job.marker, false);
      const workflowScheme = await jira.workflows.cloneScheme(src.workflowScheme,null,null,job.label,job.marker);
      const ws = schemes.get(workflowScheme);
      ws.defaultWorkflow = job.workflows[src.workflowMap.default];
      ws.workflowsForIssueTypes = src.workflowScheme.workflowsForIssueTypes.map(g =>
        ({issueTypeIds:g.issueTypeIds,workflow:job.workflows[g.workflow.id]}));
      job.schemes = { workflowScheme, issueTypeScreenScheme:randomUUID(), issueTypeScheme:randomUUID(),permissionScheme:randomUUID() };
      return true;
    },
    async attach(p, part, job) {
      if (part !== 'workflows') throw Error('Preview supports workflow deployment only.');
      project(p.id).source.schemes.workflowScheme = job.schemes.workflowScheme;
    },
    cleanup:async()=>[],
  };
  jira.seed=async(p,items)=>{
    const result=await seed(p,items);
    for(const [index,item] of p.items.entries()){
      const type=types.find(t=>t.id===items[index].type);
      if(type) Object.assign(item,{typeId:type.id,type:type.name,status:progress.name});
    }
    return result;
  };
}
