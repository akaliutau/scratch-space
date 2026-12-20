// Read-only check. Pass an existing scratch project key on the development site.
import assert from 'node:assert/strict';
import {developmentSite} from './site.js';
import {ruleClient} from '../cli/rules.mjs';

const {jira,request} = developmentSite();
const key = process.argv[2];
assert.match(key || '', /^SX[A-Z0-9]{7}$/);
const {cloudId} = await request('GET','/_edge/tenant_info');
const {id,description,lead} = await request('GET','/rest/api/3/project/'+key);
const marker = description.match(/\[scratchspace:[a-f0-9-]+\]/)?.[0];
assert.ok(marker);
const {rules} = await ruleClient({jira,request,cloudId}).execute({
  owner:lead.accountId,copy:{key,id,marker},operation:'scan',expires:Date.now()+60000,
});
console.log('Local rules discovered',rules.length);
