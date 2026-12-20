// Bitbucket and GitHub token connections against in-memory imitations of
// the documented REST behaviour. No network and no real credential.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bitbucket, bearer } from '../src/bitbucket.js';
import { github } from '../src/github.js';
import { gitSync } from '../src/sync.js';
import { spaces } from '../src/spaces.js';
import { commitUrl, pullRequestUrl, tokenPage, tokenProblem, trustedPage } from '../src/repository.js';
import { memory } from './store.js';
import { simulatedJira } from './preview.js';

const sha = text => createHash('sha1').update(text).digest('hex');
const tokens = { bitbucket:'ATCTT3xFfGN0' + 'b'.repeat(40), github:'github_pat_' + 'a'.repeat(40) };
const reply = (status, body, headers = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: name => headers[name.toLowerCase()] ?? null },
  json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

// One private repository with a main branch, served through either API.
function host({ location = true, isPrivate = true, scopes = 'repository:write', credential = 'repo_access_token', push = true, status } = {}) {
  const commits = new Map([[sha('root'), new Map([['README.md', 'config\n']])]]);
  const branches = new Map([['main', sha('root')]]);
  const seen = [];
  function commit(name, parent, changes, message) {
    if (branches.get(name) !== parent) return null;
    const files = new Map([...commits.get(parent), ...changes]);
    const id = sha(parent + message + JSON.stringify([...files]));
    commits.set(id, files);
    branches.set(name, id);
    return id;
  }
  async function send(url, init) {
    seen.push(init.headers.Authorization);
    if (status) return reply(status, { error: { message: 'Refused' }, message: 'Refused' });
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === 'api.bitbucket.org') {
      const rest = pathname.replace('/2.0/repositories/team/config', '');
      const headers = { 'x-oauth-scopes': scopes, 'x-credential-type': credential };
      if (rest === '') return reply(200, { uuid: '{repo}', full_name: 'team/config', is_private: isPrivate, mainbranch: { name: 'main' } }, headers);
      if (rest.startsWith('/refs/branches/') && init.method === 'GET') {
        const name = decodeURIComponent(rest.slice(15));
        return branches.has(name) ? reply(200, { name, target: { hash: branches.get(name) } }) : reply(404, {});
      }
      if (rest === '/refs/branches') {
        const { name, target } = JSON.parse(init.body);
        if (branches.has(name) || !commits.has(target.hash)) return reply(400, { error: { message: 'Branch exists' } });
        branches.set(name, target.hash);
        return reply(201, { name });
      }
      if (rest.startsWith('/src/') && init.method === 'GET') {
        const [revision, ...file] = rest.slice(5).split('/');
        const text = commits.get(revision)?.get(decodeURIComponent(file.join('/')));
        return text === undefined ? reply(404, {}) : reply(200, text);
      }
      if (rest === '/src') {
        assert.equal(init.headers['Content-Type'], 'application/x-www-form-urlencoded');
        const form = new URLSearchParams(init.body);
        const changes = [...form].filter(([key]) => key.startsWith('/')).map(([key, value]) => [key.slice(1), value]);
        const id = commit(form.get('branch'), form.get('parents'), changes, form.get('message'));
        if (!id) return reply(409, { error: { message: 'Parent is not the branch head' } });
        return reply(201, '', location ? { location: 'https://api.bitbucket.org/2.0/repositories/team/config/commit/' + id } : {});
      }
    }
    if (hostname === 'api.github.com') {
      const rest = pathname.replace('/repos/team/config', '');
      const headers = { 'github-authentication-token-expiration': '2027-03-01 10:00:00 UTC' };
      if (rest === '') return reply(200, { id: 77, full_name: 'team/config', private: isPrivate, default_branch: 'main', permissions: { push } }, headers);
      if (rest.startsWith('/git/ref/heads/')) {
        const name = rest.slice(15);
        return branches.has(name) ? reply(200, { object: { sha: branches.get(name) } }) : reply(404, {});
      }
      if (rest === '/git/refs') {
        const { ref, sha: target } = JSON.parse(init.body);
        branches.set(ref.replace('refs/heads/', ''), target);
        return reply(201, {});
      }
      if (rest.startsWith('/contents/')) {
        const text = commits.get(searchParams.get('ref'))?.get(rest.slice(10));
        return text === undefined ? reply(404, {}) : reply(200, { type: 'file', encoding: 'base64',
          size: text.length, content: Buffer.from(text).toString('base64') });
      }
      if (pathname === '/graphql') {
        const { input } = JSON.parse(init.body).variables;
        const changes = input.fileChanges.additions.map(a => [a.path, Buffer.from(a.contents, 'base64').toString()]);
        const id = commit(input.branch.branchName, input.expectedHeadOid, changes, input.message.headline);
        return id ? reply(200, { data: { createCommitOnBranch: { commit: { oid: id } } } }) :
          reply(200, { errors: [{ type: 'STALE_DATA', message: 'Expected branch to point to another commit' }] });
      }
    }
    return reply(404, { error: { message: 'Unknown route' } });
  }
  const client = (link, token) => link.provider === 'bitbucket' ? bitbucket(link, bearer(token, send)) :
    github({ ...link, token }, send);
  return { send, client, commits, branches, seen };
}

const project = { id: '10001', key: 'PLAT' };
const mirror = () => ({ uid: 'a1b2c3d4-0000-4000-8000-000000000000', source: { ...project, type: 'software' },
  def: { version: 1, name: 'review-plat-12', ttl: '2h', mirror: 'PLAT', seed: { jql: 'key = PLAT-12', limit: 1 } } });

for (const provider of ['bitbucket', 'github']) for (const location of [true, false]) {
  if (provider === 'github' && !location) continue;
  test(provider + ' token connection saves one branch, commits only changes and refuses a moved branch' +
      (location ? '' : ' without a Location header'), async () => {
    const server = host({ location });
    const store = memory();
    const git = gitSync({ store, client: server.client, now: () => 5 });
    await git.connect({ provider, repo: 'team/config', token: tokens[provider] });
    const link = await git.lookup();
    assert.deepEqual([link.provider, link.auth, link.repo, link.connectedAt], [provider, 'token', 'team/config', 5]);
    assert.equal(link.tokenExpires, provider === 'github' ? Date.UTC(2027, 2, 1, 10) : undefined);

    const s = mirror();
    const first = await git.save(s, null, async () => {});
    assert.deepEqual([first.branch, first.committed, first.provider], ['scratch/PLAT-12-a1b2c3d4', true, provider]);
    assert.equal(server.branches.get(first.branch), first.sha);
    assert.equal(first.url, commitUrl(provider, 'team/config', first.sha));
    assert.ok(trustedPage(first.url) && trustedPage(pullRequestUrl(provider, 'team/config', first.branch)));
    assert.match(server.commits.get(first.sha).get('scenarios/plat/review-plat-12.yml'), /mirror: PLAT/);
    assert.equal(server.branches.get('main'), sha('root'));
    assert.deepEqual([(await git.save(s, null, async () => {})).committed], [false]);

    s.def.ttl = '8h';
    const second = await git.save(s, null, async () => {});
    assert.ok(second.committed && second.sha !== first.sha);
    server.branches.set(first.branch, first.sha);
    s.def.ttl = '1d';
    await assert.rejects(git.save(s, null, async () => {}), /changed externally/);
    assert.ok(server.seen.every(header => header === 'Bearer ' + tokens[provider]));
  });
}

test('a token stays in secret storage and leaves with the connection', async () => {
  const store = memory();
  const git = gitSync({ store, client: host().client });
  await git.connect({ provider: 'bitbucket', repo: 'team/config', token: tokens.bitbucket });
  const visible = JSON.stringify([await git.connections(), await store.list(''), await git.lookup()]);
  assert.ok(!visible.includes(tokens.bitbucket));
  const {tokenKey} = await git.lookup();
  const [link] = (await git.connections()).links;
  assert.deepEqual([link.provider, link.auth, link.repo], ['bitbucket', 'token', 'team/config']);
  assert.ok(!('projectKey' in link || 'projectId' in link || 'tokenKey' in link));
  assert.equal(await store.secret.get(tokenKey), tokens.bitbucket);
  await git.connect(null);
  assert.equal(await store.secret.get(tokenKey), undefined);
  assert.equal(await git.lookup(), null);
  assert.deepEqual((await git.connections()).links, []);
  await assert.rejects(git.save(mirror(), null, async () => {}), /Repository connections/);
});

test('one Bitbucket connection accepts relative and clone paths and routes Save by source', async () => {
  const store = memory();
  const server = host();
  const git = gitSync({ store, client:server.client });
  const connect = repo => git.connect({ provider:'bitbucket', repo, token:tokens.bitbucket });
  for (const path of ['team/config', '/team/config/', 'team/config.git', 'bitbucket.com/team/config',
    'https://bitbucket.org/team/config.git']) {
    await connect(path);
    assert.equal((await git.lookup()).repo, 'team/config');
  }
  const calls = server.seen.length;
  for (const path of ['https://example.org/team/config', 'team/..', '../config', 'team/config/src/main',
    'team/config?x', 'team/config#ref', 'team/config%2Fmain', 'team/.git']) {
    await assert.rejects(connect(path), /path after bitbucket/);
  }
  assert.equal(server.seen.length, calls, 'Invalid paths make no requests');
  const plat = mirror();
  const ops = { uid:'abcdef01-0000-4000-8000-000000000000', source:{id:'20002',key:'OPS'},
    def:{version:1,name:'ops-copy',ttl:'1h',mirror:'OPS'} };
  const save = space => git.save(space,null,async () => {});
  const a = await save(plat), b = await save(ops);
  assert.deepEqual([a.branch,b.branch], ['scratch/PLAT-12-a1b2c3d4','scratch/OPS-abcdef01']);
  assert.deepEqual([...server.commits.get(b.sha).keys()], ['README.md', 'scenarios/ops/ops-copy.yml']);
  assert.equal((await save(plat)).sha, a.sha);
  assert.equal(server.branches.get('main'), sha('root'));
  await git.connect({ provider:'github', repo:'team/config', token:tokens.github });
  await assert.rejects(save(plat), /connected repository changed/);
});

test('failed replacement preserves the working repository and its token', async () => {
  const store = memory();
  const git = gitSync({store, client:host().client});
  const input = {provider:'bitbucket', repo:'team/config', token:tokens.bitbucket};
  await git.connect(input);
  const first = await git.lookup();
  store.put = async () => { throw Error('Storage failure'); };
  await assert.rejects(git.connect({...input, token:tokens.bitbucket + 'new'}), /Storage failure/);
  assert.deepEqual(await git.lookup(),first);
  assert.equal(await store.secret.get(first.tokenKey),tokens.bitbucket);
});

test('only a repository-scoped token that can write to a private repository connects', async () => {
  const store = memory();
  const attempt = (options, input) => gitSync({ store, client: host(options).client })
    .connect({ provider: 'bitbucket', repo: 'team/config', token: tokens.bitbucket, ...input });
  await assert.rejects(attempt({}, { token: 'ATATT3xFfGF0' + 'c'.repeat(40) }), /personal Atlassian API token/);
  await assert.rejects(attempt({}, { token: 'ATBB' + 'c'.repeat(30) }), /app passwords/);
  await assert.rejects(attempt({}, { provider: 'github', token: 'ghp_' + 'c'.repeat(36) }), /fine-grained/);
  await assert.rejects(attempt({}, { token: 'short' }), /without spaces/);
  await assert.rejects(attempt({}, { token: tokens.bitbucket + ' x' }), /without spaces/);
  await assert.rejects(attempt({}, { provider: 'gitlab' }), /Bitbucket or GitHub/);
  await assert.rejects(attempt({}, { repo: 'team' }), /path after bitbucket\.org/);
  await assert.rejects(attempt({}, { provider: 'github', repo: '../x', token: tokens.github }), /owner\/repository/);
  await assert.rejects(attempt({ isPrivate: false }), /private repository/);
  await assert.rejects(attempt({ scopes: 'repository' }), /cannot write/);
  await assert.rejects(attempt({ push: false }, { provider: 'github', token: tokens.github }), /account cannot push/);
  await assert.rejects(attempt({ credential: 'api_token' }), /personal Bitbucket credential/);
  await assert.rejects(attempt({ scopes: 'repository:admin' }), /Repositories: Write/);
  await gitSync({ store: memory(), client: host({ credential: 'project_access_token', scopes: 'pullrequest:write, project' }).client })
    .connect({ provider: 'bitbucket', repo: 'team/config', token: tokens.bitbucket });
  await assert.rejects(attempt({ status: 401 }), /Bitbucket · The access token was rejected or has expired/);
  await assert.rejects(attempt({ status: 404 }, { provider: 'github', token: tokens.github }), /GitHub · The repository or branch is not visible/);
  await assert.rejects(attempt({}, { token: undefined }), /Enter an access token/);
  assert.deepEqual(await store.list(''), []);
  assert.equal(tokenProblem('bitbucket', tokens.bitbucket), null);
  assert.equal(tokenProblem('github', tokens.github), null);
});

test('a revoked token and a swapped repository stop a save with a clear reason', async () => {
  const store = memory();
  const server = host();
  const git = gitSync({ store, client: server.client });
  await git.connect({ provider: 'bitbucket', repo: 'team/config', token: tokens.bitbucket });
  const revoked = gitSync({ store, client: host({ status: 401 }).client });
  await assert.rejects(revoked.save(mirror(), null, async () => {}), /rejected or has expired/);
  const swapped = await bitbucket({ repo: 'team/config', repoId: '{other}' }, bearer(tokens.bitbucket, server.send)).catch(e => e);
  assert.match(swapped.message, /configured private repository/);
  await store.secret.delete((await git.lookup()).tokenKey);
  await assert.rejects(git.save(mirror(), null, async () => {}), /access token is missing/);
});

test('the operator GitHub App requires a site connection before using an old project repository', async () => {
  const store = memory();
  const installed = { repoId: 23, repo: 'team/app', installationId: 2, head: async () => 'base' };
  const client = async link => link.discover ? { repositories: [installed.repo] } : installed;
  const git = gitSync({ store, app: { installationId: 2 }, client });
  await store.put('github:10001', { projectId: '10001', projectKey: 'PLAT', installationId: 2, repo: 'team/app', repoId: 23 });
  assert.equal(await git.lookup(), null, 'An old project token must not become site-wide.');
  await git.connect({ repo: 'team/app' });
  assert.deepEqual([(await git.lookup()).provider, (await git.lookup()).auth], ['github', 'app']);
  const listed = await git.connections();
  assert.deepEqual([listed.links[0].auth, listed.app.repositories], ['app', ['team/app']]);
  await assert.rejects(git.connect({ provider: 'bitbucket', repo: 'team/app' }), /Enter an access token/);
  await git.connect({ repo: 'team/app' });
  assert.equal((await git.lookup()).installationId, 2);
  // Another site has no operator app. Its stale record is ignored, never an error.
  const elsewhere = gitSync({ store, client });
  assert.equal(await elsewhere.lookup(), null);
  assert.deepEqual(await elsewhere.connections(), { links: [], app: null });
  await assert.rejects(gitSync({ store, app: { installationId: 3 }, client }).lookup(), /Reconnect/);
});

test('the browser opens only commit, pull request and token pages of a validated repository', () => {
  const branch = 'scratch/PLAT-12-a1b2c3d4';
  assert.equal(commitUrl('bitbucket', 'team/config', 'a'.repeat(40)), 'https://bitbucket.org/team/config/commits/' + 'a'.repeat(40));
  assert.equal(commitUrl('github', 'team/config', 'a'.repeat(40)), 'https://github.com/team/config/commit/' + 'a'.repeat(40));
  assert.equal(pullRequestUrl('bitbucket', 'team/config', branch), 'https://bitbucket.org/team/config/pull-requests/new?source=' + branch + '&t=1');
  assert.equal(pullRequestUrl('github', 'team/config', branch), 'https://github.com/team/config/compare/main...' + branch + '?quick_pull=1');
  assert.equal(tokenPage('github', 'team/config'), 'https://github.com/settings/personal-access-tokens/new?name=ScratchSpace&' +
    'description=Commits+saved+ScratchSpace+configurations&target_name=team&expires_in=90&contents=write');
  assert.ok(trustedPage(tokenPage('github', '')), 'The form opens before a repository is entered.');
  assert.ok(!trustedPage('https://github.com/settings/personal-access-tokens/new?name=ScratchSpace&x=<script>'));
  for (const provider of ['bitbucket', 'github']) assert.ok(trustedPage(tokenPage(provider, 'team/config')));
  assert.ok(trustedPage('https://github.com/organizations/team/settings/installations/45'));
  for (const url of ['https://github.com/team/config/commit/abc', 'https://evil.example/team/config/commits/' + 'a'.repeat(40),
    'https://bitbucket.org/team/config/pull-requests/new?source=main&t=1', 'https://github.com/team/config/compare/main...other?quick_pull=1',
    'https://bitbucket.org/team/config/commits/' + 'a'.repeat(40) + '?x=javascript:1', 'javascript:alert(1)', undefined])
    assert.equal(trustedPage(url), false, String(url));
});

test('a Jira admin connects Bitbucket, the plan and report name it and agents receive only the commit', async () => {
  const site = simulatedJira();
  const store = memory();
  const server = host();
  const git = gitSync({ store, client: server.client });
  const { run } = spaces({ ...site, store, git });
  const input = { provider: 'bitbucket', repo: 'bitbucket.org/team/config.git', token: tokens.bitbucket };
  site.user.admin = false;
  await assert.rejects(run('connect', input), /Administer Jira/);
  site.user.admin = true;
  assert.equal((await run('home')).repositories, true);
  const original = site.jira.source;
  site.jira.source = () => assert.fail('Connection must not look up a Jira project');
  const listed = await run('connect', input);
  site.jira.source = original;
  assert.deepEqual([listed.links[0].provider, listed.links[0].repo, listed.app], ['bitbucket', 'team/config', null]);
  assert.ok(!JSON.stringify(listed).includes(tokens.bitbucket));
  const plan = await run('plan', { definition: 'name: isolated\nmirror: PLAT\nseed: {jql: key = PLAT-12, limit: 1}' });
  assert.deepEqual([plan.linked, plan.provider], [true, 'bitbucket']);
  assert.ok(plan.steps.includes('Save commits to a private Bitbucket branch'));
  let row = await run('apply', plan);
  const call = (operation, args) => run(operation, { spaceId: row.spaceId, key: row.key, ...args });
  for (let i = 0; row.step && i < 20; i++) row = await call('resume');
  const saved = await call('save');
  assert.ok(saved.sync.committed);
  assert.match(saved.sync.url, /^https:\/\/bitbucket\.org\/team\/config\/commits\/[a-f0-9]{40}$/);
  const { space } = await call('report');
  assert.deepEqual([space.linked, space.provider, space.repository], [true, 'bitbucket', 'team/config']);
  assert.match(server.commits.get(saved.sync.sha).get('projects/plat/workflows.yml'), /statuses|transitions/);
  assert.deepEqual((await run('connect', { repo: null })).links, []);
  assert.equal((await call('save')).sync, undefined);
});
