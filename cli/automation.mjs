// Local operator command. Only the pairing secret is shared with Forge.
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { sign, verify } from '../src/automation.js';
import { adminSite } from './site.js';
import { ruleClient } from './rules.mjs';

const file = new URL('../.env.automation.local',import.meta.url);
const {request,jira,origin} = adminSite();
const {cloudId} = await request('GET','/_edge/tenant_info');
const user = await jira.actor();
if (!user.admin) throw Error('Administer Jira is required.');
const owner = user.id;
const client = ruleClient({request,jira,cloudId});
const command = process.argv[2];

function forge(args,input) {
  const result = spawnSync('forge',[...args,'--environment','development','--non-interactive'],
    {input,encoding:'utf8',env:{...process.env,ATLASSIAN_API_TOKEN:'',MY_EMAIL:''}});
  if (result.status) throw Error('Forge CLI failed. Check the login, development installation and manifest.');
  return result.stdout;
}
function load() {
  const config = JSON.parse(readFileSync(file,'utf8'));
  if (config.owner !== owner || config.cloudId !== cloudId) throw Error('Wrong operator or Jira site.');
  return config;
}

async function rpc(config, data) {
  const nonce = randomUUID();
  const response = await fetch(config.url, {method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{'Content-Type':'application/json'},body:JSON.stringify(sign(config.secret,
      {...data,cloudId,owner,nonce,at:Date.now()}))});
  if (!response.ok) throw Error('Sync endpoint returned HTTP ' + response.status + '. Check pairing and deployment.');
  const result = verify(config.secret,await response.json());
  if (result.reply !== nonce) throw Error('Unexpected operator response.');
  return result;
}

async function poll(config) {
  const {jobs} = await rpc(config,{op:'poll'});
  for (const job of jobs) {
    if (!['scan','save'].includes(job.operation) || job.owner !== owner || job.expires <= Date.now()) continue;
    let result;
    try { result = await client.execute(job); }
    catch (e) {
      console.error(job.copy.key,job.operation,'failed',e.status || e.code || 'Check Jira access.');
      result = {error:['drift','identity','limit'].includes(e.code) ? e.code : 'failed'};
    }
    const {accepted} = await rpc(config,{...result,op:'finish',id:job.id,uid:job.uid});
    console.log(job.copy.key,job.operation,accepted ? 'reported' : 'expired');
  }
}

if (command === 'setup') {
  const config = {cloudId,owner,secret:randomBytes(32).toString('hex')};
  writeFileSync(file,JSON.stringify(config),{flag:'wx',mode:0o600});
  forge(['variables','set','--encrypt','--read-secret-value','SS_AUTOMATION'],JSON.stringify(config));
  console.log('Paired with the development environment. Deploy, upgrade the installation and run link.');
} else if (command === 'link') {
  const config = load();
  if (config.url) throw Error('A sync endpoint is already configured.');
  const result = forge(['webtrigger','create','--functionKey','automation-sync','--product','Jira','--site',new URL(origin).host]);
  const url = result.match(/https:\/\/[\w.-]+\/[^\s]+/g)?.find(value => value.includes('/x') || value.includes('webtrigger'));
  if (!url) throw Error('Could not find the Forge web trigger URL.');
  writeFileSync(file,JSON.stringify({...config,url}),{mode:0o600});
  console.log('Development sync endpoint linked.');
} else if (!command || command === '--once') {
  const config = load();
  if (!config.url) throw Error('Run link first.');
  await poll(config);
  console.log('Automation sync connected to',new URL(origin).host);
  while (!command) {
    await sleep(5000);
    try { await poll(config); }
    catch (e) { console.error('Retrying Automation sync.', e.message); await sleep(10000); }
  }
} else throw Error('Use setup, link, --once or no arguments to run continuously.');
