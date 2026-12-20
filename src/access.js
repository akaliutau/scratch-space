import { requireThat as check } from './definition.js';

// Every call starts with the OAuth caller. An administrator opts in each
// immutable source ID. A project rename or loss of Browse closes access.
export function teamAccess(jira, store, platform) {
  const list = () => store.list('team:');
  async function role(user, source) {
    if (user.admin) return 'admin';
    if (!source || !jira.rights) return null;
    const rights = await jira.rights(source.key);
    if (!rights.browse || rights.key !== source.key || (source.id && source.id !== rights.id)) return null;
    const approved = await store.get('team:' + rights.id);
    if (approved?.key !== rights.key || approved.id !== rights.id) return null;
    return rights.maintain ? 'maintainer' : 'developer';
  }
  async function configure(user, input) {
    check(user.admin, 'Administer Jira is required to configure team access.');
    if (!input.project) return list();
    check(/^[A-Z][A-Z0-9]{1,9}$/.test(input.project), 'Choose a Jira project.');
    if (input.enabled === false) {
      const record = await store.get('team:' + input.id);
      check(record?.key === input.project, 'Refresh team access and try again.');
      await store.delete('team:' + record.id);
    } else {
      const {id,key,name} = await jira.source(input.project);
      check(input.enabled === true && key === input.project && !name?.startsWith('[Scratch]') &&
        !(await store.list('review:')).some(s => s.copy.id === id || (s.mode === 'quick' && s.source.id === id)),
        'Approve an existing source project.');
      if (platform !== jira) {
        try { await platform.settings.read({id,key}); }
        catch { throw Error('ScratchSpace could not verify this source with the app’s Jira permissions. Check project access and the installation.'); }
      }
      await store.put('team:' + id, {id,key,name});
    }
    return list();
  }
  return {role,configure,list};
}

// Only the approved mirror lifecycle can use the app's configuration
// rights. Searches, seed writes and issue transitions always run as user.
export function delegatedClient(jira, platform) {
  return {
    ...platform, pick:jira.pick, seed:jira.seed, readItems:jira.readItems, check:jira.check,
    accessible:jira.accessible, verify:jira.verify,
    workflows:{ ...platform.workflows, options:jira.workflows?.options, move:jira.workflows?.move,
      transition:jira.workflows?.transition },
  };
}
