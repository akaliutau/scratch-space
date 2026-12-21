import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock3, CopyPlus, FilePenLine, Play, RefreshCw,
  Sparkles, Trash2, XCircle } from 'lucide-react';
import { parseDefinition, printDefinition } from '../src/definition';
import { call } from './api';
import { RepositoryLink, SpaceSave } from './SpaceSave';
import { Action, CopyButton, Expiry, FileActions, formatTime, JiraLink, Modal, Notice, Status } from './common';

function Demo({ demo, busy, run, show }) {
  const tested = demo.decided > 0;
  const fixed = demo.pass;
  const next = tested && !fixed ? 'impact' : 'keyword';
  return <section className={'demo panel ' + (!tested ? '' : fixed ? 'passed' : 'failed')}>
    <div className="row">
      <div>
        <div className="eyebrow">Incident triage</div>
        <h2>{!tested ? 'Classify incidents' : demo.correct + ' of ' + demo.total + ' classified correctly'}</h2>
        <p>{!tested ? 'Flag tickets containing “urgent” or “outage”. The rule writes urgent or routine labels to these four issues.' :
          fixed ? 'All four decisions match the scenario. Rerun the keyword rule to see the difference.' :
          'Check the highlighted rows. The impact rule looks for “blocked” or “unavailable” in the ticket text.'}</p>
      </div>
      <div className="demo-actions">
        <Action className={fixed ? 'outline' : 'primary'} icon={Play} busy={busy === 'triage'}
          locked={!!busy} onClick={() => run('triage', { rule: next })}>
          Run {next} rule
        </Action>
        <Action className="plain blue" icon={Sparkles} locked={!!busy} onClick={() => show('rovo')}>Open in Rovo</Action>
      </div>
    </div>
  </section>;
}

export function Results({ report }) {
  const { demo, items, checks, space } = report;
  return <>
    {!!checks.length && <div className="panel">
      <div className="panel-head row"><h2>Checks</h2>
        <span>{checks.filter(c => c.pass).length} of {checks.length} passed</span>
      </div>
      {checks.map(c => <div className="row result" key={c.name}>
        <div className="actions">
          {c.pass ? <CheckCircle2 className="ok"/> : <XCircle className="bad"/>}
          <div><strong>{c.name}</strong><small className="mono">{c.jql}</small></div>
        </div>
        <div>{c.error ? <span className="bad">{c.error}</span> : <>{c.actual}{c.more ? '+' : ''} matched · expected {c.expect}</>}</div>
      </div>)}
    </div>}
    <div className="panel table-wrap">
      <div className="row panel-head"><h2>{space.count ? (space.source ? 'Copied work items' : 'Work items') : 'Recent work items'}</h2>
        <small>Checked {formatTime(report.at)}</small></div>
      {!items.length ? <p className="no-matches">No work items yet. Create one in Jira, then refresh.</p> :
      <div className="overflow"><table className="items">
        <thead><tr><th>Key</th><th>Summary</th><th>Status</th>
          {demo ? <><th>Decision</th><th>Result</th></> : <><th>Priority</th><th>Labels</th></>}
        </tr></thead>
        <tbody>{items.map(i => <tr key={i.key} className={demo && demo.decided && !i.correct ? 'mismatch' : ''}>
          <td><JiraLink item={i.key}/></td>
          <td className="summary">{i.summary}{demo && <small>{i.description}</small>}</td>
          <td>{i.status}</td>
          {demo ? <>
            <td className="capitalize">{i.decision || '—'}</td>
            <td>{i.decision ? i.correct ? <span className="ok"><CheckCircle2/>Match</span> :
              <span className="bad"><XCircle/>Mismatch</span> : 'Pending'}</td>
          </> : <><td>{i.priority || '—'}</td><td>{i.labels.join(', ') || '—'}</td></>}
        </tr>)}</tbody>
      </table></div>}
    </div>
  </>;
}

export function Detail({ initial, home, start, update, deleted, repositoryVersion }) {
  const [space, setSpace] = useState(initial);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState('report');
  const [error, fail] = useState('');
  const [report, setReport] = useState(null);
  const [modal, show] = useState('');
  const [ttl, setTtl] = useState('1d');
  const [yamlMode, setMode] = useState(false);
  const prompt = 'Triage the four demo incidents in my ScratchSpace "' + space.name + '" (' + space.key +
    '). Treat only blocked access or unavailable services as urgent. Show me the proposed labels before writing. Then check the results.';
  async function run(op, extra = {}) {
    setBusy(op);
    setSaved(false);
    try {
      const result = await call(op, { spaceId: space.spaceId, name: space.name, key: space.key, ...extra });
      if (op === 'destroy') return deleted(space.name);
      if (result.space) setReport(result);
      const current = op === 'extend' ? {...space,...result} : result.space || result;
      setSaved(op === 'save');
      setSpace(current);
      update(current);
      fail('');
      show('');
    } catch (e) {
      fail(e.message);
    } finally { setBusy(''); }
  }
  useEffect(() => { run('report'); }, [repositoryVersion]);

  function duplicate() {
    const def = parseDefinition(space.definition);
    def.name = def.name.slice(0, 35) + '-copy';
    start('saved', false, printDefinition(def));
  }
  function close() { if (!busy) { show(''); fail(''); } }

  return <>
    <Action className="back" icon={ArrowLeft} onClick={home}>Spaces</Action>
    <div className="row heading">
      <div className="actions"><h1>{space.name}</h1><Status space={space}/></div>
      <div className="actions">
        {(space.canManage !== false || space.canExtend) &&
          <Action className="plain" icon={Clock3} locked={!!busy} onClick={() => show('extend')}>Extend</Action>
        }
        {space.canManage !== false && <Action className="plain destructive" icon={Trash2} locked={!!busy} onClick={() => show('destroy')}>Delete</Action>}
        <SpaceSave space={space} saved={saved} busy={busy} run={run}/>
        <JiraLink className="primary" item={space.key}>Open in Jira</JiraLink>
      </div>
    </div>
    <div className="facts">
      <div><small>Jira key</small><strong className="mono">{space.key}</strong></div>
      <div><small>Source</small>{space.source ? space.source + ' · Shared settings' : space.demo ? 'Incident demo' : 'Standalone Kanban'}</div>
      <div><small>Created</small>{formatTime(space.created)}</div>
      <div><small>Expires</small>{formatTime(space.expires)}</div>
      <div><small>Time left</small><Expiry space={space}/></div>
      <RepositoryLink space={space}/>
    </div>
    {!space.source && space.canManage !== false && space.status === 'ready' && <p className="muted">
      Save records the current project settings in Definitions{space.linked && ' and commits changes to a branch for ' + space.key}.
    </p>}
    {space.source && <Notice kind="warn">This older mirror shares settings with {space.source}. Editing a scheme can affect the source.{' '}
      {space.definition && <button className="link" onClick={duplicate}>Create isolated copy</button>}</Notice>}
    {space.cleanupError && <Notice kind="error">{space.cleanupError}</Notice>}
    {space.error && <Notice kind="error">{space.error} {space.count} of {space.expected} created.</Notice>}
    {space.status === 'seeding' && <Notice kind="warn">Seeding may still be running. Refresh to check, or inspect Jira before retrying in a new space.</Notice>}
    {space.status === 'pending' && <Notice>Setup paused. <button className="link" onClick={() => start('edit', false, space.definition)}>Resume setup</button></Notice>}
    {error && !modal && <Notice kind="error">{error}</Notice>}
    <div className="row report-nav">
      <nav>
        <button aria-current={!yamlMode ? 'page' : undefined} onClick={() => setMode(false)}>Report</button>
        <button aria-current={yamlMode ? 'page' : undefined} disabled={!space.definition} onClick={() => setMode(true)}>Definition</button>
      </nav>
      {!yamlMode && <Action className="plain" icon={RefreshCw} locked={!!busy} busy={busy === 'report'}
        onClick={() => run('report')}>Refresh report</Action>}
    </div>
    {yamlMode ? <section className="panel">
      <div className="row panel-head">
        <div className="actions">
          <Action className="plain blue" icon={FilePenLine} onClick={() => start('edit', true, space.definition)}>Edit definition</Action>
          <Action className="plain" icon={CopyPlus} onClick={duplicate}>Duplicate</Action>
        </div>
        <FileActions value={space.definition} name={space.name}/>
      </div>
      <pre>{space.definition}</pre>
    </section> : <>
      {report?.demo && <Demo demo={report.demo} busy={busy} run={run} show={show}/>}
      {report && <Results report={report}/>}
    </>}
    {modal === 'rovo' && <Modal title="Open in Rovo" close={close}>
      <p>Open Rovo chat and choose <strong>ScratchSpace Pilot</strong>. Send this prompt, approve its choices, then refresh this report.</p>
      <div className="inset"><p>{prompt}</p><CopyButton value={prompt}>Copy prompt</CopyButton></div>
    </Modal>}
    {modal === 'extend' && <Modal title="Extend lifetime" close={close}>
      <p>Add time to <strong>{space.name}</strong>. Its saved definition stays the same.</p>
      <label>Extra time<input value={ttl} onChange={e => setTtl(e.target.value)}/>
        <small>Use whole hours or days. The new expiry must be within 30 days.</small>
      </label>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="actions end">
        <Action className="plain" onClick={close}>Cancel</Action>
        <Action className="primary" busy={busy === 'extend'} onClick={() => run('extend', { ttl })}>Extend space</Action>
      </div>
    </Modal>}
    {modal === 'destroy' && <Modal title="Delete scratch space?" close={close}>
      <p>Move <strong>{space.name} ({space.key})</strong> and all its work items to Jira trash. Saved definitions stay in your library.</p>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="actions end">
        <Action className="plain" onClick={close}>Cancel</Action>
        <Action className="danger" busy={busy === 'destroy'} onClick={() => run('destroy')}>Delete space</Action>
      </div>
    </Modal>}
  </>;
}
