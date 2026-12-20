import YAML from 'yaml';
import { requireThat as ensure, sourceItem, watching } from './definition.js';
import { exportSettings } from './settings.js';
import { commitUrl, providers, repositoryName, tokenProblem } from './repository.js';

const print = object => YAML.stringify(object, { lineWidth: 0 });
// The storage prefix predates Bitbucket. Existing connections keep working.
const key = projectId => 'github:' + projectId;
const tokenKey = projectId => 'repository-token:' + projectId;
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

// Jira admins bind each source project to one private repository. A token
// connection works on any site and keeps its credential in Forge secret
// storage. The optional operator GitHub App serves the site it is pinned to.
// No credential is returned to the browser, an agent or the CLI.
export function gitSync({ app, store, client, now = Date.now }) {
  const seed = app?.projectId && { projectId:app.projectId, projectKey:app.projectKey,
    repo:app.repo, repoId:app.repoId, installationId:app.installationId };
  // Records written before Bitbucket support carry neither field.
  const normal = link => ({ provider:'github', auth:'app', ...link });
  const usable = link => link.auth === 'token' || (!!app && link.installationId === app.installationId);
  async function lookup(project) {
    const stored = await store.get(key(project.id));
    const found = stored ?? (seed?.projectId === project.id ? seed : null);
    if (!found || found.disabled) return null;
    const link = normal(found);
    if (link.auth === 'app' && !app) return null;
    ensure(link.projectKey === project.key && usable(link),
      'The project or repository connection changed. Reconnect the repository.');
    return link;
  }
  async function open(link) {
    if (link.auth !== 'token') return client(link);
    const token = await store.secret.get(tokenKey(link.projectId));
    ensure(token, 'The access token is missing. Reconnect the repository.');
    return client(link, token);
  }
  async function links() {
    const byId = new Map();
    if (seed) byId.set(seed.projectId, seed);
    for (const link of await store.list('github:')) byId.set(link.projectId,link);
    return [...byId.values()].filter(l => !l.disabled).map(normal).filter(usable)
      .map(({projectId,projectKey,provider,auth,repo,connectedAt,tokenExpires}) =>
        ({projectId,projectKey,provider,auth,repo,connectedAt,tokenExpires}));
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
  async function connect(project, input) {
    const binding = { projectId:project.id, projectKey:project.key };
    if (input === null) {
      await store.secret.delete(tokenKey(project.id));
      await store.put(key(project.id), { ...binding, disabled:true });
      return;
    }
    const { repo, token, provider = 'github' } = input;
    ensure(Object.hasOwn(providers,provider), 'Choose Bitbucket or GitHub.');
    ensure(typeof repo === 'string' && repositoryName.test(repo),
      'Enter the repository as ' + (provider === 'bitbucket' ? 'workspace' : 'owner') + '/repository.');
    const link = { ...binding, provider, auth:token === undefined ? 'app' : 'token', connectedAt:now() };
    if (link.auth === 'app') {
      ensure(provider === 'github' && app, 'Enter an access token for this repository.');
      link.installationId = app.installationId;
      const gh = await client({ ...link, repo });
      ensure(gh.installationId === app.installationId, 'Authorize the repository on the connected GitHub installation.');
      await store.secret.delete(tokenKey(project.id));
      await store.put(key(project.id), { ...link, repo:gh.repo, repoId:gh.repoId });
      return;
    }
    const problem = tokenProblem(provider,token);
    ensure(!problem, problem);
    // Prove that this token reaches the private repository before storing it.
    const remote = await client({ ...link, repo },token).catch(e => { throw explain(link,e); });
    await store.secret.set(tokenKey(project.id), token);
    await store.put(key(project.id), { ...link, repo:remote.repo, repoId:remote.repoId,
      ...(remote.expires && { tokenExpires:remote.expires }) });
  }

  async function save(s, data, persist, inventory) {
    const link = await lookup(s.source);
    ensure(link, 'Connect this source in Repository connections first.');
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
      s.git = { name:branch, repoId:gh.repoId, base, head:base };
      await persist();
    }
    const g = s.git;
    ensure(g.repoId === gh.repoId, 'The connected repository changed. Create a new space before saving.');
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
    const changed = (await Promise.all(files.map(async ([path,value]) =>
      await gh.read(head,path) === value ? null : [path,value]))).filter(Boolean);
    ensure(head === g.head || !changed.length, 'The branch changed externally. Reconcile its contents before saving.');
    g.head = changed.length ? await gh.commit(g.name,head,changed,(ticket || s.source.key) + ' Save ' + s.def.name) : head;
    await persist();
    return { branch:g.name, repo:gh.repo, provider:link.provider, sha:g.head, committed:!!changed.length,
      url:commitUrl(link.provider,gh.repo,g.head),
      ...(data && watching(s.def).includes('automation') && !inventory && { inventorySkipped:true }) };
  }
  return { lookup, links, connections, connect, save };
}
