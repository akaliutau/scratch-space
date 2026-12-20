import YAML from 'yaml';
import { digest } from './workflow.js';
import { surveyLimit } from './resources.js';
import { requireThat as check, watching } from './definition.js';
import { exportSettings, kinds, schemeKey, snapshot } from './settings.js';

function status(a,b,equal) {
  if (a == null || b == null) return 'Unknown';
  if (equal) return 'Already matches';
  return a && b ? 'Both changed' : a ? 'Source changed' : 'Scratch changed';
}

export function readable(kind, item) {
  if (!item) return null;
  if (kinds.includes(kind)) {
    const data = exportSettings(item)[(kind === 'types' ? 'work-types' : kind) + '.yml'];
    if (kind === 'permissions') for (const refs of Object.values(data)) refs.sort();
    if (kind === 'workflows') for (const [type,path] of Object.entries(data)) {
      const workflow = item.workflows[item.workflowMap[type]];
      path.statuses = workflow.statuses.map(v => item.statusNames[v.statusReference]).sort();
      delete path.fingerprint;
      for (const t of path.transitions) if (Array.isArray(t.from)) t.from.sort();
      path.transitions.sort((a,b) => a.name.localeCompare(b.name));
    }
    return data;
  }
  const {body,name} = item;
  if (kind === 'forms') return {name,questions:Object.values(body.design.questions || {})
    .map(({label,type,validation,required,choices}) => ({
      label,type,required:validation?.rq ?? required ?? false,
      ...(choices?.length && {choices:choices.map(choice => choice.label)}),
    }))};
  const {leadAccountId,...fields} = body;
  return {...fields,...(leadAccountId && {lead:'[private]'})};
}
export const render = value => value == null ? '' : YAML.stringify(value,{sortMapEntries:true,lineWidth:0});

// Build the inventory and deployment candidates from the same Jira reads.
// A detail request renders just one unit and never accepts a write payload.
export function comparison(s,source,copy,groups,changeKey,user) {
  const rows = [];
  let detail;
  function add(row,left,right) {
    rows.push(row);
    if (changeKey === row.key) {
      const original = readable(row.kind,left), proposed = readable(row.kind,right);
      if (row.kind === 'workflows') {
        // Include the effective default on the opposite side when Jira
        // introduced a new work-type mapping, e.g. review for Story only.
        const keys = new Set([...Object.keys(original),...Object.keys(proposed)]);
        for (const key of keys) {
          const a = original[key] || original.default;
          const b = proposed[key] || proposed.default;
          if (digest(a) === digest(b)) continue;
          const label = key === s.story?.id ? s.story.name + ' (' + key + ')' : key;
          if (label !== key) { delete original[key]; delete proposed[key]; }
          original[label] = structuredClone(a);
          proposed[label] = structuredClone(b);
        }
      }
      const a = render(original), b = render(proposed);
      detail = {key:row.key,left:a,right:b,redacted:a === b && row.status !== 'Already matches'};
    }
  }
  const a = snapshot(source), b = snapshot(copy);
  const drift = a.fingerprint !== s.origin?.fingerprint;
  const watch = watching(s.def,s.source.type);
  for (const kind of kinds.filter(k => watch.includes(k))) {
    const id = schemeKey[kind];
    const changedA = s.origin?.hashes[kind] != null ? a.hashes[kind] !== s.origin.hashes[kind] ||
      String(source.schemes[id]) !== String(s.origin.schemes[id]) : null;
    const changedB = s.lastCopy?.hashes[kind] != null ? b.hashes[kind] !== s.lastCopy.hashes[kind] : null;
    if (changedA === false && changedB === false) continue;
    const state = status(changedA,changedB,a.hashes[kind] === b.hashes[kind]);
    const needsTest = kind === 'workflows' && s.changed && !s.test;
    add({key:kind,kind,status:state,scope:'Entire scheme',operation:'Replace',
      blocker:drift ? 'Source configuration changed' : needsTest ? 'Run the workflow checks' :
        kind === 'permissions' && !user.admin ? 'Jira admin required' : undefined},source,copy);
  }
  for (const {kind,source:original,copy:current,skipped,changes} of groups) {
    if (!original) {
      rows.push({key:kind,kind,status:'Unavailable',blocker:skipped[0].reason});
      continue;
    }
    const links = s.links?.[kind] || [];
    const units = [...links, ...current.filter(v => !links.some(l => l.copyId === v.id)).map(v => ({copyId:v.id})),
      ...original.filter(v => !links.some(l => l.sourceId === v.id)).map(v => ({sourceId:v.id}))];
    for (const link of units) {
      const left = original.find(v => v.id === link.sourceId);
      const right = current.find(v => v.id === link.copyId);
      if (!left && !right) continue;
      if (kind === 'features' && !link.hash) continue;
      const publicationChanged = !!left?.published !== !!link.sourcePublished;
      const changedA = link.hash ? left?.hash !== link.hash || !!left?.blocked || publicationChanged : !!left;
      const changedB = link.hash ? right?.hash !== (link.copyHash || link.hash) || !!right?.blocked || !!right?.published : !!right;
      if (!changedA && !changedB) continue;
      const key = kind + '/' + (right?.id || 'source/' + left.id);
      const candidate = changes.find(c => c.key === key);
      const reason = skipped.find(v => v.name === (right?.name || link.name))?.reason;
      add({key,kind,name:right?.name || left.name,scope:'One resource',
        operation:candidate ? (candidate.sourceId ? 'Update' : 'Create') : undefined,
        status:status(changedA,changedB,left?.hash === right?.hash),
        blocker:reason || left?.blocked || right?.blocked || (drift ? 'Source configuration changed' :
          !right && !link.copyId ? 'Only on source' : undefined)},left,right);
    }
  }
  check(!changeKey || detail, 'This change is no longer available. Refresh Changes.');
  const survey = groups.some(group => group.skipped.some(v => v.reason === surveyLimit));
  return {source:s.source.key,key:s.copy.key,sourceChanged:drift,rows,
    ...(survey && {surveyWarning:surveyLimit}),
    test:s.test ? {at:s.test.at,itemId:s.test.itemId} : null,detail};
}
