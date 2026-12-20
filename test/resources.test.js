import assert from 'node:assert/strict';
import test from 'node:test';
import { catalog, projectResources, resourceChanges } from '../src/resources.js';

test('only a form design crosses projects and a published original cannot be overwritten', async () => {
  const design = {settings:{name:'Intake'},questions:{},layout:[],sections:{},conditions:{}};
  const writes = [];
  const client = projectResources(async (method,path,body) => {
    if (method === 'GET') return path.endsWith('/form') ? [{id:'template'}] :
      {id:'template',design,publish:{portal:{portalRequestTypeIds:[100]}},answers:{ignored:true}};
    writes.push({method,path,body});
    return {id:'new'};
  });
  const [template] = await client.list({id:'100'},'forms');
  const copy = {id:'101'};
  await client.write(copy,'forms',template);
  assert.deepEqual(writes,[{method:'POST',path:'/forms/project/101/form',body:{design}}]);
  const edit = {...template,id:'new',hash:'edited',published:false};
  const links = [{sourceId:'template',copyId:'new',name:'Intake',hash:template.hash}];
  const result = resourceChanges('forms',links,[template],[edit]);
  assert.equal(result.changes.length,0);
  assert.equal(result.skipped[0].reason,'Published source form');
  await assert.rejects(client.write({id:'100'},'forms',edit,template),/Unsupported/);
  assert.equal(writes.length,1);
});

test('older mirrors do not promote unrelated feature defaults, locked switches or other projects', async () => {
  const original = {id:'1'}, copy = {id:'2'};
  let enabled = false;
  const client = projectResources(async (_,path) => {
    const projectId = path.includes('/1/') ? original.id : copy.id;
    const item = {projectId,feature:'jsw.classic.calendar',localisedName:'Calendar',
      state:projectId === '1' || enabled ? 'ENABLED' : 'DISABLED',toggleLocked:false};
    return {features:[item,{...item,feature:'jsw.classic.backlog',toggleLocked:true},
      {...item,feature:'jsw.classic.board',prerequisites:['managed']},{...item,projectId:'100'}]};
  });
  const c = catalog(client,async()=>{});
  const s = {source:original,copy,def:{watch:['features']}};
  await c.startFeatures(s);
  assert.equal(s.links.features.length,1);
  assert.deepEqual((await c.plan(s)).changes,[]);
  enabled = true;
  assert.deepEqual((await c.plan(s)).changes,[]);
});

test('missing access to a project resource is reported separately from an empty result', async () => {
  const client = {list: async () => {throw Object.assign(Error('Forbidden'),{status:403});}};
  const c = catalog(client,async()=>{});
  const s = {source:{id:'1'},copy:{id:'2'},def:{watch:['forms']},clone:{}};
  assert.equal(await c.prepare(s),true);
  assert.deepEqual(s.omitted,['forms']);
  assert.deepEqual(await c.inventory(s),{forms:null});
  const plan = await c.plan(s);
  assert.equal(plan.changes.length,0);
  assert.match(plan.skipped[0].reason,/access/);
});

test('new resources never overwrite a name collision or remove a source object', () => {
  const source = [{id:'1',name:'Alpha',hash:'a'},{id:'2',name:'Old',hash:'b'}];
  const links = [{name:'Old',sourceId:'2',copyId:'5',hash:'b'}];
  const copy = [{id:'3',name:'ALPHA',hash:'edited'},{id:'4',name:'Archive',hash:'c',blocked:'Released or archived'}];
  const {changes,skipped} = resourceChanges('versions',links,source,copy);
  assert.deepEqual(changes,[]);
  assert.deepEqual(skipped.map(s => s.reason),['Name already used on source','Released or archived','Source deletions are excluded']);
});

function serviceProject() {
  const s = {owner:'creator',source:{key:'FAC',type:'service_desk',id:'100'},copy:{key:'SXABC',id:'200'},
    clone:{},def:{watch:['components']}};
  const component = (id,project,lead,name) => ({id,project:project.key,projectId:Number(project.id),name,
    description:'Jira template',assigneeType:'UNASSIGNED',isAssigneeTypeValid:true,lead:{accountId:lead}});
  const names = ['Office','Access','Equipment'];
  const original = names.map((name,i) => component('1'+i,s.source,'original',name));
  const current = names.map((name,i) => component('2'+i,s.copy,s.owner,name));
  const writes = [];
  const request = async (method,path,body) => {
    if (method === 'GET' && path.includes('/project/')) {
      const rows = path.includes('/100/') ? original : current;
      return {isLast:true,values:structuredClone(rows)};
    }
    const item = current.find(c => path.endsWith('/component/'+c.id));
    assert.ok(item,'Only use scratch component IDs');
    if (method === 'GET') return structuredClone(item);
    assert.equal(method,'PUT');
    writes.push({id:item.id,body});
    item.lead = body.leadAccountId ? {accountId:body.leadAccountId} : null;
    return structuredClone(item);
  };
  return {s,request,original,current,writes};
}

test('FAC resumes a populated service project, fixes only the three leads and pairs exact IDs',async () => {
  const {s,request,original,current,writes}=serviceProject();
  const before=structuredClone(original);
  const client=projectResources(request);
  const setup=catalog(client,async()=>{});
  assert.equal(await setup.prepare(s),true);
  assert.deepEqual(writes,current.map(c => ({id:c.id,body:{leadAccountId:'original'}})));
  assert.deepEqual(s.links.components.map(c => [c.sourceId,c.copyId]),[['10','20'],['11','21'],['12','22']]);
  assert.deepEqual(original,before);
  assert.deepEqual(await setup.plan(s),{changes:[],skipped:[]});
  assert.equal(s.copyWarnings,undefined);
  assert.equal(await setup.prepare(s),true);
  assert.equal(writes.length,3);
  current[1].description='New description';
  const changed=await setup.plan(s);
  assert.deepEqual(changed.changes.map(c => [c.key,c.sourceId]),[['components/21','11']]);
});

test('a conflict or rejected lead does not block other components or become deployable after a rename',async () => {
  const {s,request,current,writes}=serviceProject();
  current[0].description='Edited while setting up';
  const client=projectResources(async(method,path,body)=>{
    if (method==='PUT' && path.endsWith('/21')) throw Object.assign(Error('Invalid lead'),{status:400});
    return request(method,path,body);
  });
  const setup=catalog(client,async()=>{});
  assert.equal(await setup.prepare(s),true);
  assert.deepEqual(writes.map(w=>w.id),['22']);
  assert.deepEqual(s.links.components.map(c=>c.copyId),['22']);
  assert.deepEqual(s.copyWarnings.map(w=>w.name),['Office','Access']);
  current[0].name='Renamed';
  assert.equal((await setup.inventory(s)).components.filter(r=>r.excluded).length,2);
  const plan=await setup.plan(s);
  assert.equal(plan.skipped.length,2);
  assert.deepEqual(plan.changes,[]);
});

test('a mismatched project ID blocks any component repair',async () => {
  const {s,request,writes}=serviceProject();
  const client=projectResources(async(method,path,body)=>{
    const result=await request(method,path,body);
    if (path.endsWith('/component/20')) result.projectId=100;
    return result;
  });
  await assert.rejects(catalog(client,async()=>{}).prepare(s),/expected project/);
  assert.equal(writes.length,0);
});

test('a saved component receipt survives lost verification and a stale project listing without a second POST',async () => {
  const {s,original,current,request}=serviceProject();
  original.length=1;
  current.length=0;
  let posts=0, persisted;
  const client=projectResources(async(method,path,body)=>{
    if (method==='POST') { posts++;return {id:'99'}; }
    if (path.endsWith('/component/99')) throw Error('Interrupted');
    return request(method,path,body);
  });
  const persist=async state=>{persisted=structuredClone(state);};
  await assert.rejects(catalog(client,persist).prepare(s),/Interrupted/);
  assert.equal(persisted.componentWrite.id,'99');
  let reads=0;
  client.component=async(p,id)=>{
    if (!reads++) throw Object.assign(Error('Indexing'),{status:404});
    return {...(await client.list(s.source,'components'))[0],id};
  };
  const restored=structuredClone(persisted);
  assert.equal(await catalog(client,persist).prepare(restored),true);
  assert.equal(posts,1);
  assert.equal(restored.componentWrite,undefined);
  assert.equal(restored.links.components[0].copyId,'99');
});

test('a lost creation response is reconciled from the scratch list without replaying POST',async () => {
  const {s,request,current,original}=serviceProject();
  original.length=1;
  current.length=0;
  let posts=0,persisted;
  const client=projectResources(async(method,path,body)=>{
    if (method==='POST') {
      posts++;
      current.push({...original[0],id:'99',project:s.copy.key,projectId:Number(s.copy.id)});
      throw Error('Lost response');
    }
    return request(method,path,body);
  });
  const setup=catalog(client,async state=>{persisted=structuredClone(state);});
  await assert.rejects(setup.prepare(s),/Lost response/);
  const restored=structuredClone(persisted);
  assert.equal(await setup.prepare(restored),true);
  assert.equal(posts,1);
  assert.equal(restored.links.components[0].copyId,'99');
  assert.equal(restored.componentWrite,undefined);
});

test('a service template with no original lead clears the scratch default, preserving assignment policy',async () => {
  const {s,request,current,original,writes}=serviceProject();
  delete original[0].lead;
  original.length=current.length=1;
  const setup=catalog(projectResources(request),async()=>{});
  assert.equal(await setup.prepare(s),true);
  assert.deepEqual(writes,[{id:'20',body:{leadAccountId:''}}]);
  assert.equal(current[0].assigneeType,'UNASSIGNED');
  assert.deepEqual((await setup.plan(s)).changes,[]);
});

test('generated JSM survey records are never read as templates or written, even through a stale plan',async () => {
  const prefix='SURVEY-11111111-2222-4333-8444-555555555555';
  const name=prefix.repeat(2);
  const project={key:'FAC',id:'123'};
  const rows=[{id:'1',name},{id:'2',name:prefix},{id:'3',name:'Survey'},{id:'4',name:'Survey-2026'}];
  const reads=[];
  const client=projectResources(async (method,path) => {
    assert.equal(method,'GET');
    if (path.endsWith('/form')) return rows;
    const id=path.split('/').at(-1);
    reads.push(id);
    return {id,design:{settings:{name:rows.find(r=>r.id===id).name},questions:{},layout:[]}};
  });
  const listed=await client.list(project,'forms');
  assert.deepEqual(reads,['3','4']);
  assert.deepEqual(listed.filter(v=>!v.blocked).map(v=>v.name),['Survey','Survey-2026']);
  for (const row of [{name},{body:{design:{settings:{name}}}}])
    await assert.rejects(client.write(project,'forms',row),/Surveys/);
  await assert.rejects(client.write(project,'forms',listed[2],{id:'1',name}),/Surveys/);
  const options={source:project,copy:{id:'234'},def:{watch:['forms']},release:{}};
  await assert.rejects(catalog(client,async()=>{}).apply(options,{kind:'forms',name,id:'1'}),/Surveys/);
  const {changes,skipped}=resourceChanges('forms',[],[],listed);
  assert.deepEqual(changes.map(c=>c.name),['Survey','Survey-2026']);
  assert.equal(skipped.length,1);
  assert.doesNotMatch(JSON.stringify(skipped),/11111111/);
});
