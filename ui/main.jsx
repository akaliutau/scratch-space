import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, BookOpen, Box, Boxes, ChevronRight, Code2, Download, FileCode2, FlaskConical, GitBranch, Layers,
  Plus, RefreshCw, Users, Search, Sparkles, Trash2 } from 'lucide-react';
import { parseDefinition, printDefinition } from '../src/definition';
import { call, local } from './api';
import { Action, CopyButton, downloadYaml, Expiry, formatTime, Isolation, Modal, Notice, Status } from './common';
import { Diagram } from './Diagram';
import { Editor } from './Editor';
import { Detail } from './Detail';
import { Connections } from './Connections';
import { TeamAccess, Recoveries } from './Administration';
import { Review, Sample } from './Review';
import './style.css';

function Guide({ close, start, agent, sample, isolation }) {
  if (agent) {
    const prompt = 'Show my ScratchSpace mirrors. Ask me for a Jira work item, then plan a two-hour mirror of its project with just that item. Wait for my approval.';
    return <Modal title="ScratchSpace Pilot" close={close}>
      <p>In Rovo chat, select ScratchSpace Pilot. Ask it to plan a mirror or inspect a running space.</p>
      <div className="inset"><code>{prompt}</code><CopyButton value={prompt}>Copy prompt</CopyButton></div>
    </Modal>;
  }
  return <Modal title="Quick Start" close={close}>
    <p>Choose a company-managed Jira project available to you. A Story on a standard Kanban workflow works well.</p>
    <ol className="steps quick">
      <li><div><strong>Mirror a project</strong><small>Select the source and choose Copy one work item. Enter its key and create the space. If a repository is connected, Save records a baseline.</small></div></li>
      <li><div><strong>Change the copy</strong><small>Use Watch to choose what to track. Add a Jira component, an unreleased version or an Advanced form, or enable Require Code Review on a compatible workflow.</small></div></li>
      <li><div><strong>Check the result</strong><small>Review the test in Report. Open Changes to compare the source and copy. If Bitbucket or GitHub is connected, Save commits the selected settings.</small></div></li>
      <li><div><strong>Deploy changes · optional</strong><small>Select the changes to send back and confirm the original project. Reopen the mirror to resume an interrupted deployment.</small></div></li>
    </ol>
    <small>Deleting the mirror leaves deployed settings in place. Global statuses, fields and work type definitions are
      shared. <Action className="link" onClick={() => { close(); isolation(); }}>See what a mirror isolates</Action></small>
    <div className="actions end">
      <Action className="plain" onClick={() => { close(); sample(); }}>Try a sample project</Action>
      <Action className="primary" onClick={() => { close(); start('mirror'); }}>Mirror a Jira project</Action></div>
  </Modal>;
}

function Empty({ start, help, sample, isolation }) {
  return <>
    <section className="hero">
      <Diagram/>
      <div className="intro">
        <div className="eyebrow"><Layers/> Project mirror</div>
        <h2>Run tests on a copy</h2>
        <p>Copy settings, metadata and selected work items into a temporary Jira project.</p>
        <div className="actions">
          <Action className="primary" onClick={() => start('mirror')}>Mirror a Jira project <ArrowRight/></Action>
          <Action className="link" onClick={isolation}>What is isolated?</Action>
        </div>
      </div>
    </section>
    <h2 className="section-title">More ways to start</h2>
    <div className="shortcuts">
      {[
        [FlaskConical, 'Sample project', 'Try the flow on a temporary source.', sample],
        [Box, 'Empty space', 'Start with a new Kanban project.', () => start('empty')],
        [Code2, 'Start from YAML', 'Import or paste a definition.', () => start('yaml')],
        [Sparkles, 'Use Rovo', 'Create and test with an agent.', help],
      ].map(([Icon, title, sub, onClick]) => <button className="shortcut" key={title} aria-label={title} onClick={onClick}>
        <Icon/><span><strong>{title}</strong><small>{sub}</small></span><ChevronRight/>
      </button>)}
    </div>
  </>;
}

function Library({ model, start, open, help, saved, remove, sample, isolation }) {
  const [filter, setFilter] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [downloading, download] = useState('');
  async function snapshot(name) {
    download(name);
    try {
      downloadYaml(name + '-settings',(await call('snapshot',{name})).yaml);
      setError('');
    } catch (e) { setError(e.message); }
    finally { download(''); }
  }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const rows = saved ? model.definitions : model.spaces;
  const matches = rows.filter(s => [s.name, s.key, s.source].join(' ').toLowerCase().includes(filter.toLowerCase()));

  async function unsave() {
    setBusy(true);
    try {
      await call('unsave', { name: deleting });
      remove(deleting);
      setDeleting(null);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return <>
    <div className="row heading">
      <div><h1>{saved ? 'Definitions' : 'Spaces'}</h1>
        <p>{saved ? 'Save YAML here to recreate your projects after they expire.' :
          'Temporary Jira projects for testing workflows, settings, and agents.'}</p>
      </div>
      <div className="actions">
        <Action className="primary" icon={Plus} onClick={() => start(saved ? 'yaml' : 'mirror')}>
          {saved ? 'New definition' : 'Create space'}
        </Action>
      </div>
    </div>
    {!rows.length && !saved && <Empty start={start} help={help} sample={sample} isolation={isolation}/>}
    {!rows.length && saved && <section className="placeholder">
      <FileCode2/><h2>No saved definitions</h2><p>Save a definition in the editor or import a YAML file to get started.</p>
    </section>}
    {error && !deleting && <Notice kind="error">{error}</Notice>}
    {!!rows.length && <div className="panel table-wrap">
      <div className="row filters">
        <label className="search"><Search/><input aria-label="Search" placeholder={saved ? 'Search definitions' : 'Search by name, key or source'}
          value={filter} onChange={e => setFilter(e.target.value)}/></label>
        <span className="muted">{matches.length} of {rows.length}</span>
      </div>
      <div className="overflow"><table>
        <thead><tr><th>Name</th>
          {saved ? <th>Last saved</th> : <><th>Status</th><th>Jira key</th><th>Source</th><th>Seeded</th><th>Time left</th></>}
          <th aria-label="Actions"/>
        </tr></thead>
        <tbody>{matches.map(s => <tr key={saved ? s.name : s.spaceId + (s.sourceRow ? '-source' : '')}>
          <td><button className="link" onClick={() => saved ? start('saved', true, s.definition) : open(s)}>
            {saved ? <FileCode2/> : <Box/>}{s.name}
          </button></td>
          {saved ? <><td>{formatTime(s.created)}</td>
            <td><div className="actions end">
              {s.snapshot && <Action className="plain" icon={Download} busy={downloading === s.name}
                locked={!!downloading} onClick={() => snapshot(s.name)}>Download settings</Action>}
              <Action className="plain" onClick={() => start('saved', false, s.definition)}>Use definition <ArrowRight/></Action>
              <Action className="icon" aria-label={'Remove ' + s.name} icon={Trash2}
                onClick={() => { setDeleting(s.name); setError(''); }}/>
            </div></td></> :
            <><td><Status space={s}/></td><td className="mono">{s.key}</td>
              <td>{s.sourceRow ? 'Demo source' : s.source || (s.demo ? 'Incident demo' : s.managed ? 'Restricted' : 'Standalone Kanban')}</td><td>{s.count}</td>
              <td><Expiry space={s}/></td><td>
                <Action className="icon" icon={ChevronRight} aria-label={'Open ' + s.name} onClick={() => open(s)}/>
              </td></>}
        </tr>)}</tbody>
      </table></div>
      {!matches.length && <p className="no-matches">No matches for “{filter}”</p>}
    </div>}
    {deleting && <Modal title="Remove saved definition?" close={() => !busy && setDeleting(null)}>
      <p>Remove <strong>{deleting}</strong> from your library. Live projects will keep running.</p>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="actions end">
        <Action className="plain" disabled={busy} onClick={() => setDeleting(null)}>Cancel</Action>
        <Action className="danger" busy={busy} onClick={unsave}>Remove</Action>
      </div>
    </Modal>}
  </>;
}

const replace = (items, item) => [item, ...items.filter(s => s.name !== item.name)];

function App() {
  const [model, setModel] = useState(null);
  const [route, go] = useState({ page: 'spaces' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [guide, setGuide] = useState(false);
  const [access, showAccess] = useState(false);
  const [connections, configure] = useState(false);
  const [repositoryVersion, repositoryChanged] = useState(0);
  const [sample, trySample] = useState(false);
  const [isolation, explain] = useState(false);
  const [, tick] = useState(0);
  const { page } = route;
  const home = () => go({ page: 'spaces' });

  async function load() {
    setBusy(true);
    try {
      const result = await call('home');
      setModel(result); setError('');
      if (!model) {
        // This is only a navigation hint. The authorized server list is authoritative.
        try {
          const id = sessionStorage.getItem('scratchspace.mirror');
          const space = result.spaces.find(s => s.mirror && s.spaceId === id);
          if (space) go({page:'detail', space});
        } catch { /* Storage can be disabled in an iframe. */ }
      }
    }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    load();
    const id = setInterval(() => tick(n => n + 1), 30000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (!model) return;
    try {
      if (route.space?.mirror) sessionStorage.setItem('scratchspace.mirror',route.space.spaceId);
      else sessionStorage.removeItem('scratchspace.mirror');
    } catch { /* The list also marks pending deployments. */ }
  }, [route,!!model]);
  useEffect(() => {
    if (page !== 'spaces') return;
    let active = true;
    const refresh = () => {
      if (document.hidden) return;
      call('home').then(m => active && setModel(m)).catch(() => {});
    };
    const id = setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => { active = false; clearInterval(id); window.removeEventListener('focus', refresh); };
  }, [page]);

  function start(kind, yamlMode = false, existing) {
    const base = 'my-scratch';
    let name = base;
    for (let i = 2; model.spaces.some(s => s.name === name); i++) name = base + '-' + i;
    const definition = existing || printDefinition({
      version: 1, name, ttl: '1d',
    });
    go({ page: 'editor', initial: { kind, definition, yamlMode: yamlMode || kind === 'yaml' }, previous: route });
  }

  function duplicate(space) {
    const def = parseDefinition(space.definition);
    const base = def.name.slice(0,30) + '-copy';
    def.name = base;
    for (let i=2;model.spaces.some(s => s.name === def.name);i++) def.name = base + '-' + i;
    start('saved',false,printDefinition(def));
  }

  const update = space => setModel(m => ({ ...m, spaces: [space, ...m.spaces.filter(s => s.sourceRow || s.spaceId !== space.spaceId)] }));
  function open(space) {
    if (space.sourceRow) space = model.spaces.find(s => s.spaceId === space.spaceId && !s.sourceRow);
    update(space);
    go({ page: 'detail', space });
  }

  return <>
    <header>
      <div className="bar">
        <button className="brand" onClick={home}><img src="./icon.svg" alt=""/>ScratchSpace</button>
        <nav>
          <button aria-current={page !== 'saved' ? 'page' : undefined} onClick={home}><Boxes/>Spaces</button>
          <button aria-current={page === 'saved' ? 'page' : undefined} onClick={() => { go({ page: 'saved' }); load(); }}><FileCode2/>Definitions</button>
        </nav>
        <div className="actions">
          {local && <small className="preview">Local preview</small>}
          {['saved', 'spaces'].includes(page) &&
            <Action className="icon" aria-label="Refresh list" title="Refresh list" icon={RefreshCw} busy={busy} onClick={load}/>}
          {model?.user.admin && <Action className="icon" aria-label="Team access" title="Team access" icon={Users} onClick={() => showAccess(true)}/>}
          {model?.user.admin && model.repositories && <Action className="icon" aria-label="Repository connections" title="Repository connections" icon={GitBranch} onClick={() => configure(true)}/>}
          <Action className="plain guide" icon={BookOpen} disabled={!model} onClick={() => setGuide('quick')}>Quick Start</Action>
        </div>
      </div>
    </header>
    <main>
      {error && <Notice kind="error">{error} <button className="link" onClick={load}>Retry</button></Notice>}
      {model && <>
        {!model.user.admin && page === 'editor' && <Notice>Mirror an approved source. Ask a Jira admin to check Team access.</Notice>}
        {page === 'editor' ? <Editor initial={route.initial} model={model} repositoryVersion={repositoryVersion} cancel={() => go(route.previous)}
          sample={() => trySample(true)} open={open} saved={item => setModel(m => ({ ...m, definitions: replace(m.definitions, item) }))}/> :
        page === 'detail' && route.space.managed ? <Review key={route.space.spaceId} initial={route.space} home={() => { home(); load(); }}
          update={update} repositoryVersion={repositoryVersion} duplicate={duplicate} deleted={() => { home(); load(); }}/> :
        page === 'detail' ? <Detail key={route.space.spaceId} initial={route.space} home={home} update={update} start={start} repositoryVersion={repositoryVersion}
          deleted={() => { setModel(m => ({ ...m, spaces: m.spaces.filter(s => s.spaceId !== route.space.spaceId) })); home(); }}/> :
        <Library key={page} model={model} saved={page === 'saved'} open={open} start={start}
          sample={() => trySample(true)} isolation={() => explain(true)} help={() => setGuide('agent')} remove={name => setModel(m => ({ ...m, definitions: m.definitions.filter(s => s.name !== name) }))}/>}
        {page === 'spaces' && model.user.admin && <Recoveries entries={model.recoveries} refresh={load}/>}
      </>}
    </main>
    {access && <TeamAccess close={() => showAccess(false)}/>}
    {connections && <Connections close={() => configure(false)} changed={() => repositoryChanged(v => v + 1)}/>}
    {guide && <Guide start={start} agent={guide === 'agent'} close={() => setGuide(false)}
      sample={() => trySample(true)} isolation={() => explain(true)}/>}
    {sample && <Sample admin={model.user.admin} close={() => trySample(false)}
      open={space => { trySample(false); load(); open(space); }}/>}
    {isolation && <Isolation close={() => explain(false)}/>}
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);
