// Explicit operator-only setup. Use the key path relative to the parent .env.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { github } from '../src/github.js';
import { developmentSite } from './site.js';

const e = process.env;
const [source] = process.argv.slice(2);
if (!/^[A-Z0-9]{2,10}$/.test(source)) throw Error('Specify a single Jira project key.');
const { jira, request } = developmentSite();
const { cloudId } = await request('GET','/_edge/tenant_info');
const { id: projectId, key: projectKey } = await jira.source(source);
const pem = readFileSync(new URL(e.SCRATCHSPACE_GITHUB_PRIVATE_KEY_PATH, new URL('../../', import.meta.url)));
const client = await github({ repo: e.SCRATCHSPACE_GITHUB_REPO, clientId: e.SCRATCHSPACE_GITHUB_CLIENT_ID, pem });
const binding = {
  cloudId, projectId, projectKey, repo: client.repo, clientId: e.SCRATCHSPACE_GITHUB_CLIENT_ID,
  repoId: client.repoId, installationId: client.installationId,
};
function secret(key, value) {
  const p = spawnSync('forge', ['variables','set','--non-interactive','--encrypt','--read-secret-value',
    '--environment','development', key], { input: value, encoding: 'utf8' });
  if (p.status) throw Error('Could not set ' + key + ' in Forge. Check CLI login and permissions.');
  console.log('Configured', key);
}
secret('SS_GITHUB_KEY', pem.toString('base64'));
secret('SS_GITHUB_BINDING', JSON.stringify(binding));
