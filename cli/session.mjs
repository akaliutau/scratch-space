// The Atlassian sign-in and the MCP bridge. mcp-remote runs the OAuth browser
// flow and keeps the session in ScratchSpace's own folder, apart from other
// MCP clients on this machine. No password or API token is ever requested.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import YAML from 'yaml';
import { toolClient } from './tools.mjs';

// The published bundle carries both values. A checkout reads them from the repository.
export const version = typeof __VERSION__ === 'string' ? __VERSION__ :
  JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;

export function appId() {
  const id = process.env.SCRATCHSPACE_APP_ID || (typeof __APP_ID__ === 'string' ? __APP_ID__ :
    YAML.parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8')).app.id.split('/').pop());
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw Error('SCRATCHSPACE_APP_ID must be the UUID of a Forge app.');
  return id;
}
export const endpoint = () => 'https://mcp.atlassian.com/forge/' + appId();

export function configDir() {
  const e = process.env;
  return e.SCRATCHSPACE_CONFIG_DIR || e.MCP_REMOTE_CONFIG_DIR || (process.platform === 'win32' && e.APPDATA ?
    join(e.APPDATA, 'scratchspace') : join(e.XDG_CONFIG_HOME || join(homedir(), '.config'), 'scratchspace'));
}

// mcp-remote names its files after a hash of the server address. Touch only
// this app's files, even when the folder is shared with other MCP servers.
function sessionFiles(suffix = '') {
  const dir = configDir(), prefix = createHash('md5').update(endpoint()).digest('hex') + '_';
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && d.name.startsWith('mcp-remote-'))
    .flatMap(d => readdirSync(join(dir, d.name)).filter(f => f.startsWith(prefix) && f.endsWith(suffix))
      .map(f => join(dir, d.name, f)));
}
export const signedIn = () => sessionFiles('_tokens.json').length > 0;
export function signOut() {
  const files = sessionFiles();
  for (const file of files) rmSync(file, { force: true });
  remember(undefined);
  return files.length;
}

// The site address from the last sign-in, used only to print links in a terminal.
const notes = () => join(configDir(), 'scratchspace.json');
function readNotes() {
  try { return JSON.parse(readFileSync(notes(), 'utf8')); } catch { return {}; }
}
export const recall = () => readNotes()[appId()]?.site;
export function remember(site) {
  try {
    const all = readNotes();
    if (all[appId()]?.site === site) return;
    if (site) all[appId()] = { site }; else delete all[appId()];
    mkdirSync(configDir(), { recursive: true, mode: 0o700 });
    writeFileSync(notes(), JSON.stringify(all), { mode: 0o600 });
  } catch { /* A read-only home directory only loses the convenience link. */ }
}

let bridge;
export const disconnect = () => bridge?.kill();

// `notify` receives the sign-in address when Atlassian needs a browser consent.
export async function connect({ notify = () => {} } = {}) {
  const proxy = createRequire(import.meta.url).resolve('mcp-remote/dist/proxy.js');
  bridge = spawn(process.execPath, [proxy, endpoint(), '--transport', 'http-only', '--protocol', 'auto', '--auth-timeout', '300'],
    { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, MCP_REMOTE_CONFIG_DIR: configDir() } });
  const replies = new Map();
  let id = 0, last = '', awaiting = false;
  createInterface({ input: bridge.stderr }).on('line', line => {
    if (process.env.SCRATCHSPACE_DEBUG) console.error(line);
    if (/Please authorize this client by visiting/.test(line)) awaiting = true;
    else if (awaiting && /^https:\/\/\S+$/.test(line.trim())) { awaiting = false; notify(line.trim()); }
    else if (/error|failed|denied|refused/i.test(line)) last = line.replace(/^\[\d+\]\s*/, '').slice(0, 240);
  });
  createInterface({ input: bridge.stdout }).on('line', line => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const pending = replies.get(msg.id);
    if (!pending) return;
    replies.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.error) pending.reject(Error(msg.error.message));
    else pending.resolve(msg.result);
  });
  bridge.on('exit', () => {
    for (const pending of replies.values()) {
      clearTimeout(pending.timer);
      pending.reject(Error('MCP bridge closed. Check site access and external tool enablement.' + (last && ' ' + last)));
    }
  });
  const send = message => bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const signingIn = method === 'initialize';
    const timer = setTimeout(() => reject(Error(signingIn
      ? 'Atlassian sign-in timed out. If Site is disabled, ask a site admin to enable ScratchSpace MCP tools under Connected apps, then retry.'
      : 'MCP timed out. Check the space list before retrying.')), signingIn ? 300000 : 120000);
    replies.set(++id, { resolve, reject, timer });
    send({ method, id, params });
  });
  await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'scratchspace', version } });
  send({ method: 'notifications/initialized' });
  return toolClient(rpc, process.env.SCRATCHSPACE_ENVIRONMENT);
}

// Plain-language next steps for the failures a first run usually meets.
export function advice(message) {
  if (/MCP_UNAUTHENTICATED|consent required/i.test(message))
    return 'Open ScratchSpace once in Jira (Apps → ScratchSpace) and allow access, then run the command again.';
  if (/Enable the space-|No ScratchSpace tools|MCP bridge closed|sign-in timed out|Site is disabled/i.test(message))
    return 'A site admin exposes the tools at admin.atlassian.com → Apps → Sites → your site → Connected apps → ScratchSpace → ' +
      'Details → Tools → Expose tools to MCP-compatible apps. Then run scratchspace doctor.';
  if (/Multiple ScratchSpace environments/.test(message)) return 'For example: SCRATCHSPACE_ENVIRONMENT=production scratchspace list';
  if (/fetch failed|ECONNREFUSED/.test(message)) return 'For --preview, start the local server with npm run dev. Otherwise check the network.';
  return null;
}
