import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';
import { command, commands } from '../cli/scratchspace.mjs';
import { toolNames } from '../cli/tools.mjs';
import { diff, render, timeLeft } from '../cli/format.mjs';
import { endpoint, signOut, signedIn } from '../cli/session.mjs';
import { spaces } from '../src/spaces.js';
import { memory } from './store.js';
import { simulatedJira } from './preview.js';
import { cliClient } from './cli-client.js';

const manifest = YAML.parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
const pkg = JSON.parse(readFileSync(new URL('../cli/package.json', import.meta.url), 'utf8'));

test('version, help, suggestions, completions and the agent skill need no connection', async () => {
  const offline = () => assert.fail('No connection expected.');
  assert.equal(pkg.name,'scratchspace');
  assert.deepEqual(pkg.bin,{ scratchspace:'dist/scratchspace.mjs' });
  assert.equal(await command(['--version'], offline), pkg.version);
  assert.equal(await command(['version'], offline), pkg.version);
  assert.match(await command([], offline), /^Usage: scratchspace <command> \[options\]\n/);
  assert.equal(await command(['help', 'deploy'], offline), await command(['deploy', '--help'], offline));
  assert.match(await command(['deploy', '-h'], offline), /^Usage: scratchspace deploy <key> \[options\]\n[\s\S]*--plan=<plan-id> +The plan ID/);
  assert.match(await command(['help', 'save'], offline), /\n {2}--yes +Confirm the change\n/);
  assert.doesNotMatch(await command(['help', 'list'], offline), /--yes/);
  await assert.rejects(command(['help', 'depoly'], offline), /Did you mean scratchspace deploy\?/);
  for (const topic of [undefined, ...commands.filter(c => c !== 'help')])
    for (const line of (await command(topic ? ['help', topic] : [], offline)).split('\n'))
      assert.ok(line.length <= 80, 'Help fits an 80-column terminal: ' + line);
  await assert.rejects(command(['lst'], offline), /Did you mean scratchspace list\?/);
  await assert.rejects(command(['frobnicate'], offline), /Run scratchspace --help/);
  await assert.rejects(command(['save', 'SX1'], offline), /Confirm mutations with --yes/);
  assert.match(await command(['completion', 'bash'], offline), /complete -F _scratchspace scratchspace/);
  assert.match(await command(['completion', 'zsh'], offline), /^#compdef scratchspace/);
  assert.match(await command(['completion', 'fish'], offline), /complete -c scratchspace/);
  await assert.rejects(command(['completion', 'tcsh'], offline), /bash, zsh or fish/);
  const skill = await command(['skill'], offline);
  assert.match(skill, /^---\nname: scratchspace\ndescription: /);
  for (const name of commands.filter(c => !['help', 'version', 'completion', 'skill'].includes(c)))
    assert.match(await command(['--help'], offline), new RegExp('\\n  ' + name + '\\b'), name);
});

test('the tools doctor expects are exactly the tools the manifest exposes', () => {
  const exposed = manifest.modules['rovo:mcp'][0].tools.map(t => t.replace(/^space-/, ''));
  assert.deepEqual([...toolNames].sort(), [...exposed].sort());
  assert.deepEqual(manifest.modules['rovo:agent'][0].actions, manifest.modules['rovo:mcp'][0].tools);
});

test('whoami reports role, limits and approved sources through the MCP action', async () => {
  const site = simulatedJira();
  const { run } = spaces({ jira: site.jira, store: memory() });
  const cli = cliClient(run);
  const admin = await cli('whoami');
  assert.deepEqual(admin.user, { name: 'Local preview', admin: true });
  assert.deepEqual(admin.spaces, { visible: 0, own: 0, mirrorLimit: null });
  assert.equal(admin.environment, 'development');
  assert.equal(admin.tools, toolNames.length);
  assert.equal(admin.sources, undefined);
  site.user.admin = false;
  const developer = await cli('whoami', '--sources');
  assert.equal(developer.spaces.mirrorLimit, 3);
  assert.deepEqual(developer.sources, []);
  assert.ok(!('id' in developer.user), 'No account ID leaves Forge.');
});

test('doctor names missing tools and the admin step without opening a browser', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'scratch-doctor-'));
  t.after(() => { delete process.env.SCRATCHSPACE_CONFIG_DIR; rmSync(dir, { recursive: true, force: true }); });
  process.env.SCRATCHSPACE_CONFIG_DIR = dir;
  const unreachable = () => assert.fail('Doctor must not sign in.');
  const before = await command(['doctor'], unreachable);
  assert.equal(before.failed, false);
  assert.equal(before.checks.find(c => c.name === 'Sign-in').ok, null);
  assert.match(render(['doctor'], before), /Sign in to finish the checks: scratchspace login/);

  const hash = createHash('md5').update(endpoint()).digest('hex');
  mkdirSync(join(dir, 'mcp-remote-v1'));
  writeFileSync(join(dir, 'mcp-remote-v1', hash + '_tokens.json'), '{}');
  writeFileSync(join(dir, 'mcp-remote-v1', hash + '_client_info.json'), '{}');
  writeFileSync(join(dir, 'mcp-remote-v1', 'f'.repeat(32) + '_tokens.json'), '{}');
  assert.ok(signedIn());
  const client = Object.assign(async () => ({ user: { name: 'Dana', admin: false }, site: 'https://example.atlassian.net' }),
    { environment: 'production', exposed: toolNames.filter(t => t !== 'deploy') });
  const after = await command(['doctor'], async () => client);
  assert.equal(after.failed, true);
  const tools = after.checks.find(c => c.name === 'Tools');
  assert.equal(tools.detail, toolNames.length - 1 + ' of ' + toolNames.length + ' exposed · production');
  assert.match(tools.hint, /space-deploy under Connected apps/);
  assert.match(after.checks.find(c => c.name === 'Jira access').detail, /^Dana · https:\/\/example\.atlassian\.net$/);

  assert.equal(signOut(), 2, 'Only this app\'s session files are removed.');
  assert.deepEqual(readdirSync(join(dir, 'mcp-remote-v1')), ['f'.repeat(32) + '_tokens.json']);
  assert.ok(!signedIn());
});

test('terminal output is aligned, actionable and never replaces the JSON contract', () => {
  const now = Date.UTC(2026, 11, 20, 12);
  const row = { spaceId: '1', name: 'review-plat-12', key: 'SXAB12CD', source: 'PLAT', mirror: true, status: 'ready',
    count: 1, expected: 1, expires: now + 90 * 60000, changed: true, tested: true };
  const list = render(['list'], [row, { ...row, name: 'old', key: 'SX9', expires: now - 1, count: 0 }], { now }).split('\n');
  assert.deepEqual(list.map(l => l.indexOf('SX')), [-1, 16, 16]);
  assert.match(list[1], /mirror of PLAT {2}ready {4}1\/1 {4}1h 30m$/);
  assert.match(list[2], /expired/);

  const preview = render(['deploy', 'SXAB12CD'], { planId: 'abc', source: 'PLAT', key: 'SXAB12CD', parts: ['workflows', 'components'],
    changes: [{ key: 'components/7', name: 'API', sourceId: '7' }], skipped: [{ name: 'Survey', reason: 'Jira Surveys are excluded.' }], selected: 'workflows,components/7' });
  assert.match(preview, /workflows {10}Replace project scheme/);
  assert.match(preview, /components\/7 {7}API · Update/);
  assert.match(preview, /! Survey · Jira Surveys are excluded\./);
  assert.match(preview, /Next {2}scratchspace deploy SXAB12CD --only=workflows,components\/7 --plan=abc --yes$/);

  const saved = render(['save', 'SXAB12CD'], { ...row, sync: { sha: 'a'.repeat(40), branch: 'scratch/SXAB12CD-1a2b3c4d', committed: true,
    provider: 'bitbucket', url: 'https://bitbucket.org/team/config/commits/' + 'a'.repeat(40) } }, { now });
  assert.match(saved, /✓ Committed aaaaaaa on scratch\/SXAB12CD-1a2b3c4d · Bitbucket\n {2}https:\/\/bitbucket\.org\/team\/config\/commits\/a{40}/);
  assert.doesNotMatch(saved, /\x1b\[/, 'No colour unless the terminal asked for it.');
  assert.match(render(['quick', 'PLAT-12'], row, { now, site: 'https://example.atlassian.net' }), /https:\/\/example\.atlassian\.net\/browse\/SXAB12CD/);
  assert.match(render(['list'], [row], { now, color: true }), /\x1b\[32mready \x1b\[0m {2}1\/1/);

  assert.equal(timeLeft(now + 59 * 60000, now), '59m');
  assert.equal(timeLeft(now + 26 * 3600000, now), '1d 2h');
  assert.equal(timeLeft(now, now), 'expired');
});

test('diffs show removals before additions and fold unchanged context', () => {
  const left = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].join('\n');
  const right = ['a', 'B', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'].join('\n');
  assert.deepEqual(diff(left, right, 1), ['  a', '- b', '+ B', '  c', '  …', '  j', '+ k']);
  assert.deepEqual(diff('same', 'same'), []);
});
