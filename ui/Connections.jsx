import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { providers, repositoryName, repositoryPath, tokenPage, tokenProblem } from '../src/repository.js';
import { call, local, openExternal } from './api';
import { Action, Modal, Notice } from './common';

const guide = {
  bitbucket:{ place:'acme/team-config', token:'Repository access token',
    scope:'In Repository settings → Access tokens, grant Repositories → Write.' },
  github:{ place:'owner/repository', token:'Fine-grained access token',
    scope:'Select only this repository and grant Contents → Read and write.' },
};

function expiry({ tokenExpires }) {
  if (!tokenExpires) return null;
  const days = Math.ceil((tokenExpires - Date.now()) / 86400000);
  return days <= 0 ? 'token expired' : days <= 14 ? 'token expires in ' + days + (days === 1 ? ' day' : ' days') : null;
}

export function Connections({ close, changed }) {
  const [data,set] = useState(null);
  const [provider,host] = useState('bitbucket');
  const [repo,edit] = useState('');
  const [token,type] = useState('');
  const [busy,wait] = useState('');
  const [error,fail] = useState('');
  useEffect(() => {
    call('connections').then(result => {
      const current = result.links[0];
      if (current) { host(current.provider); edit(current.repo); }
      set(result);
    }).catch(e => fail(e.message));
  },[]);
  const existing = data?.links[0];
  function select(next) {
    host(next);
    edit(existing?.provider === next ? existing.repo : '');
    type(''); fail('');
  }
  async function change(input) {
    wait(input ? 'connect' : 'disconnect'); fail('');
    try {
      const result = await call('connect',input || {repo:null});
      set(result);
      type('');
      edit(result.links[0]?.repo || '');
      changed();
    } catch (e) { fail(e.message); }
    finally { wait(''); }
  }
  const name = repositoryPath(provider,repo), secret = token.trim();
  const same = existing?.provider === provider && existing.repo === name;
  const settings = tokenPage(provider,repo);
  const problem = secret && tokenProblem(provider,secret);
  const ready = repositoryName.test(name) && secret && !problem;
  async function openSettings(event) {
    // Custom UI is sandboxed. Use the Forge bridge there and a native link in preview.
    if (local) return;
    event.preventDefault();
    try { await openExternal(settings); }
    catch { fail('Could not open token settings. Copy the link and open it in a new tab.'); }
  }
  return <Modal title="Repository connections" close={() => !busy && close()}>
    <p>Connect one private repository for this site. Save creates a branch for each space.</p>
    {existing && <div className="row result">
      <div><strong>{existing.repo}</strong>
        <small>{providers[existing.provider]} · Access token
          {expiry(existing) && <span className="bad"> · {expiry(existing)}</span>}</small></div>
      <Action className="plain" locked={!!busy} busy={busy === 'disconnect'} onClick={() => change(null)}>Disconnect</Action>
    </div>}
    {!data && !error && <p>Loading connections…</p>}
    {data && <div className="form">
      <label>Repository host<select disabled={!!busy} value={provider} onChange={e => select(e.target.value)}>
        {Object.entries(providers).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Private repository<input disabled={!!busy} value={repo} onChange={e => edit(e.target.value)}
        placeholder={guide[provider].place} spellCheck={false} autoCapitalize="none"/>
        {provider === 'bitbucket' && <small>Enter the path after bitbucket.org/ or paste the HTTPS clone URL.</small>}
      </label>
      <div className="token-field">
        <label>{guide[provider].token}<input type="password" disabled={!!busy} value={token} autoComplete="off"
          aria-describedby="token-instructions" onChange={e => type(e.target.value)} placeholder="Paste token"/></label>
        <small id="token-instructions">{guide[provider].scope}</small>
        <a className="token-settings" href={settings} target="_blank" rel="noopener noreferrer" onClick={openSettings}>
          Open token settings <ExternalLink aria-hidden="true"/>
        </a>
      </div>
      {problem && <Notice kind="warn">{problem}</Notice>}
      {existing && name && !same && <Notice kind="warn">This replaces {existing.repo} for the site. Spaces already saved there can only sync to that repository.</Notice>}
    </div>}
    {error && <Notice kind="error">{error}</Notice>}
    {data && <small className="footnote">The default branch must be main. Forge stores the token encrypted.</small>}
    <div className="actions end">
      <Action className="plain" locked={!!busy} onClick={close}>Done</Action>
      {data && <Action className="primary" busy={busy === 'connect'} locked={!!busy} disabled={!ready}
        onClick={() => change({provider,repo:name,token:secret})}>
        {same ? 'Replace token' : 'Connect repository'}</Action>}
    </div>
  </Modal>;
}
