import React, { lazy, Suspense, useState } from 'react';
import { ChevronDown, ChevronRight, Users } from 'lucide-react';
import { Action, Notice, formatTime } from './common';
import { call } from './api';

const Difference = lazy(() => import('./Difference'));
export const settingNames = {workflows:'Workflows',screens:'Screens',types:'Work type scheme',
  permissions:'Permissions',components:'Components',versions:'Unreleased versions',forms:'Advanced forms',features:'Project features'};

export function Changes({data,space,busy,run}) {
  const [detail,show] = useState(null);
  const [pending,wait] = useState('');
  const [error,fail] = useState('');
  async function expand(key) {
    if (detail?.key === key) return show(null);
    wait(key);
    try {
      const result = await call('compare',{spaceId:space.spaceId,key:space.key,changeKey:key});
      show(result.detail);
      fail('');
    } catch (e) { fail(e.message); }
    finally { wait(''); }
  }
  return <>
    {data.sourceChanged && <Notice kind="warn">The source configuration has changed. Compare both sides here and create a fresh mirror before deploying.</Notice>}
    {error && <Notice kind="error">{error}</Notice>}
    <section className="panel">
      <div className="panel-head row"><div><h2>{space.source} → {space.key}</h2>
        <small>Live Jira settings{data.test && ' · Workflow test passed ' + formatTime(data.test.at)}</small></div>
        {space.canManage && <Action className="plain" icon={Users} locked={!!busy} busy={busy === 'share'} disabled={space.releasing}
          onClick={() => run('share',{enabled:!space.shared})}>{space.shared ? 'Stop sharing' : 'Share with team'}</Action>}
      </div>
      {space.shared && <small className="rule-line">Teammates with access to both projects can open this mirror. Authorized maintainers can deploy changes.</small>}
      {!data.rows.length && <p className="rule-line">No changes in watched settings. Edit the copy in Jira, then refresh.</p>}
      {data.rows.map(row => {
        const expanded = row.key === detail?.key;
        return <React.Fragment key={row.key}>
          <Action className="change-row" aria-expanded={expanded} icon={expanded ? ChevronDown : ChevronRight}
            disabled={row.status === 'Unavailable'} busy={pending === row.key} locked={!!pending || !!busy}
            onClick={() => expand(row.key)}>
            <span><strong>{row.name || settingNames[row.kind]}</strong>
              <small>{[row.name ? settingNames[row.kind] : row.scope,row.blocker || row.operation].filter(Boolean).join(' · ')}</small></span>
            <span className="change-state">{row.status}</span>
          </Action>
          {expanded && <Suspense fallback={<small className="rule-line">Opening comparison…</small>}>
            <Difference source={space.source} copy={space.key} detail={detail}/>
          </Suspense>}
        </React.Fragment>;
      })}
    </section>
    <small className="change-foot">Only watched settings appear here. Review summaries omit private values. Jira controls who can edit each project.</small>
  </>;
}
