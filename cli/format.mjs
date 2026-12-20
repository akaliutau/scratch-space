// Terminal rendering for people. A pipe or --json always receives the
// unchanged JSON, so agents and scripts never depend on this layout.
export function paint(enabled) {
  const code = n => text => enabled ? '\x1b[' + n + 'm' + text + '\x1b[0m' : String(text);
  return { bold: code(1), dim: code(2), red: code(31), green: code(32), yellow: code(33), blue: code(34) };
}

export function timeLeft(expires, now = Date.now()) {
  const minutes = Math.ceil((expires - now) / 60000);
  if (minutes <= 0) return 'expired';
  if (minutes < 60) return minutes + 'm';
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + minutes % 60 + 'm' : '');
  return Math.floor(minutes / 1440) + 'd ' + Math.floor(minutes % 1440 / 60) + 'h';
}

// Pad first and colour afterwards, so escape codes never shift a column.
function table(head, rows, style = cell => cell) {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i] ?? '').length)));
  const line = (cells, mark) => cells.map((cell, i) => mark(String(cell ?? '').padEnd(widths[i]), i)).join('  ').trimEnd();
  return [line(head, cell => cell), ...rows.map(row => line(row, (cell, i) => style(cell, i, row)))];
}

// A unified line diff for `compare <key> <changeKey>`: changes with three
// lines of context, like git. Settings exports are short, so LCS is cheap.
export function diff(left, right, context = 3) {
  const a = left.split('\n'), b = right.split('\n');
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const ops = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) { ops.push('  ' + a[i]); i++; j++; }
    else if (i < a.length && (j === b.length || lcs[i + 1][j] >= lcs[i][j + 1])) ops.push('- ' + a[i++]);
    else ops.push('+ ' + b[j++]);
  }
  const near = ops.map(() => false);
  ops.forEach((line, k) => {
    if (line[0] !== ' ') for (let n = Math.max(0, k - context); n <= Math.min(ops.length - 1, k + context); n++) near[n] = true;
  });
  return ops.flatMap((line, k) => near[k] ? [line] : k && near[k - 1] ? ['  …'] : []);
}

const steps = { snapshot: 'Reading project settings', configure: 'Copying settings', project: 'Creating the isolated project',
  verify: 'Verifying isolation', seed: 'Copying work items', resources: 'Copying project resources' };
export const stepLabel = row => (typeof row.progress === 'string' && row.progress) || steps[row.step] || 'Finishing setup';

export function render(args, value, { color = false, site, now = Date.now() } = {}) {
  const p = paint(color);
  const [command, key] = args.filter(a => !a.startsWith('--'));
  const ok = p.green('✓ '), warn = p.yellow('! ');
  const link = k => site ? ['  ' + p.blue(site + '/browse/' + k)] : [];
  const next = text => ['', p.dim('Next  ' + text)];
  const state = s => s.cleanupError ? 'cleanup failed' : s.expires <= now ? 'expired' : s.releasing ? 'deploying' : s.status;
  const origin = s => s.sourceRow ? 'sample source' : s.source ? (s.pair ? 'sample of ' : 'mirror of ') + s.source : s.demo ? 'incident demo' : 'Kanban';
  const tone = text => /ready|passed|on$/.test(text.trim()) ? p.green(text) : /expired|failed/.test(text.trim()) ? p.red(text) : p.yellow(text);
  const headline = s => p.bold(s.name) + '  ' + s.key + '  ' + origin(s) + '  ' + tone(state(s)) + '  ' +
    (s.expires > now ? 'expires in ' + timeLeft(s.expires, now) : 'expired');
  const review = s => s.mirror || s.pair ? ['  Code Review ' + (s.changed ? 'on' : 'off') +
    (s.verified ? ' · deployed to ' + s.source : s.tested ? ' · checks passed' : s.changed ? ' · checks not run' : '')] : [];
  const commit = sync => sync ? [(sync.committed ? ok + 'Committed ' : '  Up to date at ') + sync.sha.slice(0, 7) + ' on ' + sync.branch +
    (sync.provider ? ' · ' + { bitbucket: 'Bitbucket', github: 'GitHub' }[sync.provider] : ''), ...(sync.url ? ['  ' + p.blue(sync.url)] : [])] : [];

  if (typeof value === 'string') return value.trimEnd();
  if (command === 'list') {
    if (!value.length) return 'No scratch spaces yet.' + next('scratch quick PLAT-12 --yes').join('\n');
    return table(['NAME', 'KEY', 'FROM', 'STATUS', 'ITEMS', 'EXPIRES'], value.map(s =>
      [s.name, s.key, origin(s), state(s), s.count + '/' + s.expected, timeLeft(s.expires, now)]),
      (cell, i) => i === 3 ? tone(cell) : i === 0 ? p.bold(cell) : cell).join('\n');
  }
  if (command === 'plan') return [p.bold('Plan') + '  ' + value.action + ' · ' + value.source + ' · ' + value.count + ' work item' + (value.count === 1 ? '' : 's'),
    ...value.steps.map(s => '  • ' + s), ...value.warnings.map(w => warn + w),
    ...(value.canCreate === false ? [p.red('  You cannot create this space. Ask a Jira admin to enable team access.')] : []),
    ...next('scratch create ' + (key || 'recipe.yml') + ' --yes')].join('\n');
  if (command === 'report' && value.space) return [headline(value.space), ...review(value.space), ...link(value.space.key),
    ...(value.checks.length ? ['', ...value.checks.map(c => (c.pass ? ok : p.red('✗ ')) + c.name + '  ' +
      (c.error || c.actual + ' of ' + c.expect + ' expected'))] : []),
    ...(value.itemError ? [warn + value.itemError] : value.items.length ? ['', ...table(['KEY', 'ID', 'TYPE', 'STATUS', ...(value.items[0].summary ? ['SUMMARY'] : [])],
      value.items.map(i => [i.key, i.id, i.type, i.status, ...(i.summary ? [i.summary] : [])]))] : ['', p.dim('No work items.')]),
    ...(value.resources?.length ? ['', ...table(['RESOURCE', 'KIND', 'NOTE'], value.resources.map(r => [r.name, r.kind, r.excluded || r.state || '']))] : [])].join('\n');
  if (command === 'compare') return [p.bold(value.key) + ' compared with ' + p.bold(value.source) +
      (value.sourceChanged ? '  ' + p.yellow('the source changed since the copy') : ''),
    ...(value.rows.length ? table(['CHANGE', 'STATUS', 'SCOPE', 'ON DEPLOY'], value.rows.map(r => [r.key, r.status, r.scope || r.name || '', r.operation || r.reason || '']))
      : [p.dim('No differences in the watched settings.')]),
    ...(value.detail ? ['', p.dim('--- ' + value.source), p.dim('+++ ' + value.key), ...(value.detail.redacted ? [warn + 'Sensitive values are shown as fingerprints.'] : []),
      ...diff(value.detail.left || '', value.detail.right || '').map(l => l[0] === '+' ? p.green(l) : l[0] === '-' ? p.red(l) : p.dim(l))]
      : value.rows.length ? next('scratch compare ' + value.key + ' ' + value.rows[0].key) : [])].join('\n');
  if (command === 'deploy' && value.planId && !value.spaceId) {
    const rows = [...value.parts.filter(k => ['workflows', 'screens', 'types', 'permissions'].includes(k)).map(k => [k, 'Replace project scheme']),
      ...(value.changes || []).map(c => [c.key, (c.name || '') + ' · ' + (c.state ? (c.state === 'ENABLED' ? 'Enable' : 'Disable') : c.sourceId ? 'Update' : 'Create')])];
    const only = value.selected ? ' --only=' + value.selected : '';
    return [p.bold('Deployment preview') + '  ' + value.key + ' → ' + p.bold(value.source) + (value.continuing ? '  ' + p.yellow('resuming') : ''),
      ...(rows.length ? rows.map(([k, detail]) => '  • ' + k.padEnd(18) + ' ' + detail) : [p.dim('  Nothing is ready to deploy.')]),
      ...(value.skipped || []).map(s => warn + (s.name || s.kind) + ' · ' + s.reason),
      ...(value.permissionWarning ? [warn + value.permissionWarning] : []), ...(value.reviewWarning ? [warn + value.reviewWarning] : []),
      ...(rows.length ? ['', 'Plan  ' + value.planId, ...next('scratch deploy ' + value.key + only + ' --plan=' + value.planId + ' --yes').slice(1)] : [])].join('\n');
  }
  if (command === 'destroy') return ok + 'Moved ' + (key || value.removed || value.deleted) + ' to Jira trash.' +
    (value.retained ? '\n' + warn + value.retained + ' Jira resources could not be removed. Check the project settings.' : '');
  if (command === 'logout') return (value.removed ? ok + 'Signed out on this computer. Removed ' + value.removed + ' session file' +
    (value.removed === 1 ? '' : 's') + ' from ' + value.directory + '.' : 'Not signed in on this computer.') + '\n' +
    p.dim('To withdraw the consent itself, remove ScratchSpace under Connected apps in your Atlassian account settings.');
  if (command === 'login' || command === 'whoami') {
    if (value.preview) return 'The local preview needs no sign-in.';
    const who = value.user ? p.bold(value.user.name) + (value.user.admin ? ' · Jira admin' : '') : 'Signed in';
    return [(command === 'login' ? ok : '') + who, ...(value.site ? ['  Site          ' + value.site] : []),
      ...(value.spaces ? ['  Spaces        ' + value.spaces.own + ' yours, ' + value.spaces.visible + ' visible' +
        (value.spaces.mirrorLimit ? ' · limit ' + value.spaces.mirrorLimit + ' mirrors' : '')] : []),
      ...(value.sources ? ['  Sources       ' + (value.sources.map(s => s.key + ' (' + s.role + ')').join(', ') || 'none enabled for you')] : []),
      ...(value.repositories !== undefined ? ['  Repositories  ' + value.repositories + ' connected'] : []),
      ...(value.environment ? ['  Tools         ' + value.tools + ' exposed · ' + value.environment] : []),
      ...(value.missing?.length ? [warn + 'Not exposed by the site admin: ' + value.missing.map(t => 'space-' + t).join(', ')] : []),
      ...(command === 'login' ? next('scratch list') : [])].join('\n');
  }
  if (command === 'doctor') return [...value.checks.flatMap(c => [(c.ok === true ? ok : c.ok === false ? p.red('✗ ') : p.dim('– ')) +
      c.name.padEnd(13) + ' ' + c.detail, ...(c.hint ? ['    ' + p.dim(c.hint)] : [])]),
    '', value.failed ? p.red('Some checks failed.') : value.checks.some(c => c.ok === null) ?
      p.yellow('Sign in to finish the checks: scratch login') : p.green('Ready.')].join('\n');
  if (command === 'inspect' && value.available) return [p.bold(value.key) + '  ' + value.status,
    ...(value.available.length ? table(['TRANSITION', 'TO'], value.available.map(t => [t.id, t.to])) : [p.dim('No transitions available.')])].join('\n');
  if (command === 'scan' && value.rules) return value.rules.length ? table(['RULE', 'STATE'], value.rules.map(r => [r.name, r.state])).join('\n') :
    'No Automation rules are scoped only to this project.';
  if (value?.spaceId && value.key) {
    const deployed = command === 'deploy' && value.deployed;
    const hint = { quick: 'scratch change ' + value.key + ' on --yes', create: 'scratch report ' + value.key, resume: 'scratch report ' + value.key,
      change: value.changed ? 'scratch test ' + value.key + ' --yes' : null, apply: 'scratch test ' + value.key + ' --yes',
      test: 'scratch compare ' + value.key + ', then scratch deploy ' + value.key,
      deploy: deployed && 'check ' + deployed.source + ' in Jira, then scratch destroy ' + value.key + ' --yes' }[command];
    return [(value.status === 'ready' ? ok : '') + headline(value), ...review(value),
      ...(deployed ? [ok + 'Deployed to ' + deployed.source + ' · ' + (deployed.parts.join(', ') || 'no settings'),
        ...(deployed.rejected || []).map(r => warn + 'Jira refused ' + r.name + '. It is unchanged.')] : []),
      ...(command === 'save' ? (value.sync ? commit(value.sync) : [ok + 'Saved in ScratchSpace. No repository is connected for ' + value.source + ', so nothing was committed.']) : []),
      ...(['quick', 'create', 'resume'].includes(command) ? link(value.key) : []),
      ...(value.error ? [p.red('✗ ') + value.error] : []), ...(hint ? next(hint) : [])].join('\n');
  }
  return JSON.stringify(value, null, 2);
}

export function completion(shell, commands) {
  const words = commands.join(' ');
  const flags = '--yes --json --preview --details --help --version';
  if (shell === 'bash') return `_scratch() {
  local cur=\${COMP_WORDS[COMP_CWORD]}
  if [ "$COMP_CWORD" -eq 1 ]; then COMPREPLY=($(compgen -W "${words}" -- "$cur"))
  elif [[ $cur == -* ]]; then COMPREPLY=($(compgen -W "${flags}" -- "$cur"))
  else COMPREPLY=($(compgen -f -- "$cur")); fi
}
complete -F _scratch scratch scratchspace`;
  if (shell === 'zsh') return `#compdef scratch scratchspace
_scratch() {
  if (( CURRENT == 2 )); then compadd ${words}
  elif [[ $words[CURRENT] == -* ]]; then compadd -- ${flags}
  else _files; fi
}
compdef _scratch scratch scratchspace`;
  if (shell === 'fish') return ['scratch', 'scratchspace'].map(name =>
    `complete -c ${name} -n __fish_use_subcommand -f -a "${words}"\n` +
    flags.split(' ').map(f => `complete -c ${name} -l ${f.slice(2)}`).join('\n')).join('\n');
  throw Error('Choose bash, zsh or fish. For example: scratch completion zsh > ~/.zsh/_scratch');
}
