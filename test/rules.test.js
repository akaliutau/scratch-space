import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ruleClient} from '../cli/rules.mjs';

function fixture() {
  const cloudId = randomUUID();
  const id = randomUUID();
  const owner = 'admin';
  const copy = {id:'12345', key:'SXTEST', marker:'test'};
  const source = {id:'67890', key:'PLAT'};
  const scope = p => 'ari:cloud:jira:' + cloudId + ':project/' + p.id;
  const job = {uid:randomUUID(),owner,copy,source,operation:'scan',created:Date.now(),expires:Date.now()+60000};
  const original = {connections:[],rule:{
    name:'Bug Fix flow',uuid:id,ruleScopeARIs:[scope(copy)],state:'ENABLED',
    actor:{type:'ACCOUNT_ID',actor:'account'},authorAccountId:'author',
    trigger:{component:'TRIGGER',type:'jira.issue.event.trigger:created',schemaVersion:1,
      value:{eventFilters:[scope(copy)]},conditions:[{type:'jira.jql.condition',component:'CONDITION',value:'issuetype = Bug'}]},
    components:[{component:'ACTION',type:'action.send-templated-email',schemaVersion:1,
      value:{to:[{value:'recipient@example.com'}],templateContextData:{body:'private email body'}}}],
  }};
  const jira = {actor:async()=>({id:owner,admin:true}),verify:async p => assert.deepEqual(p,copy)};
  const request = async (method,path,body) => {
    if (path === '/rest/api/3/project/'+source.id) return source;
    if (path.endsWith('/summary')) {
      assert.equal(body.scope,scope(copy));
      if (body.cursor) {
        assert.equal(body.cursor,'abc');
        return {data:[original.rule]};
      }
      return {data:[{uuid:randomUUID(),ruleScopeARIs:[]},
        {uuid:randomUUID(),ruleScopeARIs:[scope(copy),scope(source)]}],links:{next:'?cursor=abc&limit=100'}};
    }
    if (method === 'GET') {
      assert.match(path,/\?redactSensitiveFields=true$/);
      const key = path.split('/').pop().split('?')[0];
      if (key === id) return original;
      throw Object.assign(Error('missing'),{status:404});
    }
    throw Error('Unexpected Automation write');
  };
  return {client:ruleClient({request,jira,cloudId}),job,scope,original,jira};
}

test('Automation only reads single-project rules, including on a save',async () => {
  const {client,job,original} = fixture();
  const {rules} = await client.execute(job);
  assert.equal(rules.length,1);
  assert.doesNotMatch(JSON.stringify(rules),/recipient|private email|account|issuetype = Bug/);
  original.rule.components[0].value.templateContextData.body='Changed after the first scan';
  const saved = await client.execute({...job,operation:'save'});
  assert.notEqual(saved.rules[0].hash,rules[0].hash);
  await assert.rejects(client.execute({...job,operation:'deploy'}),/identity/);
});

test('actor changes, expired requests and scope drift stop discovery',async () => {
  const {client,job,scope,original} = fixture();
  await assert.rejects(client.execute({...job,owner:'other'}),/identity/);
  await assert.rejects(client.execute({...job,expires:0}),/identity/);
  original.rule.ruleScopeARIs = [scope(job.source)];
  assert.deepEqual((await client.execute(job)).rules,[]);
});
