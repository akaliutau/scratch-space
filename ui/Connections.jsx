import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { providers, repositoryName, repositoryPath, tokenPage, tokenProblem } from '../src/repository.js';
import { call, openExternal } from './api';
import { Action, Modal, Notice } from './common';

const guide = {
  bitbucket:{ place:'acme/team-config', token:'Repository access token',
    scope:'Create it under Repository settings → Security → Access tokens with Repositories: Write.' },
  github:{ place:'owner/repository', token:'Fine-grained access token',
    scope:'The form opens pre-filled with Contents: Read and write. Under Repository access choose Only select repositories and this repository.' },
};

function expiry({ tokenExpires }) {
  if (!tokenExpires) return null;
  const days = Math.ceil((tokenExpires - Date.now()) / 86400000);
  return days <= 0 ? 'token expired' : days <= 14 ? 'token expires in ' + days + (days === 1 ? ' day' : ' days') : null;
}

export function Connections({ close, changed }) {
  const [data,set] = useState(null);
  const [provider,host] = useState('bitbucket');
  const [method,authorize] = useState('token');
  const [repo,edit] = useState('');
  const [token,type] = useState('');
  const [busy,wait] = useState('');
  const [error,fail] = useState('');
  const app = provider === 'github' && data?.app;
  const byApp = !!app && method === 'app';
  const discovered = app?.repositories?.[0] || app?.suggested || '';
  function refresh() {
    fail(''); wait('refresh');
    call('connections').then(set)
      .catch(e => fail(e.message))
      .finally(() => wait(''));
  }
  useEffect(refresh,[]);
  function select(next) {
    host(next);
    const installed = next === 'github' && data?.app;
    authorize(installed ? 'app' : 'token');
    edit(installed ? installed.repositories?.[0] || installed.suggested || '' : '');
    type(''); fail('');
  }
  async function change(input) {
    wait(input ? 'connect' : 'disconnect'); fail('');
    try {
      set(await call('connect',input || {repo:null}));
      type('');
      if (!byApp) edit('');
      changed();
    } catch (e) { fail(e.message); }
    finally { wait(''); }
  }
  const name = repositoryPath(provider,repo), secret = token.trim();
  const existing = data?.links[0];
  const same = existing?.provider === provider && existing.repo === name;
  const problem = !byApp && secret && tokenProblem(provider,secret);
  const ready = repositoryName.test(name) && (byApp ?
    !(same && existing.auth === 'app') && (!app.repositories || app.repositories.includes(name)) : secret && !problem);
  return <Modal title="Repository connections" close={() => !busy && close()}>
    <p>Connect one private repository for this site. Save chooses a separate branch for each mirror using the project or work item key.</p>
    {existing && <div className="row result">
      <div><strong>{existing.repo}</strong>
        <small>{providers[existing.provider]} · {existing.auth === 'app' ? 'GitHub App' : 'Access token'}
          {expiry(existing) && <span className="bad"> · {expiry(existing)}</span>}</small></div>
      <Action className="plain" locked={!!busy} busy={busy === 'disconnect'} onClick={() => change(null)}>Disconnect</Action>
    </div>}
    {!data && !error && <p>Loading connections…</p>}
    {data && <div className="form">
      <div className={app ? 'fields even' : undefined}>
        <label>Repository host<select disabled={!!busy} value={provider} onChange={e => select(e.target.value)}>
          {Object.entries(providers).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {app && <label>Authorize with<select disabled={!!busy} value={method}
          onChange={e => { authorize(e.target.value); edit(e.target.value === 'app' ? discovered : ''); type(''); }}>
          <option value="app">GitHub App</option><option value="token">Access token</option>
        </select></label>}
      </div>
      {byApp && <div><Action className="link" onClick={() => openExternal(app.authorize)}>Authorize a repository in GitHub <ExternalLink/></Action>
        <small>Grant the app access to the repository, then <Action className="link" locked={!!busy} busy={busy === 'refresh'} onClick={refresh}>refresh the list</Action>.</small></div>}
      {byApp && app.error && <Notice kind="warn">{app.error}</Notice>}
      <label>Private repository{byApp && app.repositories ? <select disabled={!!busy} value={repo} onChange={e => edit(e.target.value)}>
        <option value="">Choose a private repository with main</option>
        {app.repositories.map(option => <option key={option} value={option}>{option}</option>)}
      </select> : <input disabled={!!busy} value={repo} onChange={e => edit(e.target.value)} placeholder={guide[provider].place}
        spellCheck={false} autoCapitalize="none"/>}
        {provider === 'bitbucket' && <small>Use the path after bitbucket.org/ or bitbucket.com/. You can also paste the HTTPS clone URL.</small>}
      </label>
      {!byApp && <label>{guide[provider].token}<input type="password" disabled={!!busy} value={token} autoComplete="off" spellCheck={false}
        onChange={e => type(e.target.value)} placeholder="Paste once. It is not shown again."/>
        <small>{guide[provider].scope} <Action className="link" disabled={provider === 'bitbucket' && !repositoryName.test(name)}
          onClick={() => openExternal(tokenPage(provider,name))}>Open token settings <ExternalLink/></Action></small></label>}
      {problem && <Notice kind="warn">{problem}</Notice>}
      {existing && name && !same && <Notice kind="warn">This replaces {existing.repo} for the site. Mirrors already saved there can only sync to that repository.</Notice>}
    </div>}
    {error && <Notice kind="error">{error}</Notice>}
    {data && <small className="footnote">The repository needs a default branch named main. A token is stored encrypted in Forge.
      Agents and the CLI commit through the connection without seeing it.</small>}
    <div className="actions end">
      <Action className="plain" locked={!!busy} onClick={close}>Done</Action>
      {data && <Action className="primary" busy={busy === 'connect'} locked={!!busy} disabled={!ready}
        onClick={() => change({provider,repo:name,...(!byApp && {token:secret})})}>
        {same && !byApp ? 'Replace token' : 'Connect repository'}</Action>}
    </div>
  </Modal>;
}
