import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { requireThat as check, watching } from './definition.js';
import { digest } from './workflow.js';

export const watchesRules = s => s.mode === 'mirror' && watching(s.def).includes('automation');
export const jobKey = s => 'automation:' + s.uid;
const heartbeat = owner => 'operator:' + digest(owner);
const offline = 'Start the local Automation sync as the creating Jira admin, then retry. You can also uncheck Automation in Watch.';
const errors = {
  drift:'The rule scope changed. Refresh the inventory.',
  identity:'The Jira admin, project ID, key or scratch marker changed.',
  limit:'Automation sync supports up to 100 local rules per space.',
  failed:'Automation sync failed. Check the local process and Jira permissions.',
};
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const project = ({id,key}) => ({id,key});

// The web trigger has no implicit Jira user. Both ends authenticate the exact
// payload, including time, request ID and direction. Never sign Jira credentials.
export function sign(secret, data) {
  const body = JSON.stringify(data);
  return { body, mac:createHmac('sha256',secret).update(body).digest('hex') };
}
export function verify(secret, envelope, now = Date.now()) {
  const { body, mac } = envelope;
  check(typeof body === 'string' && typeof mac === 'string' && /^[a-f0-9]{64}$/.test(mac) &&
    timingSafeEqual(Buffer.from(mac,'hex'), createHmac('sha256',secret).update(body).digest()), 'Invalid signature.');
  const data = JSON.parse(body);
  check(Number.isSafeInteger(data.at) && Math.abs(now-data.at) < 60000, 'Expired signature.');
  return data;
}

// Only this projection can enter storage, the browser or Git.
function inventory(rows) {
  check(Array.isArray(rows) && rows.length <= 100 && JSON.stringify(rows).length < 80000 &&
    new Set(rows.map(r => r.id)).size === rows.length, 'Invalid rule inventory.');
  return rows.map(({id,name,state,components,hash}) => {
    check(uuid.test(id) && typeof name === 'string' && name.length <= 255 &&
      typeof state === 'string' && /^[A-Z_]{1,32}$/.test(state) &&
      Array.isArray(components) && components.every(x => typeof x === 'string' && /^[\w.:/-]{1,160}$/.test(x)) &&
      /^[a-f0-9]{64}$/.test(hash),'Invalid rule metadata.');
    return {id,name,state,components,hash};
  }).sort((a,b) => a.id.localeCompare(b.id));
}

export function automation(store, now = Date.now) {
  // Only the owner's explicit action creates a job. A result is consumed once.
  async function online(owner) {
    return (await store.get(heartbeat(owner))) > now()-30000;
  }
  async function request(s, operation) {
    check(['scan','save'].includes(operation), 'Automation supports reading rules only.');
    const key = jobKey(s);
    const job = await store.get(key);
    if (job && job.operation === operation) {
      if (job.result || job.expires <= now()) {
        await store.delete(key);
        check(job.result && job.expires > now(), 'Automation request expired. Check the local sync and retry.');
        const { error, rules } = job.result;
        if (error) throw Error(errors[error]);
        s.rules = rules;
        s.scannedAt = now();
        return true;
      }
      return false;
    }
    check(!job || job.expires <= now() || job.result, 'Another Automation sync is running. Try again shortly.');
    check(await online(s.owner), offline);
    const item = { uid:s.uid, id:randomUUID(), operation, owner:s.owner,
      expires:Math.min(s.expires,now()+60000), copy:{ ...project(s.copy), marker:s.copy.marker } };
    await store.put(key,item);
    return false;
  }

  async function exchange(config, envelope) {
    const {secret,owner,cloudId} = config;
    const message = verify(secret,envelope,now());
    check(message.owner === owner && message.cloudId === cloudId && uuid.test(message.nonce), 'Unknown operator.');
    const reply = data => sign(secret, { at:now(), reply:message.nonce, ...data });
    if (message.op === 'poll') {
      const key = heartbeat(owner);
      if (!((await store.get(key)) > now()-10000)) await store.put(key,now());
      const jobs = (await store.list('automation:')).filter(j => j.owner === owner && ['scan','save'].includes(j.operation) && j.expires > now() && !j.result);
      return reply({jobs});
    }
    check(message.op === 'finish' && uuid.test(message.uid), 'Invalid response.');
    const key = 'automation:' + message.uid;
    return store.lock(key, async () => {
      const job = await store.get(key);
      if (!job || !['scan','save'].includes(job.operation) || job.id !== message.id || job.owner !== owner || job.expires <= now() || job.result) return reply({ accepted:false });
      if (message.error) job.result = {error:Object.hasOwn(errors,message.error) ? message.error : 'failed'};
      else job.result = {rules:inventory(message.rules)};
      await store.put(key,job);
      return reply({accepted:true});
    });
  }
  return { request, exchange, online };
}
