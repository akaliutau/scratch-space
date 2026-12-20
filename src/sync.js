import { randomUUID } from 'node:crypto';
import YAML from 'yaml';
import { requireThat as ensure, sourceItem, watching } from './definition.js';
import { batches, exportSettings } from './settings.js';
import { bitbucketPathHint, commitUrl, providers, repositoryName, repositoryPath, tokenProblem } from './repository.js';

const print = object => YAML.stringify(object, { lineWidth: 0 });
// Forge scopes storage to this installation. A project-scoped token from an
// older version must never become the default for the whole site.
const key = 'repository';
const hints = {
  401:'The access token was rejected or has expired. Create a new token and reconnect the repository.',
  403:'The access token cannot write to this repository. Check its permissions and reconnect.',
  404:'The repository or branch is not visible to this access token.',
  409:'The branch changed externally. Reconcile its contents before saving.',
  429:'The repository host is limiting requests. Wait a few minutes and save again.',
};
// GitHub hides a private repository behind 404 until an organization approves a new token.
const pending = ' If the repository belongs to an organization, an owner may need to approve the token first.';
const explain = (link, e) => link.auth === 'token' && hints[e.status] ?
  Error(providers[link.provider] + ' · ' + hints[e.status] + (link.provider === 'github' && e.status === 404 ? pending : '')) : e;

// A Jira admin connects one private repository per site. Only Save needs
// the mirror's source project, to choose its branch and export paths.
export function gitSync({ app, store, client, now = Date.now }) {
  const seed = app?.repoId && !app.projectId && { provider:'github', auth:'app',
    repo:app.repo, repoId:app.repoId, installationId:app.installationId };
  async function lookup() {
    const link = await store.get(key) ?? seed;
    if (!link || link.disabled || (link.auth === 'app' && !app)) return null;
    ensure(link.auth === 'token' || link.installationId === app.installationId,
      'The GitHub installation changed. Reconnect the repository.');
    return link;
  }
  async function open(link) {
    if (link.auth !== 'token') return client(link);
    const token = await store.secret.get(link.tokenKey);
    ensure(token, 'The access token is missing. Reconnect the repository.');
    return client(link, token);
  }
  async function links() {
    const link = await lookup().catch(() => null);
    if (!link) return [];
    const { provider,auth,repo,connectedAt,tokenExpires } = link;
    return [{ provider,auth,repo,connectedAt,tokenExpires }];
  }
  async function connections() {
    return {
      links:await links(),
      app:app ? {
        authorize:'https://github.com/settings/installations/' + app.installationId,
        suggested:app.repo,
        ...await client({provider:'github',auth:'app',installationId:app.installationId, discover:true})
          .catch(() => ({ error:'GitHub discovery failed. Check the installation or enter the private repository below.' })),
      } : null,
    };
  }
  async function connect(input) {
    const previous = await store.get(key);
    if (input === null) {
      await store.put(key, { disabled:true });
    } else {
      const { token, provider = 'github' } = input;
      ensure(Object.hasOwn(providers,provider), 'Choose Bitbucket or GitHub.');
      const repo = repositoryPath(provider,input.repo);
      ensure(repositoryName.test(repo), provider === 'bitbucket' ? bitbucketPathHint : 'Enter the repository as owner/repository.');
      const link = { provider, repo, auth:token === undefined ? 'app' : 'token', connectedAt:now() };
      if (link.auth === 'app') {
        ensure(provider === 'github' && app, 'Enter an access token for this repository.');
        link.installationId = app.installationId;
      } else {
        const problem = tokenProblem(provider,token);
        ensure(!problem, problem);
      }
      const remote = await client(link, token).catch(e => { throw explain(link,e); });
      if (link.auth === 'app') ensure(remote.installationId === app.installationId,
        'Authorize the repository on the connected GitHub installation.');
      // Validate first, then swap a single record. A failed replacement must
      // never pair the old destination with the new token.
      if (token) {
        link.tokenKey = 'repository-token:' + randomUUID();
        await store.secret.set(link.tokenKey, token);
      }
      try {
        await store.put(key, { ...link, repo:remote.repo, repoId:remote.repoId,
          ...(remote.expires && { tokenExpires:remote.expires }) });
      } catch (error) {
        if (link.tokenKey) await store.secret.delete(link.tokenKey);
        throw error;
      }
    }
    if (previous?.tokenKey) await store.secret.delete(previous.tokenKey);
  }

  async function save(s, data, persist, inventory) {
    const link = await lookup();
    ensure(link, 'Connect a repository in Repository connections first.');
    try { return await write(link, s, data, persist, inventory); }
    catch (e) { throw explain(link,e); }
  }
  async function write(link, s, data, persist, inventory) {
    const gh = await open(link);
    const project = s.source.key.toLowerCase();
    const ticket = sourceItem(s.def);
    const branch = 'scratch/' + (ticket || s.source.key) + '-' + s.uid.slice(0,8);
    if (!s.git) {
      const base = await gh.head('main');
      ensure(base, 'Initialize main before saving a scratch branch.');
      s.git = { name:branch, provider:link.provider, repoId:gh.repoId, base, head:base };
      await persist();
    }
    const g = s.git;
    ensure(g.repoId === gh.repoId && (!g.provider || g.provider === link.provider), 'The connected repository changed. Create a new space before saving.');
    if (!g.ready) {
      await gh.branch(g.name,g.base);
      g.ready = true;
      await persist();
    }
    const head = await gh.head(g.name);
    ensure(head, 'The scratch branch was removed.');
    const recipe = { version:1, name:s.def.name, ttl:s.def.ttl, mirror:s.source.key };
    if (s.def.watch) recipe.watch = s.def.watch;
    if (ticket) recipe.seed = { ...s.def.seed, jql:'key = ' + ticket };
    const files = [['scenarios/' + project + '/' + s.def.name + '.yml', print(recipe)]];
    if (data) {
      const settings = exportSettings(data);
      for (const category of watching(s.def,s.source.type)) {
        if (category === 'automation' && !inventory) continue;
        const file = (category === 'types' ? 'work-types' : category) + '.yml';
        const value = category === 'automation' ? { rules:inventory.map(({ name,state,components,hash }) => ({name,state,components,hash})) } : settings[file];
        if (value !== undefined) files.push(['projects/' + project + '/' + file, print(value)]);
      }
    }
    // Bound simultaneous requests, particularly on a first save where
    // Bitbucket returns a separate 404 for each file missing from main.
    const changed = (await batches(files, async ([path,value]) =>
      await gh.read(head,path) === value ? null : [path,value], 3)).filter(Boolean);
    ensure(head === g.head || !changed.length, 'The branch changed externally. Reconcile its contents before saving.');
    g.head = changed.length ? await gh.commit(g.name,head,changed,(ticket || s.source.key) + ' Save ' + s.def.name) : head;
    await persist();
    return { branch:g.name, repo:gh.repo, provider:link.provider, sha:g.head, committed:!!changed.length,
      url:commitUrl(link.provider,gh.repo,g.head),
      ...(data && watching(s.def).includes('automation') && !inventory && { inventorySkipped:true }) };
  }
  return { lookup, links, connections, connect, save };
}
