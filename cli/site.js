import { jiraClient, readResponse } from '../src/jira.js';

export function adminSite() {
  const { MY_URL, MY_EMAIL, ATLASSIAN_API_TOKEN } = process.env;
  const origin = new URL(MY_URL).origin;
  if (!MY_EMAIL || !ATLASSIAN_API_TOKEN || !origin.endsWith('.atlassian.net') || !origin.startsWith('https:'))
    throw Error('Set MY_URL, MY_EMAIL and ATLASSIAN_API_TOKEN for a development site.');
  const headers = {
    Authorization: 'Basic ' + Buffer.from(MY_EMAIL + ':' + ATLASSIAN_API_TOKEN).toString('base64'),
    Accept: 'application/json', 'Content-Type': 'application/json',
  };
  let tenant;
  async function request(method, path, body) {
    if (path.startsWith('/forms/')) {
      tenant ||= await request('GET','/_edge/tenant_info');
      path = '/gateway/api/jira/forms/cloud/' + encodeURIComponent(tenant.cloudId) + path.slice(6);
    }
    const url = new URL(path, origin);
    if (url.origin !== origin) throw Error('Unexpected Jira host.');
    const response = await fetch(url, {
      headers, method, redirect: 'manual', body: body && JSON.stringify(body), signal: AbortSignal.timeout(40000),
    });
    if (process.env.TRACE) console.log(method, url.pathname, response.status);
    return readResponse(response);
  }
  return { request, jira: jiraClient(request), origin };
}
