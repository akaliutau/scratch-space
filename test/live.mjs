// Integration test for an authorized Jira development site. Run explicitly, never in npm test.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { developmentSite } from './site.js';
import { spaces } from '../src/spaces.js';
import { printDefinition } from '../src/definition.js';
import { memory } from './store.js';

const {jira} = developmentSite();
const store = memory();
const { run } = spaces({ jira, store });
const user = await jira.actor();
assert.ok(user.admin);
const projects = await run('projects');
console.log(projects.length, 'eligible mirror projects');

async function exercise(config) {
  const name = 'ss-test-' + randomUUID().slice(0, 8);
  const definition = printDefinition({ version: 1, name, ttl: '1h', ...config });
  const started = Date.now();
  const { planId, count } = await run('plan', { definition });
  console.log('Plan', name, count, Date.now() - started, 'ms');
  try {
    let space = await run('apply', { definition, planId });
    for (let i=0; space.step && i<200;i++) space = await run('resume',{ spaceId:space.spaceId,key:space.key });
    if (space.status === 'pending') space = await run('apply', { definition, planId });
    console.log('Applied', space.key, space.status, space.count, Date.now() - started, 'ms incl. plan');
    assert.equal(space.status, 'ready', space.error);
    assert.equal(space.count, count);
    const target = { spaceId:space.spaceId, name, key: space.key };
    if (!config.mirror) assert.equal((await run('plan', { definition })).action, 'open');
    assert.equal((await run('apply', { definition, planId })).key, space.key);
    const report = await run('report', target);
    assert.equal(report.items.length, count);
    assert.ok(report.checks.every(c => c.pass), JSON.stringify(report.checks));
    if (config.mirror && !config.seed) {
      const {source:original,copy} = await store.get('review:' + space.spaceId);
      assert.equal(original.key,config.mirror);
      assert.notEqual(original.id,copy.id);
      await jira.verify(copy);
      assert.equal(space.copyWarnings?.length || 0,0);
      for (const kind of ['components','forms','versions']) {
        const [a,b] = await Promise.all([jira.resources.list(original,kind),jira.resources.list(copy,kind)]);
        const eligible = a.filter(v=>!v.blocked);
        for (const v of eligible) assert.equal(b.filter(t=>t.id!==v.id && t.hash===v.hash && !t.published).length,1);
        console.log('Verified isolated',kind,eligible.length);
      }
      assert.equal((await run('compare',target)).rows.length,0);
      assert.equal((await run('deployPlan',target)).parts.length,0);
      console.log('Clean comparison and empty deployment preview.');
    }
    if (config.seed?.scenario) {
      assert.equal(report.demo.decided, 0);
      const first = await run('triage', { ...target, rule: 'keyword' });
      console.log('Keyword rule', first.demo);
      assert.equal(first.demo.correct, 3);
      const fixed = await run('triage', { ...target, rule: 'impact' });
      console.log('Impact rule', fixed.demo);
      assert.equal(fixed.demo.correct, 4);
    }
    const extended = await run('extend', { ...target, ttl: '2h' });
    assert.ok(extended.expires > space.expires);
    console.log('Report, idempotence and extension OK');
  } finally {
    for (const s of await run('list')) {
      if (s.name === name) console.log('Cleanup', await run('destroy', { name, key: s.key, spaceId:s.spaceId }));
    }
  }
}

const checks = [{ name: 'No closures', jql: 'statusCategory = Done', expect: 0 }];
if (process.env.TEST_MIRROR && process.env.TEST_SETTINGS_ONLY === 'yes') {
  await exercise({mirror:process.env.TEST_MIRROR});
} else if (process.env.TEST_MIRROR) {
  await exercise({
    mirror: process.env.TEST_MIRROR,
    seed: { jql: 'statusCategory = Done', asOf: 'created', limit: 3, withhold: ['priority'] },
    checks,
  });
} else await exercise({ seed: { scenario: 'incident-triage' }, checks });
