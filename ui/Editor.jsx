import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, CircleCheck, FileUp, Plus, Save, X } from 'lucide-react';
import { parseDefinition, printDefinition, DEMO } from '../src/definition';
import { stepLabel } from '../src/setup';
import { call } from './api';
import { Action, FileActions, Modal, Notice } from './common';
import { finish } from './Review';

const query = () => ({ jql: 'issuetype = Story', limit: 10, asOf: 'current', withhold: [] });
const ticket = () => ({ ...query(), jql: 'key = ', limit: 1 });
const oneKey = seed => seed?.limit === 1 && /^key = [A-Z0-9-]*$/.test(seed.jql) &&
  seed.asOf === 'current' && !seed.withhold?.length;
const fixture = () => ({ items: [{ summary: 'Check the release notes' }] });

// Advance only on a server checkpoint. Settings and resources can each take
// several batches, so leave room for the next batch until the stage changes.
const stages = { snapshot: 12, configure: 22, project: 54, verify: 64, resources: 74, seed: 94 };
function setupProgress(previous, row) {
  let percent = stages[row.step] ?? 96;
  if (previous?.step === row.step) {
    const end = row.step === 'configure' ? stages.project : stages.seed;
    percent = previous.percent + (end - previous.percent) / 4;
  }
  return { step: row.step, label: stepLabel(row), percent };
}

function Form({ def, setDef, projects, projectError, sample }) {
  const { seed, checks = [] } = def;
  const base = def.mirror !== undefined ? 'mirror' : seed?.scenario ? 'demo' : 'fresh';
  const patch = fields => setDef({ ...def, ...fields });
  const patchSeed = fields => patch({ seed: { ...seed, ...fields } });
  const editCheck = (i, data) => patch({ checks: checks.map((check, j) => j === i ? { ...check, ...data } : check) });

  function changeBase(mode) {
    patch({
      mirror: mode === 'mirror' ? '' : undefined, watch: undefined,
      seed: mode === 'demo' ? { scenario: DEMO } : undefined,
    });
  }
  const mode = oneKey(seed) ? 'ticket' : seed?.jql !== undefined ? 'query' : seed?.items ? 'fixed' : 'empty';

  return <div className="form">
    <div className="fields">
      <label>Space name<input value={def.name} onChange={e => patch({ name: e.target.value })} maxLength={40}/></label>
      <label>Lifetime<input list="durations" value={def.ttl} onChange={e => patch({ ttl: e.target.value })}/>
        <datalist id="durations">{['1h', '2h', '8h', '1d', '2d', '7d', '30d'].map(v => <option key={v}>{v}</option>)}</datalist>
      </label>
    </div>
    <label>Starting point
      <select value={base} onChange={e => changeBase(e.target.value)}>
        <option value="fresh">New Kanban project</option>
        <option value="mirror">Mirror a Jira project</option>
        {base === 'demo' && <option value="demo">Incident triage</option>}
      </select>
    </label>
    {base === 'mirror' && <>
      <label>Source project
        <select value={def.mirror} onChange={e => patch({ mirror: e.target.value })}>
          <option value="">{projects ? 'Choose a company-managed project' : 'Loading projects…'}</option>
          {def.mirror && !projects?.some(p => p.key === def.mirror) && <option>{def.mirror}</option>}
          {projects?.map(p => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
        </select>
      </label>
      {projectError && <Notice kind="error">{projectError}</Notice>}
      {!projects?.length && projects && (sample ?
        <Notice>This site has no company-managed project to mirror. <Action className="link" onClick={sample}>Try a sample project</Action> to
          see the whole flow on a temporary source.</Notice> :
        <Notice>No available source projects. Ask a Jira admin to check Team access.</Notice>)}
    </>}
    {base === 'demo' ? <div className="inset">
      <h3>Four fictional incidents</h3>
      <p>Run two triage rules or ask Rovo to classify the same issues. Only the sample issues receive demo labels.</p>
    </div> : <>
      <label>Work items
        <select value={mode} onChange={e => patch({ seed: e.target.value === 'ticket' ? ticket() : e.target.value === 'query' ? query() :
          e.target.value === 'fixed' ? fixture() : undefined })}>
          <option value="empty">Start empty</option>
          {base === 'mirror' && <option value="ticket">Copy one work item</option>}
          {base === 'mirror' && <option value="query">Copy from a JQL query</option>}
          <option value="fixed">Use fixed sample items</option>
        </select>
      </label>
      {mode === 'ticket' && <label>Work item key
        <input className="mono" placeholder={(def.mirror || 'PROJ') + '-123'} value={seed.jql.slice(6)}
          onChange={e => patchSeed({jql:'key = ' + e.target.value.trim().toUpperCase().replace(/[^A-Z0-9-]/g,'')})}/>
        <small>Copies the current content. The original stays in place.</small>
      </label>}
      {mode === 'query' && <>
        <label>JQL condition<input className="mono" value={seed.jql} onChange={e => patchSeed({ jql: e.target.value })}/>
          <small>Scoped to the source project. Only the newest 25 matches are considered.</small>
        </label>
        <div className="fields">
          <label>Copy content
            <select value={seed.asOf} onChange={e => patchSeed({ asOf: e.target.value })}>
              <option value="created">As filed</option><option value="current">Current values</option>
            </select>
          </label>
          <label>Item limit<input type="number" min="1" max="25" value={seed.limit || ''} onChange={e => patchSeed({ limit: Number(e.target.value) })}/></label>
        </div>
        <div className="actions">{['priority', 'labels'].map(field => <label className="checkbox" key={field}>
          <input type="checkbox" checked={seed.withhold.includes(field)} onChange={e =>
            patchSeed({ withhold: e.target.checked ? [...seed.withhold, field] : seed.withhold.filter(f => f !== field) })}/>
          Omit {field}
        </label>)}</div>
      </>}
      {mode === 'fixed' && <>
        {seed.items.map((item, i) => <div className="actions" key={i}>
          <input aria-label={'Item ' + (i + 1)} value={item.summary} placeholder="Item summary" onChange={e =>
            patchSeed({ items: seed.items.map((v, j) => j === i ? { ...v, summary: e.target.value } : v) })}/>
          <Action className="icon" aria-label="Remove item" icon={X} disabled={seed.items.length <= 1}
            onClick={() => patchSeed({ items: seed.items.filter((_, j) => j !== i) })}/>
        </div>)}
        <Action className="plain blue" icon={Plus} disabled={seed.items.length >= 25}
          onClick={() => patchSeed({ items: [...seed.items, { summary: '' }] })}>Add item</Action>
        <small>Use YAML to add descriptions.</small>
      </>}
    </>}
    <div className="row divider">
      <h3>Checks <span className="muted">({checks.length})</span></h3>
      <Action className="plain blue" icon={Plus} disabled={checks.length >= 6}
        onClick={() => patch({ checks: [...checks, { name: checks.length ? 'Check ' + (checks.length + 1) :
          'No premature closures', jql: 'statusCategory = Done', expect: 0 }] })}>Add check</Action>
    </div>
    {checks.map((c, i) => <div className="check-form" key={i}>
      <div className="actions">
        <input aria-label="Check name" value={c.name} onChange={e => editCheck(i, { name: e.target.value })}/>
        <Action className="icon" aria-label="Remove check" icon={X}
          onClick={() => patch({ checks: checks.filter((_, j) => i !== j) })}/>
      </div>
      <div className="fields">
        <label>JQL in scratch project<input className="mono" value={c.jql} onChange={e => editCheck(i, { jql: e.target.value })}/></label>
        <label>Matches<input type="number" min="0" max="100" value={c.expect}
          onChange={e => editCheck(i, { expect: Number(e.target.value) })}/></label>
      </div>
    </div>)}
  </div>;
}

export function Editor({ initial, model, repositoryVersion, cancel, open, saved, sample }) {
  const [def, setDef] = useState(() => ({
    ...parseDefinition(initial.definition),
    ...(initial.kind === 'mirror' && { mirror: '' }),
  }));
  const [yamlMode, setMode] = useState(initial.yamlMode);
  const [text, setText] = useState(initial.definition);
  const [projects, setProjects] = useState(null);
  const [projectError, projectFailed] = useState('');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(null);
  const [confirm, ask] = useState(false);
  const upload = useRef();
  const definition = yamlMode ? text : printDefinition(def);
  const mirror = def.mirror !== undefined;
  const current = preview?.definition === definition && preview.repositoryVersion === repositoryVersion ? preview : null;
  const plan = current?.plan;
  const displayed = plan || preview?.plan;
  const [savedText,showSaved] = useState(null);
  let parsed, invalid;
  try {
    parsed = parseDefinition(definition);
    if (!yamlMode && oneKey(def.seed) &&
      (!def.seed.jql.startsWith('key = ' + parsed.mirror + '-') || !/^key = [A-Z][A-Z0-9]+-[1-9][0-9]*$/.test(def.seed.jql)))
      throw Error('Enter a work item key from ' + parsed.mirror + '.');
  }
  catch (e) { parsed = null; invalid = e.message; }
  const existing = model.definitions.find(s => s.name === parsed?.name);
  const identical = existing && existing.definition === printDefinition(parsed);
  const unchanged = identical && !(parsed?.mirror && plan?.linked);

  useEffect(() => {
    if (mirror && !projects) call('projects').then(setProjects).catch(e => projectFailed(e.message));
  }, [mirror]);

  useEffect(() => {
    setError('');
    if (invalid) return;
    let active = true;
    const timer = setTimeout(() => {
      call('plan', { definition }).then(plan => active && setPreview({ definition, repositoryVersion, plan }))
        .catch(e => active && setPreview({ definition, repositoryVersion, error: e.message }));
    }, 380);
    return () => { active = false; clearTimeout(timer); };
  }, [definition, invalid, repositoryVersion]);

  async function apply() {
    setBusy('apply');
    setError('');
    const label = { open: 'Opening space', update: 'Applying changes', resume: 'Resuming setup' }[plan.action];
    setProgress({ label: label || (parsed.mirror ? 'Preparing the mirror' : 'Creating the Kanban project'),
      percent: parsed.mirror ? 6 : null });
    try {
      const input = { definition, planId: plan.planId };
      let space = await call('apply', input);
      if (space.managed) {
        try { space = await finish(space, row => setProgress(previous => setupProgress(previous, row))); }
        catch (e) {
          // Apply already created the record. Continue from its detail page.
          open({...space, setupError:e.message});
          return;
        }
      } else if (space.status === 'pending') {
        setProgress({ label: 'Adding work items', percent: 75 });
        space = await call('apply', input);
      }
      open(space);
    } catch (e) {
      setProgress(null);
      setError(e.message);
      try { setPreview({ definition, repositoryVersion, plan: await call('plan', { definition }) }); }
      catch (e) { setPreview({ definition, repositoryVersion, error: e.message }); }
    } finally { setProgress(null); setBusy(''); }
  }

  async function save() {
    setBusy('save');
    try {
      saved(await call('save', { definition, planId:plan?.planId, linked:plan?.linked }));
      setError('');
      showSaved(definition);
    }
    catch (e) { setError(e.message); }
    finally { ask(false); setBusy(''); }
  }

  function switchMode() {
    if (yamlMode) setDef(parsed);
    else setText(definition);
    setMode(!yamlMode);
  }
  async function importYaml(event) {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';
    if (file.size > 96000) return setError('The definition is too large.');
    setText(await file.text());
    setMode(true);
  }

  const action = { create: 'Create space', resume: 'Finish setup', open: 'Open space', update: 'Apply changes' }[plan?.action] || 'Create space';
  return <>
    <Action icon={ArrowLeft} className="back" locked={!!busy} onClick={cancel}>Back</Action>
    <div className="row heading">
      <h1>{initial.kind === 'edit' ? 'Edit definition' : 'Create space'}</h1>
      <div className="actions">
        <input type="file" hidden ref={upload} accept=".yaml,.yml,.json" onChange={importYaml}/>
        <Action className="plain" icon={FileUp} locked={!!busy} onClick={() => upload.current.click()}>Import YAML</Action>
        <Action className="outline" busy={busy === 'save' && !confirm} icon={unchanged ? Check : Save}
          locked={!!busy} disabled={!parsed || unchanged || (parsed?.mirror && !current)} onClick={() => existing && !identical ? ask(true) : save()}>
          {unchanged || savedText === definition ? 'Saved' : 'Save definition'}
        </Action>
      </div>
    </div>
    <div className="split">
      <section className="panel">
        <div className="row panel-head">
          <div className="switch">
            <button aria-pressed={!yamlMode} data-locked={!!busy || undefined} disabled={!!busy || (yamlMode && !parsed)} onClick={() => yamlMode && switchMode()}>Form</button>
            <button aria-pressed={yamlMode} data-locked={!!busy || undefined} disabled={!!busy} onClick={() => !yamlMode && switchMode()}>YAML</button>
          </div>
          {yamlMode && <FileActions name={parsed?.name} value={definition}/>}
        </div>
        <fieldset inert={busy ? '' : undefined}>
          {yamlMode ? <textarea className="editor" aria-label="YAML definition" spellCheck={false} value={text}
            onChange={e => setText(e.target.value)}/> :
            <Form def={def} setDef={setDef} projects={projects} projectError={projectError} sample={model.user.admin && sample}/>}
        </fieldset>
      </section>
      <aside className="panel plan">
        <h2>Plan</h2>
        {invalid || current?.error ? <Notice kind="warn">{!yamlMode && def.mirror === '' ? 'Select a project to preview the plan.' : invalid || current.error}</Notice> :
          !displayed ? null : <>
            <ul className="steps">{displayed.steps.map(step => <li key={step}><CircleCheck/>{step}</li>)}</ul>
            <Notice kind="warn">{displayed.warnings.map(w => <p key={w}>{w}</p>)}</Notice>
          </>}
        {error && <Notice kind="error">{error}</Notice>}
        <div className="actions divider">
          <Action className="primary" busy={busy === 'apply' || (!invalid && !current)} locked={!!busy} disabled={!plan?.canCreate} onClick={apply}>
            {action}
          </Action>
          <Action className="plain" locked={!!busy} onClick={cancel}>Cancel</Action>
        </div>
        <div className="plan-status" role="status" aria-atomic="true" title={progress?.label}>
          {progress && <span aria-hidden="true" className={progress.percent === null ? 'indeterminate' : undefined}
            style={progress.percent !== null ? { width: progress.percent + '%' } : undefined}/>}
          {progress?.label}
        </div>
      </aside>
    </div>
    {confirm && <Modal title="Replace saved definition?" close={() => !busy && ask(false)}>
      <p>Update your saved copy of <strong>{parsed.name}</strong>. This leaves running spaces unchanged.</p>
      <div className="actions end">
        <Action className="plain" locked={!!busy} onClick={() => ask(false)}>Cancel</Action>
        <Action className="primary" busy={busy === 'save'} onClick={save}>Replace</Action>
      </div>
    </Modal>}
  </>;
}
