import test from 'node:test';
import assert from 'node:assert/strict';
import { jiraClient } from '../src/jira.js';

const task = { id: '100', name: 'Task', hierarchyLevel: 0 };

test('gateway retries are bounded and never replay a mutation or authorization error',async () => {
  let calls = 0;
  const client = jiraClient(async (method,path) => {
    calls++;
    if (path.includes('/issue/QA-1') && calls === 2) return {id:'1'};
    if (path.endsWith('/search/jql') && calls === 2) return {issues:[]};
    if (path.includes('/issue/QA-2')) throw Object.assign(Error('Denied'),{status:403});
    throw Error('Forge platform failed to process runtime HTTP request - 502 - UPSTREAM_FAILURE');
  });
  assert.equal((await client.ticket('QA-1')).id,'1');
  assert.equal(calls,2);
  calls = 0;
  assert.deepEqual(await client.pick({jql:'labels = cli',limit:2,withhold:[]},{id:'42'}),[]);
  assert.equal(calls,2);
  calls = 0;
  await assert.rejects(client.ticket('QA-2'),/Denied/);
  assert.equal(calls,1);
  calls = 0;
  await assert.rejects(client.create({key:'QA'}),/502/);
  assert.equal(calls,1);
  calls = 0;
  await assert.rejects(client.ticket('QA-3'),/502/);
  assert.equal(calls,3);
});
const project = { id: '123', key: 'QA', issueTypes: [task] };
test('a lost creation response is reconciled by exact key, lead and random project marker', async () => {
  const input = {key:'QA',marker:'[scratchspace:unique]',owner:'admin',name:'cli'};
  let writes = 0;
  const actual = {id:'123',key:input.key,description:'Temporary ' + input.marker,lead:{accountId:'admin'}};
  const client = jiraClient(async (method,path) => {
    if (method === 'POST') {
      writes++;
      throw Object.assign(Error('Upstream failure'),{status:502});
    }
    assert.equal(path,'/rest/api/3/project/QA');
    return actual;
  });
  assert.equal(await client.create(input),'123');
  assert.equal(writes,1);
  await assert.rejects(client.findCreated(input,'other'),/marker/);
  await assert.rejects(client.findCreated({...input,marker:'wrong'},'admin'),/marker/);
  actual.key = 'OTHER';
  await assert.rejects(client.findCreated(input,'admin'),/marker/);
});
const issue = {
  id: '456', key: 'QA-1',
  fields: {
    project, issuetype: task, summary: 'Updated', priority: { id: '2' }, labels: ['fixed'],
    description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Edited' }] }] },
  },
  changelog: { total: 3, histories: [
    { created: '2026-02-01', items: [{ fieldId: 'summary', fromString: 'Original' }] },
    { created: '2026-02-02', items: [
      { fieldId: 'summary', fromString: 'Second' },
      { fieldId: 'description', fromString: 'First line' },
      { fieldId: 'labels', fromString: 'urgent triage' },
    ] },
  ] },
};
const query = { jql: 'statusCategory = Done', limit: 2, asOf: 'created', withhold: ['priority'] };

test('mirrors bound the selection, rewind edits, flag truncated history and exclude restricted issues', async () => {
  const jira = jiraClient(async (method, path, body) => {
    assert.equal(method, 'POST');
    assert.equal(path, '/rest/api/3/search/jql');
    assert.match(body.jql, /^project = 123 AND .* AND \(statusCategory = Done\)/);
    assert.equal(body.maxResults, 25);
    return { issues: [{ ...issue, fields: { ...issue.fields, security: { id: '55' } } }, issue] };
  });
  const items = await jira.pick(query, project);
  assert.deepEqual(items, [{
    summary: 'Original', description: 'First line', type: '100',
    labels: ['urgent', 'triage'], approximate: true,
  }]);
  const current = await jira.pick({ ...query, asOf: 'current', withhold: ['labels'] }, project);
  assert.deepEqual(current, [{ summary: 'Updated', description: 'Edited\n', type: '100', priority: '2' }]);
});

test('Jira reads refuse items outside the selected project and cannot update moved demo issues', async () => {
  const jira = jiraClient(async () => ({ issues: [issue] }));
  const other = { id: '789', ids: [issue.id], def: { seed: { scenario: 'incident-triage' } } };
  await assert.rejects(jira.pick(query, other), /outside/);
  await assert.rejects(jira.readItems(other), /moved/);
  await assert.rejects(jira.check(other, { jql: 'statusCategory = Done', expect: 0 }), /outside/);
});

test('verify requires the recorded project ID, key and description marker together', async () => {
  const jira = jiraClient(async () => ({ ...project, description: 'Scratch [test-marker]' }));
  const s = { id: '123', key: 'QA', marker: '[test-marker]' };
  assert.equal((await jira.verify(s)).id, s.id);
  for (const change of [{ id: '124' }, { key: 'OTHER' }, { marker: '[old]' }]) {
    await assert.rejects(jira.verify({ ...s, ...change }), /marker changed/);
  }
});

test('target bulk create whitelists fields and never forwards sample answers or assignees', async () => {
  const jira = jiraClient(async (method, path, body) => {
    assert.equal(path, '/rest/api/3/issue/bulk');
    assert.deepEqual(body.issueUpdates[0].fields, {
      project: { id: '123' }, issuetype: { id: '100' }, summary: 'Test',
    });
    return { issues: [{ id: '301' }], errors: [{ elementErrors: { errors: { summary: 'Missing' } } }] };
  });
  const result = await jira.seed(project, [{ summary: 'Test', urgent: true, assignee: 'person' }, { summary: '' }]);
  assert.deepEqual(result, { ids: ['301'], errors: ['Missing'] });
});

test('checks fail closed when the first page of matches is full', async () => {
  const jira = jiraClient(async () => ({ issues: [issue], nextPageToken: 'more' }));
  const r = await jira.check({ id: '123', ids: ['456'] }, { jql: 'statusCategory = Done', expect: 1 });
  assert.equal(r.pass, false);
  assert.equal(r.more, true);
});
