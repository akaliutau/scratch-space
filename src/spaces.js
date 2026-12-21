import { recovery } from './recovery.js';
import { payloadStore } from './storage.js';
import { createHash, randomUUID } from 'node:crypto';
import { teamAccess, delegatedClient } from './access.js';
import { reviewService } from './review.js';
import { exportSettings } from './settings.js';
import { projectInventory } from './resources.js';
import { duration, parseDefinition, printDefinition, requireThat, validName, watching, resources } from './definition.js';
import { incidents, labelEdit, ruleDecision, score } from './demo.js';
import { providers } from './repository.js';

const hash = input => createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 24);
const scope = owner => hash(owner) + ':';
const spaceKey = (owner, name) => 'space:' + scope(owner) + validName(name);
const savedKey = (owner, name) => 'saved:' + scope(owner) + validName(name);
const snapshotKey = (owner,name) => 'snapshot:' + scope(owner) + validName(name);
const draftKey = (user, def) => 'branch:' + scope(user.id) + hash(def);
const latest = (a, b) => b.created - a.created;

function summary(s) {
  return {
    spaceId: s.id, name: s.def.name, key: s.key, source: s.source?.key || null, demo: !!s.def.seed?.scenario,
    count: s.ids.length, expected: s.expected, created: s.created, expires: s.expires,
    status: s.status, error: s.error || null, cleanupError: s.cleanupError || null,
    checks: s.def.checks?.length || 0,
  };
}

const view = s => ({ ...summary(s), definition: printDefinition(s.def) });

function admin(user) {
  requireThat(user.admin, 'You need the Administer Jira permission to manage scratch projects.');
}

function match(space, key) {
  requireThat(space && space.key === key, 'This space no longer matches the selected key. Refresh your spaces.');
}

async function remove(jira, store, storageKey, space) {
  await jira.verify(space);
  await jira.trash(space.id);
  await store.delete(storageKey);
  return { deleted: space.key };
}

// Keeping the clock injectable makes expiry and concurrent extension tests deterministic.
export function spaces({ jira, platform = jira, store, git, now = Date.now }) {
  const backups = recovery({jira,store,now});
  const payload = payloadStore(store);
  async function saveRecipe(user, def, data) {
    const name = def.name;
    const saved = { name, definition: printDefinition(def), created: now() };
    if (data) {
      const files = exportSettings(data);
      const settings = {};
      for (const k of watching(def, data.projectType)) if (k !== 'automation') {
        const file = (k === 'types' ? 'work-types' : k) + '.yml';
        if (files[file] !== undefined) settings[k] = files[file];
      }
      const value = printDefinition({source:def.mirror || data.projectKey, savedAt:new Date(saved.created).toISOString(), settings});
      await payload.put(snapshotKey(user.id,name),{value,created:saved.created,sourceId:data.sourceId});
      saved.snapshot = true;
    } else await payload.delete(snapshotKey(user.id,name));
    await store.put(savedKey(user.id, name), saved);
    return saved;
  }
  const review = reviewService({ jira, store, git, now, saveRecipe });
  const teams = teamAccess(jira,store,platform);
  const delegated = reviewService({ jira:delegatedClient(jira,platform), store, now, saveRecipe });
  async function prepare(user, def, current) {
    const warnings = ['Site-wide automation and notifications can run in this project.'];
    const steps = [];
    let source = current?.source || null;
    const role = await teams.role(user, def.mirror && {key:def.mirror});
    if (!user.admin && def.mirror) requireThat(role,'Ask a Jira admin to enable team access for this source.');
    const client = user.admin ? jira : platform;
    let items = [];
    let action = 'create';
    let expires = now() + duration(def.ttl);
    if (current) {
      await jira.verify(current);
      requireThat(current.def.mirror === def.mirror && hash(current.def.seed || {}) === hash(def.seed || {}),
        'This name is in use with a different source or seed. Choose another name or delete the old space first.');
      requireThat(current.status === 'ready' || current.status === 'pending',
        'This space needs attention. Open it to inspect the issue before creating another.');
      const changed = hash(current.def) !== hash(def);
      action = current.status === 'pending' ? 'resume' : changed ? 'update' : 'open';
      steps.push('Keep ' + current.key + ' and its work items');
      expires = current.expires;
      if (current.def.ttl !== def.ttl) {
        expires = current.created + duration(def.ttl);
        requireThat(expires > now(), 'The new lifetime would already have ended. Choose a longer duration.');
        steps.push('Set expiry to ' + new Date(expires).toISOString());
      }
      if (hash(current.def.checks || []) !== hash(def.checks || [])) steps.push('Update report checks');
    } else {
      source = def.mirror ? await client.source(def.mirror) : null;
      if (source) requireThat(source.key === def.mirror && (user.admin || role === await teams.role(user,source)),
        'Source project access changed. Preview again.');
      steps.push(source ? 'Create a project mirroring ' + source.key : 'Create a Kanban project');
      steps.push('Schedule cleanup after ' + def.ttl);
    }
    const link = user.admin && git && await git.lookup().catch(() => null);
    const linked = !!link;
    if (source && !current) {
      steps.push('Copy workflows, screens, work type schemes and permissions');
      requireThat(source.type === 'software' || !def.watch?.includes('features'), 'Feature switches require Jira Software.');
      const extra = resources.filter(k => watching(def, source.type).includes(k));
      if (extra.length) steps.push('Copy ' + extra.map(k => ({forms:'Advanced form templates',versions:'unreleased versions'}[k] || k)).join(', '));
      warnings.push('Statuses, field definitions and work type definitions remain site-wide.');
      if (source.type === 'service_desk') warnings.push('Jira may omit a legacy portal reporting grant.');
    } else if (source) {
      warnings.push('Legacy mirror with shared schemes. Recreate it under a new name to isolate its settings.');
    }
    if (linked && !(source && current)) steps.push('Save commits to a private ' + providers[link.provider] + ' branch');
    if (action === 'create' || action === 'resume') {
      items = await jira.pick(def.seed, source);
      if (def.seed) {
        requireThat(items.length, 'No eligible work items in the first 25 matches. Broaden the JQL or start empty.');
        steps.push((def.seed.jql ? 'Copy ' : 'Seed ') + items.length + ' work item' + (items.length === 1 ? '' : 's'));
        if (def.seed.jql) warnings.push('Copies include text and work type. Jira sets new dates and initial statuses.');
        if (items.some(item => item.approximate)) warnings.push('Some histories are incomplete. As-filed data is approximate.');
      }
      if (def.seed?.scenario) steps.push('Enable the incident triage demo');
      if (def.checks?.length) steps.push('Add ' + def.checks.length + ' JQL check' + (def.checks.length > 1 ? 's' : ''));
    }
    const planId = hash([user.id, role, def, source, items, current?.id, current?.expires, current?.def,
      linked && [link.provider,link.repoId]]);
    const plan = {
      planId, action, steps, warnings, admin: user.admin, role, canCreate:!!role, count: current?.expected ?? items.length,
      source: source?.name || 'Software · Kanban', definition: printDefinition(def), linked,
      ...(link && { provider:link.provider }),
    };
    return { plan, items, source, expires };
  }

  async function apply(user, { definition, planId }) {
    const started = now();
    const def = parseDefinition(definition);
    if (!def.mirror) admin(user);
    const storageKey = spaceKey(user.id, def.name);
    return store.lock(storageKey, async () => {
      let s = await store.get(storageKey);
      const { plan, items, source, expires } = await prepare(user, def, s);
      if (s) admin(user);
      if (plan.action === 'open') return view(s);
      const continuing = plan.action === 'resume' && s.planId === planId && hash(s.def) === hash(def);
      requireThat(plan.planId === planId || continuing, 'The plan changed. Review it again before applying.');
      if (source && !s) {
        const flows = await review.flows();
        const existing = flows.find(v => v.owner === user.id && v.def.name === def.name);
        if (existing) requireThat(hash(existing.def) === hash(def), 'Name in use by a different workflow copy.');
        const draft = draftKey(user, def);
        const reserved = await store.get(draft);
        if (!user.admin && !existing) requireThat(flows.filter(v => v.owner === user.id).length < 3,
          'You already have three mirrors. Delete one before creating another.');
        const result = await (user.admin ? review : delegated).start({...user,role:plan.role}, { requestId: existing?.uid || reserved?.uid || randomUUID() },
          { source, items, def, reserved });
        if (reserved) await store.delete(draft);
        return result;
      }
      if (plan.action === 'update') {
        s.def = def;
        s.expires = expires;
        await store.put(storageKey, s);
        return view(s);
      }
      if (!s) {
        const key = 'SX' + randomUUID().slice(0, 7).toUpperCase();
        const marker = '[scratchspace:' + randomUUID() + ']';
        const id = await jira.create({ name: def.name, owner: user.id, key, marker, source });
        s = {
          id, key, marker, uid:randomUUID(), owner: user.id, def, source, created: now(), expires: now() + duration(def.ttl),
          expected: items.length, ids: [], status: items.length ? 'pending' : 'ready', planId, seedHash: hash(items),
        };
        try { await store.put(storageKey, s); }
        catch {
          throw new Error('Jira created ' + key + ' but storage failed. Check your spaces and Jira before retrying.');
        }
        // A slow Jira template can use almost all of a Forge invocation. Resume with the same definition.
        if (!items.length || now() - started > 14000) return view(s);
      }
      requireThat(s.seedHash === hash(items) && hash(s.def) === hash(def),
        'Inputs changed while provisioning. Review this space and use a fresh name.');
      const project = await jira.verify(s);
      // Record an in-flight write before sending it. Never bulk-create twice after a timeout.
      s.status = 'seeding';
      await store.put(storageKey, s);
      try {
        const { ids, errors } = await jira.seed(project, items);
        s.ids = ids;
        requireThat(ids.length === items.length && !errors.length, errors.join(' ') || 'Some work items were skipped.');
        s.status = 'ready';
      } catch (e) {
        s.status = 'partial';
        s.error = 'Seeding incomplete. ' + e.message;
      }
      await store.put(storageKey, s);
      return view(s);
    });
  }

  function standaloneView(s, link) {
    return { ...view(s), linked:!!link, repository:link?.repo, provider:link?.provider, sync:link ? s.sync : undefined };
  }

  async function saveStandalone(user, s, storageKey) {
    requireThat(!s.source && !s.def.mirror, 'Create an isolated copy before saving a legacy mirror.');
    requireThat(s.status === 'ready', 'Finish setup before saving.');
    requireThat(s.expires > now(), 'This space expired. Extend it first.');
    const project = await jira.verify(s);
    const type = project.projectTypeKey || 'software';
    const [data, inventory] = await Promise.all([
      jira.settings.read(s), projectInventory(jira.resources, s, s.def, type),
    ]);
    Object.assign(data, {resources:inventory, projectType:type, projectKey:s.key, sourceId:s.id});
    await saveRecipe(user, s.def, data);
    const persist = () => store.put(storageKey, s);
    try {
      const link = git && await git.lookup();
      if (link) {
        s.uid ||= randomUUID();
        s.sync = await git.save(s, data, persist);
      } else delete s.sync;
      await persist();
      return standaloneView(s, link);
    } catch (error) {
      throw Error('Saved locally. Repository sync failed. ' + error.message);
    }
  }

  async function report(s, authorized = true) {
    await jira.verify(s);
    const [items, checks, link] = await Promise.all([
      jira.readItems(s),
      Promise.all((s.def.checks || []).map(async check => {
        try { return await jira.check(s, check); }
        catch (e) { return { ...check, pass: false, error: e.message }; }
      })),
      authorized && !s.source && git && git.lookup().catch(() => null),
    ]);
    const demo = s.def.seed?.scenario && s.status === 'ready' ? score(items) : null;
    return {
      space: { ...standaloneView(s, link), canManage:authorized }, at: now(), checks, items: demo?.rows || items,
      demo: demo && { correct: demo.correct, decided: demo.decided, total: demo.total, pass: demo.pass },
    };
  }

  async function triage(s, input) {
    requireThat(s.status === 'ready' && s.def.seed?.scenario && s.ids.length === incidents.length,
      'Only a complete incident-triage demo accepts label changes.');
    requireThat(s.expires > now(), 'This space expired. Extend it first.');
    await jira.verify(s);
    const items = await jira.readItems(s);
    let urgent;
    if (input.rule) {
      requireThat(['keyword', 'impact'].includes(input.rule), 'Choose a demo rule.');
      urgent = items.filter(item => ruleDecision(input.rule, item) === 'urgent').map(item => item.key);
    } else {
      requireThat(typeof input.urgentKeys === 'string' && input.urgentKeys.trim(), 'Supply urgent demo keys or none.');
      urgent = input.urgentKeys.trim().toLowerCase() === 'none' ? [] :
        input.urgentKeys.split(',').map(key => key.trim().toUpperCase());
      requireThat(urgent.every(key => items.some(item => item.key === key)), 'Use only issue keys in this demo.');
    }
    const writes = await Promise.allSettled(items.map(item => {
      const edits = labelEdit(item.labels, urgent.includes(item.key) ? 'urgent' : 'routine');
      return edits.length ? jira.setLabels(item.id, edits) : null;
    }));
    const failed = writes.find(result => result.status === 'rejected');
    if (failed) throw new Error('Some labels could not be updated. Refresh the report. ' + failed.reason.message);
    return report(s);
  }

  // User identity comes from Jira, never from a browser or agent argument.
  async function run(operation, input = {}) {
    const actor = await jira.actor();
    const user = {...actor,role:actor.admin ? 'admin' : null};
    const userScope = scope(user.id);
    if (['quickPlan','quickStart'].includes(operation) || /^[a-f0-9-]{36}$/.test(input.spaceId)) {
      if (!user.admin && input.spaceId) {
        const record = await store.get('review:' + input.spaceId);
        if (record?.mode === 'mirror') {
          user.role = await teams.role(user,record.source);
          if (user.role) return delegated.run(user,operation,input);
        }
      }
      return review.run(user, operation, input);
    }
    const list = async () => {
      const access = user.admin ? null : await jira.accessible();
      const rows = (await store.list('space:')).filter(s => !access || access.has(s.id)).map(s => ({
        ...summary(s), canManage: user.admin && user.id === s.owner, canExtend: user.admin,
        source: !access || access.has(s.source?.id) ? s.source?.key || null : null,
        error: s.owner === user.id ? s.error || null : null,
      }));
      return [...rows, ...await review.visible(user,access,teams.role)].sort(latest);
    };
    const library = async () => (await store.list('saved:' + userScope)).sort(latest);
    switch (operation) {
      case 'home': {
        const [spaces, definitions] = await Promise.all([list(), library()]);
        return { user, spaces, definitions, repositories:!!git, recoveries:user.admin ? await backups.list() : [] };
      }
      // Read-only orientation for a terminal or an agent. No account ID or repository name leaves Forge.
      case 'status': {
        const rows = (await list()).filter(s => !s.sourceRow);
        const sources = !user.admin && input.sources === true && await Promise.all((await teams.list()).slice(0,20)
          .map(async s => ({ key:s.key, role:await teams.role(user,s).catch(() => null) })));
        return {
          user:{ name:user.name, admin:user.admin }, site:await jira.site?.().catch(() => undefined),
          spaces:{ visible:rows.length, own:rows.filter(s => s.canManage).length, mirrorLimit:user.admin ? null : 3 },
          ...(sources && { sources:sources.filter(s => s.role) }),
          ...(user.admin && git && { repositories:(await git.links()).length }),
        };
      }
      case 'list': {
        const filter = String(input.filter || '').toLowerCase();
        return (await list()).filter(s => (s.name + ' ' + s.key).toLowerCase().includes(filter));
      }
      case 'undoPlan':
      case 'undo': return backups.run(user,operation,input);
      case 'access': return teams.configure(user,input);
      case 'projects': {
        const projects = await jira.projects();
        if (user.admin) return projects;
        const allowed = await teams.list();
        return projects.filter(p => allowed.some(a => a.key === p.key));
      }
      case 'connections':
        admin(user);
        return git ? git.connections() : {links:[]};
      case 'connect': {
        admin(user);
        requireThat(git, 'Repository connections are unavailable.');
        const { repo, provider, token } = input;
        await store.lock('repository', () => git.connect(repo === null ? null : {repo,provider,token}));
        return git.connections();
      }
      case 'save': {
        if (input.spaceId !== undefined) break;
        const def = parseDefinition(input.definition);
        const saved = await saveRecipe(user, def);
        if (git && input.linked && def.mirror) {
          await store.lock(spaceKey(user.id, def.name), async () => {
            admin(user);
            const {plan,source} = await prepare(user,def,await store.get(spaceKey(user.id,def.name)));
            requireThat(plan.linked && plan.planId === input.planId, 'The repository connection changed. Refresh and retry.');
            const active = (await review.flows()).find(v => v.owner === user.id && v.def.name === def.name);
            if (active) {
              requireThat(hash(active.def) === hash(def), 'Open the existing mirror to save its current settings.');
              const row = await review.run(user,'save',{spaceId:active.uid,key:active.copy.key});
              if (row.waitingForAutomation) saved.waitingForAutomation = true;
              else saved.sync = row.sync;
            } else {
              const key = draftKey(user,def);
              const draft = await store.get(key) || { uid:randomUUID(), def, source };
              saved.sync = await git.save(draft,null,() => store.put(key,draft));
            }
          }).catch(e => { throw Error(e.message.startsWith('Saved locally') ? e.message : 'Saved locally. Repository sync failed. ' + e.message); });
        }
        return saved;
      }
      case 'snapshot': {
        const snapshot = await payload.get(snapshotKey(user.id,input.name));
        const saved = await store.get(savedKey(user.id,input.name));
        requireThat(saved?.snapshot && saved.created === snapshot?.created, 'Save this space again to refresh its configuration.');
        if (!user.admin) {
          const source = parseDefinition(saved.definition).mirror;
          requireThat(source && await teams.role(user,{key:source,id:snapshot.sourceId}), 'Source access required.');
        }
        return {yaml:snapshot.value};
      }
      case 'unsave':
        await payload.delete(snapshotKey(user.id,input.name));
        await store.delete(savedKey(user.id, input.name));
        return { removed: input.name };
      case 'plan': {
        const def = parseDefinition(input.definition);
        const current = await store.get(spaceKey(user.id, def.name));
        return (await prepare(user, def, current)).plan;
      }
      case 'apply': return user.admin ? apply(user,input) : store.lock('create:' + scope(user.id),() => apply(user,input));
    }

    const own = input.name && await store.get(spaceKey(user.id, input.name));
    const target = input.spaceId && (own?.id === input.spaceId ? own :
      (await store.list('space:')).find(v => v.id === input.spaceId));
    if (input.spaceId) requireThat(target, 'This space no longer exists.');
    const storageKey = target ? spaceKey(target.owner, target.def.name) : spaceKey(user.id, input.name);
    if (operation === 'report' || operation === 'get') {
      const s = await store.get(storageKey);
      requireThat(s && (!input.spaceId || input.spaceId === s.id), 'Space not found. Refresh your spaces.');
      if (s.owner !== user.id) {
        requireThat(user.admin || (await jira.accessible()).has(s.id), 'Project access required.');
        const safe = { ...summary(s), source: null, canManage: false, canExtend: user.admin, error: null };
        if (operation === 'get') return safe;
        await jira.verify(s);
        return { space: safe, items: await jira.readItems(s), checks: [], at: now() };
      }
      return operation === 'get' ? view(s) : report(s, user.admin);
    }
    admin(user);
    return store.lock(storageKey, async () => {
      const s = await store.get(storageKey);
      match(s, input.key);
      requireThat((s.owner === user.id || operation === 'extend') && (!input.spaceId || input.spaceId === s.id),
        'Only the creator can change this space.');
      switch (operation) {
        case 'save':
          requireThat(input.spaceId === s.id, 'Space ID changed. Refresh your spaces.');
          return saveStandalone(user, s, storageKey);
        case 'triage': return triage(s, input);
        case 'extend': {
          await jira.verify(s);
          const expiry = Math.max(now(), s.expires) + duration(input.ttl);
          requireThat(expiry <= now() + duration('30d'), 'The new expiry must be within 30 days.');
          s.expires = expiry;
          delete s.cleanupError;
          await store.put(storageKey, s);
          return user.id === s.owner ? view(s) : { ...summary(s), source:null, canManage:false, canExtend:true, error:null };
        }
        case 'destroy': return remove(jira, store, storageKey, s);
        default: throw new Error('Unknown ScratchSpace operation.');
      }
    });
  }

  async function sweep() {
    const results = { deleted: 0, failed: 0 };
    await review.sweep(results);
    await backups.sweep();
    for (const candidate of await store.list('space:')) {
      if (candidate.expires > now()) continue;
      const key = spaceKey(candidate.owner, candidate.def.name);
      try {
        await store.lock(key, async () => {
          const s = await store.get(key);
          if (!s || s.id !== candidate.id || s.expires > now()) return;
          try {
            await remove(jira, store, key, s);
            results.deleted++;
          } catch (e) {
            s.cleanupError = 'Automatic cleanup failed. Check access and delete manually. ' + e.message;
            await store.put(key, s);
            results.failed++;
          }
        });
      } catch { results.failed++; } // Busy or unavailable. A later sweep retries.
    }
    return results;
  }

  return { run, sweep };
}
