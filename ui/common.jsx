import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, Check, Clock3, Copy, Download, ExternalLink, LoaderCircle, X } from 'lucide-react';
import { local, openJira } from './api';

export const formatTime = value => new Date(value).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function remaining(expires) {
  const minutes = Math.ceil((expires - Date.now()) / 60000);
  if (minutes <= 0) return 'Expired';
  if (minutes <= 60) return minutes + 'm';
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + minutes % 60 + 'm' : '');
  return Math.floor(minutes / 1440) + 'd ' + Math.floor(minutes % 1440 / 60) + 'h';
}

export function Status({ space }) {
  const expired = space.expires <= Date.now();
  const state = space.cleanupError ? 'Cleanup failed' : expired ? 'Expired' : space.releasing ? 'Resume deployment' :
    ({ ready: 'Ready', seeding: 'Seeding', pending: 'Pending', partial: 'Incomplete' })[space.status];
  return <span className={'status ' + (state === 'Ready' ? 'green' : 'amber')}><i/>{state}</span>;
}

export function JiraLink({ item, children, className = 'link' }) {
  return <button type="button" className={className} disabled={local}
    title={local ? 'Jira links are disabled in local preview' : 'Open ' + item + ' in Jira'}
    onClick={() => openJira(item)}>{children || item}<ExternalLink size={14}/></button>;
}

export function Action({ icon: Icon, busy, locked, disabled, children, ...props }) {
  const spinner = <LoaderCircle className="spin" aria-hidden="true"/>;
  return <button type="button" aria-busy={busy || undefined} data-locked={locked && !disabled || undefined}
    disabled={disabled || !!busy || !!locked} {...props}>
    {Icon ? (busy ? spinner : <Icon/>) : null}
    {busy && !Icon ? <><span className="button-label">{children}</span>{spinner}</> : children}
  </button>;
}

export function Notice({ children, kind = 'info' }) {
  return <div className={'notice ' + kind} role={kind === 'error' ? 'alert' : 'status'}>
    {kind === 'warn' ? <AlertTriangle/> : <AlertCircle/>}<div>{children}</div>
  </div>;
}

export function Modal({ title, close, children, wide }) {
  const ref = useRef();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={wide ? 'wide' : undefined} onCancel={e => { e.preventDefault(); close(); }} aria-labelledby="dialog-title">
    <div className="row"><h2 id="dialog-title">{title}</h2>
      <Action icon={X} aria-label="Close" className="icon" onClick={close}/></div>
    {children}
  </dialog>;
}

// What a mirror owns and what it still shares with the Jira site.
const boundaries = [
  ['Workflows', 'Published workflows, transition screens, the scheme and its mappings', 'Status definitions, app rules'],
  ['Screens', 'Screen schemes, screens, tabs and field order', 'Field definitions, contexts and options'],
  ['Work types', 'Membership, order and default of the scheme', 'Work type definitions'],
  ['Permissions', 'The scheme and its grants', 'Roles, users and groups'],
  ['Components', 'Name, description, lead and assignment', 'User accounts'],
  ['Versions', 'Unreleased versions and their dates', 'Released and archived versions'],
  ['Advanced forms', 'Template design, created unpublished', 'Submissions and portal publication'],
  ['Software features', 'On or off for each switchable feature', 'Features that Jira locks'],
  ['Work items', 'Up to 25 selected items with text, type, labels and priority', 'Comments, attachments, history and links stay in the source'],
];

export function Isolation({ close }) {
  return <Modal title="What a mirror isolates" close={close} wide>
    <p>A mirror is a real Jira project with its own copies of the settings below. Edit them freely. The source changes only when you deploy.</p>
    <div className="overflow"><table className="isolation">
      <thead><tr><th>Area</th><th>Private copy in the mirror</th><th>Still shared with the site</th></tr></thead>
      <tbody>{boundaries.map(([area, own, shared]) => <tr key={area}><th scope="row">{area}</th><td>{own}</td><td>{shared}</td></tr>)}</tbody>
    </table></div>
    <small className="footnote">Site-wide automation rules, notifications and integrations can still run in a mirror.
      Project role membership, request types and automation rules are not copied.</small>
    <div className="actions end"><Action className="primary" onClick={close}>Close</Action></div>
  </Modal>;
}

export function CopyButton({ value, children = 'Copy' }) {
  const [copied, set] = useState(false);
  const [fallback, show] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      set(true);
      setTimeout(() => set(false), 1800);
    } catch { show(true); }
  }
  return <>
    <Action className="plain" icon={copied ? Check : Copy} onClick={copy}>{copied ? 'Copied' : children}</Action>
    {fallback && <Modal title="Select and copy" close={() => show(false)}>
      <textarea className="copy" ref={el => el?.select()} readOnly value={value}/>
    </Modal>}
  </>;
}

export function downloadYaml(name,value) {
  const url = URL.createObjectURL(new Blob([value], { type: 'text/yaml' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = (name || 'scratch-space') + '.yml';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function FileActions({name,value}) {
  return <div className="actions">
    <CopyButton value={value}/>
    <Action className="plain" icon={Download} onClick={() => downloadYaml(name,value)}>Download</Action>
  </div>;
}

export function Expiry({ space }) {
  const near = space.expires - Date.now() < 3600000;
  return <span className={'time' + (near ? ' near' : '')} title={new Date(space.expires).toLocaleString()}>
    <Clock3/>{remaining(space.expires)}
  </span>;
}
