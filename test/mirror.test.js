import test from 'node:test';
import assert from 'node:assert/strict';
import { sample, testOperator } from './operator.js';
import { parseDefinition } from '../src/definition.js';
import { memory } from './store.js';
import { simulatedJira } from './preview.js';
import { jiraClient } from '../src/jira.js';
import { gitSync } from '../src/sync.js';
import { spaces } from '../src/spaces.js';
import { snapshot } from '../src/settings.js';

const definition = 'name: isolated\nmirror: PLAT\nseed: {jql: key = PLAT-12, limit: 1}';

async function setup({connected=false,saveFirst=false} = {}) {
  const site = simulatedJira();
  const store = memory();
  const files = new Map();
  let head = 'base';
  const calls = [];
  const gh = {
    repoId:23,repo:'team/config',installationId:2,
    head:async branch => branch === 'main' ? 'base' : head,
    read:async (sha,file) => files.get(file) ?? null,
    branch:async name => calls.push(['branch',name]),
    commit:async (name,expected,changes) => {
      assert.equal(expected,head);
      assert.match(name,/^scratch\/PLAT-12-/);
      for (const [path,value] of changes) files.set(path,value);
      calls.push(['commit',name]);
      head += 'x';
      return head;
    },
  };
  const git = connected && gitSync({store,app:{installationId:2}, client:async options =>
    options.discover ? {repositories:[gh.repo]} : gh});
  const {run} = spaces({ ...site, store, git });
  if (git) {
    const result = await run('connect',{project:'PLAT',repo:gh.repo});
    assert.equal(result.links[0].repo,gh.repo);
  }
  const plan = await run('plan',{definition});
  if (saveFirst) {
    await run('save',plan);
    await run('save',plan);
    assert.equal(files.size,1);
  }
  let row = await run('apply',plan);
  const call = (operation, args) => run(operation,{spaceId:row.spaceId,key:row.key,...args});
  for(let i=0;row.step && i<20;i++) row=await call('resume');
  assert.equal(row.mirror,true);
  assert.equal(row.status,'ready');
  return {...site,run,call,row,calls,gh,store,files};
}

test('Design accepts the default scheme ID zero and rejects absent or malformed IDs', async () => {
  let permission = 0;
  const jira = jiraClient(async (_,path) => {
    if (path.endsWith('/permissionscheme')) return {id:permission};
    if (path.endsWith('/DESIGN')) return {id:'11',key:'DESIGN',style:'classic',projectTypeKey:'business'};
    return {values:[{workflowScheme:{id:123},issueTypeScreenScheme:{id:'32'},issueTypeScheme:{id:45}}]};
  });
  assert.equal((await jira.source('DESIGN')).schemes.permissionScheme,0);
  for (permission of [undefined,null,'',false,'-1','bad']) await assert.rejects(jira.source('DESIGN'),/permission scheme/);
});

test('unconnected mirror previews the bound source and deploys without touching the old scheme', async () => {
  const {jira,run,call,row,user} = await setup();
  const initial = await jira.workflows.scheme('PLAT');
  assert.deepEqual((await call('deployPlan')).parts,[]);
  await call('change');
  await assert.rejects(call('deployPlan'),/checks/);
  await call('test');
  const plan = await call('deployPlan');
  assert.equal(plan.source,'PLAT');
  assert.deepEqual(plan.parts,['workflows']);
  const approval = { planId:plan.planId,confirm:true };
  await assert.rejects(call('deploy',{...approval,sourceKey:'OTHER'}),/destination/);
  await assert.rejects(call('deploy',{...approval,confirm:false}),/confirm/);
  await assert.rejects(call('deploy',{...approval,planId:'old'}),/Preview/);
  user.id = 'other';
  await assert.rejects(call('deploy',approval),/creating Jira admin/);
  user.id = 'local';
  let result;
  for (let i=0;i<10;i++) {
    result=await call('deploy',approval);
    if (!result.releasing) break;
  }
  assert.equal(result.deployed.source,'PLAT');
  assert.equal(initial.workflowsForIssueTypes.length,0);
  assert.deepEqual((await call('deployPlan')).parts,[]);
  assert.equal((await run('list'))[0].key,row.key);
  await call('destroy');
  assert.ok((await jira.workflows.read('PLAT','story')).review);
});

test('source drift and permission changes require independent safeguards', async () => {
  const {call,jira,row} = await setup();
  const read = jira.settings.read;
  let drift=false;
  jira.settings.read = async p => {
    const data = await read(p);
    if (p.key === row.key || drift) data.permissions.push({permission:'BROWSE_PROJECTS',holder:{type:'projectRole'}});
    return data;
  };
  const plan = await call('deployPlan');
  assert.deepEqual(plan.parts,['permissions']);
  const approval = {planId:plan.planId,sourceKey:plan.source,confirm:true};
  await assert.rejects(call('deploy',approval),/Separate permission approval/);
  await assert.rejects(call('deploy',{...approval,confirmPermissions:'true'}),/Separate permission approval/);
  drift=true;
  await assert.rejects(call('deploy',{...approval,confirmPermissions:true}),/source changed/);
  drift=false;
  assert.ok((await call('deploy',{...approval,confirmPermissions:true})).releasing);
  await assert.rejects(call('deploy',approval),/Separate permission approval/);
});

test('GitHub connection is admin-only. Repeated saves make one branch and commit only changes', async () => {
  const {call,run,calls,user,files,gh} = await setup({connected:true,saveFirst:true});
  await call('change');
  await call('test');
  const saved = await call('save');
  assert.ok(saved.sync.committed);
  assert.equal((await call('save')).sync.committed,false);
  assert.deepEqual(calls.map(c=>c[0]),['branch','commit','commit']);
  assert.equal(new Set(calls.map(c=>c[1])).size,1);
  assert.match(files.get('projects/plat/workflows.yml'),/Code Review/);
  assert.doesNotMatch([...files.values()].join(''),/Sign-in timeout|accountId|scratchspace:/);
  gh.head = async () => { throw Error('Offline'); };
  await assert.rejects(call('save'),/Saved locally.*Offline/);
  assert.equal((await run('home')).definitions[0].name,'isolated');
  user.admin=false;
  await assert.rejects(run('connections'),/Administer Jira/);
  await assert.rejects(run('connect',{project:'PLAT',repo:null}),/Administer Jira/);
  user.admin=true;
  assert.deepEqual((await run('connect',{project:'PLAT',repo:null})).links,[]);
  assert.equal((await call('save')).sync,undefined);
});

test('screen field order and approval rules affect deployment fingerprints', async () => {
  const {jira}=await setup();
  const data=await jira.settings.read({id:'PLAT',key:'PLAT'});
  const before=snapshot(data);
  data.screens.screen[0].fields.push('priority');
  assert.notEqual(snapshot(data).hashes.screens,before.hashes.screens);
  data.workflows.default.statuses[0].approvalConfiguration={exclude:['assignee']};
  assert.notEqual(snapshot(data).hashes.workflows,before.hashes.workflows);
});

test('watch filters Git and deployment but preserves edits made while unchecked', async () => {
  assert.throws(()=>parseDefinition('name: x\nwatch: [automation]'),/mirror/);
  assert.throws(()=>parseDefinition('name: x\nmirror: PLAT\nwatch: [unknown]'),/supported/);
  assert.deepEqual(parseDefinition('name: x\nmirror: PLAT\nwatch: [automation, types, types]').watch,['types','automation']);
  const {call,jira,row,user,files}=await setup({connected:true});
  await assert.rejects(call('watch',{categories:[]}),/at least/);
  user.id = 'other';
  await assert.rejects(call('watch',{categories:['types']}),/creating Jira admin/);
  user.id = 'local';
  await call('watch',{categories:'workflows'});
  const read = jira.settings.read;
  jira.settings.read = async p => {
    const data = await read(p);
    if (p.key === row.key) data.permissions.push({permission:'BROWSE_PROJECTS',holder:{type:'projectRole'}});
    return data;
  };
  await call('change');
  await call('test');
  await call('save');
  assert.ok(files.has('projects/plat/workflows.yml'));
  assert.equal(files.size,2);
  const plan = await call('deployPlan');
  assert.deepEqual(plan.parts,['workflows']);
  for(let i=0;i<12;i++) if (!(await call('deploy',{planId:plan.planId,confirm:true})).releasing) break;
  await call('watch',{categories:['permissions']});
  assert.deepEqual((await call('deployPlan')).parts,['permissions']);
});

test('Save commits a scrubbed inventory when connected. Deploy never reads or writes Automation', async () => {
  const {call,store,row,files,user} = await setup({connected:true});
  const worker = testOperator(store);
  await call('watch',{categories:'workflows,automation'});
  const offline = await call('save');
  assert.equal(offline.sync.inventorySkipped,true);
  assert.ok(!files.has('projects/plat/automation.yml'));
  assert.deepEqual(await worker.poll(),[]);
  const item = {...sample,value:'secret email body',actor:'private'};
  assert.ok((await call('save')).waitingForAutomation);
  const [job] = await worker.poll();
  assert.equal(job.copy.key,row.key);
  assert.equal(job.source,undefined);
  assert.ok((await worker.process(job,[item])).accepted);
  assert.ok((await call('save')).sync.committed);
  const inventory = files.get('projects/plat/automation.yml');
  assert.match(inventory,/Log new bugs/);
  assert.doesNotMatch(inventory,/secret email body|private|019abcde/);
  assert.equal((await call('report')).automation.rules[0].value,undefined);
  user.id = 'other';
  assert.equal((await call('report')).automation,undefined);
  user.id = 'local';
  assert.deepEqual((await call('deployPlan')).parts,[]);
  await call('change');
  await call('test');
  const preview = await call('deployPlan');
  assert.deepEqual(preview.parts,['workflows']);
  const args = {planId:preview.planId,confirm:true};
  let result;
  for (let i=0;i<12;i++) {
    result=await call('deploy',args);
    if (!result.releasing) break;
  }
  assert.deepEqual(result.deployed.parts,['workflows']);
  assert.deepEqual(await worker.poll(),[]);
});

test('a mirror with a legacy Automation watch works without GitHub or the local worker', async () => {
  const {call}=await setup();
  await call('watch',{categories:'screens,automation'});
  assert.ok(!(await call('save')).waitingForAutomation);
  assert.deepEqual((await call('deployPlan')).parts,[]);
});

test('automation handoff rejects invalid signatures, expired messages and unsigned project overrides', async () => {
  const {store,call}=await setup();
  const {config,exchange,envelope,poll,finish} = testOperator(store);
  const signed = envelope({op:'poll'});
  await assert.rejects(exchange(config,{...signed,body:signed.body+' '}),/signature/);
  await assert.rejects(exchange({...config,owner:'other'},signed),/operator/);
  await assert.rejects(exchange(config,envelope({op:'poll',at:0})),/Expired/);
  await poll();
  await call('watch',{categories:'automation'});
  await call('scan');
  const [job] = await poll();
  assert.equal((await testOperator(store,'other').poll()).length,0);
  await finish(job,{error:'message containing raw credentials',sourceKey:'OTHER'});
  await assert.rejects(call('scan'),/sync failed/);
  assert.equal((await call('report')).space.source,'PLAT');
});

test('the live review mapping survives a lost response and deployment, then reverses without reopening a Done item', async () => {
  const {call,store,row,jira,run} = await setup();
  const key = 'review:' + row.spaceId;
  const previous = await store.get(key);
  await call('change',{enabled:true});
  const active = await store.get(key);
  await store.put(key,{...active,changed:false,test:null});
  assert.equal((await call('report')).space.changed,true);
  await assert.rejects(call('deployPlan'),/checks/);
  await call('test');
  const {planId,source} = await call('deployPlan');
  const input = {planId,sourceKey:source,confirm:true};
  await call('deploy',input);
  const resumed = spaces({jira,store});
  const again = (op,data) => resumed.run(op,{spaceId:row.spaceId,key:row.key,...data});
  await store.lock(key,async () => assert.equal((await again('report')).space.releasing,true));
  assert.equal((await again('deployPlan')).planId,planId);
  for (let i=0;i<12;i++) if (!(await again('deploy',input)).releasing) break;
  assert.ok((await call('report')).space.changed);
  const after = await store.get(key);
  delete after.promotedReview;
  await store.put(key,{...after,story:null,changed:false,test:null});
  assert.equal((await call('report')).space.workType,previous.story.name);
  await call('change',{enabled:false});
  const state = await call('report');
  assert.equal(state.space.changed,false);
  assert.equal(state.items[0].status,'Done');
  const undo = await call('deployPlan');
  assert.match(undo.reviewWarning,/In Progress/);
  await assert.rejects(call('deploy',{...input,planId:undo.planId}),/Confirm the Code Review/);
  assert.ok((await run('list')).length);
});

test('preview, local YAML, Git and selective deployment reflect resources created after setup', async () => {
  const {call,run,row,jira,files,store} = await setup({connected:true});
  const copy = (await store.get('review:'+row.spaceId)).copy;
  const created = [];
  const definitions = [
    {name:'Payments',id:'22',body:{description:'Internal text'},hash:'aaaa'},
    {name:'Search',id:'23',body:{description:'Different'},hash:'bbbb'},
  ];
  const form = {name:'Feedback',id:'template',hash:'form1',body:{design:{questions:{secret:'Private content'}}}};
  jira.resources.list = async (p,k) => {
    if (p.id === copy.id) return k === 'components' ? definitions : k === 'forms' ? [form] : [];
    return created.filter(i => i.kind === k);
  };
  jira.resources.write = async (p,k,v) => {
    assert.equal(p.key,'PLAT');
    created.push({...v,kind:k,id:'new-'+v.id});
    return 'new-'+v.id;
  };
  assert.equal((await call('report')).resources.length,3);
  await call('save');
  const yaml = (await run('snapshot',{name:row.name})).yaml;
  assert.match(yaml,/Feedback/);
  assert.doesNotMatch(yaml,/Private content/);
  assert.match(files.get('projects/plat/components.yml'),/Payments/);
  assert.doesNotMatch(files.get('projects/plat/forms.yml'),/Private content/);
  const plan = await call('deployPlan');
  assert.deepEqual(plan.parts,['components','forms']);
  const input = {planId:plan.planId,confirm:true,sourceKey:'PLAT'};
  await assert.rejects(call('deploy',{...input,selected:['components/999']}),/Choose changes/);
  const pick = {...input,selected:['components/22']};
  assert.equal((await call('deploy',pick)).releasing,true);
  assert.deepEqual((await call('deployPlan')).changes.map(v=>v.name),['Payments']);
  assert.equal((await call('deploy',pick)).releasing,false);
  assert.deepEqual(created.map(i=>i.name),['Payments']);
  assert.deepEqual((await call('deployPlan')).changes.map(v=>v.name),['Search','Feedback']);
  definitions[0].hash = 'changed';
  created[0].hash = 'other';
  const next = await call('deployPlan');
  assert.equal(next.skipped[0].reason,'Source changed');
  assert.equal(next.changes.length,2);
  await call('destroy');
  assert.equal((await run('snapshot',{name:row.name})).yaml,yaml);
  await run('unsave',{name:row.name});
  await assert.rejects(run('snapshot',{name:row.name}),/Save this mirror/);
});

test('a lost project resource response is verified on resume instead of creating a duplicate', async () => {
  const {call,jira} = await setup();
  const version = {name:'Beta',hash:'beta',id:'1',body:{name:'Beta'}};
  const source = [];
  jira.resources.list = async (p,k) => k !== 'versions' ? [] : p.id === 'PLAT' ? source : [version];
  jira.resources.write = async () => {
    source.push({...version,id:'3'});
    throw Error('Connection interrupted');
  };
  const plan = await call('deployPlan');
  const approval = {planId:plan.planId,confirm:true,sourceKey:plan.source};
  await call('deploy',approval);
  await assert.rejects(call('deploy',approval),/interrupted/);
  assert.equal((await call('deployPlan')).canDiscard,false);
  assert.equal((await call('deploy',approval)).releasing,false);
  assert.equal(source.length,1);
  assert.deepEqual((await call('deployPlan')).parts,[]);
});
