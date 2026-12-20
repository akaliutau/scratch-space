import { payloadStore } from './storage.js';
import { randomUUID } from 'node:crypto';
import { automation, jobKey, watchesRules } from './automation.js';
import { mirrors, canStopRelease } from './mirror.js';
import { nextResource, surveyMarker, surveyLimit } from './resources.js';
import { kinds } from './settings.js';
import YAML from 'yaml';
import { requireThat as ensure, printDefinition, duration, sourceItem, watchList, watching } from './definition.js';
import { digest, sampleTypes, requireReview, createPayload, describe, otherMappings } from './workflow.js';

const marker = () => '[scratchspace:' + randomUUID() + ']';
const key = prefix => prefix + randomUUID().slice(0, 7).toUpperCase();
const ref = workflow => ({ id: workflow.id, name: workflow.name });
const next = (state, id) => state.transitions.some(t => t.to.id === id);
const stamp = graph => ({ fingerprint: graph.fingerprint, hash: graph.hash, ...ref(graph.workflow) });
const STATUS = 'Your Jira site needs a global Code Review status. Confirm creation first.';
export const workflowKey = id => 'review:' + id;

// Correct receipts written by older releases without modifying the Jira
// record. Preserve the verified settings from a mixed deployment.
function deploymentSummary(s) {
  const deployed = s.deployed;
  if (!deployed?.parts.includes('forms') || !deployed.changes?.some(surveyMarker)) return {deployed};
  const changes = deployed.changes.filter(name => !surveyMarker(name));
  const hasForms = s.links?.forms?.some(link => changes.includes(link.name));
  const parts = deployed.parts.filter(kind => kind !== 'forms' || hasForms);
  return {
    deployed:parts.length ? {...deployed,parts,changes} : null,
    surveyWarning:'The earlier deployment copied a placeholder to ' + deployed.source +
      '. No Jira survey was created. Recreate it in ' + deployed.source + ' → Surveys before deleting the mirror.',
  };
}

export function workflowSummary(s, user, sourceVisible = true) {
  const own = user.id === s.owner;
  const canManage = own && (user.admin || !!user.role);
  const canInspect = s.mode === 'mirror' && (canManage || (s.shared && !!user.role));
  const canDeploy = !!canInspect && (user.admin || user.role === 'maintainer');
  const resource = s.step === 'resources' && nextResource(s);
  return {
    spaceId: s.uid, name: s.def.name, key: s.copy.key, source: sourceVisible ? s.source.key : null,
    created: s.created, expires: s.expires, count: s.copy.ids?.length || 0, expected: s.expected ?? 1,
    status: s.step ? 'pending' : 'ready', cleanupError: s.cleanupError || null,
    managed: true, mirror:s.mode === 'mirror', warning:s.clone?.warning, omitted:s.omitted, ...deploymentSummary(s),
    progress:s.release?.progress || (resource && 'Copying ' + resource) || (s.step === 'configure' && s.clone?.progress),
    canManage, canExtend: user.admin || canManage,
    canInspect:!!canInspect, canDeploy, role:user.role, shared:!!s.shared, pair: s.mode === 'quick',
    workType: s.story?.name, verified: s.verified || false, tested: !!s.test, changed: !!s.changed,
    ...(canInspect ? { watch:watching(s.def,s.source.type),
      copyWarnings:s.copyWarnings?.map(({kind,name,reason}) => ({kind,name,reason})) } : {}),
    ...(own ? { definition: printDefinition(s.def), sync: s.sync, step: s.step } : {}),
    ...((own || canDeploy) ? { error: s.error, releasing:!!s.release } : {}),
  };
}

export function reviewService({ jira, store, git, now = Date.now, saveRecipe }) {
  const wf = jira.workflows;
  const persist = s => store.put(workflowKey(s.uid), s);
  const rules = automation(store, now);
  const mirror = mirrors({ jira, store, persist, now });
  const flows = async () => store.list('review:');
  async function visible(user, access, roleFor) {
    const result = [];
    const roles = new Map();
    for (const s of await flows()) {
      const isDemo = s.mode === 'quick';
      const canSeeSource = user.admin || access.has(s.source.id);
      if (!user.admin) {
        const own = s.owner === user.id;
        if (!canSeeSource || !(own || isDemo || s.shared)) continue;
        if (!access.has(s.copy.id) && !(own && !s.copy.id)) continue;
        if (!isDemo && !roles.has(s.source.id)) {
          roles.set(s.source.id,await roleFor(user,s.source).catch(() => null));
        }
      }
      const viewer = user.admin || isDemo ? user : {...user,role:roles.get(s.source.id)};
      const row = workflowSummary(s,viewer,canSeeSource);
      result.push(row);
      if (isDemo && canSeeSource && (user.admin || access.has(s.copy.id)))
        result.push({ ...row, sourceRow: true, name: row.name + ' · source', key: s.source.key,
          source: null, count: s.source.ids?.length || 0, expected: 2 });
    }
    return result;
  }
  async function preflight() {
    const status = await wf.reviewStatus();
    return { needsStatus: !status, requestId: randomUUID() };
  }
  async function start(user, input, linked) {
    ensure(user.admin || (linked && user.role), 'Administer Jira is required.');
    const { requestId } = input;
    ensure(/^[a-f0-9-]{36}$/.test(requestId), 'Missing creation request ID.');
    return store.lock(workflowKey(requestId), async () => {
      const existing = await store.get(workflowKey(requestId));
      if (existing) {
        ensure(existing.owner === user.id, 'Invalid request ID.');
        return workflowSummary(existing, user);
      }
      if (!linked) ensure(input.consent === true || await wf.reviewStatus(), STATUS);
      const source = linked ? { id:linked.source.id, key:linked.source.key, type:linked.source.type } : { key: key('DM'), marker: marker() };
      const def = linked?.def || { version: 1, name: 'client-export-' + source.key.slice(-4).toLowerCase(), ttl: '2h' };
      const s = {
        uid: requestId, mode: linked ? 'mirror' : 'quick', def, owner: user.id, created: now(),
        expires: now() + duration(def.ttl), source, copy: { key: key('SX'), marker: marker() },
        owned: [], step: linked ? 'snapshot' : 'source', consent: input.consent === true,
      };
      if (linked) {
        s.expected = linked.items.length;
        s.seedHash = digest(linked.items);
        s.clone = { parts:kinds, label:s.copy.key, marker:s.copy.marker };
        if (linked.reserved) s.git = linked.reserved.git;
      }
      await persist(s);
      return workflowSummary(s, user);
    });
  }
  async function ownedWorkflow(s, graph, tag, add = false) {
    const name = 'ScratchSpace ' + s.copy.key + ' ' + tag;
    const found = s.owned.find(w => w.name === name);
    if (found) return found;
    const created = await wf.create(graph, name, s.copy.marker, add, s.consent);
    ensure(created.id !== graph.workflow.id, 'Workflow isolation failed.');
    s.owned.push(created);
    await persist(s);
    return created;
  }
  async function seed(s, project, items, progress) {
    const p = await jira.verify(project);
    if (!project.ids) {
      ensure(!project.seeding, 'Uncertain seed outcome. Inspect the project before cleanup.');
      project.seeding = true;
      await persist(s);
      const result = await jira.seed(p, items);
      ensure(!result.errors.length && result.ids.length === items.length, result.errors.join(' ') || 'Seed incomplete.');
      project.ids = result.ids;
      await persist(s);
    }
    await Promise.all(project.ids.map(id => wf.move(project, id, progress)));
  }
  // Split provisioning at durable boundaries so UI and MCP invocations stay short.
  async function resume(s) {
    if (s.mode === 'mirror') return mirror.resume(s);
    if (!s.step) return;
    const a = s.source, b = s.copy;
    const title = 'Export invoices as CSV';
    switch (s.step) {
      case 'source': {
        if (!a.id) {
          a.id = await jira.create({ ...a, name: s.def.name + ' source', owner: s.owner });
          await persist(s);
        }
        Object.assign(s, sampleTypes(await jira.verify(a)));
        const standard = await wf.scheme(a.id);
        if (!a.schemeId) {
          a.schemeId = await wf.cloneScheme(standard, null, null, 'ScratchSpace ' + a.key, a.marker);
          await persist(s);
        }
        if (standard.id !== a.schemeId) await wf.attach(a.id, a.schemeId);
        s.step = 'samples';
        break;
      }
      case 'samples': {
        const original = await wf.read(a.id, s.story.id);
        ensure(original.scheme.id === a.schemeId && original.model.transitions.finish.from === 'any',
          'This template needs a simplified workflow with a global Done transition.');
        await seed(s, a, [{ type: s.story.id, summary: title }, { type: s.bug.id, summary: 'Fix invoice date format' }], original.progress.id);
        s.baseline = stamp(original);
        s.step = 'isolate';
        break;
      }
      case 'isolate': {
        const original = await originalGraph(s);
        const clone = await ownedWorkflow(s, original, 'baseline');
        const isolated = await wf.graph(clone);
        ensure(isolated.hash === original.hash, 'Jira returned a different workflow after copying.');
        b.initial = clone;
        if (!b.schemeId) b.schemeId = await wf.cloneScheme(original.scheme, s.story.id, clone, 'ScratchSpace ' + b.key, b.marker);
        s.step = 'copy';
        break;
      }
      case 'copy': {
        const source = await jira.source(a.key);
        ensure(source.id === a.id, 'Source identity changed.');
        source.schemes.workflowScheme = Number(b.schemeId);
        if (!b.id) b.id = await jira.create({ ...b, name: s.def.name, owner: s.owner, source });
        s.step = 'populate';
        break;
      }
      case 'populate': {
        const copy = await copyGraph(s);
        ensure(copy.workflow.id === b.initial.id && copy.hash === s.baseline.hash, 'Could not verify the private Story workflow.');
        const items = [{ summary:title, type:s.story.id }];
        ensure(items.length === 1 && items[0].type === s.story.id, 'Expected one Story.');
        await seed(s, b, items, copy.progress.id);
        s.step = null;
        break;
      }
    }
  }
  function checkMirror(s) {
    ensure(s.mode === 'mirror' && s.story && !s.release, 'Choose a compatible mirror and finish pending deployments first.');
  }
  async function originalGraph(s) {
    if (s.mode === 'mirror') {
      checkMirror(s);
      // The private baseline survives promotion. Deploy checks the source independently.
      return wf.graph(s.copy.initial);
    }
    await jira.verify(s.source);
    const original = await wf.read(s.source.id, s.story.id);
    ensure(original.fingerprint === s.baseline.fingerprint, 'The source changed. Create a fresh copy before deploying.');
    return original;
  }
  async function copyGraph(s) {
    await jira.verify(s.copy);
    const copy = await wf.read(s.copy.id, s.story.id);
    ensure(copy.scheme.id === s.copy.schemeId && s.owned.some(w => w.id === copy.workflow.id),
      'The copy no longer uses its isolated workflow.');
    return copy;
  }
  async function waitTask(result) {
    const taskId = result?.taskId || result?.id;
    if (!taskId) return;
    for (let i = 0; i < 8; i++) {
      const task = await wf.task(taskId);
      if (task.status === 'COMPLETE') return;
      ensure(!['FAILED','CANCELLED'].includes(task.status), 'Jira failed to apply the workflow.');
      await new Promise(r => setTimeout(r, 500));
    }
    throw Error('Jira is still updating the scheme. Recheck shortly.');
  }
  async function change(s, input) {
    ensure(!s.verified && !s.deploying && !s.step, 'This change is already deployed or still in progress.');
    const b = s.copy;
    const current = await copyGraph(s);
    const source = await originalGraph(s);
    const enable = input.enabled !== false;
    if (input.workflow) {
      const candidate = YAML.parse(input.workflow, { maxAliasCount: 0 });
      const preview = describe(createPayload(source, 'Preview', '', true));
      ensure(digest(candidate) === preview.hash, 'Only the Code Review change on this baseline is supported.');
    }
    s.test = null;
    s.consent = input.consent === true;
    const target = enable ? await ownedWorkflow(s, source, 'review', true) : b.initial;
    const review = s.owned.find(w => w.name === 'ScratchSpace ' + b.key + ' review');
    ensure(current.workflow.id === b.initial.id || current.workflow.id === review?.id,
      'Another workflow is assigned to this work type. Review its mapping in Jira.');
    if (current.workflow.id !== target.id) {
      let undo;
      if (!enable) {
        const baseline = await wf.graph(b.initial);
        ensure(current.review && !baseline.review && baseline.progress.id === current.progress.id,
          'The private baseline changed. Review the workflow in Jira.');
        undo = {from:current.workflow.id,oldStatusId:current.review.id,newStatusId:baseline.progress.id};
      }
      await waitTask(await wf.assign(b, current.scheme, s.story.id, target, undo));
      ensure((await copyGraph(s)).workflow.id === target.id, 'Jira is still applying the change. Refresh in a moment.');
    }
    s.changed = enable;
  }
  async function test(s, user) {
    ensure(!s.step && !s.verified && !s.deploying, 'Cannot test at this stage.');
    s.test = null;
    const [source, copy] = await Promise.all([originalGraph(s), copyGraph(s)]);
    requireReview(copy);
    const b = s.copy, issue = b.ids[0];
    await wf.move(b, issue, copy.progress.id);
    const wip = await wf.options(b, issue);
    ensure(wip.type === s.story.id && wip.status.id === copy.progress.id && !next(wip, copy.done.id) &&
      next(wip, copy.review.id), 'The copy still permits bypassing review or is missing a transition.');
    await wf.move(b, issue, copy.review.id);
    await wf.move(b, issue, copy.done.id);
    const [after, actual] = await Promise.all([copyGraph(s), wf.options(b, issue)]);
    ensure(actual.status.id === copy.done.id && after.fingerprint === copy.fingerprint, 'Workflow changed during the test.');
    if (s.mode === 'quick') {
      const before = await Promise.all(s.source.ids.map(id => wf.options(s.source, id)));
      ensure(before.every(item => next(item, source.done.id)), 'The source path changed during the test.');
    }
    s.changed = true;
    s.test = { id: randomUUID(), fingerprint: copy.fingerprint, hash: copy.hash, model: copy.model, actor:user.id, itemId:issue, at: now() };
  }
  async function exercise(s,input) {
    const {itemId,operation,expectedStatus,transitionId} = input;
    ensure(s.mode === 'mirror' && !s.step && !s.release && s.copy.ids?.includes(itemId),
      'Choose a seeded scratch item in a ready mirror.');
    ensure(operation === 'inspect' || operation === 'move', 'Choose inspect or move.');
    await jira.verify(s.copy);
    let state = await wf.options(s.copy,itemId);
    if (expectedStatus || operation === 'move') ensure(state.status.name === expectedStatus, 'Starting status changed. Inspect the item again.');
    if (operation === 'move') {
      const transition = state.transitions.find(t => t.id === transitionId);
      ensure(transition && transitionId, 'Choose an available transition ID.');
      await wf.transition(s.copy,itemId,state.status.id,transition);
      state = await wf.options(s.copy,itemId);
      ensure(state.status.id === transition.to.id,'Jira has not confirmed the transition. Inspect the item again.');
    }
    return {itemId,key:state.key,status:state.status.name,simulated:!!jira.simulated,
      available:state.transitions.map(t => ({id:t.id,to:t.to.name})),
      canFinishDirectly:state.transitions.some(t => t.to.statusCategory?.key === 'done' || t.to.name === 'Done')};
  }
  async function deploy(s, input) {
    const testId = input.testId || (input.confirm === true && input.planId);
    ensure(s.mode === 'quick' && !s.verified && s.test && testId === s.test.id &&
      input.sourceKey === s.source.key, 'Confirm the tested version and destination again.');
    const a = s.source;
    const copy = await copyGraph(s);
    ensure(copy.fingerprint === s.test.fingerprint, 'The tested copy changed. Run checks again.');
    ensure((await jira.verify(a)).id === a.id, 'Source project changed.');
    const current = await wf.read(a.id, s.story.id);
    if (!s.deploying || current.workflow.id !== s.deploying.id) {
      ensure(current.fingerprint === s.baseline.fingerprint, 'Source drift detected. Deployment cancelled.');
      const target = await ownedWorkflow(s, copy, 'deployed');
      ensure((await wf.graph(target)).hash === s.test.hash, 'Permanent workflow differs from tested content.');
      s.deploying = { ...target, preserved: otherMappings(current.scheme, s.story.id) };
      await persist(s);
      await waitTask(await wf.assign(a, current.scheme, s.story.id, target));
    }
    const [verified, bug, storyState, bugState] = await Promise.all([
      wf.read(a.id, s.story.id), wf.read(a.id, s.bug.id), wf.options(a, a.ids[0]), wf.options(a, a.ids[1]),
    ]);
    ensure(verified.hash === s.test.hash && verified.workflow.id === s.deploying.id && verified.scheme.id === a.schemeId &&
      otherMappings(verified.scheme, s.story.id) === s.deploying.preserved &&
      bug.workflow.id === s.baseline.id && bug.hash === s.baseline.hash && storyState.type === s.story.id &&
      bugState.type === s.bug.id && next(storyState, verified.review.id) && !next(storyState, verified.done.id) &&
      next(bugState, verified.done.id), 'Jira has not confirmed both source paths. Recheck.');
    s.verified = true;
  }
  async function destroy(s) {
    if (s.release) {
      ensure(!s.release.sent && !s.release.writing && !s.release.applied.length && !s.release.done?.length,
        'Finish the deployment or recover verified changes before deleting this space.');
      await mirror.cancel(s);
    }
    if (s.mode === 'mirror') await store.delete(jobKey(s));
    const projects = s.mode === 'quick' ? [s.copy, s.source] : [s.copy];
    for (const p of projects) {
      // Also check records from older builds that did not track in-flight
      // creation. Never discard the only marker for an existing project.
      if (!p.id && s.mode === 'mirror' && s.step === 'project' && jira.findCreated) {
        p.id = await jira.findCreated(p,s.owner);
        ensure(!p.id || p.id !== s.source.id,'Source and mirror project identities overlap.');
      }
      if (p.id && !p.trashed) {
        await jira.verify(p);
        await jira.trash(p.id);
        p.trashed = true;
        await persist(s);
      }
    }
    // Jira keeps schemes assigned to trashed projects until permanent deletion.
    const retained = [];
    if (s.clone) {
      retained.push(...await jira.settings.cleanup(s.clone));
      // Release objects may already be in use in the source. Never trash them.
      await payloadStore(store).delete('settings:' + s.uid);
    }
    for (const p of projects) if (!s.clone && p.schemeId) await wf.dropScheme(p.schemeId).catch(() => retained.push(p.schemeId));
    for (const w of s.owned.filter(w => !Object.values(s.clone?.workflows || {}).some(v => v.id === w.id))) await wf.dropWorkflow(w.id).catch(() => retained.push(w.id));
    if (retained.length) await store.put('retained:' + s.uid, { retained, at: now() });
    await store.delete(workflowKey(s.uid));
    return { removed: s.def.name, spaceId: s.uid, retained: retained.length };
  }
  async function recoverType(s) {
    // Earlier versions cleared the work type on every successful deployment.
    if (s.mode !== 'mirror' || s.story || !s.deployed || !s.copy.initial) return;
    const workflow = s.owned.find(w => w.name === 'ScratchSpace ' + s.copy.key + ' review');
    if (!workflow) return;
    const scheme = await wf.scheme(s.copy.id);
    const group = scheme.workflowsForIssueTypes.find(g => g.workflow.id === workflow.id);
    if (group?.issueTypeIds.length !== 1 || scheme.id !== s.copy.schemeId) return;
    const project = await jira.verify(s.copy);
    const type = project.issueTypes.find(t => t.id === group.issueTypeIds[0]);
    if (!type) return;
    s.story = {id:type.id,name:type.name};
    // Legacy deployments have no migration receipt. Reconstruct it only
    // for an exact match to the verified private review workflow.
    if (!s.promotedReview && s.deployed.parts.includes('workflows') &&
        s.origin.hashes.workflows === s.lastCopy.hashes.workflows) {
      const [original,current] = await Promise.all([wf.read(s.source.id,type.id),wf.graph(workflow)]);
      if (original.review && original.hash === current.hash) {
        requireReview(original);
        s.promotedReview = {typeId:type.id,from:original.workflow.id,
          oldStatusId:original.review.id,newStatusId:original.progress.id};
      }
    }
  }
  async function report(s, user) {
    const full = s.owner === user.id;
    if (s.mode !== 'quick') {
      const {canInspect} = workflowSummary(s,user);
      const link = full && user.admin && git && await git.lookup().catch(() => null);
      const inventoryOnline = full && user.admin && await rules.online(s.owner);
      let items = [], checks = [], resources = [], features, unavailable, software = false, hasSurvey = false;
      if (canInspect && !s.step) {
        try {
          await recoverType(s);
          if (s.story) {
            const g = await copyGraph(s);
            s.changed = s.owned.some(w => w.id === g.workflow.id && w.name === 'ScratchSpace ' + s.copy.key + ' review');
            if (s.test?.fingerprint !== g.fingerprint) s.test = null;
            if (!s.changed && g.workflow.id !== s.copy.initial.id) unavailable = 'The work type now uses another workflow.';
          }
        } catch {
          s.test = null;
          unavailable = 'Jira could not verify the private workflow. Refresh to recheck.';
        }
      }
      if (!s.step) {
        const project = await jira.verify(s.copy);
        software = (project.projectTypeKey || s.source.type) === 'software';
        const space = { ...s.copy, def:s.def };
        const [issues,list] = await Promise.all([
          jira.readItems(space).catch(e => ({readError:e.message})),
          canInspect ? mirror.inventory(s,() => { hasSurvey = true; }).catch(() => null) : {},
        ]);
        if (issues.readError) s.itemError = issues.readError;
        else items = issues;
        features = list?.features?.map(({name,state}) => ({kind:'features',name,state}));
        resources = list && Object.entries(list).filter(([kind]) => kind !== 'features')
          .flatMap(([kind,rows]) => rows ? rows.map(({name,excluded}) => ({kind,name,excluded})) :
            [{kind,name:'Unavailable',excluded:'Check access in Jira'}]);
        if (full) checks = await Promise.all((s.def.checks || []).map(c => jira.check(space,c)
          .catch(e => ({...c,pass:false,error:e.message}))));
      }
      return {simulated:!!jira.simulated,space:{ ...(hasSurvey && {surveyWarning:surveyLimit}), ...workflowSummary(s,user), software, linked:!!link, repository:link?.repo, provider:link?.provider, sourceItem:full ? sourceItem(s.def) : undefined, inventoryOnline }, items,itemError:s.itemError,resources,features,checks,at:now(),
        ...(full && user.admin && watchesRules(s) && s.scannedAt && {automation:{rules:s.rules,at:s.scannedAt}}),
        review:{story:s.story?.name,unavailable,needsStatus:!!(s.story && full && canInspect && !s.consent && !s.test && !await wf.reviewStatus())}};
    }
    const items = [];
    if (!s.step) {
      const read = async (project, label) => {
        await jira.verify(project);
        const list = await jira.readItems({ ...project, def: {} });
        return Promise.all(list.map(async i => {
          const state = await wf.options(project, i.id);
          const destinations = state.transitions.map(t => t.to.name);
          const route = destinations.includes('Code Review') ? 'Code Review' :
            state.status.statusCategory?.key === 'done' ? 'Test complete' :
            state.transitions.find(t => t.to.statusCategory?.key === 'done')?.to.name;
          return { ...i, location: label, next: route || '—' };
        }));
      };
      const [copy, source] = await Promise.all([read(s.copy, 'Copy'), s.mode === 'quick' ? read(s.source, 'Source') : []]);
      items.push(...source.slice(0,1), ...copy, ...source.slice(1));
    }
    return { space: workflowSummary(s, user), items, checks: [], at: now(),
      review: { testId: full ? s.test?.id : undefined, bug: s.bug?.name, story: s.story?.name,
        needsStatus: full && user.admin && !s.consent && !s.test && !s.step && !(await wf.reviewStatus()),
        deploying: !!s.deploying } };
  }
  async function run(user, op, input) {
    if (op === 'quickPlan') {
      ensure(user.admin, 'Administer Jira is required.');
      return preflight();
    }
    if (op === 'quickStart') return start(user, input);
    ensure(/^[a-f0-9-]{36}$/.test(input.spaceId), 'Missing space ID.');
    const storageKey = workflowKey(input.spaceId);
    // A report reads a checkpoint. It never competes with a writer for the deployment lock.
    if (op === 'report' || op === 'get' || op === 'compare') {
      const s = await store.get(storageKey);
      ensure(s, 'Space no longer exists.');
      if (!user.admin) {
        const access = await jira.accessible();
        ensure(access.has(s.source.id) && (s.mode === 'quick' || s.owner === user.id || s.shared) &&
          (access.has(s.copy.id) || (s.step && !s.copy.id && s.owner === user.id)), 'Project access required.');
      }
      if (op === 'compare') {
        ensure(input.key === s.copy.key,'Space key changed.');
        ensure(workflowSummary(s,user).canInspect && !s.step && s.expires > now(), 'Mirror access required.');
        return mirror.compare(s,input.changeKey,user);
      }
      return report(s, user);
    }
    return store.lock(storageKey, async () => {
      const s = await store.get(storageKey);
      ensure(s, 'Space no longer exists.');
      const rights = workflowSummary(s,user);
      const publishing = ['deployPlan','deploy','cancelDeploy'].includes(op) && s.mode === 'mirror';
      ensure(publishing ? rights.canDeploy : (rights.canManage || (user.admin && op === 'extend')),
        'Only the creating Jira admin or an authorized team member can perform this action.');
      if (!user.admin && s.copy.id) ensure((await jira.accessible()).has(s.copy.id), 'Scratch project access required.');
      if (!user.admin) ensure(!input.consent && op !== 'scan', 'Administer Jira is required.');
      if (publishing && s.release?.actor) ensure(s.release.actor === user.id || user.admin, 'Another maintainer started this deployment.');
      ensure(input.key === s.copy.key, 'Space key changed.');
      if (op === 'destroy') return destroy(s);
      ensure(s.expires > now() || (s.release && publishing), 'This space has expired.');
      if (['change','test','workflow','deployPlan','deploy'].includes(op)) await recoverType(s);
      try {
        s.error = null;
        switch (op) {
          case 'share':
            ensure(s.mode === 'mirror' && !s.step && !s.release && typeof input.enabled === 'boolean', 'Finish the current operation before changing access.');
            s.shared = input.enabled;
            break;
          case 'exercise': return exercise(s,input);
          case 'watch': {
            ensure(s.mode === 'mirror' && !s.step && !s.release, 'Finish setup or deployment before changing watched settings.');
            const selected = watchList(typeof input.categories === 'string' ? input.categories.split(',').map(k => k.trim()) : input.categories);
            if (selected.includes('features') && !s.links?.features) await mirror.startFeatures(s);
            s.def.watch = selected;
            await store.delete(jobKey(s));
            if (!watchesRules(s)) { delete s.rules; delete s.scannedAt; }
            break;
          }
          case 'scan':
            ensure(watchesRules(s) && !s.step && !s.release, 'Enable Automation in Watch and finish setup first.');
            if (!await rules.request(s,op)) return { waitingForAutomation:true };
            await persist(s);
            return {...workflowSummary(s,user),automation:{rules:s.rules,at:s.scannedAt}};
          case 'resume': if (s.step) await resume(s); break;
          case 'change': await change(s, input); break;
          case 'test': await test(s,user); break;
          case 'deployPlan':
            if (s.mode === 'quick') {
              ensure(s.test && !s.verified, 'Run the workflow checks first.');
              return {source:s.source.key,parts:['workflows'],planId:s.test.id};
            }
            return mirror.plan(s,user);
          case 'deploy':
            if (s.mode === 'quick') await deploy(s, input);
            else await mirror.deploy(s,input,user);
            break;
          case 'cancelDeploy':
            ensure(s.release && canStopRelease(s.release), 'A source change needs verification first.');
            await mirror.cancel(s);
            await store.delete(jobKey(s));
            break;
          case 'extend': {
            const expires = s.expires + duration(input.ttl);
            ensure(expires <= now() + duration('30d'), 'Limit the lifetime to 30 days.');
            s.expires = expires;
            break;
          }
          case 'save': {
            ensure(s.mode === 'mirror' && !s.step && !s.release, 'Finish setup or deployment before saving.');
            const [data,resources] = await Promise.all([mirror.copy(s),mirror.inventory(s)]);
            data.resources = resources;
            data.projectType = s.source.type;
            data.sourceId = s.source.id;
            await saveRecipe?.(user,s.def,data);
            try {
              if (user.admin && git && await git.lookup()) {
                const scan = watchesRules(s) && await rules.online(s.owner);
                if (scan && !await rules.request(s,op)) return { waitingForAutomation:true };
                s.sync = await git.save(s,data,() => persist(s),scan ? s.rules : undefined);
              } else delete s.sync;
            } catch (e) { throw Error('Saved locally. Repository sync failed. ' + e.message); }
            break;
          }
          case 'workflow': {
            const source = await originalGraph(s);
            const graph = input.proposed ? describe(createPayload(source, 'Preview', '', true)) : await copyGraph(s);
            return { yaml: YAML.stringify(graph.model) };
          }
          default: throw Error('Unsupported workflow operation.');
        }
        await persist(s);
        return workflowSummary(s, user);
      } catch (error) {
        s.error = error.message;
        await persist(s);
        throw error;
      }
    });
  }
  async function sweep(results) {
    for (const v of await flows()) if (v.expires <= now()) {
      await store.lock(workflowKey(v.uid), async () => {
        const s = await store.get(workflowKey(v.uid));
        if (!s || s.expires > now()) return;
        try { await destroy(s); results.deleted++; }
        catch {
          s.cleanupError = 'Automatic cleanup failed. Check project markers and permissions.';
          await persist(s);
          results.failed++;
        }
      }).catch(() => { results.failed++; });
    }
  }
  return { run, start, visible, flows, sweep };
}
