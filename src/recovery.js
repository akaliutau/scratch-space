import { requireThat as check, duration } from './definition.js';
import { digest } from './workflow.js';
import { kinds, schemeKey, snapshot } from './settings.js';
import { payloadStore } from './storage.js';
import { readable } from './compare.js';
import { manualFeature, surveyMarker } from './resources.js';

const index = id => 'undo:' + id;
const pending = id => 'pending:' + id;
const body = uid => 'before:' + uid;
const summary = ({id,source,actor,at,expires,units,undo}) => ({
  id,source,actor,at,expires,continuing:!!undo, count:units.filter(v => !v.keep).length,
});
const matches = (a,b) => a.hash === b.hash && String(a.id) === String(b.id);
const scheme = (ref,k) => ({id:ref.schemes[schemeKey[k]],hash:ref.hashes[k]});
const conflict = 'The source changed. Inspect Jira before continuing.';
const busy = 'Another deployment or recovery is pending on this source. Finish it first.';

// Called inside the same source lock as deployment. The last verified
// checkpoint stays visible until its replacement has been verified.
export function recovery({jira,store,now = Date.now}) {
  const payload = payloadStore(store);
  async function current(id) {
    const record = await store.get(index(id));
    if (record && (record.undo || record.expires > now())) return record;
  }
  async function reserve(s,r) {
    const active = await store.get(pending(s.source.id));
    check(!active || active === r.uid,busy);
    if (!active) await store.put(pending(s.source.id),r.uid);
  }
  async function stage(s,r) {
    const before = {};
    const groups = new Map();
    for (const c of r.preview.changes || []) if (c.sourceId && !c.keep) {
      if (!groups.has(c.kind)) groups.set(c.kind,await jira.resources.list(s.source,c.kind));
      const row = groups.get(c.kind).find(v => v.id === c.sourceId);
      check(row && row.hash === c.previous && !row.blocked && !row.published,conflict);
      before[c.key] = row;
    }
    const data = {before,sourceId:s.source.id,schemes:{}};
    for (const kind of kinds) if (r.parts.includes(kind)) data.schemes[kind] = scheme(r.expected,kind);
    await payload.put(body(r.uid),data);
    check(digest(await payload.get(body(r.uid))) === digest(data),'Could not verify the recovery point.');
    r.staged = true;
  }
  async function finish(s,r) {
    if (!r.uid) return;
    await reserve(s,r);
    const previous = await store.get(index(s.source.id));
    if (!r.applied.length && !r.done?.length) {
      await payload.delete(body(r.uid));
    } else if (previous?.id !== r.uid) {
      const data = await payload.get(body(r.uid));
      check(data?.sourceId === s.source.id,'Recovery data is unavailable.');
      const units = kinds.filter(k => r.applied.includes(k)).map(kind => ({
        key:kind,kind,before:data.schemes[kind],after:scheme(r.expected,kind),
      }));
      for (const c of r.preview.changes || []) if (r.done.includes(c.key)) {
        const target = s.links[c.kind].find(v => v.copyId === c.id);
        check(target?.hash === c.hash,'Missing verified resource receipt.');
        units.push({key:c.key,name:c.name,kind:c.kind,after:{id:target.sourceId,hash:target.hash},
          ...((!c.sourceId || c.keep) && {keep:c.keep || 'Create only'})});
      }
      units.sort((a,b) => Number(a.kind === 'permissions') - Number(b.kind === 'permissions'));
      const at = now();
      const record = {id:r.uid,source:s.source,actor:r.actorName,at,expires:at+duration('7d'),units,
        ...(r.applied.includes('workflows') && s.promotedReview && {restore:s.promotedReview})};
      await store.put(index(s.source.id),record);
      if (previous) await payload.delete(body(previous.id));
    }
    await store.delete(pending(s.source.id));
  }
  async function inspect(record) {
    const {source,units} = record;
    const data = await payload.get(body(record.id));
    check(data?.sourceId === source.id,'The saved recovery data is unavailable.');
    const priorIds = Object.fromEntries(units.filter(v => v.before).map(v => [schemeKey[v.kind],v.before.id]));
    const [live,prior] = await Promise.all([jira.settings.read(source),
      Object.keys(priorIds).length ? jira.settings.read(source,priorIds) : null]);
    const old = prior && {...snapshot(prior),schemes:prior.schemes};
    const actual = {...snapshot(live),schemes:live.schemes};
    const groups = new Map(), rows = [];
    for (const unit of units) {
      const {key,kind,name,before,after,keep} = unit;
      if (keep && kind === 'forms' && surveyMarker(name)) {
        rows.push({key,kind,name:'Survey placeholder',keep:'No Jira survey was created'});
        continue;
      }
      if (keep) { rows.push({key,kind,name,keep}); continue; }
      if (kind === 'features' && data.before[key]?.body.state === 'ENABLED' && manualFeature(after.id,'DISABLED')) {
        rows.push({key,kind,name,keep:'Jira may prevent re-enabling this feature'});
        continue;
      }
      let left,right;
      if (before) {
        check(matches(before,scheme(old,kind)), 'The previous ' + kind + ' scheme changed. Recovery stopped.');
        left = scheme(actual,kind);
        right = before;
      } else {
        if (!groups.has(kind)) groups.set(kind,await jira.resources.list(source,kind));
        left = groups.get(kind).find(v => v.id === after.id);
        right = data.before[key];
        check(left && right && !left.blocked && !left.published,conflict);
      }
      const done = record.undo?.done.includes(key);
      const applied = matches(left,right);
      check(done ? applied : matches(left,after) || (record.undo?.writing === key && applied),conflict);
      rows.push({key,kind,name,applied,previous:before ? before.id : readable(kind,right),
        current:before ? left.id : readable(kind,left),left,right});
    }
    return {live,prior,rows,actual};
  }
  async function run(user,op,input) {
    const id = input.sourceId;
    check(user.admin && typeof id === 'string' && id.length < 100,'Jira admin and source required.');
    return store.lock('deploy:' + id,async () => {
      const record = await current(id);
      check(record && record.id === input.id && record.source.id === id,'This recovery point expired or was replaced.');
      const active = await store.get(pending(id));
      check(!active || active === record.id,busy);
      const {source,restore,units} = record;
      if (jira.rights) {
        const rights = await jira.rights(source.key);
        check(rights.browse && rights.id === id && rights.key === source.key,'Current source access required.');
      }
      // Jira omits the workflow scheme while the asynchronous switch is
      // running. Poll its receipt before attempting either scheme read.
      if (record.undo?.taskId) {
        const task = await jira.workflows.task(record.undo.taskId);
        check(!['FAILED','CANCELLED'].includes(task.status),'Jira could not restore the previous workflow.');
        if (task.status !== 'COMPLETE') {
          check(op === 'undo','The workflow is still switching. Retry recovery shortly.');
          return {pending:true};
        }
        delete record.undo.taskId;
      }
      const {live,prior,rows,actual} = await inspect(record);
      const planId = digest([record.id,user.id,id,units,restore]);
      const permissions = units.some(v => v.kind === 'permissions');
      if (op === 'undoPlan') return {...summary(record),planId,permissions,review:!!restore,
        rows:rows.map(({left,right,...row}) => row)};
      check(input.confirm === true && input.sourceKey === source.key && input.planId === planId,
        'Preview and confirm the current recovery point.');
      check(!permissions || input.confirmPermissions === true,'Separate permission approval required.');
      check(!restore || input.confirmReview === true,'Confirm moving Code Review items to In Progress.');
      check(rows.some(v => !v.keep),'These changes require manual review in Jira. There is nothing to restore automatically.');
      const job = record.undo ||= {done:[]};
      const save = () => store.put(index(id),record);
      await save();
      await store.put(pending(id),record.id);
      for (const row of rows) {
        if (row.keep || job.done.includes(row.key)) continue;
        if (row.applied) {
          job.done.push(row.key);
          delete job.writing;
          await save();
          continue;
        }
        check(!job.writing,'Waiting for Jira to verify the previous change. Inspect the source before retrying.');
        job.writing = row.key;
        await save();
        try {
          if (kinds.includes(row.kind)) {
            const result = await jira.settings.attach({...source,schemes:actual.schemes},row.kind,
              {schemes:prior.schemes,workflows:prior.workflows,preview:{restore}},prior);
            job.taskId = result?.taskId || (row.kind === 'workflows' && result?.id) || null;
          } else {
            await jira.resources.write(source,row.kind,row.right,row.left);
          }
        } catch (error) {
          if (error.beforeSwitch || (error.status >= 400 && error.status < 500 && error.status !== 408)) {
            delete job.writing;
            if (!job.done.length) {
              delete record.undo;
              await store.delete(pending(id));
            }
            await save();
          }
          throw error;
        }
        await save();
        return {pending:true};
      }
      await store.delete(pending(id));
      await store.delete(index(id));
      await payload.delete(body(record.id));
      return {restored:job.done,retained:rows.filter(r => r.keep).map(r => r.name)};
    });
  }
  async function sweep() {
    for (const r of await store.list('undo:')) if (r.source?.id && !r.undo && r.expires <= now()) {
      await store.lock('deploy:' + r.source.id,async () => {
        const fresh = await store.get(index(r.source.id));
        if (fresh?.id !== r.id || fresh.undo) return;
        await payload.delete(body(r.id));
        await store.delete(index(r.source.id));
      }).catch(() => {}); // an active deployment owns the lock, retry next sweep
    }
  }
  return {reserve,stage,finish,run,sweep,current,
    list:async () => (await store.list('undo:')).filter(v => v.undo || v.expires > now()).map(summary)};
}
