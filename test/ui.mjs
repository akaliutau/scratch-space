// Run in a fresh preview server. No site access or credentials required.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(9000);
  const button = name => page.getByRole('button', { name, exact: true });
  const click = name => button(name).click();
  const see = text => page.getByText(text, { exact: true }).waitFor();
  // Pause the backend so a fast response cannot conceal a layout shift.
  async function stableClick(control, op) {
    await control.waitFor();
    await page.locator('main [aria-busy=true]').first().waitFor({state:'detached'});
    await control.scrollIntoViewIfNeeded();
    const layout = () => page.evaluate(() => [...document.querySelectorAll(
      'main button, main h1, main h2, main .facts, main .panel, main dialog, main table'
    )].map(el => {
      const {x,y,width,height} = el.getBoundingClientRect();
      return [el.matches('.plan') ? el.querySelector('.actions').textContent : el.textContent,x,y,width,height,getComputedStyle(el).opacity];
    }));
    const before = await layout();
    await page.evaluate(op => {
      const original = window.fetch;
      const pending = new Promise(resolve => {window.releaseOperation = resolve;});
      window.fetch = async (...args) => {
        if (args[0] === '/__preview' && JSON.parse(args[1].body).op === op) {
          window.fetch = original;
          await pending;
        }
        return original(...args);
      };
    }, op);
    try {
      await control.click();
      await control.locator('.spin').waitFor();
      assert.equal(await control.isDisabled(),true);
      assert.equal(await control.getAttribute('aria-busy'),'true');
      assert.equal(await page.locator('main .spin').count(),1);
      assert.equal(await page.locator('.loading').count(),0);
      if (op === 'apply') {
        const status = page.locator('.plan-status[role=status]');
        assert.ok(['Preparing the mirror','Creating the Kanban project'].includes(await status.textContent()));
        assert.ok(await status.locator('span').evaluate(el => el.offsetWidth > 0));
      }
      const during = await layout();
      const index = await control.evaluate(el => [...document.querySelectorAll(
        'main button, main h1, main h2, main .facts, main .panel, main dialog, main table'
      )].indexOf(el));
      during[index][5] = before[index][5];
      assert.equal(during.length,before.length,op);
      during.forEach((row,i) => assert.deepEqual(row,before[i],op + ' changed element ' + i));
    } finally {
      await page.evaluate(() => window.releaseOperation());
    }
    await page.locator('main [aria-busy=true]').waitFor({state:'detached'});
  }
  const closeSpace = async () => {
    await click('Delete');
    await click('Delete space');
    await button('Mirror a Jira project').waitFor();
  };
  const fits = async () => assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));

  await page.goto(server.resolvedUrls.local[0]);
  await see('Run tests on a copy');
  await see('Copy settings, metadata and selected work items into a temporary Jira project.');
  const cliText = async (...args) => {
    const result = await promisify(execFile)(process.execPath, ['cli/scratchspace.mjs','--preview', ...args],
      { env: { ...process.env, SCRATCHSPACE_PREVIEW_URL: server.resolvedUrls.local[0] } });
    return result.stdout;
  };
  const cli = async (...args) => JSON.parse(await cliText(...args));
  await click('Team access');
  await page.getByLabel('Source project').selectOption('PLAT');
  await click('Enable');
  await click('Disable');
  await button('Disable').waitFor({state:'hidden'});
  await click('Close');
  await click('Repository connections');
  await see('Repository connections');
  await click('Done');
  await click('What is isolated?');
  await see('What a mirror isolates');
  await fits();
  await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).last().click();
  // A site without a company-managed project can run the whole flow on a temporary pair.
  await click('Sample project');
  await click('Create sample');
  await page.getByRole('switch').click();
  await see('Checks passed');
  const [pair] = (await cli('list')).filter(s => !s.sourceRow);
  assert.equal(pair.pair,true);
  assert.equal((await cli('report',pair.key)).space.tested,true);
  await click('Deploy changes');
  await page.getByRole('dialog').getByRole('button',{name:'Deploy to ' + pair.source}).click();
  await see('Verified on ' + pair.source);
  await click('End demo');
  await page.getByRole('dialog').getByRole('button',{name:'End demo'}).click();
  await button('Mirror a Jira project').waitFor();
  assert.deepEqual(await cli('list'),[]);
  await click('Quick Start');
  await page.getByRole('dialog').getByRole('button',{name:'Mirror a Jira project'}).click();
  await page.getByRole('combobox',{name:'Source project'}).selectOption('PLAT');
  await page.getByRole('combobox',{name:'Work items'}).selectOption('ticket');
  await page.getByLabel(/Work item key/).fill('OPS-12');
  await see('Enter a work item key from PLAT.');
  await page.getByLabel(/Work item key/).fill('plat-13');
  await see('Copy 1 work item');
  const status = page.locator('.plan-status[role=status]');
  const idle = await status.boundingBox();
  assert.ok(idle.height > 0);
  assert.equal(await status.textContent(), '');
  await page.route('**/__preview', async route => {
    if (route.request().postDataJSON().op !== 'apply') return route.continue();
    await route.fulfill({json:{errorMessage:'Preview failed. Try again.'}});
  });
  await click('Create space');
  await see('Preview failed. Try again.');
  assert.equal(await status.textContent(), '');
  assert.equal(await status.locator('span').count(), 0);
  assert.equal((await status.boundingBox()).height, idle.height);
  await page.unroute('**/__preview');
  await page.getByLabel(/Work item key/).fill('PLAT-12');
  await page.getByText('Preview failed. Try again.').waitFor({state:'hidden'});
  // The server completed a setup step but the browser missed the response.
  await page.route('**/__preview',async route => {
    if (route.request().postDataJSON().op !== 'resume') return route.continue();
    await route.fetch();
    await route.abort();
  });
  await stableClick(button('Create space'),'apply');
  await see('Setup is saved. Resume this mirror to continue.');
  await page.unroute('**/__preview');
  await page.reload();
  await click('Resume setup');
  await page.getByRole('switch').waitFor();
  await button('PLAT-12').waitFor();
  await page.route('**/__preview',async route => {
    if (route.request().postDataJSON().op !== 'report') return route.continue();
    const response=await route.fetch();
    const report=await response.json();
    report.space.surveyWarning='No Jira survey was created. Recreate it under Surveys.';
    await route.fulfill({response,json:report});
  });
  await click('Refresh');
  await see('No Jira survey was created. Recreate it under Surveys.');
  assert.equal(await page.getByText(/Last deployment verified/).count(),0);
  await page.unroute('**/__preview');
  assert.equal((await cli('list')).length,1);
  assert.equal((await cli('list'))[0].source,'PLAT');
  await closeSpace();
  await assert.rejects(cli('quick','--yes'),/work item key/);
  const agent = await cli('quick','PLAT-12','--yes');
  assert.equal(agent.source,'PLAT');
  assert.equal(agent.mirror,true);
  const directory = await mkdtemp(join(tmpdir(), 'scratchspace-'));
  try {
    const file = join(directory, 'story.yml');
    await writeFile(file, await cliText('workflow', agent.key, '--proposed'));
    await cli('apply', agent.key, file, '--yes');
    await cli('test', agent.key, '--yes');
  } finally { await rm(directory, { recursive: true }); }
  await page.reload();
  await see(agent.key);
  await click(agent.name);
  await see('Checks passed');
  assert.equal(await page.getByRole('switch').isChecked(), true);
  assert.equal((await cli('report',agent.key)).space.sourceItem,'PLAT-12');
  const changes = await cli('compare',agent.key,'workflows');
  assert.match(changes.detail.right,/Code Review/);
  const item = (await cli('report',agent.key)).items[0];
  assert.equal((await cli('inspect',agent.key,item.id)).status,'Done');
  await click('Definition');
  await click('Fresh mirror');
  assert.equal(await page.getByLabel('Space name').inputValue(),agent.name+'-copy');
  await click('Cancel');
  await see('Checks passed');
  await stableClick(button('Changes'),'compare');
  await click('Share with team');
  await click('Stop sharing');
  await button('Share with team').waitFor();
  await page.locator('.change-row').first().click();
  await page.locator('.cm-mergeView').waitFor();
  assert.equal(await page.locator('.cm-content[contenteditable=true]').count(),0);
  await page.setViewportSize({width:375,height:812});
  await page.locator('.cm-mergeView').waitFor({state:'hidden'});
  await fits();
  await cli('destroy',agent.key,'--yes');
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.reload();
  await click('Start from YAML');
  await page.getByLabel('YAML definition').fill('name: incident-lab\nttl: 2h\nseed: {scenario: incident-triage}');
  assert.match(await page.getByLabel('YAML definition').inputValue(), /scenario: incident-triage/);
  await click('Form');
  await click('Save definition');
  await button('Saved').waitFor();
  await click('Create space');
  await click('Run keyword rule');
  await see('3 of 4 classified correctly');
  assert.equal(await page.locator('tr.mismatch').count(), 1);
  await click('Run impact rule');
  await see('4 of 4 classified correctly');
  await page.setViewportSize({ width: 375, height: 812 });
  await fits();
  await click('Extend');
  await click('Extend space');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await closeSpace();
  await fits();
  await page.setViewportSize({ width: 1000, height: 780 });
  await click('Definitions');
  await click('Use definition');
  await click('Create space');
  await click('Definition');
  await click('Duplicate');
  assert.equal(await page.getByLabel('Space name').inputValue(), 'incident-lab-copy');
  await click('Cancel');
  await closeSpace();

  await click('Mirror a Jira project');
  await page.getByRole('combobox', { name: /Source project/ }).selectOption('PLAT');
  await page.getByRole('combobox', { name: /Work items/ }).selectOption('query');
  await click('Add check');
  await see('Create a project mirroring PLAT');
  const messages = [];
  const long = 'Copying screens · ' + 'a very long progress message '.repeat(6);
  await page.route('**/__preview', async route => {
    const op = route.request().postDataJSON().op;
    if (op !== 'resume') return route.continue();
    const response = await route.fetch();
    const row = await response.json();
    if (row.step === 'configure') row.progress = long;
    messages.push(await status.evaluate(el => ({
      label:el.textContent, width:parseFloat(el.querySelector('span').style.width),
      ellipsis:el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis',
      height:el.offsetHeight,
    })));
    await route.fulfill({response,json:row});
  });
  await click('Create space');
  await see('1 of 1 passed');
  await page.unroute('**/__preview');
  assert.equal(messages[0].label,'Reading project settings');
  assert.ok(messages.some(m => m.label === long && m.ellipsis));
  assert.ok(messages.some(m => m.label === 'Copying components'));
  assert.equal(messages.at(-1).label,'Copying work items');
  assert.ok(messages.every((m,i) => m.height === idle.height && (!i || m.width > messages[i-1].width)));
  await click('Deploy changes');
  await see('No deployable settings have changed since the last sync.');
  await page.getByRole('dialog').getByRole('button',{name:'Close'}).last().click();
  await stableClick(button('Refresh'),'report');
  await stableClick(page.getByRole('switch'),'change');
  await see('Checks passed');
  await stableClick(page.getByRole('switch'),'change');
  assert.equal(await page.getByRole('switch').isChecked(),false);
  await stableClick(page.getByRole('switch'),'change');
  // A slow report on return must not intercept the user's first Deploy click.
  let finishReport;
  const slow = new Promise(resolve => { finishReport = resolve; });
  await page.route('**/__preview',async route => {
    if (route.request().postDataJSON().op === 'report') await slow;
    await route.continue();
  });
  await page.reload();
  await button('Deploy changes').waitFor();
  assert.ok(await button('Deploy changes').isEnabled());
  await click('Deploy changes');
  await button('Deploy to PLAT').waitFor();
  finishReport();
  await click('Cancel');
  await see('Checks passed');
  await page.unroute('**/__preview');
  const [mirror] = (await cli('list')).filter(s=>s.mirror);
  assert.deepEqual((await cli('deploy',mirror.key)).parts,['workflows']);
  await stableClick(button('Save'),'save');
  await button('Saved').waitFor();
  await stableClick(button('Deploy changes'),'deployPlan');
  const workflows = page.getByLabel(/Workflows.*Replace project scheme/);
  await workflows.uncheck();
  assert.ok(await button('Deploy to PLAT').isDisabled());
  await workflows.check();
  // Lose the client after the first confirmed server-side checkpoint.
  const checkpoint = new Promise(resolve => {
    page.route('**/__preview',async route => {
      if (route.request().postDataJSON().op !== 'deploy') return route.continue();
      const response = await route.fetch();
      assert.ok((await response.json()).releasing);
      resolve();
      await route.abort();
    });
  });
  await click('Deploy to PLAT');
  await checkpoint;
  await page.unroute('**/__preview');
  await page.reload();
  await click('Resume deployment');
  await stableClick(button('Deploy to PLAT'),'deploy');
  await page.getByText(/Last deployment verified on PLAT/).waitFor();
  assert.deepEqual((await cli('deploy',mirror.key,'--yes')).parts,[]);
  await stableClick(page.getByRole('switch'),'change');
  assert.equal(await page.getByRole('switch').isChecked(),false);
  await click('Deploy changes');
  assert.ok(await button('Deploy to PLAT').isDisabled());
  await page.getByLabel('I approve moving these items on PLAT').check();
  await click('Deploy to PLAT');
  await page.getByRole('dialog').waitFor({state:'hidden'});
  assert.deepEqual((await cli('deploy',mirror.key)).parts,[]);
  await click('Watch');
  assert.equal(await page.getByLabel(/Automation rules/).count(),0);
  await page.getByLabel('Screens',{exact:true}).uncheck();
  await click('Apply');
  await page.getByRole('dialog').waitFor({state:'hidden'});
  assert.deepEqual((await cli('report',mirror.key)).space.watch,['workflows','types','permissions','components','versions','forms']);
  await closeSpace();

  await click('Definitions');
  const download = page.waitForEvent('download');
  await click('Download settings');
  assert.match((await download).suggestedFilename(),/-settings.yml$/);
  await page.locator('header').getByRole('button',{name:'Spaces',exact:true}).click();

  // Exercise real links without sending any browser traffic to the providers.
  await page.context().route(/^https:\/\/(bitbucket\.org|github\.com)\//, route =>
    route.fulfill({contentType:'text/plain',body:'Token settings'}));
  const settings = page.getByRole('link',{name:'Open token settings',exact:true});
  async function checkSettingsLink(url) {
    await settings.waitFor();
    assert.equal(await settings.getAttribute('href'),url);
    assert.equal(await settings.getAttribute('target'),'_blank');
    assert.ok(await settings.evaluate(link => !link.closest('label') &&
      link.getBoundingClientRect().top >= document.getElementById('token-instructions').getBoundingClientRect().bottom &&
      getComputedStyle(link).textDecorationLine.includes('underline')));
    const popup = page.waitForEvent('popup');
    await settings.click();
    const tab = await popup;
    await tab.waitForLoadState();
    assert.equal(tab.url(),url);
    await tab.close();
  }
  await click('Repository connections');
  await checkSettingsLink('https://bitbucket.org/dashboard/repositories');
  assert.equal(await page.getByLabel('Authorize with').count(),0);
  assert.equal(await page.getByText(/browser approval|OAuth consumer/i).count(),0);
  await page.getByLabel('Repository host').selectOption('github');
  assert.equal(await page.getByLabel('Jira source project').count(),0);
  await page.getByLabel('Private repository').fill('team/config');
  await checkSettingsLink('https://github.com/settings/personal-access-tokens/new?name=ScratchSpace&description=Commits+saved+ScratchSpace+configurations&target_name=team&expires_in=90&contents=write');
  await page.getByLabel('Fine-grained access token').fill('github_pat_' + 'a'.repeat(40));
  await click('Connect repository');
  await see('GitHub · Access token');
  await click('Disconnect');
  await button('Disconnect').waitFor({state:'hidden'});
  await page.getByLabel('Repository host').selectOption('bitbucket');
  assert.equal(await page.getByLabel('Private repository').getAttribute('placeholder'),'acme/team-config');
  await page.getByLabel('Private repository').fill('bitbucket.org/one-atlas-xldc/test1.git');
  await checkSettingsLink('https://bitbucket.org/one-atlas-xldc/test1/admin/access-tokens');
  await page.getByLabel('Private repository').fill('bitbucket.org/team/config.git');
  assert.ok(await button('Connect repository').isDisabled());
  await page.getByLabel('Repository access token').fill('ATATT3xFfGF0' + 'x'.repeat(30));
  await see('This is a personal Atlassian API token. Create a repository access token in Bitbucket instead.');
  assert.ok(await button('Connect repository').isDisabled());
  await page.getByLabel('Repository access token').fill('ATCTT3xFfGN0' + 'x'.repeat(40));
  await click('Connect repository');
  await see('team/config');
  await see('Bitbucket · Access token');
  assert.equal(await page.getByLabel('Repository access token').inputValue(),'');
  await checkSettingsLink('https://bitbucket.org/team/config/admin/access-tokens');
  assert.equal(await page.getByLabel('Authorize with').count(),0);
  await click('Done');
  const recipes = await mkdtemp(join(tmpdir(), 'scratchspace-recipe-'));
  try {
    const recipe = join(recipes,'agent.yml'), workflow = join(recipes,'review.yml');
    await writeFile(recipe,'name: agent-mirror\nmirror: OPS\nseed: {jql: key = OPS-3, limit: 1}\n');
    const space = await cli('create',recipe,'--yes');
    const first = await cli('save',space.key,'--yes');
    assert.ok(first.sync.committed);
    assert.equal(first.sync.provider,'bitbucket');
    assert.match(first.sync.url,/^https:\/\/bitbucket\.org\/team\/config\/commits\/[a-f0-9]{40}$/);
    const other = await cli('quick','PLAT-12','--yes');
    const separate = await cli('save',other.key,'--yes');
    assert.match(separate.sync.branch,/^scratch\/PLAT-12-/);
    assert.equal((await cli('save',space.key,'--yes')).sync.sha,first.sync.sha);
    await cli('destroy',other.key,'--yes');
    await writeFile(workflow,await cliText('workflow',space.key,'--proposed'));
    await cli('apply',space.key,workflow,'--yes');
    await cli('test',space.key,'--yes');
    await page.reload();
    await click(space.name);
    await stableClick(button('Save'),'save');
    await button('Committed').waitFor();
    assert.match(await button('View commit').getAttribute('title'),/team\/config.*scratch\/OPS-3/);
    await button('Open pull request').waitFor();
    await see('Bitbucket');
    const sync = (await cli('save',space.key,'--yes')).sync;
    assert.notEqual(sync.sha,first.sync.sha);
    assert.equal(sync.committed,false);
    assert.equal(sync.branch,first.sync.branch);
    const preview = await cli('deploy',space.key,'--only=workflows');
    await assert.rejects(cli('deploy',space.key,'--yes'),/planId/);
    await assert.rejects(cli('deploy',space.key,'--plan=' + preview.planId,'--yes'),/planId/);
    const result = await cli('deploy',space.key,'--only=workflows','--plan=' + preview.planId,'--yes');
    assert.equal(result.deployed.source,'OPS');
    await page.reload();
    await page.getByText(/Last deployment verified on OPS/).waitFor();
    await closeSpace();
    await page.locator('.recoveries summary').click();
    await page.locator('.recoveries .row').filter({hasText:'OPS'}).getByRole('button').click();
    await page.getByLabel(/Move affected Code Review/).check();
    await click('Restore OPS');
    await page.getByText(/Restored 1 setting on OPS/).waitFor();
  } finally { await rm(recipes,{recursive:true}); }

  await click('Start from YAML');
  await page.getByLabel('YAML definition').fill('name: bad\nunsupported: true');
  assert.equal(await button('Create space').isDisabled(), true);
  await page.locator('input[type=file]').setInputFiles({
    name: 'example.yml', mimeType: 'text/yaml', buffer: Buffer.from('name: from-file\nttl: 3h\n'),
  });
  await click('Form');
  assert.equal(await page.getByLabel('Space name').inputValue(), 'from-file');
  assert.equal(await status.textContent(), '');
  await stableClick(button('Create space'),'apply');
  await see('No work items yet. Create one in Jira, then refresh.');
  const fresh = (await cli('list')).find(s => s.name === 'from-file');
  await stableClick(button('Save'),'save');
  await button('Committed').waitFor();
  const linked = await cli('save',fresh.key,'--yes');
  assert.equal(linked.sync.committed,false);
  assert.ok(linked.sync.branch.startsWith('scratch/' + fresh.key + '-'));
  assert.ok((await button('View commit').getAttribute('title')).includes(linked.sync.branch));
  await click('Committed');
  await button('Up to date').waitFor();
  await click('Repository connections');
  await see('Bitbucket · Access token');
  assert.equal(await page.getByLabel('Private repository').inputValue(),'team/config');
  await checkSettingsLink('https://bitbucket.org/team/config/admin/access-tokens');
  await click('Disconnect');
  await button('Disconnect').waitFor({state:'hidden'});
  await click('Done');
  await click('Save');
  await button('Saved').waitFor();
  assert.equal(await button('View commit').count(),0);
  await closeSpace();

  // Jira embeds the app in a sandbox. In that case the anchor must use router.open.
  await page.route('**/host',route => route.fulfill({contentType:'text/html',
    body:'<iframe src="/" sandbox="allow-scripts allow-same-origin" width="1000" height="750"></iframe>'}));
  await page.route(/forge_bridge|@forge\/bridge/,route => route.fulfill({contentType:'application/javascript',
    body:`export const view = {theme:{enable:async () => {}}};
      export const router = {open:async url => { window.parent.opened = url; }};
      export const invoke = (op,input) => fetch('/__preview',{method:'POST',body:JSON.stringify({op,input})}).then(r => r.json());
      export default {view,router,invoke};`}));
  await page.goto(server.resolvedUrls.local[0] + 'host');
  const frame = page.frameLocator('iframe');
  await frame.getByRole('button',{name:'Repository connections'}).click();
  await frame.getByLabel('Private repository').fill('https://bitbucket.org/one-atlas-xldc/test1.git');
  const embeddedLink = frame.getByRole('link',{name:'Open token settings'});
  await embeddedLink.click();
  await page.waitForFunction(() => window.opened === 'https://bitbucket.org/one-atlas-xldc/test1/admin/access-tokens');
  await frame.getByLabel('Repository host').selectOption('github');
  await frame.getByLabel('Private repository').fill('team/config');
  await embeddedLink.press('Enter');
  await page.waitForFunction(() => window.opened.startsWith('https://github.com/settings/personal-access-tokens/new?') &&
    window.opened.includes('target_name=team'));
  assert.deepEqual(errors, []);
  console.log('Browser walkthrough passed for the sample pair, repository connections, CLI, triage, lifecycle, mirrors and YAML import.');
} finally {
  await browser?.close();
  await server.close();
}
