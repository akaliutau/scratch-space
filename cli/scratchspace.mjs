#!/usr/bin/env node
// A thin client for the ScratchSpace Forge actions. A terminal gets readable
// output. A pipe or --json gets the JSON the actions return, unchanged.
import { previewSelection, toolNames } from './tools.mjs';
import { advice, configDir, connect, disconnect, endpoint, recall, remember, signedIn, signOut, version } from './session.mjs';
import { completion, paint, render } from './format.mjs';
import { stepLabel } from '../src/setup.js';
import { changes, commands, spec, usage } from './help.mjs';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { callWithSync } from '../src/wait.js';
import YAML from 'yaml';

function nearest(word) {
  const distance = (a,b) => {
    const row = Array.from({length:b.length + 1},(_,i) => i);
    for (let i=1; i<=a.length; i++) for (let j=1, left=i-1, diagonal; j<=b.length; j++) {
      diagonal = row[j];
      row[j] = Math.min(row[j] + 1, (j === 1 ? i : row[j-1]) + 1, left + (a[i-1] === b[j-1] ? 0 : 1));
      left = diagonal;
    }
    return row[b.length];
  };
  const [best] = commands.map(c => [distance(word,c),c]).sort((a,b) => a[0] - b[0]);
  return best[0] <= 2 ? best[1] : null;
}
const unknown = word => {
  const guess = nearest(word);
  return Error('Unknown command ' + word + '.' + (guess ? ' Did you mean scratchspace ' + guess + '?' : ' Run scratchspace --help.'));
};
export { commands };

async function local(op, input) {
  const url = new URL('/__preview', process.env.SCRATCHSPACE_PREVIEW_URL || 'http://127.0.0.1:5173');
  if (!['127.0.0.1','localhost','[::1]'].includes(url.hostname)) throw Error('Use a loopback preview server.');
  const res = await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,input})});
  return res.json();
}
// Each check names what it found and, on failure, the next step for a person.
async function doctor(preview, transport) {
  const checks = [];
  const add = (name,ok,detail,hint) => checks.push({name,ok,detail,...(hint && {hint})});
  const done = () => ({checks,failed:checks.some(c => c.ok === false)});
  const major = Number(process.versions.node.split('.')[0]);
  add('Node.js',major >= 22,'v' + process.versions.node,major < 22 && 'Install Node.js 22 or newer.');
  add('CLI',true,'scratchspace ' + version);
  const access = async (client,name) => {
    try {
      const who = await callWithSync(client,'status');
      add(name,true,who.user.name + (who.user.admin ? ' · Jira admin' : '') + (who.site ? ' · ' + who.site : ''));
    } catch (e) { add(name,false,e.message,advice(e.message)); }
  };
  if (preview) {
    await access(local,'Jira access');
    return done();
  }
  add('App',true,endpoint());
  const saved = signedIn();
  add('Sign-in',saved || null,saved ? 'Saved in ' + configDir() : 'Not signed in on this computer',
    !saved && 'Run scratchspace login. A browser window asks for consent.');
  if (!saved) return done();
  try {
    const client = await transport();
    const missing = toolNames.filter(t => !client.exposed.includes(t));
    add('Tools',!missing.length,client.exposed.length + ' of ' + toolNames.length + ' exposed · ' + client.environment,
      missing.length && 'Ask a site admin to enable ' + missing.map(t => 'space-' + t).join(', ') + ' under Connected apps → ScratchSpace → Tools.');
    await access(client,'Jira access');
  } catch (e) { add('Connection',false,e.message,advice(e.message)); }
  return done();
}

export async function command(argv, transport = connect, {progress = () => {}} = {}) {
  const [command, key, file] = argv.filter(s => !s.startsWith('-'));
  const yes = argv.includes('--yes');
  const consent = argv.includes('--add-status');
  const preview = argv.includes('--preview');
  if (argv.includes('--version') || argv.includes('-v') || command === 'version') return version;
  if (!command || command === 'help' || argv.includes('--help') || argv.includes('-h')) {
    const topic = command === 'help' ? key : command;
    if (topic && !spec[topic]) throw unknown(topic);
    return usage(topic);
  }
  if (!commands.includes(command)) throw unknown(command);
  if (command === 'completion') return completion(key,commands.filter(c => c !== 'help'));
  if (command === 'skill') return readFileSync([new URL('./SKILL.md',import.meta.url),
    new URL('../skills/scratchspace/SKILL.md',import.meta.url)].find(existsSync),'utf8');
  if (command === 'logout') return {signedOut:true,removed:signOut(),directory:configDir()};
  if (command === 'doctor') return doctor(preview,transport);
  if (changes.includes(command) && !yes) throw Error('Confirm mutations with --yes.');
  const client = preview ? local : await transport();
  const seen = client.environment && {environment:client.environment,tools:client.exposed.length};
  if (command === 'login') {
    if (preview) return {preview:true};
    const who = await callWithSync(client,'status').catch(() => null);
    return {signedIn:true,...seen,missing:toolNames.filter(t => !client.exposed.includes(t)),...(who && {user:who.user,site:who.site})};
  }
  const upstream = e => /\b50[234] - UPSTREAM_FAILURE\b/.test(e.message);
  async function call(op,input) {
    try { return await callWithSync(client,op,input); }
    catch (error) {
      if (!upstream(error) || !['list','report','plan','deployPlan','workflow','compare'].includes(op)) throw error;
      await new Promise(resolve => setTimeout(resolve,750));
      return callWithSync(client,op,input);
    }
  }
  async function finish(row) {
    for (let i=0; row.step && i<200; i++) {
      progress(stepLabel(row));
      try { row = await call('resume',{spaceId:row.spaceId,key:row.key}); }
      catch (error) {
        // A lost response can hide a completed step. Proceed only when
        // Forge confirms it advanced, never replay an uncertain write.
        if (upstream(error)) {
          const rows = await call('list').catch(() => []);
          const current = rows.find(r => r.key === row.key && r.spaceId === row.spaceId && r.canManage);
          if (current && !current.error && (current.status === 'ready' || (current.step && current.step !== row.step))) {
            row = current;
            continue;
          }
        }
        throw Error(error.message + ' Check scratchspace report ' + row.key +
          '. To continue this mirror, run scratchspace resume ' + row.key + ' --yes.');
      }
    }
    if (row.status === 'pending' && !row.managed)
      throw Error('Setup of ' + row.key + ' is pending. Repeat create with the original recipe and --yes.');
    if (row.step || row.status !== 'ready') throw Error(row.error || 'Setup incomplete. Run scratchspace report ' + row.key + '.');
    return row;
  }
  if (command === 'whoami') return {...await call('status',argv.includes('--sources') ? {sources:true} : {}),...seen};
  if (command === 'list') return call('list');
  if (['quick','plan','create'].includes(command)) {
    const issue = key?.toUpperCase();
    if (command === 'quick' && !/^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]*$/.test(issue))
      throw Error('Supply a Jira work item key, for example scratchspace quick PLAT-12 --yes.');
    const definition = command === 'quick' ? YAML.stringify({
      version:1,name:'review-' + issue.toLowerCase(),ttl:'2h',mirror:issue.split('-')[0],
      seed:{jql:'key = ' + issue,limit:1},
    }) : readFileSync(key,'utf8');
    progress('Planning');
    const plan = await call('plan',{definition});
    if (command === 'plan') return plan;
    const input = {definition, planId: plan.planId};
    progress('Creating the scratch project');
    let row = await call('apply',input);
    if (!row.managed && row.status === 'pending') row = await call('apply',input);
    return finish(row);
  }
  const rows = await call('list');
  const row = rows.find(r => !r.sourceRow && r.key === key);
  if (!row) throw Error('Supply the exact scratch key from list.');
  const target = { spaceId:row.spaceId, key };
  if (command === 'compare') return call('compare',{...target,changeKey:file});
  if (command === 'inspect' || command === 'move') {
    const expectedStatus = argv.find(a => a.startsWith('--from='))?.slice(7);
    const transitionId = argv.filter(a => !a.startsWith('--'))[3];
    if (!file || (command === 'move' && (!expectedStatus || !transitionId))) throw Error('Supply a seeded item ID, transition ID and --from status for a move.');
    return call('exercise',{...target,operation:command,itemId:file,expectedStatus,transitionId});
  }
  if (command === 'change') {
    if (!['on','off'].includes(file)) throw Error('Choose on or off.');
    return call('change',{...target,enabled:file === 'on'});
  }
  if (command === 'workflow') return (await call('workflow',{...target,proposed:argv.includes('--proposed')})).yaml;
  if (command === 'apply') return call('change',{...target,workflow:readFileSync(file,'utf8'),enabled:true,...(consent && {consent})});
  if (command === 'watch') return call('watch',{...target,categories:file});
  if (command === 'scan') {
    const result = await call('scan',target);
    if (!result.automation) throw Error('The app did not return an Automation inventory. Update ScratchSpace and retry.');
    return result.automation;
  }
  if (command === 'deploy') {
    if (file) throw Error('Use only the scratch key. ScratchSpace identifies the original project.');
    if (!row.mirror && !row.pair) throw Error('Only isolated copies can deploy changes.');
    const flags = argv.filter(s => s.startsWith('--'));
    if (flags.some(a => !/^--(preview|yes|include-permissions|restore-review|only=.+|plan=.+)$/.test(a)) ||
        new Set(flags.map(a => a.split('=')[0])).size !== flags.length)
      throw Error('Unknown or repeated deployment option.');
    const plan = await call('deployPlan', target);
    if (plan.source !== row.source || (plan.key && plan.key !== key))
      throw Error('Deployment preview does not match the recorded source and copy.');
    const preview = previewSelection(plan,flags.find(s => s.startsWith('--only='))?.slice(7));
    if (!yes || (!preview.parts.length && !flags.some(f => f.startsWith('--plan=')))) return preview;
    if (plan.retired && plan.canDiscard) throw Error('Discard the outdated plan in ScratchSpace and preview again.');
    if (!preview.parts.length) throw Error('Nothing is ready to deploy. Preview without --yes to check skipped resources.');
    if (!preview.planId || flags.find(s => s.startsWith('--plan='))?.slice(7) !== preview.planId)
      throw Error('Review this exact selection first. Repeat deploy with --plan=<planId> and --yes.');
    const confirmPermissions = argv.includes('--include-permissions');
    if (preview.parts.includes('permissions') && !confirmPermissions)
      throw Error(plan.permissionWarning + ' Review the preview, then add --include-permissions to confirm.');
    const confirmReview = argv.includes('--restore-review');
    if (preview.reviewWarning && !confirmReview)
      throw Error(plan.reviewWarning + ' Add --restore-review after checking the destination.');
    const approval = { ...target, planId:plan.planId, confirm:true, sourceKey:plan.source, selected:preview.selected, confirmPermissions, confirmReview };
    for (let i=0; i<200; i++) {
      const result = await call('deploy',approval);
      if (!result.releasing) {
        if (row.mirror && (result.deployed?.source !== plan.source || !Array.isArray(result.deployed.parts)))
          throw Error('Missing deployment confirmation for ' + plan.source + '. Check scratchspace report ' + key + ' before retrying.');
        if (result.deployed?.rejected?.length) return {...result,partialDeployment:true};
        return result;
      }
      progress((typeof result.progress === 'string' && result.progress) || 'Deploying to ' + plan.source);
      await new Promise(resolve => setTimeout(resolve, 450));
    }
    throw Error('Deployment still pending. Repeat deploy with the same key to verify.');
  }
  if (command === 'resume') return finish(row);
  if (['test','save'].includes(command)) return call(command,target);
  if (command === 'report') return call('report',{spaceId:row.spaceId,name:row.name,...(argv.includes('--details') && {details:true})});
  if (['destroy','extend'].includes(command)) return call(command,{...target,name:row.name,...(command==='extend' && {ttl:file})});
  throw Error('Unknown command. Run scratchspace --help.');
}

if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  const raw = process.argv.slice(2);
  const args = raw.filter(a => !['--json','--no-color'].includes(a));
  const human = !!process.stdout.isTTY && !raw.includes('--json');
  const color = human && !raw.includes('--no-color') && !process.env.NO_COLOR;
  const p = paint(color);
  let shown;
  const progress = human && process.stderr.isTTY ? text => {
    if (text !== shown) process.stderr.write(p.dim('  ' + (shown = text) + '…') + '\n');
  } : () => {};
  const notify = url => console.error(human ? 'Sign in to Atlassian in your browser. If it did not open, visit\n' + p.blue(url) :
    JSON.stringify({notice:'Atlassian sign-in required',url}));
  try {
    const value = await command(args,() => connect({notify}),{progress});
    if (typeof value === 'string') console.log(value.trimEnd());
    else {
      if (/^https:\/\/[\w.-]+$/.test(value?.site)) remember(value.site);
      console.log(human ? render(args,value,{color,site:args.includes('--preview') ? undefined : recall()}) : JSON.stringify(value));
    }
    if (value?.partialDeployment) process.exitCode = 2;
    if (value?.failed) process.exitCode = 1;
  } catch (e) {
    const hint = advice(e.message);
    console.error(human ? p.red('✗ ') + e.message + (hint ? '\n  ' + p.dim(hint) : '') : JSON.stringify({error:e.message,...(hint && {hint})}));
    process.exitCode = 1;
  } finally { disconnect(); }
}
