// Two temporary Jira projects. To keep a test branch, set TEST_GITHUB=yes for the
// operator GitHub App, TEST_GITHUB_TOKEN=yes or TEST_BITBUCKET=yes for a repository token.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { developmentSite } from './site.js';
import { memory } from './store.js';
import { github } from '../src/github.js';
import { bitbucket, bearer } from '../src/bitbucket.js';
import { repositoryPath } from '../src/repository.js';
import { gitSync } from '../src/sync.js';
import { spaces } from '../src/spaces.js';
import { sampleTypes } from '../src/workflow.js';
const e = process.env;
assert.ok(e.TEST_MIRROR_DEPLOY === 'yes');
const { jira, request } = developmentSite();
const all = e.TEST_ALL_SETTINGS === 'yes';
const extra = e.TEST_RESOURCES === 'yes';
const user = await jira.actor();
const store = memory();
const source = { key: 'DM' + randomUUID().slice(0,7).toUpperCase(), owner: user.id, name: 'Deployment test',
  marker: '[scratchspace:' + randomUUID() + ']' };
const provider = e.TEST_BITBUCKET === 'yes' ? 'bitbucket' : 'github';
const token = provider === 'bitbucket' ? (e.SCRATCHSPACE_BITBUCKET_TOKEN || e.BB_TOKEN) :
  e.TEST_GITHUB_TOKEN === 'yes' ? e.SCRATCHSPACE_GITHUB_TOKEN : undefined;
const open = (link, secret) => link.provider === 'bitbucket' ? bitbucket(link, bearer(secret, fetch)) :
  github(secret ? { ...link, token:secret } : { ...link, clientId: e.SCRATCHSPACE_GITHUB_CLIENT_ID,
    pem: readFileSync(new URL(e.SCRATCHSPACE_GITHUB_PRIVATE_KEY_PATH, new URL('../../',import.meta.url))) });
const gh = (token || e.TEST_GITHUB === 'yes') && await open({ provider,
  repo: repositoryPath(provider, provider === 'bitbucket' ? e.SCRATCHSPACE_BITBUCKET_REPO : e.SCRATCHSPACE_GITHUB_REPO) }, token);
const before = gh && await gh.head('main');
source.id = await jira.create(source);
const git = gh && gitSync({store,client:open,app:token ? null : {
  repoId:gh.repoId,repo:gh.repo,installationId:gh.installationId}});
if (token) await git.connect({provider,repo:gh.repo,token});
const {run} = spaces({jira,store,git});
let row;
const call = (op, extra = {}) => run(op, {spaceId:row.spaceId,key:row.key,...extra});
try {
  const project = await jira.verify(source);
  const { story, bug } = sampleTypes(project);
  if (extra) {
    await request('POST','/rest/api/3/component',{project:source.key,name:'Payments',description:'Baseline'});
    await request('POST','/rest/api/3/version',{projectId:Number(source.id),name:'Next release'});
    await request('POST','/forms/project/' + source.key + '/form',{design:{
      settings:{name:'Onboarding',primaryLocale:'en-US',language:'en',submit:{lock:true,pdf:false}},
      layout:[{type:'doc',version:1,content:[{type:'paragraph',content:[{type:'text',text:'Synthetic test'}]}]}],
      questions:{},sections:{},conditions:{},
    }});
  }
  const original = await jira.workflows.read(source.id,bug.id);
  const result = await jira.seed(project,[{type:story.id,summary:'Export invoices as CSV'}]);
  const ticket = (await jira.workflows.options(source,result.ids[0])).key;
  const definition = 'name: smoke-review\nmirror: ' + source.key + '\nseed: {jql: key = ' + ticket + ', limit: 1}';
  // The just-created Story can take a few seconds to reach the JQL index.
  let plan;
  for (let i=0;!plan;i++) {
    try { plan = await run('plan',{definition}); }
    catch (error) {
      if (!error.message.includes('No eligible') || i >= 10) throw error;
      await new Promise(resolve => setTimeout(resolve,1500));
    }
  }
  row = await run('apply',plan);
  console.log('Disposable source and mirror',source.key,row.key);
  for (let i=0;row.step && i<80;i++) {
    console.log(row.step,row.progress || '');
    row = await call('resume');
  }
  assert.equal(row.status,'ready');
  assert.deepEqual((await call('deployPlan')).parts,[]);
  const baseline = git && (await call('save')).sync;
  if (git) assert.ok(baseline.committed);
  await call('change',{workflow:(await call('workflow',{proposed:true})).yaml});
  await call('test');
  assert.equal((await call('change',{enabled:false})).changed,false);
  assert.deepEqual((await call('deployPlan')).parts,[]);
  await call('change',{enabled:true});
  await call('test');
  console.log('Verified reversible Code Review.');
  if (extra) {
    const {copy} = await store.get('review:' + row.spaceId);
    const [component] = await jira.resources.list(copy,'components');
    const [version] = await jira.resources.list(copy,'versions');
    const [form] = await jira.resources.list(copy,'forms');
    assert.equal(form.name,'Onboarding');
    assert.equal(component.name,'Payments');
    assert.equal(version.name,'Next release');
    await request('PUT','/rest/api/3/component/' + component.id,{description:'Card processing'});
    await request('POST','/rest/api/3/version',{projectId:Number(copy.id),name:'Next experiment'});
    form.body.design.settings.name = 'Feedback';
    await request('POST','/forms/project/' + copy.id + '/form',form.body);
    const feature = (await jira.resources.list(copy,'features')).find(f => f.id === 'jsw.classic.calendar');
    assert.ok(feature);
    await jira.resources.write(copy,'features',{...feature,body:{state:feature.body.state === 'ENABLED' ? 'DISABLED' : 'ENABLED'}},feature);
    console.log('Verified private project resources.');
  }
  if (all) {
    const record = await store.get('review:' + row.spaceId);
    const a = await jira.settings.read(source);
    const b = await jira.settings.read(record.copy);
    assert.ok(Object.keys(b.schemes).every(key => b.schemes[key] !== a.schemes[key]));
    const id = Object.keys(b.screens)[0];
    assert.ok(id && !a.screens[id] && Object.values(record.clone.screens).some(s => s.id === id));
    await request('POST','/rest/api/3/screens/' + id + '/tabs',{name:'Test approval'});
    await request('PUT','/rest/api/3/issuetypescheme/' + b.schemes.issueTypeScheme,
      { defaultIssueTypeId: b.types.defaultIssueTypeId === story.id ? bug.id : story.id });
    const url = '/rest/api/3/permissionscheme/' + b.schemes.permissionScheme;
    const grants = (await request('GET',url + '?expand=permissions')).permissions;
    const grant = grants.find(v => v.permission === 'DELETE_OWN_COMMENTS' && v.holder.type === 'applicationRole');
    assert.ok(grant?.id);
    await request('DELETE',url + '/permission/' + grant.id);
  }
  if (git) {
    const saved = await call('save');
    assert.ok(saved.sync.committed);
    assert.equal((await call('save')).sync.committed,false);
    assert.equal(await gh.head('main'),before);
    assert.equal(saved.sync.branch,baseline.branch);
    assert.notEqual(saved.sync.sha,baseline.sha);
    const path = 'projects/' + source.key.toLowerCase() + '/workflows.yml';
    assert.doesNotMatch(await gh.read(baseline.sha,path),/Code Review/);
    assert.match(await gh.read(saved.sync.sha,path),/Code Review/);
    console.log('Verified baseline, changed workflow and unchanged main on',saved.sync.branch,saved.sync.url);
  }
  if (e.TEST_UNDO === 'yes') {
    const delta = await call('compare',{changeKey:'workflows'});
    assert.match(delta.detail.right,/Code Review/);
    console.log('Compared source and copy',delta.rows.length);
  }
  const deployment = await call('deployPlan');
  assert.deepEqual(deployment.parts,['workflows',...(all ? ['screens','types','permissions'] : []),
    ...(extra ? ['components','versions','forms','features'] : [])]);
  const approval = {planId:deployment.planId,confirm:true,sourceKey:source.key};
  await assert.rejects(call('deploy',{...approval,sourceKey:'OTHER'}));
  if (all) {
    await assert.rejects(call('deploy',approval), /Separate permission approval/);
    approval.confirmPermissions = true;
  }
  for (let i=0;i<30;i++) {
    if (i === 1) {
      const reopened = spaces({jira,store,git});
      const state = await reopened.run('deployPlan',{spaceId:row.spaceId,key:row.key});
      assert.equal(state.planId,approval.planId);
      assert.equal(state.continuing,true);
    }
    row = await call('deploy',approval);
    console.log('Deploy',row.progress || row.deployed);
    if (!row.releasing) break;
    await new Promise(resolve => setTimeout(resolve,1000));
  }
  assert.equal(row.deployed.source,source.key);
  assert.equal((await jira.workflows.read(source.id,story.id)).review.name,'Code Review');
  assert.equal((await jira.workflows.read(source.id,bug.id)).hash,original.hash);
  assert.deepEqual((await call('deployPlan')).parts,[]);
  if (extra) {
    assert.equal((await jira.resources.list(source,'components'))[0].body.description,'Card processing');
    assert.equal((await jira.resources.list(source,'versions')).length,2);
    const templates = await jira.resources.list(source,'forms');
    assert.equal(templates.length,2);
    assert.ok(templates.every(t => !t.published));
    const feature = (await jira.resources.list(source,'features')).find(f => f.id === 'jsw.classic.calendar');
    assert.equal(feature.body.state,deployment.changes.find(c => c.id === feature.id).state);
    console.log('Verified component update, release, feature and unpublished form on the source.');
  }
  assert.equal((await call('report')).space.changed, true);
  assert.equal((await call('change',{enabled:false})).changed,false);
  assert.deepEqual((await call('deployPlan')).parts,['workflows']);
  if (e.TEST_UNDO === 'yes') {
    const [point] = (await run('home')).recoveries;
    const args = {id:point.id,sourceId:source.id,sourceKey:source.key};
    const preview = await run('undoPlan',args);
    console.log('Recovery preview',preview.count);
    for (let i=0;i<25;i++) {
      const state = await run('undo',{...args,planId:preview.planId,confirm:true,confirmReview:true,confirmPermissions:all});
      if (!state.pending) { console.log('Verified recovery',state.restored,state.retained); break; }
      await new Promise(resolve => setTimeout(resolve,1000));
    }
    assert.equal((await run('home')).recoveries.length,0);
    assert.equal((await jira.workflows.read(source.id,story.id)).review,undefined);
    if (extra) {
      assert.equal((await jira.resources.list(source,'components'))[0].body.description,'Baseline');
      assert.equal((await jira.resources.list(source,'versions')).length,2);
    }
  } else if (extra) {
    const undo = await call('deployPlan');
    assert.ok(undo.reviewWarning);
    const request = {planId:undo.planId,confirm:true,sourceKey:source.key};
    await assert.rejects(call('deploy',request),/Confirm the Code Review/);
    for (let i=0;i<20;i++) {
      row = await call('deploy',{...request,confirmReview:true});
      if (!row.releasing) break;
      await new Promise(resolve => setTimeout(resolve,1000));
    }
    assert.equal((await jira.workflows.read(source.id,story.id)).review,undefined);
    assert.deepEqual((await call('deployPlan')).parts,[]);
    console.log('Verified explicit source reversal.');
  }
  console.log('Verified isolated deploy and repeat preview.');
} finally {
  if (row) console.log('Cleanup',await call('destroy'));
  await jira.verify(source);
  await jira.trash(source.id);
}
