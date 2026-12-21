// Opt in with TEST_BITBUCKET=yes, SCRATCHSPACE_BITBUCKET_REPO and BB_TOKEN.
// Only Bitbucket is live. Never export real Jira settings for this test.
import assert from 'node:assert/strict';
import { bearer, bitbucket } from '../src/bitbucket.js';
import { repositoryPath, scratchBranch } from '../src/repository.js';
import { gitSync } from '../src/sync.js';
import { spaces } from '../src/spaces.js';
import { cliClient } from './cli-client.js';
import { simulatedJira } from './preview.js';
import { memory } from './store.js';

assert.equal(process.env.TEST_BITBUCKET, 'yes');
const repo = process.env.SCRATCHSPACE_BITBUCKET_REPO;
const token = process.env.BB_TOKEN?.trim() || process.env.SCRATCHSPACE_BITBUCKET_TOKEN;
assert.ok(repo && token, 'Set a private test repository and a repository access token.');
const store = memory();
async function request(url,init) {
  try { return await fetch(url,init); }
  catch (error) {
    console.error(init.method, new URL(url).pathname, error.cause?.code);
    throw error;
  }
}
const git = gitSync({ store, client:(link, secret) => bitbucket(link, bearer(secret, request)) });
const { run } = spaces({ ...simulatedJira(), store, git });
const cli = cliClient(run);
const { links } = await run('connect', { provider:'bitbucket', repo, token });
const path = repositoryPath('bitbucket', repo);
assert.equal(links[0].repo, path);
const send = bearer(token, request);
const remote = await bitbucket({repo:path}, send);
const main = await remote.head('main');
assert.ok(main);
for (const item of ['PLAT-12', 'OPS-3', null]) {
  const space = item ? await cli('quick', item, '--yes') :
    await run('apply',await run('plan',{definition:'name: kanban-test'}));
  const record = async () => item ? store.get('review:' + space.spaceId) :
    (await store.list('space:')).find(s => s.id === space.spaceId);
  const branch = 'scratch/' + (item || space.key) + '-' + (await record()).uid.slice(0,8);
  assert.ok(scratchBranch.test(branch));
  assert.equal(await remote.head(branch), undefined);
  console.log('Testing', branch);
  const target = { spaceId:space.spaceId, key:space.key };
  try {
    // Exercise both entry points against the same branch.
    const saved = (await run('save', target)).sync;
    assert.equal(saved.branch, branch);
    assert.equal(saved.committed, true);
    assert.equal(await remote.head(branch), saved.sha);
    assert.ok(await remote.read(saved.sha, 'projects/' + (space.source || space.key).toLowerCase() + '/workflows.yml'));
    const again = (await cli('save', space.key, '--yes')).sync;
    assert.deepEqual([again.branch, again.sha, again.committed], [branch, saved.sha, false]);
    console.log('Verified Save and CLI save', path, branch, saved.sha);
  } finally {
    // Only remove a branch created by this test, at its last verified head.
    const { git: receipt } = await record();
    if (receipt?.ready && receipt.name === branch && await remote.head(branch) === receipt.head) {
      const result = await send('/2.0/repositories/' + path + '/refs/branches/' + branch,
        { method:'DELETE', redirect:'error' });
      assert.ok(result.ok, 'Could not clean up ' + branch + ' (HTTP ' + result.status + ')');
      assert.equal(await remote.head(branch), undefined);
      console.log('Removed temporary branch', branch);
    }
    assert.equal(await remote.head('main'), main);
  }
}
console.log('Verified unchanged main', main);
