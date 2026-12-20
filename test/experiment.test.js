import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {memory} from './store.js';
import {simulatedJira} from './preview.js';
import {spaces} from '../src/spaces.js';
import {payloadStore} from '../src/storage.js';
import {parameters,selection} from '../cli/tools.mjs';

const day = 86400000;
function site() {
  const store = memory();
  const {jira,user,projects} = simulatedJira();
  const clock = {time:Date.now()};
  const {run,sweep} = spaces({jira,store,now:() => clock.time});
  const create = async (name='play') => {
    const definition = 'name: ' + name + '\nmirror: PLAT\nseed: {jql: key = PLAT-12, limit: 1}\n' +
      'checks: [{name: Complete, jql: statusCategory = Done, expect: 1}]';
    const preview = await run('plan',{definition});
    let row = await run('apply',preview);
    const call = (op,args) => run(op,{spaceId:row.spaceId,key:row.key,...args});
    for (let i=0;row.step && i<24;i++) row = await call('resume');
    assert.equal(row.status,'ready');
    return {call,row};
  };
  const point = async () => {
    const [r] = (await run('home')).recoveries;
    const args = {sourceId:r.source.id,id:r.id,sourceKey:r.source.key};
    const plan = await run('undoPlan',args);
    const undo = more => run('undo',{...args,confirm:true,planId:plan.planId,...more});
    return {plan,undo};
  };
  return {store,run,create,point,user,jira,projects,clock,sweep};
}
async function publish(call) {
  const plan = await call('deployPlan');
  const input = {planId:plan.planId,sourceKey:plan.source,confirm:true};
  for (let i=0;i<15;i++) if (!(await call('deploy',input)).releasing) return;
  assert.fail('Deployment never completed');
}
async function passed(call) {
  await call('change',{enabled:true});
  await call('test');
}

test('interrupted mirror project creation can resume or clean up without repeating the POST',async () => {
  for (const resume of [true,false]) {
    const {create,jira,run,projects,store} = site();
    const send = jira.create;
    let posts = 0, visible = false;
    jira.create = async input => {
      posts++;
      await send(input);
      throw Error('Lost creation response');
    };
    jira.findCreated = async (p,owner) => {
      const actual = [...projects.values()].find(v => v.key === p.key);
      assert.ok(actual.marker === p.marker && actual.owner === owner);
      return visible ? actual.id : null;
    };
    await assert.rejects(create(),/Lost creation response/);
    const [row] = await run('list');
    const target = {spaceId:row.spaceId,key:row.key};
    assert.equal(row.step,'project');
    if (resume) {
      await assert.rejects(run('resume',target),/has not confirmed/);
      visible = true;
      assert.equal((await run('resume',target)).step,'verify');
    } else {
      // The first observed 502 left an older record without this flag.
      const record = await store.get('review:' + row.spaceId);
      delete record.copy.creating;
      await store.put('review:' + row.spaceId,record);
      visible = true;
    }
    assert.equal(posts,1);
    await run('destroy',target);
    assert.equal(projects.size,0);
  }
});

test('a refused Jira switch is verified, reported separately and never appears in recovery',async () => {
  const {create,jira,point} = site();
  const read = jira.source;
  jira.source = async key => ({...await read(key),type:'software'});
  const feature = (name,state='DISABLED') => ({
    id:'jsw.classic.' + name,name,body:{state},hash:state,
  });
  const original = [feature('code'),feature('goals')];
  const scratch = structuredClone(original);
  jira.resources.list = async (p,kind) => kind === 'features' ? (p.id === 'PLAT' ? original : scratch) : [];
  const writes = [];
  jira.resources.write = async (p,kind,row) => {
    assert.equal(p.id,'PLAT');
    writes.push(row.name);
    if (row.name === 'code') throw Object.assign(Error('Item type not allowed'),{status:403});
    original[1] = row;
    return row.id;
  };
  const {call} = await create();
  scratch[0] = feature('code','ENABLED');
  scratch[1] = feature('goals','ENABLED');
  await publish(call);
  const {space} = await call('report');
  assert.deepEqual(writes,['code','goals']);
  assert.deepEqual(space.deployed.changes,['goals']);
  assert.equal(space.deployed.rejected[0].key,'features/jsw.classic.code');
  const next = await call('deployPlan');
  assert.deepEqual(next.parts,[]);
  assert.equal(next.skipped[0].name,'code');
  assert.match((await call('compare')).rows[0].blocker,/does not allow/);
  const {plan} = await point();
  assert.deepEqual(plan.rows.map(r => r.key),['features/jsw.classic.goals']);
});

test('a rejected feature alone never produces verified changes, a checkpoint or a stuck job',async () => {
  const {create,jira,run} = site();
  const read = jira.source;
  jira.source = async key => ({...await read(key),type:'software'});
  const feature = {id:'jsw.classic.code',name:'Code',body:{state:'DISABLED'},hash:'a'};
  let edited = false, denied = true;
  jira.resources.list = async (p,k) => k === 'features' ?
    [edited && p.id !== 'PLAT' ? {...feature,body:{state:'ENABLED'},hash:'b'} : feature] : [];
  jira.resources.write = async () => {
    throw Object.assign(Error(denied ? 'Access denied' : 'Item type not allowed'),{status:403});
  };
  const {call} = await create();
  edited = true;
  await assert.rejects(publish(call),/Access denied/);
  assert.equal((await call('deployPlan')).continuing,true);
  denied = false;
  await publish(call);
  const {space} = await call('report');
  assert.equal(space.releasing,false);
  assert.deepEqual(space.deployed.parts,[]);
  assert.deepEqual(space.deployed.changes,[]);
  assert.equal(space.deployed.rejected.length,1);
  assert.deepEqual((await run('home')).recoveries,[]);
});

test('project opt-in, private developer, shared maintainer, revoked access and Jira admin are checked on the server',async () => {
  const {run,create,user,jira} = site();
  user.admin=false;
  await assert.rejects(create(),/team access/);
  await assert.rejects(run('access',{project:'PLAT',enabled:true}),/Administer Jira/);
  user.admin=true;
  const [policy] = await run('access',{project:'PLAT',enabled:true});
  user.admin=false;
  user.id='dev';
  const {call,row} = await create();
  assert.equal(row.role,'developer');
  assert.equal(row.canDeploy,false);
  assert.equal((await create()).row.spaceId,row.spaceId);
  await call('save');
  assert.match((await run('snapshot',{name:'play'})).yaml,/workflows/);
  await assert.rejects(call('change',{consent:true}),/Administer Jira/);
  await passed(call);
  await assert.rejects(call('deployPlan',{admin:true,role:'maintainer'}),/authorized/);
  user.id='lead';
  user.maintain=true;
  assert.deepEqual(await run('list'),[]);
  await assert.rejects(call('compare'),/access/);
  await assert.rejects(call('deployPlan'),/authorized/);
  user.id='dev';
  user.maintain=false;
  await call('share',{enabled:true});
  user.id='lead';
  user.maintain=true;
  const [visible] = await run('list');
  assert.equal(visible.key,row.key);
  assert.equal(visible.canDeploy,true);
  const report = await call('report');
  assert.equal(report.space.canManage,false);
  assert.equal(report.space.canDeploy,true);
  assert.equal(report.space.definition,undefined);
  await assert.rejects(call('destroy'),/authorized/);
  const read=jira.settings.read;
  jira.settings.read=async (p,...args) => {
    const data=await read(p,...args);
    if (p.key===row.key) data.permissions.push({permission:'ADMINISTER_PROJECTS',holder:{type:'projectRole'}});
    return data;
  };
  const preview = await call('deployPlan');
  assert.deepEqual(preview.parts,['workflows']);
  assert.equal(preview.skipped[0].kind,'permissions');
  await assert.rejects(call('deploy',{planId:preview.planId,confirm:true,confirmPermissions:true,selected:['permissions']}),/Choose/);
  await publish(call);
  assert.equal((await run('home')).recoveries.length,0);
  user.admin=true;
  await run('access',{...policy,project:'PLAT',enabled:false});
  assert.deepEqual((await call('deployPlan')).parts,['permissions']);
  user.admin=false;
  await assert.rejects(call('deployPlan'),/authorized/);
});

test('one caller is limited to three active mirrors on approved projects',async () => {
  const {run,create,user}=site();
  await run('access',{project:'PLAT',enabled:true});
  user.admin=false;
  const {call}=await create('one');
  await create('two');
  await create('three');
  await assert.rejects(create('four'),/three/);
  await call('destroy');
  await create('four');
});

test('live comparisons survive drift, failed checks, omitted categories and a new resource',async () => {
  const {create,jira}=site();
  const {call,row}=await create();
  assert.equal((await call('report')).checks[0].pass,false);
  assert.equal((await call('compare')).rows.length,0);
  await call('change');
  const changes=await call('compare',{changeKey:'workflows'});
  assert.equal(changes.rows[0].status,'Scratch changed');
  assert.match(changes.rows[0].blocker,/checks/);
  assert.match(changes.detail.right,/Code Review/);
  assert.doesNotMatch(changes.detail.left,/Code Review/);
  await call('test');
  await call('save');
  assert.equal((await call('report')).checks[0].pass,true);
  const read=jira.settings.read;
  jira.settings.read=async p=>{
    const data=await read(p);
    if (p.key==='PLAT') data.screens.screen[0].fields.push('priority');
    return data;
  };
  jira.resources.list=async(p,k)=>{
    if (k==='forms') throw Error('Access denied');
    return k==='components' && p.key===row.key ? [{name:'Payments',id:'99',body:{name:'Payments'},hash:'new'}] : [];
  };
  const current=await call('compare');
  assert.equal(current.sourceChanged,true);
  assert.equal(current.rows.find(r=>r.kind==='screens').status,'Source changed');
  assert.equal(current.rows.find(r=>r.kind==='components').operation,'Create');
  assert.equal(current.rows.find(r=>r.kind==='forms').status,'Unavailable');
  await assert.rejects(call('deployPlan'),/source changed/);
});

test('scratch exercises require seed membership, an available transition and matching status',async () => {
  const {create}=site();
  const {call}=await create();
  const itemId=(await call('report')).items[0].id;
  const inspect=() => call('exercise',{operation:'inspect',itemId});
  assert.equal((await inspect()).canFinishDirectly,true);
  await call('change');
  const state=await inspect();
  assert.equal(state.simulated,true);
  assert.equal(state.canFinishDirectly,false);
  const move={operation:'move',itemId,transitionId:state.available.find(v=>v.to==='Code Review').id,expectedStatus:state.status};
  await assert.rejects(call('exercise',{...move,itemId:'other'}),/seeded/);
  await assert.rejects(call('exercise',{...move,expectedStatus:'Done'}),/Starting status/);
  await assert.rejects(call('exercise',{...move,transitionId:'999'}),/available/);
  assert.equal((await call('exercise',move)).status,'Code Review');
  await assert.rejects(call('exercise',move),/Starting status/);
});

test('only one release can own the source, undo survives disposal and consumes the checkpoint',async () => {
  const {create,point,run,jira}=site();
  const {call}=await create();
  const other=await create('second');
  await passed(call);
  await passed(other.call);
  const plan=await call('deployPlan');
  await call('deploy',{planId:plan.planId,confirm:true});
  await assert.rejects(publish(other.call),/pending/);
  await publish(call);
  await call('destroy');
  const {plan:undoPlan,undo}=await point();
  assert.ok(undoPlan.review);
  await assert.rejects(undo(),/Code Review/);
  await assert.rejects(undo({planId:'stale'}),/Preview/);
  const valid = {confirmReview:true};
  assert.equal((await undo(valid)).pending,true);
  assert.deepEqual((await undo(valid)).restored,['workflows']);
  assert.equal((await jira.workflows.read('PLAT','story')).review,undefined);
  assert.equal((await run('home')).recoveries.length,0);
  await assert.rejects(undo(valid),/expired/);
});

test('recovery checks historical scheme hashes and the seven-day limit',async () => {
  const {create,jira,clock,point,sweep,store}=site();
  const {call}=await create();
  await passed(call);
  await publish(call);
  const {undo}=await point();
  const read=jira.settings.read;
  jira.settings.read=async(p,prior)=>{
    const data=await read(p,prior);
    if (prior) data.workflows.default.transitions[0].name='Altered';
    return data;
  };
  await assert.rejects(undo({confirmReview:true}),/previous workflows scheme changed/);
  clock.time+=8*day;
  await assert.rejects(undo({confirmReview:true}),/expired/);
  await sweep();
  assert.equal((await store.list('undo:')).length,0);
  assert.equal((await store.list('before:')).length,0);
  assert.equal((await store.list('chunk:')).length,0);
});

test('large native payloads split, verify, replace and clean up without keeping revisions',async () => {
  const store=memory(),payload=payloadStore(store);
  const value={text:randomBytes(400000).toString('base64')};
  await payload.put('example',value);
  assert.deepEqual(await payload.get('example'),value);
  const chunks=await store.list('chunk:');
  assert.ok(chunks.length>1 && chunks.every(c=>c.length<240*1024));
  const {blob}=await store.get('example');
  await store.delete('chunk:'+blob+':0');
  await assert.rejects(payload.get('example'),/Incomplete/);
  await payload.put('example',{small:true});
  assert.equal((await store.list('chunk:')).length,1);
  await payload.delete('example');
  assert.equal((await store.list('chunk:')).length,0);
});

test('agents fail closed on an older schema or changed selection',() => {
  const tool={name:'space-deploy',inputSchema:{properties:{planId:{}},required:['planId']}};
  assert.throws(()=>parameters(tool,{planId:'old',selected:'types'}),/does not support/);
  assert.throws(()=>parameters(tool,{}),/requires/);
  const plan={planId:'a',parts:['workflows','types']};
  assert.notEqual(selection(plan,'types'),selection(plan,undefined));
  assert.notEqual(selection(plan,'types'),selection(plan,'workflows'));
});

test('a rejected workflow preflight can be cancelled and does not lock the source',async () => {
  const {create,jira,store}=site();
  const {call}=await create();
  await passed(call);
  const attach=jira.settings.attach;
  jira.settings.attach=async()=>{throw Object.assign(Error('Migration required'),{beforeSwitch:true});};
  await assert.rejects(publish(call),/Migration/);
  assert.equal((await call('deployPlan')).canDiscard,true);
  await call('cancelDeploy');
  assert.deepEqual(await store.list('pending:'),[]);
  assert.deepEqual(await store.list('before:'),[]);
  jira.settings.attach=attach;
  await publish(call);
});

test('delegated configuration never reads or mutates issues with the app identity',async () => {
  const {jira,user}=simulatedJira();
  const forbidden=()=>assert.fail('Do not use the app to read or transition issues');
  const platform={...jira,pick:forbidden,readItems:forbidden,check:forbidden,seed:forbidden,
    workflows:{...jira.workflows,move:forbidden,options:forbidden,transition:forbidden}};
  const {run}=spaces({jira,platform,store:memory()});
  await run('access',{project:'PLAT',enabled:true});
  user.admin=false;
  jira.settings={read:forbidden};
  jira.create=forbidden;
  const definition='name: team\nmirror: PLAT\nseed: {jql: key = PLAT-12, limit: 1}';
  let row=await run('apply',await run('plan',{definition}));
  const call=(op,args)=>run(op,{spaceId:row.spaceId,key:row.key,...args});
  while (row.step) row=await call('resume');
  await passed(call);
  const {items}=await call('report');
  assert.equal(items[0].status,'Done');
  user.browse=false;
  await assert.rejects(call('watch',{categories:['workflows']}),/authorized/);
});

test('published FAC templates are clean on initial copy, with later publication changes visible',async () => {
  const {create,jira}=site();
  const original={id:'template',name:'Intake',hash:'design',published:true,body:{design:{questions:{}}}};
  const copy={...original,id:'private',published:false};
  jira.resources.list=async (p,kind)=>kind==='forms' ? [p.id==='PLAT' ? original : copy] : [];
  const {call}=await create();
  assert.deepEqual((await call('compare')).rows,[]);
  assert.deepEqual((await call('deployPlan')).parts,[]);
  original.published=false;
  assert.equal((await call('compare')).rows[0].kind,'forms');
});

const marker='SURVEY-11111111-2222-4333-8444-555555555555'.repeat(2);
const surveyRow={id:'marker',name:marker,hash:'placeholder',body:{design:{settings:{name:marker},questions:{}}}};

test('survey placeholders stay out of setup, snapshots and deploy while ordinary templates work',async () => {
  const {create,run,jira,store}=site();
  const source=[surveyRow], scratch=[];
  jira.resources.list=async(p,k)=>k==='forms' ? (p.id==='PLAT' ? source : scratch) : [];
  jira.resources.write=async (p,k,row)=>{
    assert.equal(p.id,'PLAT');
    assert.equal(row.name,'Survey');
    source.push({...row,id:'ordinary-source'});
    return 'ordinary-source';
  };
  const {call,row}=await create();
  assert.deepEqual((await call('compare')).rows,[]);
  scratch.push({...surveyRow,id:'scratch-marker'});
  const preview=await call('deployPlan');
  assert.deepEqual(preview.parts,[]);
  assert.match(preview.skipped[0].reason,/Surveys/);
  await assert.rejects(call('deploy',{planId:preview.planId,confirm:true,selected:['forms/scratch-marker']}),/Choose changes/);
  assert.equal((await store.list('pending:')).length,0);
  const report=await call('report');
  assert.match(report.space.surveyWarning,/Surveys/);
  assert.deepEqual(report.resources,[]);
  const comparison=await call('compare');
  assert.deepEqual(comparison.rows,[]);
  assert.match(comparison.surveyWarning,/Surveys/);
  scratch.push({id:'ordinary',name:'Survey',body:{design:{settings:{name:'Survey'}}},hash:'normal'});
  await call('save');
  const saved=await run('snapshot',{name:row.name});
  assert.match(saved.yaml,/Survey/);
  assert.doesNotMatch(saved.yaml,/11111111/);
  assert.deepEqual((await call('deployPlan')).changes.map(c=>c.name),['Survey']);
  await publish(call);
  assert.equal(source.length,2);
  assert.deepEqual((await call('report')).space.deployed.changes,['Survey']);
});

test('older survey deployments show a correction and preserve genuine changes in mixed receipts',async () => {
  const {create,run,store}=site();
  const {row,call}=await create();
  const key='review:'+row.spaceId;
  const record=await store.get(key);
  record.deployed={source:'PLAT',parts:['forms'],changes:[marker],at:Date.now()};
  record.links.forms=[{name:marker,copyId:'1',sourceId:'2',hash:'placeholder'}];
  await store.put(key,record);
  const report=await call('report');
  assert.equal(report.space.deployed,null);
  assert.match(report.space.surveyWarning,/No Jira survey was created/);
  assert.doesNotMatch(JSON.stringify(await run('list')),/11111111/);
  record.deployed.parts.push('workflows');
  await store.put(key,record);
  assert.deepEqual((await call('report')).space.deployed.parts,['workflows']);
  record.links.forms.push({name:'Intake',copyId:'3',sourceId:'4',hash:'legitimate'});
  record.deployed.changes.push('Intake');
  await store.put(key,record);
  const mixed=(await call('report')).space.deployed;
  assert.deepEqual(mixed.parts,['forms','workflows']);
  assert.deepEqual(mixed.changes,['Intake']);
});

test('a legacy survey-only plan can be stopped without retrying an uncertain create',async () => {
  const {create,store,jira}=site();
  const {row,call}=await create();
  const key='review:'+row.spaceId;
  const record=await store.get(key);
  const change={key:'forms/id',kind:'forms',name:marker,id:'id'};
  record.release={uid:'legacy',parts:['forms'],applied:[],done:[],writing:{key:change.key},
    preview:{planId:'legacy-plan',parts:['forms'],changes:[change]}};
  await store.put(key,record);
  await store.put('pending:PLAT','legacy');
  jira.resources.write=async()=>assert.fail('Must never retry survey creation');
  const plan=await call('deployPlan');
  assert.equal(plan.canDiscard,true);
  assert.equal(plan.retired,true);
  assert.deepEqual(plan.changes,[]);
  await assert.rejects(call('deploy',{confirm:true,planId:plan.planId}),/outdated plan/);
  await call('cancelDeploy');
  assert.equal((await call('report')).space.releasing,false);
  assert.deepEqual(await store.list('pending:'),[]);
});
