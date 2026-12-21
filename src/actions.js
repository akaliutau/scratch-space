// UI data stays in Forge. Remote tools only return the operating fields
// they need unless the caller explicitly requests issue text.
function compact(row) {
  const {definition,sync,sourceItem,repository,provider,...rest} = row;
  return rest;
}
export function actions(invoke) {
  async function agent(operation,input) {
    const result = await invoke(operation,input);
    if (result.errorMessage) return result;
    if (Array.isArray(result)) return result.map(compact);
    if (operation === 'report') {
      const {space,items,checks,at,review,itemError,demo,resources,features} = result;
      return {space:compact(space),at,review,itemError,demo,
        ...(input.details === true && resources !== undefined &&
          {resources:resources && [...resources,...(features || [])]}),
        checks:checks.map(({name,actual,expect,pass,error}) => ({name,actual,expect,pass,error})),
        items:input.details === true ? items : items.map(({id,key,type,status}) => ({id,key,type,status}))};
    }
    if (operation === 'save' && result.sync) {
      const {sha,branch,committed,provider,url} = result.sync;
      return {...compact(result),sync:{sha,branch,committed,provider,url}};
    }
    return result.spaceId ? compact(result) : result;
  }
  const plan = input => invoke('plan', input);
  const apply = input => agent(input.spaceId ? 'resume' : 'apply',input);
  const list = input => agent('list', input);
  const status = input => invoke('status', { sources:input.sources === true });
  const extend = input => agent('extend', input);
  const destroy = input => agent('destroy', input);
  const report = input => agent('report', input);
  const compare = input => agent('compare',input);
  const change = ({spaceId,key,enabled,workflow}) => typeof enabled === 'boolean' ?
    agent('change',{spaceId,key,enabled,workflow}) : {errorMessage:'Supply enabled as a boolean.'};
  const exercise = input => agent(input.operation === 'test' ? 'test' : 'exercise',input);
  const workflow = input => ['workflow','deployPlan'].includes(input.operation)
    ? invoke(input.operation, input) : { errorMessage: 'Unknown workflow query.' };
  const deploy = input => agent('deploy',input);
  const review = input => {
    if (input.operation === 'save' && typeof input.spaceId === 'string' && /^\d+$/.test(input.spaceId))
      return agent('save', {spaceId:input.spaceId, key:input.key});
    return ['change', 'test', 'resume', 'save'].includes(input.operation) &&
      /^[a-f0-9-]{36}$/.test(input.spaceId) ? agent(input.operation, input) : { errorMessage: 'Invalid workflow command.' };
  };
  const triage = ({ name, key, urgentKeys }) => invoke('triage', { name, key, urgentKeys });
  const watch = input => ['watch','scan'].includes(input.operation) && typeof input.spaceId === 'string'
    ? agent(input.operation, input) : { errorMessage:'Invalid watch request.' };
  return { plan, apply, list, status, extend, destroy, report, compare, change, exercise, workflow, deploy, review, triage, watch };
}
