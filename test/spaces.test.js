import test from 'node:test';
import assert from 'node:assert/strict';
import { spaces } from '../src/spaces.js';
import { duration, parseDefinition, printDefinition } from '../src/definition.js';
import { memory } from './store.js';
import { simulatedJira } from './preview.js';

const definition = 'version: 1\nname: my-lab\nttl: 2h\nseed: { scenario: incident-triage }\n';

function setup() {
  const clock = { time: 1_700_000_000_000 };
  const site = simulatedJira();
  const store = memory();
  const { run, sweep } = spaces({ jira: site.jira, store, now: () => clock.time });
  const plan = async (yaml = definition) => ({ definition: yaml, planId: (await run('plan', { definition: yaml })).planId });
  const create = async yaml => run('apply', await plan(yaml));
  return { ...site, run, sweep, store, clock, create, plan };
}

test('definitions normalize and round trip all supported seed modes', () => {
  for (const yaml of [
    definition, 'name: empty', 'name: fixed\nseed: { items: [{summary: First, description: Test}] }',
    'name: qa\nmirror: plat\nseed: {jql: "summary ~ \\"(draft)\\"", limit: 4, withhold: [labels]}\n' +
      'checks: [{ name: none done, jql: statusCategory = Done, expect: 0 }]',
  ]) {
    const def = parseDefinition(yaml);
    assert.deepEqual(parseDefinition(printDefinition(def)), def);
  }
});

test('rejects unsupported, ambiguous, unbounded or malformed definitions', () => {
  for (const bad of [
    'ttl: 0d', 'ttl: 31d', 'version: 2', 'run: { agent: bot }', 'seed: []',
    'seed: { scenario: other }', 'seed: { jql: "status = Done" }',
    'mirror: QA\nseed: {jql: "a) OR (b", limit: 1}', 'mirror: QA\nseed: {jql: "a order by key"}',
    'mirror: QA\nseed: {jql: "a", limit: 26}', 'checks: [{name: A, jql: a, expect: -1}]',
    'seed: { items: [&one {summary: a}, *one] }', 'mirror: TEST/../../', 'name: example',
  ]) assert.throws(() => parseDefinition('name: lab\n' + bad), undefined, bad);
});

test('plan is read-only, approval binds the definition and reapply preserves work and expiry', async () => {
  const { run, plan, clock, projects } = setup();
  const input = await plan();
  assert.equal(projects.size, 0);
  await assert.rejects(run('apply', { ...input, definition: definition.replace('2h', '3h') }), /plan changed/);
  const live = await run('apply', input);
  clock.time += 60000;
  assert.deepEqual(await run('apply', input), live);
  const edited = await run('apply', await plan(definition.replace('2h', '3h')));
  assert.equal(edited.key, live.key);
  assert.equal(edited.expires, live.expires + duration('1h'));
  await assert.rejects(plan('name: my-lab'), /different source or seed/);
  assert.equal(projects.size, 1);
});

test('test rules make real label edits without altering unrelated labels or allowing arbitrary issues', async () => {
  const { run, create, projects } = setup();
  const live = await create();
  const items = [...projects.values()][0].items;
  items[0].labels.push('stay');
  const initial = await run('report', live);
  assert.equal(initial.demo.decided, 0);
  assert.equal(initial.demo.pass, false);
  await assert.rejects(run('triage', { ...live, urgentKeys: 'PROD-3' }), /only issue keys/);
  assert.deepEqual(items[0].labels, ['stay']);
  const first = await run('triage', { ...live, rule: 'keyword' });
  assert.equal(first.demo.correct, 3);
  assert.equal(first.items[1].correct, false);
  const next = await run('triage', { ...live, rule: 'impact' });
  assert.equal(next.demo.correct, 4);
  assert.deepEqual(items[0].labels, ['stay', 'ss-urgent']);
  assert.deepEqual(items[1].labels, ['ss-routine']);
  assert.ok((await run('triage', { ...live, urgentKeys: [items[0].key, items[3].key].join(',') })).demo.pass);
  assert.doesNotMatch(JSON.stringify(next), /"urgent":|marker|seedHash/);
  const blank = await create('name: plain');
  await assert.rejects(run('triage', { ...blank, rule: 'impact' }), /Only a complete/);
});

test('saved YAML survives disposal, scoped to its owner even across name collisions', async () => {
  const { run, create, user, projects } = setup();
  const live = await create();
  await run('save', { definition });
  user.id = 'second';
  assert.equal((await run('home')).definitions.length, 0);
  await assert.rejects(run('destroy', live));
  const other = await create();
  assert.notEqual(other.key, live.key);
  await assert.rejects(run('destroy', live));
  user.id = 'local';
  await run('destroy', live);
  assert.equal(projects.size, 1);
  const [remaining] = await run('list');
  assert.equal(remaining.spaceId, other.spaceId);
  assert.equal(remaining.canManage, false);
  assert.equal((await run('report', other)).space.definition, undefined);
  const { definitions } = await run('home');
  const replay = await create(definitions[0].definition);
  assert.notEqual(replay.key, live.key);
  assert.equal(replay.count, live.count);
  await run('unsave', { name: live.name });
  assert.equal((await run('list')).length, 2);
});

test('admin rights are rechecked on every project mutation', async () => {
  const { run, user, create, plan } = setup();
  const live = await create();
  user.admin = false;
  await assert.rejects(run('apply', await plan()), /Administer Jira/);
  for (const op of ['destroy', 'extend', 'triage']) await assert.rejects(run(op, live), /Administer Jira/);
});

test('a marker mismatch blocks manual and scheduled deletion and keeps a visible error', async () => {
  const { run, create, projects, clock, sweep } = setup();
  const live = await create();
  const p = [...projects.values()][0];
  const marker = p.marker;
  p.marker = 'other';
  await assert.rejects(run('destroy', live));
  clock.time = live.expires;
  assert.deepEqual(await sweep(), { deleted: 0, failed: 1 });
  assert.match((await run('list'))[0].cleanupError, /cleanup failed/);
  p.marker = marker;
  assert.deepEqual(await sweep(), { deleted: 1, failed: 0 });
  assert.equal(projects.size, 0);
});

test('sweep rechecks the latest expiry after a stale listing', async () => {
  const { run, create, clock, sweep, store } = setup();
  const live = await create();
  const stale = await store.list('space:');
  await run('extend', { ...live, ttl: '1h' });
  clock.time = live.expires;
  store.list = async () => stale;
  assert.equal((await sweep()).deleted, 0);
  clock.time += duration('1h');
  assert.equal((await sweep()).deleted, 1);
});

test('slow creation can be resumed exactly once', async () => {
  const { run, plan, jira, clock, projects } = setup();
  const create = jira.create;
  jira.create = data => { clock.time += 15000; return create(data); };
  const input = await plan();
  const pending = await run('apply', input);
  assert.equal(pending.status, 'pending');
  const ready = await run('apply', input);
  assert.equal(ready.key, pending.key);
  assert.equal(ready.count, 4);
  assert.equal(projects.size, 1);
});

test('ambiguous bulk writes never replay silently and the project remains removable', async () => {
  const { create, jira, run, projects } = setup();
  jira.seed = async () => { throw new Error('Timed out'); };
  const s = await create();
  assert.equal(s.status, 'partial');
  assert.match(s.error, /Timed out/);
  await assert.rejects(create(), /needs attention/);
  await run('destroy', s);
  assert.equal(projects.size, 0);
});
