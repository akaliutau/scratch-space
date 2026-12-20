import { randomUUID } from 'node:crypto';
import { automation, sign, verify } from '../src/automation.js';
import { digest } from '../src/workflow.js';

export const sample = {
  id:'019abcde-1234-7abc-8abc-bbbbccccdddd', name:'Log new bugs', state:'ENABLED',
  components:['jira.issue.event.trigger:created','jira.jql.condition','codebarrel.action.log'],
  hash:digest('log'),
};

// Local preview and tests exercise the same signed handoff used by Forge.
export function testOperator(store, owner = 'local') {
  const config = { secret:randomUUID(), cloudId:randomUUID(), owner };
  const {exchange} = automation(store);
  const envelope = data => sign(config.secret,{owner,cloudId:config.cloudId,at:Date.now(),nonce:randomUUID(),...data});
  const send = async data => verify(config.secret,await exchange(config,envelope(data)));
  const poll = async () => (await send({op:'poll'})).jobs;
  const finish = (job, data) => send({op:'finish',uid:job.uid,id:job.id,...data});
  async function process(job, rules = [sample]) {
    return finish(job,{rules});
  }
  return {config,exchange,envelope,poll,finish,process};
}
