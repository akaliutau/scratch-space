import React from 'react';
import { Check, ExternalLink, GitCommitHorizontal, GitPullRequest, Save } from 'lucide-react';
import { commitUrl, providers, pullRequestUrl } from '../src/repository.js';
import { openExternal } from './api';
import { Action } from './common';

export function SpaceSave({ space, saved, busy, run }) {
  if (space.canManage === false || space.status !== 'ready' || space.step) return null;
  if (!space.mirror && (space.managed || space.source)) return null;
  const label = space.linked ? (space.sync?.committed ? 'Committed' : 'Up to date') : 'Saved';
  return <Action className="outline" icon={saved ? Check : Save} busy={busy === 'save'} locked={!!busy}
    disabled={space.releasing || space.expires <= Date.now()} onClick={() => run('save')}>
    {saved ? label : 'Save'}
  </Action>;
}

export function RepositoryLink({ space }) {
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
