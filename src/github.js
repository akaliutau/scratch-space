import { sign } from 'node:crypto';
import { requireThat } from './definition.js';
import { repositoryName, scratchBranch } from './repository.js';

function jwt(clientId, pem) {
  const time = Math.floor(Date.now() / 1000);
  const encode = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({ iat: time - 60, exp: time + 480, iss: clientId });
  return token + '.' + sign('RSA-SHA256', Buffer.from(token), pem).toString('base64url');
}

// Create one short-lived, repository-scoped client per operation. An operator
// GitHub App mints an installation token. A site without one supplies a
// fine-grained token limited to the repository.
export async function github({ repo, clientId, pem, token, repoId, installationId, discover }, send = fetch) {
  requireThat(token ? !discover && repositoryName.test(repo) : clientId && pem &&
    (discover ? Number.isSafeInteger(installationId) : repositoryName.test(repo)), 'Incomplete GitHub configuration.');
  const path = '/repos/' + repo;
  let expires;
  async function call(token, url, data, optional = false) {
    const res = await send('https://api.github.com' + url, {
      method: data ? 'POST' : 'GET', redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json', 'User-Agent': 'ScratchSpace',
      },
      body: data && JSON.stringify(data),
    });
    const stamp = res.headers?.get?.('github-authentication-token-expiration');
    // The header format is undocumented. Without a readable date the token counts as non-expiring.
    if (stamp) expires = Date.parse(stamp) || Date.parse(stamp.replace(' UTC', 'Z').replace(' ', 'T')) || expires;
    if (optional && res.status === 404) return null;
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.errors) {
      // GraphQL reports a moved branch or a missing grant with HTTP 200.
      const [first] = json.errors || [], message = first?.message || json.message || 'Request failed';
      const status = !res.ok ? res.status : first?.type === 'STALE_DATA' ? 409 :
        first?.type === 'FORBIDDEN' || /not accessible by/i.test(message) ? 403 : 422;
      throw Object.assign(Error('GitHub ' + status + ' ' + message.slice(0, 230)), { status });
    }
    return json;
  }
  let access = token, install;
  if (!token) {
    const auth = jwt(clientId, pem);
    if (discover) {
      const install = await call(auth, '/app/installations/' + installationId);
      const authorize = install.html_url;
      if (install.repository_selection !== 'selected') return { authorize };
      const {token} = await call(auth, '/app/installations/' + installationId + '/access_tokens',
        { permissions:{metadata:'read'} });
      const repositories = [];
      for (let page=1; ; page++) {
        const result = await call(token,'/installation/repositories?per_page=100&page=' + page);
        repositories.push(...result.repositories.filter(r => r.private && !r.archived &&
          r.default_branch === 'main').map(r => r.full_name));
        if (page * 100 >= result.total_count || !result.repositories.length) break;
      }
      return { authorize,repositories:repositories.sort() };
    }
    install = await call(auth, path + '/installation');
    requireThat(!installationId || String(install.id) === String(installationId), 'Unexpected GitHub installation.');
    ({ token: access } = await call(auth, '/app/installations/' + install.id + '/access_tokens',
      { permissions: { contents: 'write' }, ...(repoId ? { repository_ids: [Number(repoId)] } : { repositories: [repo.split('/')[1]] }) }));
  }
  const api = (suffix, body, optional) => call(access, path + suffix, body, optional);
  const meta = await api('');
  requireThat(meta.private && meta.default_branch === 'main' && (!repoId || String(meta.id) === String(repoId)),
    'Expected the configured private repository with main as its default branch.');
  // push reflects the account's role, not the token's grant. A missing grant surfaces on the first Save.
  requireThat(!token || meta.permissions?.push !== false, 'Your GitHub account cannot push to this repository.');
  const head = async branch => (await api('/git/ref/heads/' + branch, null, true))?.object.sha;
  async function read(sha, file) {
    const data = await api('/contents/' + file + '?ref=' + sha, null, true);
    if (!data) return null;
    requireThat(data.type === 'file' && data.encoding === 'base64' && data.size <= 120000, 'Unsupported Git file.');
    return Buffer.from(data.content, 'base64').toString('utf8');
  }
  async function branch(name, sha) {
    requireThat(scratchBranch.test(name), 'Invalid scratch branch.');
    const current = await head(name);
    if (current) requireThat(current === sha, 'Branch name already taken.');
    else await api('/git/refs', { ref: 'refs/heads/' + name, sha });
  }
  async function commit(name, expected, files, headline) {
    requireThat(name.startsWith('scratch/') && expected && files.length, 'Missing branch, parent or files.');
    const input = {
      branch: { repositoryNameWithOwner: repo, branchName: name }, expectedHeadOid: expected,
      message: { headline },
      fileChanges: { additions: files.map(([path, text]) => ({ path, contents: Buffer.from(text).toString('base64') })) },
    };
    const { data } = await call(access, '/graphql', {
      query: 'mutation ($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}',
      variables: { input },
    });
    return data.createCommitOnBranch.commit.oid;
  }
  return { repoId: meta.id, installationId: install?.id, repo: meta.full_name, expires, head, read, branch, commit };
}
