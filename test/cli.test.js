import test from 'node:test';
import assert from 'node:assert/strict';
import { command } from '../cli/scratchspace.mjs';
import { toolClient, previewSelection } from '../cli/tools.mjs';
import { cliClient } from './cli-client.js';
import { settingsClient } from '../src/settings.js';
import { readable } from '../src/compare.js';
import { projectResources } from '../src/resources.js';
import { intake } from './live-form.js';

const row = {name:'case',key:'SX123',source:'DT123',mirror:true,spaceId:'123'};
test('CLI checks Forge progress after an interrupted setup without replaying an unknown write',async () => {
  const pending = {...row,status:'pending',canManage:true,managed:true,step:'project'};
  let current = pending, writes = 0;
  const cli = cliClient(async op => {
    if (op === 'plan') return {planId:'plan'};
    if (op === 'list') return [current];
    if (op === 'apply') return pending;
    assert.equal(op,'resume');
    writes++;
    throw Error('Forge platform failed to process runtime HTTP request - 502 - UPSTREAM_FAILURE');
  });
  await assert.rejects(cli('quick','DT123-1','--yes'),/scratchspace resume SX123 --yes/);
  assert.equal(writes,1);
  current = {...pending,status:'ready',step:null};
  const result = await cli('quick','DT123-1','--yes');
  assert.equal(result.status,'ready');
  assert.equal(writes,2);
});
const plan = {source:row.source,key:row.key,parts:['permissions','forms','components'],permissionWarning:'Confirm',
  planId:'server-token',changes:[{kind:'forms',key:'forms/123'},{kind:'components',key:'components/1'}]};

test('Forge environment suffix, pagination, wrapped list and structured errors', async () => {
  const client = await toolClient(async (method,params) => {
    if (method === 'tools/list') return params.cursor ? {tools:[{name:'space-list_development'}]} :
      {tools:[{name:'workspace-list_development'}],nextCursor:'second'};
    assert.equal(params.name,'space-list_development');
    return {structuredContent:{content:[row]}};
  });
  assert.deepEqual(await client('list'),[row]);
  const error = await toolClient(async method => method === 'tools/list' ?
    {tools:[{name:'space-list_development'}]} : {structuredContent:{errorMessage:'Access denied'}});
  await assert.rejects(command(['list'],() => error),/Access denied/);
});

test('tools from multiple installations cannot be mixed across CLI calls',async () => {
  const rpc = async (method,params) => {
    if (method === 'tools/list') return {tools:[{name:'space-list'},{name:'space-list_development'},{name:'space-deploy'}]};
    assert.equal(params.name,'space-list_development');
    return {structuredContent:{content:[row]}};
  };
  await assert.rejects(toolClient(rpc),/Multiple ScratchSpace/);
  await assert.rejects(toolClient(rpc,'staging'),/No ScratchSpace/);
  const dev = await toolClient(rpc,'development');
  assert.deepEqual(await dev('list'),[row]);
  await assert.rejects(dev('deploy'),/Enable the space-deploy/);
});

test('CLI confirms exactly the visible selection and reports a partial deployment',async () => {
  const calls = [];
  const cli = cliClient(async (op,input) => {
    if (op === 'list') return [row];
    if (op === 'deployPlan') return plan;
    assert.equal(op,'deploy');
    calls.push(input);
    return {...row,deployed:{source:row.source,parts:[],rejected:[{name:'Code'}]}};
  });
  const selected = '--only=forms/123';
  const preview = await cli('deploy',row.key,selected);
  assert.deepEqual(preview.parts,['forms']);
  assert.deepEqual(preview.changes,[plan.changes[0]]);
  assert.ok(!preview.permissionWarning);
  const token = '--plan=' + preview.planId;
  await assert.rejects(cli('deploy',row.key,selected,selected,token,'--yes'),/repeated/);
  await assert.rejects(cli('deploy',row.key,token,'--yes'),/selection/);
  await assert.rejects(cli('deploy',row.key,'--only=components/1',token,'--yes'),/selection/);
  await assert.rejects(cli('deploy',row.key,'--only=permissions, permissions'),/distinct/);
  const result = await cli('deploy',row.key,selected,token,'--yes');
  assert.equal(result.partialDeployment,true);
  assert.equal(calls.length,1);
  assert.equal(calls[0].selected,'forms/123');
  assert.equal(calls[0].sourceKey,row.source);
  assert.equal(calls[0].planId,plan.planId);
  assert.throws(() => previewSelection({...plan,continuing:true},'permissions'),/Resume/);
});

test('CLI refuses a different destination, a stale empty plan and missing independent approval', async () => {
  const deploy = p => cliClient(async op => {
    if (op === 'list') return [row];
    assert.equal(op,'deployPlan');
    return p;
  })('deploy',row.key,'--plan=' + plan.planId,'--yes');
  await assert.rejects(deploy({...plan,source:'OTHER'}),/recorded source/);
  await assert.rejects(deploy({...plan,parts:[]}),/Nothing is ready/);
  await assert.rejects(deploy(plan),/include-permissions/);
});

test('CLI does not claim an unconfirmed deployment or unfinished setup succeeded',async () => {
  const cli = cliClient(async op => {
    if (op === 'list') return [row];
    if (op === 'deployPlan') return plan;
    assert.equal(op,'deploy');
    return {...row,releasing:false};
  });
  await assert.rejects(cli('deploy',row.key,'--plan=' + plan.planId,'--yes','--include-permissions'),
    /Missing deployment confirmation/);
  const pending = cliClient(async () => [{...row,mirror:false,status:'pending'}]);
  await assert.rejects(pending('resume',row.key,'--yes'),/original recipe/);
});

test('CLI detailed report returns inventory only on request, scan returns its own inventory',async () => {
  const resources = [{name:'Draft',kind:'forms'}];
  const features = [{name:'Calendar',kind:'features',state:'ENABLED'}];
  const cli = cliClient(async op => {
    if (op === 'list') return [row];
    if (op === 'scan') return {...row,automation:{at:1,rules:[]}};
    assert.equal(op,'report');
    return {space:row,items:[{id:'1',summary:'Hidden'}],checks:[],resources,features};
  });
  const report = await cli('report',row.key);
  assert.ok(!report.resources && !report.items[0].summary);
  assert.deepEqual((await cli('report',row.key,'--details')).resources,[...resources,...features]);
  assert.deepEqual(await cli('scan',row.key,'--yes'),{at:1,rules:[]});
});

test('a real form diff shows choices and required flags but omits defaults and connected data',async () => {
  const body = intake('Test',['ts','cd']);
  const { questions } = body.design;
  questions[1].defaultAnswer = {text:'private'};
  const data = readable('forms',{name:'Test',body});
  assert.equal(data.questions[0].required,true);
  assert.deepEqual(data.questions[1].choices,['Alpha','Beta']);
  assert.ok(!JSON.stringify(data).includes('private'));
  questions[2].dcId = 'external';
  const client = projectResources(async (method,path) => path.endsWith('/form') ? [{id:'1'}] : {id:'1',...body});
  const [record] = await client.list({id:'1'},'forms');
  assert.ok(record.blocked);
});

test('only newly created permission schemes with extra verified Jira app grants can be corrected',async () => {
  const expected = {permission:'BROWSE_PROJECTS',holder:{type:'projectRole',parameter:'1'}};
  const extra = {permission:'VIEW_DEV_TOOLS',holder:{type:'projectRole',parameter:'12'}};
  async function attempt({fresh=true,system=true,missing=false,reject=false}={}) {
    let writes = 0;
    const job = {parts:['permissions'],label:'test',marker:'marker',schemes:fresh ? {} : {permissionScheme:50}};
    const data = {permissions:[expected],schemes:{permissionScheme:1}};
    const client = settingsClient({
      post:async () => ({id:50}),
      get:async path => path === 'role/12' ? {id:12,name:system?'atlassian-addons-project-access':'Other'} :
        {id:50,name:'ScratchSpace test permissions',description:'marker',permissions:
          writes && !reject ? [expected] : missing ? [extra] : [expected,extra]},
      request:async (method,path,body) => {
        assert.equal(method,'PUT');
        assert.equal(path,'/rest/api/3/permissionscheme/50');
        assert.deepEqual(body.permissions,[expected]);
        writes++;
      },
    });
    if (fresh && system && !missing && !reject) assert.ok(await client.build(data,job));
    else await assert.rejects(client.build(data,job),/proposed grants/);
    return writes;
  }
  assert.equal(await attempt(),1);
  assert.equal(await attempt({fresh:false}),0);
  assert.equal(await attempt({missing:true}),0);
  assert.equal(await attempt({system:false}),0);
  assert.equal(await attempt({reject:true}),1);
});
