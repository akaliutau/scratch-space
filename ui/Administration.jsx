import React, { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Action, Modal, Notice, formatTime } from './common';
import { settingNames } from './Changes';
import { call } from './api';

export function TeamAccess({close}) {
  const [projects,setProjects] = useState([]);
  const [allowed,setAllowed] = useState([]);
  const [key,select] = useState('');
  const [busy,wait] = useState('');
  const [error,fail] = useState('');
  useEffect(() => {
    Promise.all([call('projects'),call('access')]).then(([list,enabled]) => {
      setProjects(list); setAllowed(enabled);
    }).catch(e => fail(e.message));
  },[]);
  async function update(project,id) {
    wait(project);
    try {
      setAllowed(await call('access',{project,id,enabled:!id}));
      select(''); fail('');
    } catch (e) { fail(e.message); }
    finally { wait(''); }
  }
  return <Modal close={() => !busy && close()} title="Team access">
    <p>Enable a source so ScratchSpace can create mirrors with the app’s Jira permissions. Copied permission schemes can give other people access to the new project.</p>
    <div className="team-roles">
      <p><strong>Developers</strong> with Browse Projects can create up to three mirrors, test, save and share their work.</p>
      <p><strong>Maintainers</strong> with Administer Projects can also deploy their own or shared changes.</p>
      <p><strong>Jira admins</strong> manage access, repository connections, permission changes and recovery.</p>
    </div>
    <div className="actions project-access">
      <select aria-label="Source project" value={key} disabled={!!busy} onChange={e => select(e.target.value)}>
        <option value="">Choose a source</option>
        {projects.filter(p => !allowed.some(r => r.key === p.key)).map(p =>
          <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
      </select>
      <Action className="primary" busy={!!key && busy === key} locked={!!busy} disabled={!key} onClick={() => update(key)}>Enable</Action>
    </div>
    {allowed.map(p => <div key={p.id} className="row rule-line">
      <strong>{p.name} · {p.key}</strong>
      <Action className="plain" busy={busy === p.key} locked={!!busy} onClick={() => update(p.key,p.id)}>Disable</Action>
    </div>)}
    {error && <Notice kind="error">{error}</Notice>}
    <small>Disabling a source stops delegated actions. Existing projects keep their Jira permissions and expire on schedule.</small>
  </Modal>;
}

function Undo({plan,close,complete}) {
  const [review,confirmReview] = useState(false);
  const [permissions,confirmPermissions] = useState(false);
  const [busy,wait] = useState(false);
  const [error,fail] = useState('');
  async function undo() {
    wait(true);
    try {
      for (let i=0;i<200;i++) {
        const result = await call('undo',{id:plan.id,sourceId:plan.source.id,sourceKey:plan.source.key,
          planId:plan.planId,confirm:true,confirmReview:review,confirmPermissions:permissions});
        if (!result.pending) return complete(result);
        await new Promise(resolve => setTimeout(resolve,600));
      }
      throw Error('Recovery is still pending. Open it again to verify.');
    } catch (e) { fail(e.message); }
    finally { wait(false); }
  }
  const value = v => typeof v === 'object' ? JSON.stringify(v) : 'Scheme ' + v;
  return <Modal title={'Undo last deployment to ' + plan.source.key + '?'} close={() => !busy && close()}>
    <p>Deployed by {plan.actor} on {formatTime(plan.at)}. Issue history and notifications stay in place.</p>
    <div className="deploy-options">
      {plan.rows.map(r => <div key={r.key} className="rule-line recovery-value">
        <strong>{r.name || settingNames[r.kind]}</strong>
        <small>{r.keep ? r.keep + ' · stays in Jira' : r.applied ? 'Restored' :
          value(r.current) + ' → ' + value(r.previous)}</small>
      </div>)}
    </div>
    {plan.review && <label className="checkbox"><input type="checkbox" disabled={busy} checked={review}
      onChange={e => confirmReview(e.target.checked)}/>Move affected Code Review items back to In Progress.</label>}
    {plan.permissions && <label className="checkbox"><input type="checkbox" disabled={busy} checked={permissions}
      onChange={e => confirmPermissions(e.target.checked)}/>Restore permissions on {plan.source.key}. This may change who has access.</label>}
    {error && <Notice kind="error">{error}</Notice>}
    <div className="actions end">
      <Action className="plain" locked={busy} onClick={close}>Close</Action>
      {!!plan.count && <Action className="primary" disabled={(plan.review && !review) || (plan.permissions && !permissions)}
        busy={busy} onClick={undo}>Restore {plan.source.key}</Action>}
    </div>
  </Modal>;
}

export function Recoveries({entries,refresh}) {
  const [busy,wait] = useState('');
  const [plan,show] = useState(null);
  const [error,fail] = useState('');
  const [message,setMessage] = useState('');
  async function preview(point) {
    wait(point.id);
    try { show(await call('undoPlan',{sourceId:point.source.id,id:point.id})); fail(''); }
    catch (e) { fail(e.message); }
    finally { wait(''); }
  }
  return <>
    {message && <Notice>{message}</Notice>}
    {!!entries?.length && <details className="recoveries">
      <summary>Deployment recovery · {entries.length}</summary>
      {entries.map(point => <div className="row rule-line" key={point.id}>
        <div><strong>{point.source.key}</strong><small>{point.actor} · {formatTime(point.at)} · {point.continuing ? 'Recovery in progress' : 'Until ' + formatTime(point.expires)}</small></div>
        <Action className="plain" icon={RotateCcw} busy={point.id === busy} locked={!!busy}
          onClick={() => preview(point)}>{point.continuing ? 'Resume recovery' : point.count ? 'Undo last deployment' : 'View retained changes'}</Action>
      </div>)}
      {error && <Notice kind="error">{error}</Notice>}
    </details>}
    {plan && <Undo plan={plan} close={() => show(null)} complete={result => {
      setMessage('Restored ' + result.restored.length + (result.restored.length === 1 ? ' setting on ' : ' settings on ') + plan.source.key + '.' +
        (result.retained.length ? ' Kept ' + result.retained.join(', ') + '.' : ''));
      show(null); refresh();
    }}/>}
  </>;
}
