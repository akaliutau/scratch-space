import { reviewMappings } from '../src/workflow.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { memory } from './store.js';
import { simulatedJira } from './preview.js';
import { spaces } from '../src/spaces.js';
import { mapping } from '../src/workflow.js';
import { gitSync } from '../src/sync.js';

async function setup() {
  const site = simulatedJira();
  const store = memory();
  const clock = { time: Date.now() };
  const service = spaces({ ...site, store, now: () => clock.time });
  const { run } = service;
  const plan = await run('quickPlan');
  let row = await run('quickStart', plan);
  const args = { spaceId: row.spaceId, key: row.key };
  const call = (op, extra) => run(op, { ...args, ...extra });
  for (let i = 0; row.step && i < 8; i++) row = await call('resume');
  assert.equal(row.status, 'ready');
  const record = () => store.get('review:' + row.spaceId);
  return { ...site, ...service, clock, store, plan, row, call, record };
}

test('Quick Start ties direct approval to one tested workflow and one temporary source', async () => {
  const { run, row, call, plan, projects } = await setup();
  assert.equal((await run('quickStart', plan)).spaceId, row.spaceId);
  assert.equal(projects.size, 2);
  assert.equal((await run('list')).length, 2);
  const sourceKey = row.source;
  await assert.rejects(call('deploy', { sourceKey }), /Confirm/);
  const { yaml } = await call('workflow', { proposed: true });
  await assert.rejects(call('change', { workflow: yaml.replace('Code Review', 'New status') }), /Only the Code Review/);
  await call('change', { workflow: yaml });
  await call('test');
  const { review } = await call('report');
  await assert.rejects(call('deploy', { testId:review.testId, sourceKey:'PLAT' }), /Confirm/);
  await call('change', { enabled:false });
  await assert.rejects(call('deploy', { testId:review.testId, sourceKey }), /Confirm/);
  await call('change');
  await call('test');
  const { testId } = (await call('report')).review;
  assert.equal((await call('deploy', { testId, sourceKey })).verified, true);
  await assert.rejects(call('deploy', { testId, sourceKey }));
  const { items } = await call('report');
  assert.deepEqual(items.map(i => i.next), ['Code Review','Test complete','Done']);
  await call('destroy');
  assert.equal(projects.size, 0);
});

test('direct deployment stops when Jira has changed since the test', async () => {
  const { call, record, jira, row } = await setup();
  await call('change');
  await call('test');
  const { review } = await call('report');
  const source = await jira.workflows.scheme((await record()).source.id);
  source.version++;
  await assert.rejects(call('deploy', { sourceKey: row.source, testId: review.testId }), /drift/);
  assert.equal(source.workflowsForIssueTypes.length, 0);
});

test('shared inventory enforces read permissions and cleans up both projects on expiry', async () => {
  const { run, call, user, clock, row, projects, sweep, jira } = await setup();
  user.id = 'another';
  assert.equal((await run('list')).length, 2);
  assert.equal((await call('report')).space.definition, undefined);
  await assert.rejects(call('change'), /creating Jira admin/);
  const extended = await call('extend', { ttl: '1h' });
  assert.equal(extended.expires, row.expires + 3600000);
  user.admin = false;
  jira.workflows.reviewStatus = async () => assert.fail('Viewer must not need Jira admin permissions');
  assert.equal((await call('report')).review.needsStatus, false);
  jira.accessible = async () => new Set();
  assert.deepEqual(await run('list'), []);
  await assert.rejects(call('report'), /access/);
  clock.time = row.expires;
  assert.equal((await sweep()).deleted,0);
  clock.time = extended.expires;
  assert.equal((await sweep()).deleted,1);
  assert.equal(projects.size,0);
});

test('only the Story association changes, including when it shares an explicit mapping', () => {
  const scheme = {id:'A',defaultWorkflow:{id:'old'},workflowsForIssueTypes:[
    {issueTypeIds:['story','bug'],workflow:{id:'special'}},
  ]};
  assert.deepEqual(mapping(scheme,'story',{id:'new'}).workflowsForIssueTypes,
    [{workflowId:'special',issueTypeIds:['bug']},{workflowId:'new',issueTypeIds:['story']}]);
  assert.deepEqual(scheme.workflowsForIssueTypes[0].issueTypeIds,['story','bug']);
});

test('reverse mapping is limited to this exact status, work type and workflow pair', () => {
  const change = {from:'old',oldStatusId:'review',newStatusId:'wip'};
  const migration = {statusMappingsByIssueTypes:[{issueTypeId:'story',statusIds:['review']}],
    statusMappingsByWorkflows:[{sourceWorkflowId:'old',targetWorkflowId:'new',statusIds:['review']}]};
  const result = reviewMappings(migration,'story',{id:'new'},change);
  assert.equal(result.statusMappingsByWorkflows[0].statusMappings[0].newStatusId,'wip');
  assert.throws(()=>reviewMappings(migration,'bug',{id:'new'},change),/migration/);
  assert.throws(()=>reviewMappings(migration,'story',{id:'different'},change),/migration/);
  assert.throws(()=>reviewMappings(migration,'story',{id:'new'}),/migration/);
  migration.statusMappingsByIssueTypes[0].statusIds.push('done');
  assert.throws(()=>reviewMappings(migration,'story',{id:'new'},change),/migration/);
});
