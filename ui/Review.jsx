import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ExternalLink, GitCommitHorizontal, GitPullRequest, LoaderCircle, RefreshCw, Save, SlidersHorizontal } from 'lucide-react';
import { schemes, standardWatch } from '../src/definition.js';
import { commitUrl, providers, pullRequestUrl } from '../src/repository.js';
import { call, openExternal } from './api';
import { Changes, settingNames } from './Changes';
import { Results } from './Detail';
import { Action, Expiry, FileActions, Isolation, JiraLink, Modal, Notice, Status } from './common';

export async function finish(space, progress = () => {}) {
  for (let i = 0; space.step && i < 200; i++) {
    progress(space);
    space = await call('resume', { spaceId: space.spaceId, key: space.key });
  }
  if (space.step) throw Error('Setup paused. Resume from Spaces.');
  return space;
}

function Approval({ checked, set }) {
  return <label className="checkbox"><input type="checkbox" checked={checked} onChange={e => set(e.target.checked)}/>
    Add a site-wide Code Review status. It remains after deleting the mirror.</label>;
}

const sampleSteps = { source:'Creating the temporary source', samples:'Adding two sample work items',
  isolate:'Copying the workflow', copy:'Creating the scratch project', populate:'Preparing the Story' };

// A site without a company-managed project can still try the whole flow.
// Both projects are temporary, clearly marked and removed together.
export function Sample({ open, close, admin }) {
  const [plan, setPlan] = useState();
  const [busy, setBusy] = useState('');
  const [error, fail] = useState('');
  const [consent, approve] = useState(false);
  useEffect(() => {
    if (admin) call('quickPlan').then(setPlan).catch(e => fail(e.message));
  }, [admin]);
  async function create() {
    setBusy(sampleSteps.source);
    fail('');
    try {
      const space = await call('quickStart', { requestId: plan.requestId, consent });
      open(await finish(space, s => setBusy(sampleSteps[s.step] || 'Finishing setup')));
    } catch (e) { fail(e.message); setBusy(''); }
  }
  return <Modal title="Try a sample project" close={() => !busy && close()}>
    <p>A client wants to export invoices as CSV. Add a Code Review step for that Story without touching a real project.</p>
    <ol className="steps quick">
      <li><div><strong>Create the pair</strong><small>A temporary source project with a Story and a Bug, and an isolated copy.</small></div></li>
      <li><div><strong>Change the copy</strong><small>Turn on Require Code Review. The copied Story is tested on the new path.</small></div></li>
      <li><div><strong>Deploy back</strong><small>Confirm the change on the temporary source after the checks pass.</small></div></li>
      <li><div><strong>Verify the result</strong><small>The Story now needs a review. The Bug keeps its workflow.</small></div></li>
    </ol>
    <small>Both Jira projects expire in two hours and go to Jira trash together. Site automations and notifications may run.</small>
    {plan?.needsStatus && <Notice kind="warn"><Approval checked={consent} set={approve}/></Notice>}
    {!admin && <Notice kind="warn">Creating the sample projects requires Administer Jira.</Notice>}
    {error && <Notice kind="error">{error}</Notice>}
    <div className="actions end">
      <small className="progress" role="status">{busy}</small>
      <Action className="plain" locked={!!busy} onClick={close}>Cancel</Action>
      <Action className="primary" busy={!!busy} disabled={!plan || (plan.needsStatus && !consent)} onClick={create}>Create sample</Action>
    </div>
  </Modal>;
}

function RepositoryLink({ space }) {
  if (!space.linked) return null;
  const {sync,repository,provider = 'github'} = space;
  const sha = sync?.repo === repository && (sync.provider || 'github') === provider && sync.sha;
  return <div><small>{providers[provider]}</small>
    {sha ? <span className="repository-links">
      <Action className="link github-link" icon={GitCommitHorizontal}
        title={repository + ' · ' + sync.branch + ' · ' + sha.slice(0,7)}
        onClick={() => openExternal(commitUrl(provider,repository,sha))}>
        View commit <ExternalLink/>
      </Action>
      <Action className="link github-link" icon={GitPullRequest} title={'Compare ' + sync.branch + ' with main'}
        onClick={() => openExternal(pullRequestUrl(provider,repository,sync.branch))}>
        Open pull request <ExternalLink/>
      </Action>
    </span> : <span>{repository}</span>}
  </div>;
}

const formLimit = 'Advanced forms deploy as unpublished templates. Jira Surveys and standard Jira forms are excluded.';

function Deployment({plan,close,run,busy}) {
  const rows = [
    ...plan.parts.filter(k => schemes.includes(k)).map(key => ({key, label:settingNames[key], detail:'Replace project scheme'})),
    ...(plan.changes || []).map(c => ({key:c.key, label:c.name, detail:settingNames[c.kind] + ' · ' +
      (c.state ? (c.state === 'ENABLED' ? 'Enable' : 'Disable') : c.sourceId ? 'Update' : 'Create only') +
      (c.keep ? ' · stays on undo' : '') + (c.kind === 'forms' ? ' unpublished template' : '')})),
  ];
  const [selected,select] = useState(rows.map(r => r.key));
  const [permissions,approve] = useState(false);
  const [review,restore] = useState(false);
  const access = selected.includes('permissions') && plan.permissionWarning;
  const migration = selected.includes('workflows') && plan.reviewWarning;
  const needsApproval = (access && !permissions) || (migration && !review);
  const progress = [...(plan.applied || []),...(plan.done || [])];
  return <Modal title={(plan.continuing ? 'Resume deployment to ' : 'Deploy changes to ') + plan.source + '?'} close={close}>
    {rows.length ? <>
      <p>{plan.continuing ? 'Continue the confirmed selection from ' : 'Choose what to apply from '}<strong>{plan.key}</strong> to <strong>{plan.source}</strong>.</p>
      <div className="deploy-options">{rows.map(({key,label,detail}) =>
        <label key={key} className="checkbox">
          <input type="checkbox" checked={selected.includes(key)} disabled={!!busy || plan.continuing}
            onChange={e => select(e.target.checked ? [...selected,key] : selected.filter(k => k !== key))}/>
          <span>{label}<small>{plan.rejected?.some(r => r.key === key) ? 'Refused by Jira' : progress.includes(key) ? 'Verified' : detail}</small></span>
        </label>)}</div>
    </> : <p>{plan.skipped?.length ? 'No changes are ready to deploy.' : 'No deployable settings have changed since the last sync.'}</p>}
    {plan.skipped?.length > 0 && <Notice kind="warn">{plan.skipped.map(({kind,name,reason},i) =>
      <p key={i}>{name || settingNames[kind]} · {reason}</p>)}</Notice>}
    {plan.retired && plan.canDiscard && <Notice kind="warn">{plan.surveyWarning} Discard this earlier plan and preview the current Jira settings.</Notice>}
    <small>{rows.length ? 'Work items and global definitions stay in place. Unselected changes stay pending.' : formLimit}</small>
    {!!rows.length && <small>{plan.replaces ? 'This replaces the previous recovery point.' : 'Recovery is available for seven days.'} New resources stay in Jira on undo.</small>}
    {access && <Notice kind="warn"><p>{access}</p>
      <label className="checkbox"><input type="checkbox" disabled={!!busy} checked={permissions} onChange={e => approve(e.target.checked)}/>
        I approve replacing permissions on {plan.source}</label>
    </Notice>}
    {migration && <Notice kind="warn"><p>{migration}</p>
      <label className="checkbox"><input type="checkbox" disabled={!!busy} checked={review} onChange={e => restore(e.target.checked)}/>
        I approve moving these items on {plan.source}</label>
    </Notice>}
    <div className="actions end">
      <Action className="plain" locked={!!busy} onClick={close}>{rows.length ? 'Cancel' : 'Close'}</Action>
      {plan.canDiscard && <Action className="plain" locked={!!busy} busy={busy === 'cancelDeploy'} onClick={() => run('cancelDeploy')}>
        {progress.length ? 'Stop remaining changes' : 'Discard pending copy'}</Action>}
      {!!rows.length && !(plan.retired && plan.canDiscard) && <Action className="primary" busy={busy === 'publish'} locked={!!busy}
        disabled={!selected.length || !!needsApproval}
        onClick={() => run('publish',{selected,confirmPermissions:permissions,confirmReview:review})}>
        Deploy to {plan.source}</Action>}
    </div>
  </Modal>;
}

function Watch({current,close,apply,busy,software}) {
  const [selected, set] = useState(current.filter(k => standardWatch.includes(k)));
  return <Modal title="Watch settings" close={close}>
    <p>Choose what Save records and Deploy changes checks. You can select individual changes before deployment.</p>
    <div className="watch-options">{standardWatch.filter(k => k !== 'features' || software || current.includes(k)).map(k =>
      <label key={k} className="checkbox"><input type="checkbox" disabled={!!busy} checked={selected.includes(k)}
        onChange={e => set(e.target.checked ? [...selected,k] : selected.filter(v => v !== k))}/>
        {settingNames[k]}</label>)}</div>
    <small>{formLimit}</small>
    <div className="actions end">
      <Action className="plain" locked={!!busy} onClick={close}>Cancel</Action>
      <Action className="primary" busy={busy === 'watch'} disabled={!selected.length} onClick={() => apply(selected)}>Apply</Action>
    </div>
  </Modal>;
}

function Inventory({data}) {
  return <section className="panel">
    <div className="row panel-head"><h2>Automation rules</h2>
      <small>{data.at ? 'Scanned ' + new Date(data.at).toLocaleString() : 'Awaiting local sync'}</small></div>
    {data.rules?.length === 0 && <div className="rule-line">No rules scoped only to this project.</div>}
    {data.rules?.map(rule => <div className="row rule-line" key={rule.id}>
      <strong>{rule.name}</strong>
      <small>{rule.state === 'ENABLED' ? 'Enabled' : rule.state.toLowerCase()} · Inventory only</small>
    </div>)}
  </section>;
}

export function Review({ initial, home, update, deleted,duplicate, repositoryVersion }) {
  const [space, setSpace] = useState(initial);
  const [report, show] = useState(null);
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const active = useRef(true);
  const [error, fail] = useState('');
  const [modal, dialog] = useState('');
  const [consent, approve] = useState(false);
  const [tab,selectTab] = useState('report');
  const [comparison,setComparison] = useState(null);
  const [saved, setSaved] = useState(false);
  const [plan, setPlan] = useState(null);
  const deployed = space.verified;
  const checked = space.tested;
  const pair = space.pair;
  const story = report?.review.story || space.workType || 'Story';
  const bug = report?.review.bug || 'Bug';
  const allowed = space.canManage;
  const problem = error || space.error || space.cleanupError || (space.step && initial.setupError);
  const switchLocked = space.releasing || report?.review.deploying || (report?.review.needsStatus && !consent);
  function close() { if (!busy) dialog(''); }
  const args = { spaceId: space.spaceId, key: space.key };
  async function loadReport() {
    const token = ++generation.current;
    try {
      const result = await call('report',args);
      if (!active.current || token !== generation.current) return;
      show(result); setSpace(result.space); update(result.space);
      if (tab === 'changes') {
        const next = await call('compare',args);
        if (token === generation.current && active.current) setComparison(next);
      }
    } finally {
      if (token === generation.current) setLoading(false);
    }
  }
  async function run(op, data = {}) {
    if (busy) return;
    setBusy(op);
    try {
      if (op === 'compare') {
        const value = await call('compare',args);
        setComparison(value);
        selectTab('changes');
        fail('');
        return;
      }
      if (op === 'preview') {
        const preview = await call('deployPlan',args);
        setPlan(preview);
        fail('');
        dialog('publish');
        return;
      }
      if (op === 'publish') {
        const input = { ...args,planId:plan.planId,sourceKey:plan.source,confirm:true,...data };
        for (let i=0;i<200;i++) {
          if (!active.current) return;
          const result = await call('deploy',input);
          if (!result.releasing) break;
          if (i === 199) throw Error('Deployment is still pending. Resume to verify the result.');
          await new Promise(resolve => setTimeout(resolve,500));
        }
      } else if (op === 'resume') await finish(space);
      else if (op !== 'report') {
        await call(op, { ...args, ...data });
        if (op === 'destroy') return deleted(space);
        if (op === 'change' && data.enabled) await call('test', args);
      }
      await loadReport();
      setSaved(op === 'save');
      fail('');
    } catch (e) {
      fail(e.message || 'Jira did not respond. Refresh to check progress.');
      if (op !== 'report') loadReport().catch(() => {});
    } finally {
      if (op !== 'preview') dialog('');
      setBusy('');
    }
  }
  const canScan = allowed && space.inventoryOnline && !space.releasing && space.watch?.includes('automation');
  useEffect(() => {
    active.current = true;
    setSaved(false);
    loadReport().catch(e => fail(e.message));
    return () => { active.current = false; generation.current++; };
  }, [space.spaceId,repositoryVersion]);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden && !busy && !modal) loadReport().catch(e => fail(e.message));
    };
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('pageshow',refresh);
    return () => {
      document.removeEventListener('visibilitychange',refresh);
      window.removeEventListener('pageshow',refresh);
    };
  }, [busy,modal,space.spaceId,tab]);
  const save = space.mirror && allowed && !space.step &&
    <Action className="outline" icon={saved ? Check : Save} busy={busy === 'save'} locked={!!busy} disabled={space.releasing} onClick={() => run('save')}>
      {saved ? (space.linked ? (space.sync?.committed ? 'Committed' : 'Up to date') : 'Saved') : 'Save'}
    </Action>;
  return <>
    <Action icon={ArrowLeft} className="back" onClick={home} locked={!!busy}>Spaces</Action>
    <div className="row heading">
      <div className="actions"><h1>{space.name}</h1><Status space={space}/></div>
      <div className="actions">
        {space.canExtend && <Action className="plain" locked={!!busy} onClick={() => dialog('extend')}>Extend</Action>}
        {allowed && <Action className="plain destructive" locked={!!busy} onClick={() => dialog('end')}>{pair ? 'End demo' : 'Delete'}</Action>}
        {save}
        {!space.step && <JiraLink item={space.key}>Open in Jira</JiraLink>}
        {space.mirror && space.canDeploy && !space.step &&
          <Action className="primary" busy={busy === 'preview'} locked={!!busy} onClick={() => run('preview')}>
            {space.releasing ? 'Resume deployment' : 'Deploy changes'}</Action>}
      </div>
    </div>
    <div className="facts">
      <div><small>Jira key</small>{space.key}</div>
      <div><small>Source</small>{space.sourceItem ? <JiraLink item={space.sourceItem}/> : space.source}{pair && ' · Demo'}</div>
      <div><small>Time left</small><Expiry space={space}/></div>
      <RepositoryLink space={space}/>
    </div>
    {space.mirror && !space.step && <p className="muted">{space.role && <strong>{{admin:'Jira admin',developer:'Developer',maintainer:'Maintainer'}[space.role]} · </strong>}Test changes in {space.key}. Global statuses, fields and work type definitions stay shared. <Action className="link" onClick={() => dialog('isolation')}>What is isolated?</Action>{space.linked && (space.sync ? ' Save commits changes to ' : ' Save a baseline before editing to record it in ') + providers[space.provider || 'github'] + '.'}</p>}
    {space.releasing && <Notice>Deployment to {space.source} paused at “{space.progress || 'Preparing configuration'}”. Resume to verify and continue.</Notice>}
    {space.omitted?.length > 0 && <Notice kind="warn">Jira excluded some resources during setup · {space.omitted.map(k => settingNames[k]).join(', ')}</Notice>}
    {!!space.copyWarnings?.length && <Notice kind="warn">
      <details><summary>Excluded from copying and deployment · {space.copyWarnings.length}</summary>
        {space.copyWarnings.map(({name,reason},i) => <p key={i}>{name} · {reason}</p>)}
      </details>
    </Notice>}
    {space.warning && <Notice kind="warn">{space.warning}</Notice>}
    {space.surveyWarning && <Notice kind="warn">{space.surveyWarning}</Notice>}
    {!pair && !space.mirror && <Notice kind="warn">Legacy copy with shared settings. Create a new mirror before editing settings.</Notice>}
    {saved && space.linked && space.sync?.inventorySkipped && <Notice>Automation inventory was offline. Its repository file was left unchanged.</Notice>}
    {!!space.deployed?.parts.length && !space.releasing && <Notice>{space.deployed.rejected?.length ? 'Applied changes' : 'Last deployment verified'} on {space.deployed.source} · {space.deployed.parts.map(k => settingNames[k] || k).join(', ')} · {new Date(space.deployed.at).toLocaleString()}</Notice>}
    {!!space.deployed?.rejected?.length && !space.releasing && <Notice kind="warn">Jira refused these feature changes on {space.deployed.source} · {space.deployed.rejected.map(v => v.name).join(', ')}. They remain unchanged.</Notice>}
    {problem && <Notice kind="error">{problem}{space.step && allowed && <small>Setup is saved. Resume this mirror to continue.</small>}</Notice>}
    {space.step && allowed && <Action className="primary" locked={!!busy} busy={busy === 'resume'} onClick={() => run('resume')}>Resume setup</Action>}
    {!space.step && <>
      {!pair && <div className="row report-nav"><nav>
        <button aria-current={tab === 'report' ? 'page' : undefined} data-locked={!!busy || undefined} disabled={!!busy} onClick={() => selectTab('report')}>Report</button>
        {space.canInspect && <Action aria-current={tab === 'changes' ? 'page' : undefined} locked={!!busy}
          busy={busy === 'compare'} onClick={() => run('compare')}>Changes</Action>}
        {space.definition && <button aria-current={tab === 'definition' ? 'page' : undefined} data-locked={!!busy || undefined} disabled={!!busy} onClick={() => selectTab('definition')}>Definition</button>}
      </nav><div className="actions">
        {space.watch && allowed && <Action icon={SlidersHorizontal} className="plain" locked={!!busy} disabled={space.releasing}
          onClick={() => dialog('watch')}>Watch</Action>}
        <Action icon={RefreshCw} className="plain" busy={(loading && !busy) || ['report','scan'].includes(busy)} locked={!!busy} onClick={() => run(canScan ? 'scan' : 'report')}>Refresh</Action>
      </div></div>}
    </>}
    {!space.step && report && <>
      {tab === 'changes' && comparison && space.canInspect ? <Changes key={report.at} data={comparison} space={space} busy={busy} run={run}/> :
        tab === 'definition' ? <section className="panel">
        <div className="row panel-head"><h2>Definition</h2><div className="actions">
          {allowed && <Action className="plain" locked={!!busy} onClick={() => duplicate(space)}>Fresh mirror</Action>}
          <FileActions name={space.name} value={space.definition}/></div></div>
        <pre>{space.definition}</pre>
      </section> : <>
        {report.automation && <Inventory data={report.automation}/>}
        {report.review.unavailable && <Notice kind="warn">{report.review.unavailable}</Notice>}
        {!report.review.unavailable && (pair || space.workType) && <div className={'demo panel' + (checked ? ' passed' : '')}>
          <div className="eyebrow">{deployed ? 'Source · ' + space.source : story + ' workflow · ' + space.key}</div>
          <h2 aria-live="polite">{(deployed ? 'Verified on ' + space.source : checked ? 'Checks passed' :
            space.changed ? 'Check the new workflow' : 'Require a review before completion')}</h2>
          <div className="path"><b>In Progress</b> → {space.changed && <><b>Code Review</b> → </>}<b>Done</b></div>
          <p>{deployed ? 'The source ' + story + ' now requires Code Review. The ' + bug + ' can still move directly to Done.' :
            space.changed ? (checked ? 'The copy passed the review check. ' : '') + 'Turning review off returns items in Code Review to In Progress in this copy.' :
            'Change the setting in the copy to test the new path.'}</p>
          {allowed && report.review.needsStatus && (space.role === 'admin' ? <Approval checked={consent} set={approve}/> : <Notice>Ask a Jira admin to create the global Code Review status.</Notice>)}
          {deployed ? <div className="actions divider"><JiraLink className="primary" item={report.items[0]?.key}>View original {story}</JiraLink></div> :
            allowed && <div className="row review-actions">
              <div className="review-setting">
                <button type="button" role="switch" aria-checked={!!space.changed} aria-label="Require Code Review"
                  aria-busy={busy === 'change' || undefined}
                  data-locked={(!!busy && !switchLocked) || undefined} disabled={!!busy || switchLocked}
                  onClick={() => run('change', { enabled: !space.changed, consent })}>
                  {busy === 'change' ? <LoaderCircle className="spin"/> : <span/>}
                </button>Require Code Review
              </div>
              {space.changed && !checked || !pair ?
                <Action className="outline" busy={busy === 'test'} locked={!!busy} disabled={!space.changed || space.releasing} onClick={() => run('test')}>{pair ? 'Retry checks' : 'Run checks'}</Action> :
                <Action className="primary" locked={!!busy} disabled={!checked} onClick={() => dialog('deploy')}>
                  {report.review.deploying ? 'Recheck' : 'Deploy changes'}
                </Action>}
            </div>}
        </div>}
        {report.resources === null && <Notice kind="warn">Project resources could not be read. Refresh to retry.</Notice>}
        {!!report.resources?.length && <section className="panel">
          <div className="panel-head row"><h2>Project resources</h2><small>{space.key}</small></div>
          {report.resources.map(({kind,name,excluded},i) => <div className="row rule-line" key={i}>
            <strong>{name}</strong><small>{settingNames[kind]}{excluded && ' · ' + excluded}</small>
          </div>)}
        </section>}
        {report.itemError ? <Notice kind="warn">{report.itemError}</Notice> : !pair ? <Results report={report}/> : <div className="panel table-wrap">
          <div className="panel-head row"><h2>{pair ? 'Sample work items' : 'Work items'}</h2></div>
          <div className="overflow"><table className="items">
            <thead><tr><th>Key</th><th>Work item</th><th>Status</th><th>Next step</th></tr></thead>
            <tbody>{report.items.map(i => <tr key={i.id}>
              <td><JiraLink item={i.key}/></td><td className="summary">{i.summary}<small>{i.type} · {i.location}</small></td>
              <td>{i.status}</td><td>{i.next || '—'}</td>
            </tr>)}</tbody>
          </table></div>
        </div>}
      </>}
    </>}
    {modal === 'isolation' && <Isolation close={close}/>}
    {modal === 'watch' && <Watch busy={busy} software={space.software} current={space.watch} close={close} apply={categories => run('watch',{categories})}/>}
    {modal === 'publish' && <Deployment plan={plan} busy={busy} close={close} run={run}/>}
    {modal === 'deploy' && <Modal title={'Require Code Review for ' + story + ' in ' + space.source + '?'} close={close}>
      <p>Only the temporary source project changes. {bug} keeps its current workflow.</p>
      <div className="actions end"><Action className="plain" locked={!!busy} onClick={close}>Cancel</Action>
        <Action className="primary" busy={busy === 'deploy'} onClick={() => run('deploy', { testId: report.review.testId, sourceKey: space.source })}>
          Deploy to {space.source}</Action></div>
    </Modal>}
    {modal === 'extend' && <Modal title="Extend by one hour?" close={close}>
      <p>{pair ? 'Both temporary projects will stay available for an extra hour.' : 'Add one hour to the expiry of ' + space.key + '.'}</p>
      <div className="actions end"><Action className="plain" locked={!!busy} onClick={close}>Cancel</Action>
        <Action className="primary" busy={busy === 'extend'} onClick={() => run('extend',{ttl:'1h'})}>Extend</Action></div>
    </Modal>}
    {modal === 'end' && <Modal title={pair ? 'End this demo?' : 'Delete scratch space?'} close={close}>
      {space.releasing && <Notice kind="warn">Finish or stop the pending deployment before deleting the copy. Verified changes remain on {space.source}.</Notice>}
      <p>Move {space.key}{pair && ' and its temporary source ' + space.source} to Jira trash.</p>
      <div className="actions end"><Action className="plain" locked={!!busy} onClick={close}>Cancel</Action>
        <Action className="danger" busy={busy === 'destroy'} onClick={() => run('destroy')}>{pair ? 'End demo' : 'Delete space'}</Action></div>
    </Modal>}
  </>;
}
