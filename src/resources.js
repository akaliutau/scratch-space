import { requireThat as check, resources, watching } from './definition.js';
import { digest } from './workflow.js';

// JSM also indexes survey placeholders as form templates. Their generated
// names contain a UUID, sometimes repeated. A regular form named "Survey"
// or an empty template is still a valid form.
export const surveyMarker = name => typeof name === 'string' &&
  /^(SURVEY-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})(?:\1)?$/i.test(name);
export const surveyLimit = 'The Forms API cannot deploy surveys. Use Surveys → Create survey in the source project.';
const isSurvey = row => surveyMarker(row?.name) || surveyMarker(row?.body?.design?.settings?.name);
const templates = (kind,rows) => kind === 'forms' ? rows.filter(row => !isSurvey(row)) : rows;

const equalName = (a,b) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
const kinds = { components:'component', versions:'version' };
const api = '/rest/api/3/';
const safeId = id => {
  check(/^[a-z0-9-]+$/i.test(String(id || '')), 'Missing Jira resource ID.');
  return String(id);
};

function resource(kind, item) {
  const id = kind === 'features' ? item.feature : safeId(item.id);
  let body, blocked, published = false;
  if (kind === 'features') {
    check(['ENABLED','DISABLED'].includes(item.state), 'Unexpected project feature state.');
    body = {state:item.state};
    if (item.toggleLocked !== false || item.prerequisites?.length) blocked = 'Managed by Jira';
  } else if (kind === 'forms') {
    const { design } = item;
    check(design?.settings?.name, 'Missing form design.');
    // Publish targets, answers and attachments are never copied.
    body = { design };
    published = !!item.publish;
    if (surveyMarker(design.settings.name)) blocked = surveyLimit;
    if (Object.values(design.questions || {}).some(q => q.dcId || q.type === 'ob') ||
        /"(?:dataConnectionId|dataConnection|connectionId|attachmentId|assetObjectSchemaId)"\s*:|"type":"media"/i.test(JSON.stringify(design)))
      blocked = 'Contains a connected data source or attachment';
  } else if (kind === 'versions') {
    const {name,description = '',startDate,releaseDate} = item;
    body = {name,description,...(startDate && {startDate}),...(releaseDate && {releaseDate})};
    if (item.archived || item.released) blocked = 'Released or archived';
  } else {
    const {name,description = '',assigneeType = 'PROJECT_DEFAULT',lead} = item;
    body = {name,description,assigneeType,...(lead?.accountId && {leadAccountId:lead.accountId})};
    if (item.ari || item.componentBean?.ari || item.isAssigneeTypeValid === false ||
      (lead && !lead.accountId) || item.archived) blocked = 'External, archived or unavailable lead';
  }
  const name = kind === 'features' ? item.localisedName : body.name || body.design?.settings.name;
  check(typeof name === 'string' && name.trim(), 'Missing resource name.');
  return {id,name,body,hash:digest(body),published,blocked};
}

export function projectResources(request) {
  const path = project => '/forms/project/' + safeId(project.id) + '/form';
  async function list(project,kind) {
    if (kind === 'features') {
      const response = await request('GET',api + 'project/' + safeId(project.id) + '/features');
      return response.features.filter(f => /^jsw\.classic\.[a-z0-9_-]+$/i.test(f.feature) &&
        String(f.projectId) === project.id && f.toggleLocked === false && !f.prerequisites?.length)
        .map(item => resource(kind,item));
    }
    if (kind === 'forms') {
      const forms = await request('GET',path(project));
      check(Array.isArray(forms), 'No form template access.');
      const values = [];
      for (let i=0;i<forms.length;i+=5) {
        const batch = await Promise.all(forms.slice(i,i+5).map(async item => {
          if (surveyMarker(item.name)) return {id:safeId(item.id),name:item.name,blocked:surveyLimit};
          const result = await request('GET',path(project) + '/' + safeId(item.id));
          check(result.id === item.id, 'Template identity changed.');
          return resource(kind,result);
        }));
        values.push(...batch);
      }
      return values;
    }
    check(kinds[kind], 'Unknown project resource.');
    const url = api + 'project/' + safeId(project.id) + '/' + kinds[kind];
    const rows = [];
    for (;;) {
      const page = await request('GET', url + '?maxResults=100&startAt=' + rows.length);
      for (const item of page.values) {
        check(item.projectId == null || String(item.projectId) === project.id, 'Resource outside the selected project.');
        rows.push(resource(kind,item));
      }
      if (page.isLast || !page.values.length || rows.length >= page.total) return rows;
    }
  }
  async function component(project,id) {
    const item = await request('GET',api + 'component/' + safeId(id));
    check(String(item.id) === id && String(item.projectId) === project.id && (!item.project || item.project === project.key),
      'The component no longer belongs to the expected project. Refresh before continuing.');
    return resource('components',item);
  }
  async function write(project,kind,row,existing) {
    if (kind === 'forms') check(!isSurvey(row) && !isSurvey(existing),surveyLimit);
    check(resources.includes(kind) && !row.blocked && !existing?.blocked && !existing?.published, 'Unsupported resource change.');
    if (kind === 'features') {
      check(existing?.id === row.id && /^jsw\.classic\.[a-z0-9_-]+$/i.test(row.id), 'Cannot add a Jira feature.');
      await request('PUT',api + 'project/' + safeId(project.id) + '/features/' + row.id,row.body);
      return row.id;
    }
    const url = kind === 'forms' ? path(project) : api + kinds[kind];
    const suffix = existing ? '/' + safeId(existing.id) : '';
    const body = { ...row.body };
    if (!existing && kind === 'components') body.project = project.key;
    if (!existing && kind === 'versions') body.projectId = Number(project.id);
    const result = await request(existing ? 'PUT' : 'POST', url + suffix,body);
    const id = safeId(result.id);
    check(!existing || existing.id === id, 'The resource ID changed.');
    return id;
  }
  return { list, write, component };
}

const paired = (a,b) => ({ sourceId:a.id, copyId:b.id, hash:a.hash, name:a.name,
  ...(a.published && {sourcePublished:true}) });
const entry = (kind,row) => ({key:kind + '/' + row.id, kind, id:row.id, name:row.name, hash:row.hash, ...(kind === 'features' && {state:row.body.state})});
const at = (list,id) => list.find(v => v.id === id);
const unavailableFeature = 'Jira does not allow this feature state on the destination project.';
// An unlocked feature can still be unavailable on a particular project.
// Ordinary access errors must stop the job.
const refusedFeature = (kind,error) => kind === 'features' && error.status === 403 &&
  /^item type not allowed\.?$/i.test(error.message.trim());
// Jira can allow disabling these switches but reject enabling them again.
export const manualFeature = (id,state) => state === 'DISABLED' &&
  /^jsw\.classic\.(code|security|deployments|oncall|incidents)$/.test(id);

export function resourceChanges(kind, links, source, copy) {
  const changes = [], skipped = [];
  if (kind === 'forms' && copy.some(isSurvey)) skipped.push({kind,name:'Jira Surveys',reason:surveyLimit});
  links = templates(kind,links);
  for (const row of templates(kind,copy)) {
    const link = links.find(v => v.copyId === row.id);
    if (kind === 'features' && !link) continue;
    if (link && (link.copyHash || link.hash) === row.hash && !row.blocked && !row.published) continue;
    const target = link && at(source,link.sourceId);
    const collision = kind !== 'features' && source.some(v => v !== target && equalName(v,row));
    if (kind === 'features' && target?.hash === row.hash) continue;
    let reason = row.blocked;
    if (kind === 'features' && link?.refused === row.hash) reason = unavailableFeature;
    if (!reason && collision) reason = 'Name already used on source';
    if (link && (!target || link.hash !== target.hash || target.blocked)) reason = 'Source changed';
    if (target?.published) reason = 'Published source form';
    if (link && kind === 'components' && target?.body.leadAccountId && !row.body.leadAccountId)
      reason = 'Removing a component lead requires review';
    if (link && kind === 'versions' && ['startDate','releaseDate'].some(k => target?.body[k] && !row.body[k]))
      reason = 'Removing a date requires review';
    if (row.published && link?.hash === row.hash) reason = 'Publishing is excluded';
    if (reason) skipped.push({kind,name:row.name,reason});
    else {
      // Jira can set these values but clearing them may require a manual
      // edit. Keep this resource on undo rather than claiming full reversal.
      const manual = target && ['startDate','releaseDate','leadAccountId'].some(k => row.body[k] && !target.body[k]);
      changes.push({...entry(kind,row),...(link && {sourceId:link.sourceId,previous:link.hash}),
        ...(kind === 'features' && manualFeature(row.id,row.body.state) && {keep:'Jira may prevent re-enabling this feature'}),
        ...(manual && {keep:'Clearing a date or lead needs manual review'})});
    }
  }
  for (const link of links) if (!at(copy,link.copyId))
    skipped.push({kind,name:link.name,reason:'Source deletions are excluded'});
  return {changes,skipped};
}

const resourceKinds = (def,type) => resources.filter(k => watching(def,type).includes(k));
const selected = s => resourceKinds(s.def,s.source.type);
export const nextResource = s => selected(s).find(k => !s.prepared?.includes(k));

// The catalog holds identity pairs and hashes. Designs live only in Jira.
export function catalog(client,persist) {
  const links = (s,k) => (s.links ||= {})[k] ||= [];
  // On older mirrors, opt-in begins tracking from the current state. Do not
  // deploy differences due to Jira's project defaults as if the user made them.
  async function startFeatures(s) {
    const [a,b] = await Promise.all([client.list(s.source,'features'),client.list(s.copy,'features')]);
    const pairs = links(s,'features');
    for (const row of a) {
      const item = at(b,row.id);
      if (item) pairs.push({...paired(row,item),copyHash:item.hash});
    }
  }
  // Jira Service Management can provision components with its own lead
  // before ScratchSpace gets to the resources stage. Only repair that one
  // field on a verified mirror. The source is never a write target here.
  async function prepareComponent(s,item,matches) {
    const [existing] = matches;
    const pending = s.componentWrite;
    check(s.source.id !== s.copy.id && !matches.some(v => v.id === item.id),
      'Source and scratch component identities overlap.');
    const skip = reason => {
      const ids = new Set(matches.map(v => v.id));
      if (s.componentWrite?.id) ids.add(s.componentWrite.id);
      (s.copyWarnings ||= []).push({kind:'components',sourceId:item.id,name:item.name,copyIds:[...ids],reason});
      delete s.componentWrite;
    };
    if (matches.length > 1) return skip('Several scratch components have this name.');
    if (existing?.blocked) return skip(existing.blocked);
    if (existing?.hash === item.hash && (!pending?.id || pending.id === existing.id)) {
      delete s.componentWrite;
      return existing;
    }
    if (pending && pending.hash !== item.hash) return skip('Source changed during setup.');
    if (pending && !pending.id) return skip('Jira did not confirm creation. No duplicate was requested.');
    const lookup = async id => client.component ? client.component(s.copy,id) :
      at(await client.list(s.copy,'components'),id);
    let id = pending?.id;
    if (!id) {
      let row = item;
      if (existing) {
        const a = item.body, b = existing.body;
        const templateLead = s.source.type === 'service_desk' && s.owner && b.leadAccountId === s.owner &&
          a.name === b.name && a.description === b.description && a.assigneeType === b.assigneeType;
        if (!templateLead) return skip('A scratch component with this name has different settings.');
        const live = await lookup(existing.id);
        if (live?.hash === item.hash && !live.blocked) return live;
        if (live?.hash !== existing.hash || live.blocked) return skip('Scratch component changed during setup.');
        row = {...item,body:{leadAccountId:a.leadAccountId || ''}};
      } else {
        // POST is not idempotent. On a lost response, look for the exact
        // component on resume instead of sending a second creation request.
        s.componentWrite = {sourceId:item.id,hash:item.hash};
        await persist(s);
      }
      try {
        id = await client.write(s.copy,'components',row,existing);
      } catch (error) {
        if (error.status === 403) return skip('Jira denied permission to set up this component.');
        if ([400,422].includes(error.status)) return skip(existing ?
          'Jira rejected the component lead.' : 'Jira rejected the component settings.');
        if (error.status === 429) delete s.componentWrite;
        throw error;
      }
      s.componentWrite = {id,sourceId:item.id,hash:item.hash};
      await persist(s);
    }
    // A stale project list after a successful write must not trigger a
    // second create. Read by ID, retaining the receipt across invocations.
    for (const delay of [0,200,600]) {
      if (delay) await new Promise(resolve => setTimeout(resolve,delay));
      let result;
      try { result = await lookup(id); }
      catch (error) { if (error.status !== 404) throw error; }
      if (result && result.hash === item.hash && !result.blocked) {
        delete s.componentWrite;
        return result;
      }
    }
    return skip('Jira did not confirm the copied settings.');
  }

  async function prepare(s) {
    const kind = nextResource(s);
    if (!kind || !client) return true;
    let source,copy;
    try {
      [source,copy] = await Promise.all([client.list(s.source,kind),client.list(s.copy,kind)]);
    } catch (error) {
      if (![403,404].includes(error.status) || s.links?.[kind]?.length || s.componentWrite) throw error;
      // Some Jira project types have no access to a particular resource family.
      (s.prepared ||= []).push(kind);
      (s.omitted ||= []).push(kind);
      return selected(s).every(k => s.prepared.includes(k));
    }
    source = templates(kind,source);
    copy = templates(kind,copy);
    const pairs = links(s,kind);
    let writes = 0;
    if (kind === 'components' && s.componentWrite) {
      const pending = at(source,s.componentWrite.sourceId);
      check(pending && !pending.blocked,'Source component changed during setup. Check the source before resuming.');
      source = [pending,...source.filter(v => v !== pending)];
    }
    for (const item of source) {
      if (item.blocked) {
        if (!(s.omitted || []).includes(kind)) (s.omitted ||= []).push(kind);
        continue;
      }
      if (pairs.some(link => link.sourceId === item.id) ||
          s.copyWarnings?.some(w => w.kind === kind && w.sourceId === item.id)) continue;
      const matches = copy.filter(t => kind === 'features' ? t.id === item.id : equalName(t,item));
      let result = matches[0];
      if (kind === 'features' && !result) continue;
      if (kind === 'components') {
        if (result?.hash !== item.hash && writes++ >= 4) return false;
        result = await prepareComponent(s,item,matches);
        if (!result) {
          await persist(s);
          continue;
        }
      } else if (!result || (kind === 'features' && result.hash !== item.hash)) {
        if (writes++ >= 4) return false;
        let id;
        try { id = await client.write(s.copy,kind,item,result); }
        catch (error) {
          if (!refusedFeature(kind,error)) throw error;
          const actual = at(await client.list(s.copy,kind),item.id);
          check(actual && actual.hash === result.hash,'Feature state changed while copying. Refresh and retry.');
          (s.copyWarnings ||= []).push({kind,sourceId:item.id,name:item.name,copyIds:[actual.id],reason:unavailableFeature});
          continue;
        }
        result = at(await client.list(s.copy,kind),id);
      }
      check(matches.length <= 1 && result?.hash === item.hash && !result.published && !result.blocked,
        'Could not verify copied ' + kind + '. Inspect the private project before resuming.');
      pairs.push(paired(item,result));
      if (kind !== 'features') await persist(s);
    }
    (s.prepared ||= []).push(kind);
    return selected(s).every(k => s.prepared.includes(k));
  }

  async function plan(s,observe) {
    const groups = await Promise.all(selected(s).map(async kind => {
      try {
        const [a,b] = await Promise.all([client.list(s.source,kind),client.list(s.copy,kind)]);
        const excluded = (s.copyWarnings || []).filter(w => w.kind === kind);
        const allowed = b.filter(row => !excluded.some(w => w.copyIds.includes(row.id)));
        const result = resourceChanges(kind,links(s,kind),a,allowed);
        for (const warning of excluded) result.skipped.push({kind,name:warning.name,reason:warning.reason});
        const included = a.filter(row => !excluded.some(w => w.sourceId === row.id));
        return {kind,source:templates(kind,included),copy:templates(kind,allowed),...result};
      } catch {
        return {kind,changes:[],skipped:[{kind,reason:'Could not read both projects. Check access and retry.'}]};
      }
    }));
    observe?.(groups);
    const changes = groups.flatMap(g => g.changes).sort((a,b) => a.key.localeCompare(b.key));
    return {changes, skipped:groups.flatMap(g => g.skipped)};
  }

  const inventory = (s,onSurvey) => projectInventory(client,s.copy,s.def,s.source.type,s.copyWarnings,onSurvey);

  async function apply(s,change) {
    const { kind, id, sourceId, hash, name } = change;
    const r = s.release;
    if (kind === 'forms') check(!isSurvey(change),surveyLimit);
    check(!s.copyWarnings?.some(w => w.kind === kind && w.copyIds.includes(id)), 'This resource was excluded during setup.');
    const [source,copy] = await Promise.all([client.list(s.source,kind),client.list(s.copy,kind)]);
    const row = at(copy,id);
    check(row?.hash === hash && !row.blocked, name + ' changed in the mirror. Preview again.');
    const pairs = links(s,kind);
    const target = sourceId && at(source,sourceId);
    let result;
    if (r.writing) {
      // A disconnect can occur after Jira accepted the write but before KVS recorded it.
      check(r.writing.key === change.key, 'Another write needs verification.');
      const matches = source.filter(v => v.hash === hash && (!sourceId || v.id === sourceId) &&
        (!r.writing.id || r.writing.id === v.id));
      check(matches.length === 1, 'Could not verify ' + name + '. Check Jira before resuming.');
      result = matches[0];
    } else {
      const current = resourceChanges(kind,pairs,source,copy).changes.find(v => v.id === id);
      check(current && digest(current) === digest(change),name + ' changed. Deployment paused.');
      r.writing = {key:change.key};
      await persist(s);
      try {
        r.writing.id = await client.write(s.source,kind,row,target);
      } catch (err) {
        if (refusedFeature(kind,err) && target) {
          const actual = at(await client.list(s.source,kind),target.id);
          check(actual && actual.hash === target.hash && !actual.blocked,
            'Jira refused ' + name + ' and the original state could not be confirmed. Inspect the source.');
          // Pin the refusal to this pair and desired state without advancing
          // the baseline or including the rejected change in recovery.
          pairs.find(link => link.copyId === id).refused = hash;
          (r.rejected ||= []).push({key:change.key,kind,name,reason:unavailableFeature});
          delete r.writing;
          return;
        }
        if (err.status >= 400 && err.status < 500 && err.status !== 408) delete r.writing;
        throw err;
      }
      await persist(s);
      result = at(await client.list(s.source,kind),r.writing.id);
    }
    check(result?.hash === hash && !result.published && !result.blocked,
      'Jira has not confirmed ' + name + '. Check the source before continuing.');
    s.links[kind] = [...pairs.filter(v => v.copyId !== id),paired(result,row)];
    delete r.writing;
  }
  return {prepare,plan,inventory,apply,startFeatures};
}

export async function projectInventory(client,project,def,type,copyWarnings,onSurvey) {
  const entries = await Promise.all(resourceKinds(def,type).map(async kind => {
    let rows;
    try { rows = await client.list(project,kind); }
    catch (error) {
      if ([403,404].includes(error.status)) return [kind,null];
      throw error;
    }
    if (kind === 'forms' && rows.some(isSurvey)) onSurvey?.();
    return [kind,templates(kind,rows).map(row => {
      const warning = copyWarnings?.find(w => w.kind === kind && w.copyIds.includes(row.id));
      return warning ? {...row,blocked:warning.reason} : row;
    }).map(({name,hash,body,published,blocked}) => ({
      name,hash,...(blocked && {excluded:blocked}),
      ...(kind === 'versions' && {startDate:body.startDate,releaseDate:body.releaseDate}),
      ...(kind === 'components' && {assigneeType:body.assigneeType}),
      ...(kind === 'forms' && {published}),
      ...(kind === 'features' && {state:body.state}),
    })).sort((a,b) => a.name.localeCompare(b.name))];
  }));
  return Object.fromEntries(entries);
}
