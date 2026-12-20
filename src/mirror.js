import { comparison } from './compare.js';
import { recovery } from './recovery.js';
import { payloadStore } from './storage.js';
import { catalog, surveyMarker, surveyLimit } from './resources.js';
import { randomUUID } from 'node:crypto';
import { requireThat as check, watching, resources } from './definition.js';
import { digest, describe } from './workflow.js';
import { snapshot, kinds, schemeKey, copyableGrant } from './settings.js';

const jobKey = s => 'settings:' + s.uid;
const match = (a,b) => String(a) === String(b);
const wait = 'The source changed since this mirror was created. Create a new mirror to reconcile it.';
const own = (data, job) => kinds.every(k => match(data.schemes[schemeKey[k]], job.schemes[schemeKey[k]]));
const ref = data => ({ ...snapshot(data), schemes:data.schemes });

const surveyChange = c => c.kind === 'forms' && surveyMarker(c.name);

// A previous build may have lost the response to creating a placeholder.
// Stopping that operation never retries it or deletes anything from Jira.
export function canStopRelease(r) {
  return !r.sent && (!r.writing || r.preview.changes?.some(c =>
    c.key === r.writing.key && !c.sourceId && surveyChange(c)));
}

export function mirrors({ jira, store, persist, now = Date.now }) {
  const backup = recovery({jira,store,now});
  const payload = payloadStore(store);
  const config = jira.settings;
  const items = catalog(jira.resources,persist);

  async function resume(s) {
    const p = s.copy;
    const job = s.clone;
    switch (s.step) {
      case 'snapshot': {
        const data = await config.read(s.source);
        s.origin = ref(data);
        await payload.put(jobKey(s), data);
        s.step = 'configure';
        break;
      }
      case 'configure': {
        const data = await payload.get(jobKey(s));
        if (await config.build(data,job)) s.step = 'project';
        break;
      }
      case 'project': {
        const source = await jira.source(s.source.key);
        check(source.id === s.source.id && kinds.every(k =>
          job.schemes[schemeKey[k]] != null && !match(job.schemes[schemeKey[k]], source.schemes[schemeKey[k]])),
        'Configuration isolation failed. No project was created.');
        if (!p.id && p.creating) {
          p.id = await jira.findCreated(p,s.owner);
          check(p.id,'Jira has not confirmed creation of ' + p.key + '. Check the project before resuming.');
        }
        if (!p.id) {
          p.creating = true;
          await persist(s);
          try { p.id = await jira.create({ ...p, name:s.def.name, owner:s.owner, source:{ ...source, schemes:job.schemes } }); }
          catch (error) {
            if (error.status >= 400 && error.status < 500 && error.status !== 408) delete p.creating;
            throw error;
          }
        }
        delete p.creating;
        p.schemeId = String(job.schemes.workflowScheme);
        s.step = 'verify';
        break;
      }
      case 'verify': {
        await jira.verify(p);
        const data = await config.read(p);
        const baseline = await payload.get(jobKey(s));
        const actual = ref(data);
        const expected = snapshot({ ...baseline, permissions:baseline.permissions.filter(copyableGrant) });
        check(own(data,job), 'Jira attached an unexpected scheme. The copy has not been seeded.');
        for (const part of kinds) check(actual.hashes[part] === expected.hashes[part],
          'Jira changed the copied ' + part + '. Setup stopped before seeding.');
        s.lastCopy = actual;
        s.owned = Object.values(job.workflows || {});
        s.clone.progress = 'Copying project resources';
        s.step = 'resources';
        break;
      }
      case 'resources': {
        await jira.verify(p);
        if (await items.prepare(s)) s.step = 'seed';
        break;
      }
      case 'seed': {
        const project = await jira.verify(p);
        const source = await jira.source(s.source.key);
        check(source.id === s.source.id, 'Source project changed.');
        const items = await jira.pick(s.def.seed, source);
        check(digest(items) === s.seedHash, 'The selected items changed. Recreate the mirror with a fresh plan.');
        if (!p.ids) {
          check(!p.seeding, 'Check the seed outcome in Jira before creating another space.');
          p.seeding = true;
          await persist(s);
          const result = items.length ? await jira.seed(project, items) : { ids:[], errors:[] };
          check(!result.errors.length && result.ids.length === items.length, result.errors.join(' ') || 'Jira skipped a seed item.');
          p.ids = result.ids;
          await persist(s);
        }
        // Offer the one-click exercise when the first item has a compatible workflow.
        const type = project.issueTypes.find(t => t.id === items[0]?.type);
        if (type) {
          const original = await payload.get(jobKey(s));
          const id = original.workflowMap[type.id] || original.workflowMap.default;
          let graph;
          try { graph = describe({ workflows:[original.workflows[id]], statuses:original.statuses }); }
          catch { /* Complex Jira workflows remain editable in Jira. */ }
          if (graph && !graph.review && graph.model.transitions.finish.from === 'any') {
            const g = await jira.workflows.read(s.source.id, type.id);
            s.story = { id:type.id,name:type.name };
            s.baseline = { id:g.workflow.id,name:g.workflow.name,fingerprint:g.fingerprint,hash:g.hash };
            p.initial = job.workflows[id];
          }
        }
        s.step = null;
        break;
      }
      default: throw Error('Unknown setup stage.');
    }
    await persist(s);
    if (!s.step) await payload.delete(jobKey(s));
  }

  async function copy(s) {
    check(!s.step && s.clone, 'Only completed isolated mirrors can be deployed.');
    await jira.verify(s.copy);
    const data = await config.read(s.copy);
    check(own(data, s.clone), 'This project no longer uses its isolated schemes. Recreate the mirror.');
    return data;
  }

  async function compare(s,changeKey,user) {
    let groups;
    const [a,b] = await Promise.all([config.read(s.source),copy(s),items.plan(s,g => {groups = g;})]);
    if (s.story) {
      const selected = b.workflowMap[s.story.id] || b.workflowMap.default;
      s.changed = s.owned.some(w => w.id === selected && w.name === 'ScratchSpace ' + s.copy.key + ' review');
      if (s.test && (await jira.workflows.read(s.copy.id,s.story.id)).fingerprint !== s.test.fingerprint) s.test = null;
    }
    return comparison(s,a,b,groups,changeKey,user);
  }
  async function plan(s,user) {
    if (s.release) {
      // Older pending plans may include rule writes or survey placeholders.
      const preview = s.release.preview;
      const hasSurvey = preview.changes?.some(surveyChange);
      const retired = preview.parts.includes('automation') || !!hasSurvey;
      return { ...preview, parts:s.release.parts, continuing:true, retired,
        ...(hasSurvey && {surveyWarning:surveyLimit + ' Any existing placeholder stays in Jira.',
          changes:preview.changes.filter(c => !surveyChange(c))}),
        canDiscard:canStopRelease(s.release), applied:s.release.applied, done:s.release.done || [],rejected:s.release.rejected };
    }
    const [a,b,project] = await Promise.all([config.read(s.source),copy(s),items.plan(s)]);
    const source = ref(a), scratch = ref(b);
    check(source.fingerprint === s.origin.fingerprint, wait);
    const watch = watching(s.def,s.source.type);
    const parts = kinds.filter(k => watch.includes(k) && scratch.hashes[k] !== s.lastCopy.hashes[k]);
    const selected = s.story && (b.workflowMap[s.story.id] || b.workflowMap.default);
    const active = selected && s.owned.some(w => w.id === selected && w.name === 'ScratchSpace ' + s.copy.key + ' review');
    if (active && parts.includes('workflows')) {
      const g = await jira.workflows.read(s.copy.id, s.story.id);
      if (s.test?.fingerprint !== g.fingerprint) {
        const reason = 'Run the workflow checks on this version before deploying.';
        check(parts.length > 1 || project.changes.length,reason);
        parts.splice(parts.indexOf('workflows'),1);
        project.skipped.push({kind:'workflows',reason});
      }
    }
    if (!user.admin && parts.includes('permissions')) {
      parts.splice(parts.indexOf('permissions'),1);
      project.skipped.push({kind:'permissions',reason:'A Jira admin must deploy permissions.'});
    }
    const recovery = await backup.current(s.source.id);
    const permissions = parts.includes('permissions');
    const restore = s.promotedReview && parts.includes('workflows') && selected === s.copy.initial?.id
      ? s.promotedReview : null;
    parts.push(...resources.filter(k => project.changes.some(v => v.kind === k)));
    return { parts, source:s.source.key, key:s.copy.key, ...project, replaces:recovery?.at,
      ...(restore && {restore,reviewWarning:'Move ' + s.story.name + ' items in Code Review on ' + s.source.key +
        ' back to In Progress. Completed items stay Done.'}),
      ...(permissions && { permissionWarning:'Replace the permission scheme on ' + s.source.key +
        '. People may gain or lose access.' + (s.clone.warning ? ' ' + s.clone.warning : '') }),
      planId:digest([s.uid,user.id,s.test?.id,recovery?.id,s.source.id,source.fingerprint,scratch.fingerprint,parts,watch,project.changes,restore]),
      fingerprint:scratch.fingerprint };
  }

  function select(preview, keys) {
    if (keys === undefined) return;
    if (typeof keys === 'string') keys = keys.split(',').map(k => k.trim());
    const valid = [...preview.parts.filter(k => kinds.includes(k)), ...preview.changes.map(c => c.key)];
    check(Array.isArray(keys) && keys.length && keys.every(k => valid.includes(k)), 'Choose changes from the current preview.');
    if (preview.continuing) {
      check(valid.every(k => keys.includes(k)), 'Resume the already approved selection.');
      return;
    }
    preview.changes = preview.changes.filter(c => keys.includes(c.key));
    preview.parts = preview.parts.filter(k => keys.includes(k) || preview.changes.some(c => c.kind === k));
    if (!preview.parts.includes('permissions')) delete preview.permissionWarning;
    if (!preview.parts.includes('workflows')) { delete preview.reviewWarning; delete preview.restore; }
  }

  // Each call operates inside the space lock and a lock on the original
  // project. A release has its own resources, separate from scratch cleanup.
  async function deploy(s, input, user) {
    check(!input.target && !input.projectId && !input.sourceId && (!input.sourceKey || input.sourceKey === s.source.key),
      'The deployment destination is fixed.');
    check(input.planId && input.confirm === true, 'Preview and confirm the deployment.');
    return store.lock('deploy:' + s.source.id, async () => {
      const preview = await plan(s,user);
      check(!preview.retired || !preview.canDiscard, 'Discard the outdated plan and preview the supported changes again.');
      select(preview,input.selected);
      if (preview.restore)
        check(input.confirmReview === true && input.sourceKey === s.source.key, 'Confirm the Code Review migration on ' + s.source.key + '.');
      if (preview.parts.includes('permissions'))
        check(user.admin && input.confirmPermissions === true && input.sourceKey === s.source.key,
          'Separate permission approval is required for ' + s.source.key + '.');
      if (!s.release) {
        check(preview.planId === input.planId && preview.parts.length, 'Settings changed or nothing to deploy. Preview again.');
        const uid = randomUUID();
        s.release = { uid,actor:user.id,actorName:user.name || user.id,preview, parts:preview.parts, applied:[], done:[], marker:'[scratchspace-release:' + uid + ']',
          label:s.source.key + ' ' + uid.slice(0,8), progress:'Preparing configuration', expected:s.origin };
        await persist(s);
        try { await backup.reserve(s,s.release); }
        catch (error) { delete s.release; throw error; }
        return;
      }
      const r = s.release;
      check(input.planId === r.preview.planId, 'Confirm the active deployment again.');
      if (!r.uid) {
        check(!r.sent && !r.writing && !r.applied.length && !r.done?.length,
          'This earlier deployment has no recovery data. Verify it in Jira before stopping remaining changes.');
        r.uid = randomUUID();
        r.actor = user.id;
        r.actorName = user.name || user.id;
        await persist(s);
      }
      await backup.reserve(s,r);
      if (!r.staged) {
        await backup.stage(s,r);
        await persist(s);
      }
      const hasSchemes = r.parts.some(k => kinds.includes(k));
      if (hasSchemes && !r.captured) {
        const data = await copy(s);
        check(ref(data).fingerprint === r.preview.fingerprint, 'The copy changed. Cancel and preview again.');
        await payload.put(jobKey(s),data);
        r.captured = true;
      }
      const data = hasSchemes && await payload.get(jobKey(s));
      check(!hasSchemes || data, 'Deployment snapshot is missing. Stop the deployment and preview again.');
      if (hasSchemes && !r.built) {
        r.built = await config.build(data,r);
        if (r.built) r.progress = 'Verifying source';
        return;
      }
      if (r.taskId) {
        const task = await jira.workflows.task(r.taskId);
        check(!['FAILED','CANCELLED'].includes(task.status), 'Jira could not switch the workflow scheme. Inspect the source.');
        if (task.status !== 'COMPLETE') return;
        delete r.taskId;
      }
      const [live, scratch] = await Promise.all([config.read(s.source), copy(s)]);
      check(ref(scratch).fingerprint === r.preview.fingerprint, 'The tested settings changed. Deployment paused.');
      const current = ref(live);
      const pending = c => !r.done.includes(c.key) && !r.rejected?.some(v => v.key === c.key);
      const change = r.preview.changes?.find(pending);
      const part = r.parts.find(k => kinds.includes(k) && !r.applied.includes(k));
      if (change && (!part || part === 'permissions')) {
        check(current.fingerprint === r.expected.fingerprint,wait);
        r.progress = 'Applying ' + change.name;
        await items.apply(s,change);
        if (pending(change)) r.done.push(change.key);
        const remaining = r.preview.changes.filter(pending);
        if (!remaining.some(c => c.kind === change.kind) &&
            r.preview.changes.some(c => c.kind === change.kind && r.done.includes(c.key))) r.applied.push(change.kind);
        if (part || remaining.length) return;
      } else if (part && match(current.schemes[schemeKey[part]],r.schemes[schemeKey[part]])) {
        const expected = { ...r.expected.hashes, [part]:snapshot(data).hashes[part] };
        check(kinds.every(k => current.hashes[k] === expected[k] &&
          (k === part || match(current.schemes[schemeKey[k]],r.expected.schemes[schemeKey[k]]))),
        'The source did not match the tested settings. Inspect the Jira project before continuing.');
        r.applied.push(part);
        r.expected = current;
        s.origin = current;
        s.lastCopy.hashes[part] = expected[part];
        if (part === 'workflows' && s.story) {
          delete s.promotedReview;
          const typeId = s.story.id;
          const id = data.workflowMap[typeId] || data.workflowMap.default;
          if (s.owned.some(w => w.id === id && w.name === 'ScratchSpace ' + s.copy.key + ' review')) {
            const g = describe({workflows:[data.workflows[id]],statuses:data.statuses});
            if (g.review) s.promotedReview = {typeId,from:live.workflowMap[typeId] || live.workflowMap.default,
              oldStatusId:g.review.id,newStatusId:g.progress.id};
          }
        }
        delete r.sent;
        if (change || r.parts.some(k => kinds.includes(k) && !r.applied.includes(k))) return;
      } else {
        check(current.fingerprint === r.expected.fingerprint, wait);
        check(!r.sent, 'Waiting for Jira to confirm the association. Retry verification shortly.');
        const project = { ...s.source, schemes:current.schemes };
        r.progress = 'Applying ' + part + ' to ' + s.source.key;
        r.sent = true;
        await persist(s);
        let result;
        try { result = await config.attach(project,part,r,data); }
        catch (error) {
          if (error.beforeSwitch || (error.status >= 400 && error.status < 500 && error.status !== 408)) delete r.sent;
          throw error;
        }
        r.taskId = result?.taskId || (part === 'workflows' && result?.id) || null;
        return;
      }
      s.origin = current;
      const last = ref(scratch);
      for (const k of kinds) if (!r.parts.includes(k)) last.hashes[k] = s.lastCopy.hashes[k];
      s.lastCopy = last;
      await finish(s,r);
    });
  }
  async function finish(s,r) {
    await backup.finish(s,r);
    s.deployed = { source:s.source.key, parts:r.parts.filter(k => r.applied.includes(k)), at:now(),
      changes:r.preview.changes?.filter(v => r.done.includes(v.key)).map(v => v.name) || [],
      ...(r.rejected?.length && {rejected:r.rejected}) };
    delete s.release;
    await persist(s);
    await payload.delete(jobKey(s));
  }
  return { resume, copy, deploy, plan, compare,
    async cancel(s) {
      await store.lock('deploy:' + s.source.id,async () => {
        const r = s.release;
        if (!r.applied.length && !r.done?.length) await config.cleanup(r);
        await backup.finish(s,r);
        delete s.release;
        await persist(s);
        await payload.delete(jobKey(s));
      });
    },
    inventory:items.inventory,
    async startFeatures(s) {
      const [project,source] = await Promise.all([jira.verify(s.copy),jira.source(s.source.key)]);
      check(source.id === s.source.id && project.projectTypeKey === 'software', 'Feature switches require Jira Software.');
      await items.startFeatures(s);
      s.source.type = 'software';
    },
  };
}
