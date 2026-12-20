// Explicit development-site smoke test. Only the two generated projects are trashed.
import assert from 'node:assert/strict';
import { developmentSite } from './site.js';
import { memory } from './store.js';
import { reviewService } from '../src/review.js';
import { randomUUID } from 'node:crypto';

const { jira } = developmentSite();
const user = await jira.actor();
const store = memory();
const service = reviewService({ jira, store });
const run = (op, args) => service.run(user, op, args);
const status = await run('quickPlan');
assert.ok(!status.needsStatus || process.env.ALLOW_STATUS === 'yes', 'Code Review status creation needs explicit consent.');
let row = await run('quickStart', { requestId: randomUUID(), consent: process.env.ALLOW_STATUS === 'yes' });
console.log(row.source, row.key);
const invoke = async (op, options) => {
  const t = Date.now();
  const result = await run(op, { key: row.key, spaceId: row.spaceId, ...options });
  console.log(op, row.step || '', Date.now()-t, 'ms');
  return result;
};
try {
  while(row.step) row = await invoke('resume');
  await invoke('change', { enabled: true });
  await invoke('test');
  const { review, items } = await invoke('report');
  console.log(items.map(i => [i.key, i.status]));
  assert.ok(review.testId);
  await assert.rejects(invoke('deploy', { testId: review.testId, sourceKey: 'WRONG' }));
  row = await invoke('deploy', { testId: review.testId, sourceKey: row.source });
  assert.ok(row.verified);
  console.log('Verified Story requires Code Review and Bug retains direct Done.');
} finally {
  console.log('Cleanup',await invoke('destroy'));
}
