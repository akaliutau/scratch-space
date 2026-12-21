import { requireThat } from './definition.js';
import { bitbucketPathHint, repositoryName, scratchBranch } from './repository.js';

const segments = value => value.split('/').map(encodeURIComponent).join('/');

// Same contract as the GitHub client. The transport is already authenticated,
// so a repository access token never reaches this module's callers.
export async function bitbucket({ repo, repoId }, send) {
  requireThat(typeof repo === 'string' && repositoryName.test(repo), bitbucketPathHint);
  const base = '/2.0/repositories/' + repo;
  let scopes, credential;
  async function call(suffix, { form, json, optional } = {}) {
    const res = await send(base + suffix, {
      method: form || json ? 'POST' : 'GET', redirect: 'error',
      headers: { Accept: 'application/json',
        ...(form && { 'Content-Type': 'application/x-www-form-urlencoded' }),
        ...(json && { 'Content-Type': 'application/json' }) },
      body: form ? form.toString() : json && JSON.stringify(json),
    });
    scopes = res.headers?.get?.('x-oauth-scopes') ?? scopes;
    credential = res.headers?.get?.('x-credential-type') ?? credential;
    if (optional && res.status === 404) {
      await res.text(); // release the connection for the next file
      return null;
    }
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}));
      if (res.status === 403 && /whitelist your IP|IP allowlist/i.test(detail.error?.message))
        throw Error('The Bitbucket workspace blocks this IP address. Ask a workspace admin to check the IP allowlist.');
      throw Object.assign(Error('Bitbucket ' + res.status + ' ' +
        String(detail.error?.message || 'Request failed').slice(0, 230)), { status: res.status });
    }
    return res;
  }
  const meta = await (await call('')).json();
  requireThat(meta.is_private && meta.mainbranch?.name === 'main' && (!repoId || meta.uuid === repoId),
    'Expected the configured private repository with main as its default branch.');
  // Bitbucket names the credential and its scopes. Refuse a personal credential
  // or a read-only token at connection time. pullrequest:write implies repository:write.
  requireThat(!credential || /^(repo|project|workspace)_access_token$/.test(credential),
    'This is a personal Bitbucket credential. Create a repository access token instead.');
  requireThat(!scopes || /\b(repository|pullrequest):write\b/.test(scopes),
    'This token cannot write to the repository. Create it with Repositories: Write.');
  const head = async branch =>
    (await (await call('/refs/branches/' + segments(branch), { optional: true }))?.json())?.target.hash;
  // Read by commit hash. Bitbucket cannot resolve a branch name containing a slash in this path.
  async function read(sha, file) {
    requireThat(/^[a-f0-9]{40}$/.test(sha), 'Expected a commit hash.');
    const res = await call('/src/' + sha + '/' + segments(file), { optional: true });
    if (!res) return null;
    const text = await res.text();
    requireThat(text.length <= 120000, 'Unsupported Git file.');
    return text;
  }
  async function branch(name, sha) {
    requireThat(scratchBranch.test(name), 'Invalid scratch branch.');
    const current = await head(name);
    if (current) requireThat(current === sha, 'Branch name already taken.');
    else await call('/refs/branches', { json: { name, target: { hash: sha } } });
  }
  // The parent is Bitbucket's optimistic lock. A stale parent returns 409 and writes nothing.
  async function commit(name, expected, files, headline) {
    requireThat(name.startsWith('scratch/') && expected && files.length, 'Missing branch, parent or files.');
    const form = new URLSearchParams({ branch: name, parents: expected, message: headline });
    for (const [path, text] of files) form.append('/' + path, text);
    const res = await call('/src', { form });
    const created = res.headers?.get?.('location')?.match(/\/commit\/([a-f0-9]{40})$/)?.[1] || await head(name);
    requireThat(created && created !== expected, 'Bitbucket did not confirm the commit.');
    return created;
  }
  return { repoId: meta.uuid, repo: meta.full_name, head, read, branch, commit };
}

export const bearer = (token, send) => (path, init) =>
  send('https://api.bitbucket.org' + path, { ...init, headers: { ...init.headers, Authorization: 'Bearer ' + token } });
