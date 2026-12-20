// Opt-in end-to-end test. Uses the actual CLI, its user OAuth connection,
// the development installation, and separately authenticated Jira readbacks.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import YAML from 'yaml';
import { snapshot } from '../src/settings.js';
import { developmentSite } from './site.js';
import { intake } from './live-form.js';

assert.equal(process.env.TEST_CLI_LIVE,'yes','Set TEST_CLI_LIVE=yes on an authorized development site.');
const {jira,request} = developmentSite();
const api = '/rest/api/3/';
const get = path => request('GET',api + path);
const actor = await jira.actor();
assert.ok(actor.admin && await jira.workflows.reviewStatus(),'Requires Jira admin and an existing Code Review status.');

async function cli(...args) {
  const {stdout} = await promisify(execFile)(process.execPath,['cli/scratchspace.mjs',...args],{
    timeout:600000,env:{PATH:process.env.PATH,HOME:process.env.HOME,SCRATCHSPACE_ENVIRONMENT:'development',
      // Reuse the sign-in from `scratchspace login` wherever this shell keeps it.
      ...Object.fromEntries(['SCRATCHSPACE_CONFIG_DIR','XDG_CONFIG_HOME','APPDATA'].filter(k => process.env[k]).map(k => [k,process.env[k]]))},
  });
  return args[0] === 'workflow' ? stdout : JSON.parse(stdout);
}

function recipe(name,fields={}) {
  const file = join(dir,name + '.yml');
  writeFileSync(file,YAML.stringify({version:1,name,ttl:'2h',...fields}));
  return file;
}

async function identity(row) {
  const project = await get('project/' + row.key);
  assert.ok(project.name.includes(row.name) && project.description.includes('[scratchspace:'));
  assert.equal(project.key,row.key);
  return project;
}

async function seed(project) {
  const {ids,errors} = await jira.seed(project,['Bug','Task','Story'].map(name => ({
    type:project.issueTypes.find(t => t.name === name).id,summary:name + ' via CLI',labels:['agent-test'],
  })));
  assert.deepEqual(errors,[]);
  assert.equal(ids.length,3);
  await request('POST',api + 'component',{project:project.key,name:'Integrations',
    leadAccountId:actor.id,assigneeType:'COMPONENT_LEAD'});
  await request('POST',api + 'version',{name:'Alpha',projectId:Number(project.id),startDate:'2027-01-09'});
  await request('POST','/forms/project/' + project.id + '/form',intake('IT request'));
}

async function exercise(row,act) {
  const initial = await act('deploy');
  assert.equal(initial.source,row.source);
  assert.deepEqual(initial.parts,[]);
  assert.deepEqual(initial.skipped,[]);
  const compact = await act('report');
  assert.ok(!compact.items.some(i => i.summary) && !compact.resources);
  const detail = await act('report','--details');
  assert.equal(detail.items.length,3);
  assert.ok(detail.items.every(i => i.summary));
  assert.ok(detail.checks[0].pass);
  const item = detail.items.find(i => i.type === 'Task');
  const before = await act('inspect',item.id);
  const next = before.available.find(t => t.to === 'In Progress');
  const moved = await act('move',item.id,next.id,'--from=' + before.status,'--yes');
  assert.equal(moved.status,'In Progress');
  const extended = await act('extend','1h','--yes');
  assert.equal(extended.expires,row.expires + 3600000);
  const updated = await act('watch','workflows,screens,types,permissions,components,versions,forms,features','--yes');
  assert.equal(updated.watch.length,8);
  const yaml = await act('workflow','--proposed');
  assert.match(yaml,/Code Review/);
  const file = join(dir,'review.yml');
  writeFileSync(file,yaml);
  assert.ok((await act('apply',file,'--yes')).changed);
  assert.ok((await act('test','--yes')).tested);
  const diff = await act('compare','workflows');
  assert.match(diff.detail.right,/Code Review/);
  console.log('Verified item movement and Code Review via OAuth');
}

async function editCopy(source,copy) {
  const [a,b] = await Promise.all([jira.settings.read(source),jira.settings.read(copy)]);
  assert.ok(Object.keys(a.schemes).every(k => a.schemes[k] !== b.schemes[k]));
  const screen = Object.keys(b.screens)[0];
  assert.ok(screen && !a.screens[screen]);
  const screenInfo = await get('screens?id=' + screen);
  assert.ok(screenInfo.values.some(v => String(v.id) === screen && v.name.includes(copy.key)));
  const tabs = api + 'screens/' + screen + '/tabs';
  const tab = await request('POST',tabs,{name:'Dispatch QA'});
  await request('POST',tabs + '/' + tab.id + '/fields?skipFieldAssociation=true',{fieldId:'versions'});
  const project = await get('project/' + copy.id);
  const type = project.issueTypes.find(t => ['Story','Bug'].includes(t.name) && b.types.defaultIssueTypeId !== t.id);
  await request('PUT',api + 'issuetypescheme/' + b.schemes.issueTypeScheme,{defaultIssueTypeId:type.id});
  const path = 'permissionscheme/' + b.schemes.permissionScheme;
  const grants = (await get(path + '?expand=permissions')).permissions;
  const grant = grants.find(g => g.permission === 'DELETE_OWN_COMMENTS' && g.holder.type === 'applicationRole');
  assert.ok(grant?.id);
  await request('DELETE',api + path + '/permission/' + grant.id);
  console.log('Modified private screen, work type default and test permission');

  const [[component],[version],[form],features] = await Promise.all(
    ['components','versions','forms','features'].map(k => jira.resources.list(copy,k)));
  assert.equal(component.name,'Integrations');
  assert.equal(version.name,'Alpha');
  assert.equal(form.name,'IT request');
  assert.equal(Object.keys(form.body.design.questions).length,16);
  await request('PUT',api + 'component/' + component.id,{description:'Check provider response'});
  await request('POST',api + 'component',{project:copy.key,name:'Übersetzung / 日本語',assigneeType:'PROJECT_LEAD'});
  await request('PUT',api + 'version/' + version.id,{name:'Beta',startDate:'2027-01-10'});
  await request('POST',api + 'version',{projectId:Number(copy.id),name:'Launch',releaseDate:'2027-03-30'});
  const url = '/forms/project/' + copy.id + '/form';
  form.body.design.questions['1'].validation.rq = false;
  form.body.design.questions['9'].choices[0].label = 'Gamma';
  await request('PUT',url + '/' + form.id,form.body);
  await request('POST',url,intake('Survey',['ts','cm','te']));
  const feature = features.find(f => f.id === 'jsw.classic.calendar');
  assert.ok(feature);
  await jira.resources.write(copy,'features',{...feature,body:{state:feature.body.state === 'ENABLED' ? 'DISABLED' : 'ENABLED'}},feature);
  console.log('Created and edited components, versions and Advanced forms, toggled Calendar');
}

async function deployAndVerify(source,mirror,act) {
  const report = await act('report','--details');
  assert.ok(report.resources.some(v => v.kind === 'forms' && v.name === 'IT request'));
  assert.ok(report.resources.some(v => v.kind === 'features' && v.state));
  const diff = await act('compare');
  assert.equal(diff.rows.length,11);
  const edit = diff.rows.find(r => r.kind === 'forms' && r.operation === 'Update');
  const form = await act('compare',edit.key);
  assert.match(form.detail.right,/Gamma/);
  assert.match(form.detail.right,/required: false/);
  assert.match(form.detail.left,/required: true/);
  const saved = await act('save','--yes');
  assert.ok(!saved.sync);
  console.log('Verified inventory, question diff and native Save');

  const only = '--only=' + edit.key;
  const subset = await act('deploy',only);
  assert.deepEqual(subset.parts,['forms']);
  assert.deepEqual(subset.changes.map(v => v.key),[edit.key]);
  assert.ok(!subset.permissionWarning);
  const plan = await act('deploy');
  assert.equal(plan.source,source.key);
  assert.equal(plan.key,mirror.key);
  assert.deepEqual(plan.skipped,[]);
  assert.deepEqual(plan.parts,['workflows','screens','types','permissions','components','versions','forms','features']);
  assert.notEqual(plan.planId,subset.planId);
  const token = '--plan=' + plan.planId;
  await assert.rejects(act('deploy',token,'--yes'),/include-permissions/);
  console.log('Approved only the test source',source.key,plan.parts,plan.changes.length);
  const result = await act('deploy',token,'--yes','--include-permissions');
  assert.equal(result.deployed.source,source.key);
  assert.deepEqual(result.deployed.parts,plan.parts);
  assert.equal(result.deployed.changes.length,7);
  assert.ok(!result.partialDeployment);
  console.log('Received verified CLI deployment for',source.key);

  const [a,b] = await Promise.all([jira.settings.read(source),jira.settings.read(mirror)]);
  assert.ok(Object.keys(a.schemes).every(k => a.schemes[k] !== b.schemes[k]));
  assert.deepEqual(snapshot(a).hashes,snapshot(b).hashes);
  const project = await get('project/' + source.id);
  const workType = name => project.issueTypes.find(t => t.name === name).id;
  assert.equal((await jira.workflows.read(source.id,workType('Story'))).review.name,'Code Review');
  assert.equal((await jira.workflows.read(source.id,workType('Bug'))).review,undefined);
  assert.ok(Object.values(a.screens).some(screen => screen.some(t => t.name === 'Dispatch QA' && t.fields.includes('versions'))));
  for (const kind of ['components','versions','forms','features']) {
    const [original,copy] = await Promise.all([source,mirror].map(project => jira.resources.list(project,kind)));
    if (kind === 'features') {
      const calendar = rows => rows.find(f => f.id === 'jsw.classic.calendar').body.state;
      assert.equal(calendar(original),calendar(copy));
      assert.equal(calendar(original),plan.changes.find(c => c.kind === kind).state);
    } else {
      assert.equal(original.length,2);
      for (const row of original) {
        const twin = copy.find(f => f.name === row.name);
        assert.notEqual(row.id,twin.id);
        assert.deepEqual(row.body,twin.body);
        if (kind === 'forms') assert.equal(row.published,false);
      }
    }
    console.log('Read back',kind,'from both projects');
  }
  assert.deepEqual((await act('deploy')).parts,[]);
  assert.deepEqual((await act('compare')).rows,[]);
  console.log('All eight categories verified, no remaining deployment or comparison');
}

const name = 'cli-' + randomUUID().slice(0,8);
const dir = mkdtempSync(join(tmpdir(),'scratchspace-'));
let original,mirror;
try {
  original = await cli('create',recipe(name),'--yes');
  console.log('Disposable source',original.key);
  const source = await identity(original);
  assert.equal(source.id,original.spaceId);
  assert.ok((await cli('list')).some(r => r.spaceId === original.spaceId && r.key === original.key));
  await seed(source);
  const file = recipe(name + '-copy',{mirror:source.key,seed:{jql:'labels = agent-test',limit:3},
    checks:[{name:'All seeded',jql:'labels = agent-test',expect:3}]});
  // A just-created ticket can take a few seconds to enter the JQL index.
  let plan;
  for (let i=0;i<5;i++) {
    try { plan = await cli('plan',file); }
    catch (error) { if (!error.message.includes('No eligible')) throw error; }
    if (plan?.count === 3) break;
    await sleep(1500);
  }
  assert.equal(plan?.count,3);
  assert.equal(plan.linked,false);
  mirror = await cli('create',file,'--yes');
  assert.equal(mirror.source,source.key);
  const copy = await identity(mirror);
  console.log('Disposable copy',copy.key);
  const act = (op,...args) => cli(op,copy.key,...args);
  await exercise(mirror,act);
  await editCopy(source,copy);
  await deployAndVerify(source,copy,act);
} finally {
  rmSync(dir,{recursive:true,force:true});
  const rows = await cli('list');
  // Include a setup interrupted after Forge recorded the copy ID.
  if (!mirror && original) mirror = rows.find(v => v.name === name + '-copy' && v.source === original.key && v.canManage);
  for (const row of [mirror,original]) {
    if (!row) continue;
    const current = rows.find(v => v.spaceId === row.spaceId && v.key === row.key);
    assert.ok(current?.canManage && current.name === row.name && !current.releasing,
      'Check the pending operation before removing test project ' + row.key);
    await cli('destroy',row.key,'--yes');
    console.log('Removed test project',row.key);
  }
}
