// Pure repository helpers shared by Forge, the browser and the CLI.
// A token never appears here. Links are built from validated names only.
export const providers = { bitbucket:'Bitbucket', github:'GitHub' };
// Two plain path segments. A dot segment could redirect an API path.
export const repositoryName = /^(?!\.+\/)[\w.-]+\/(?!\.+$)[\w.-]+$/;
// Store the relative path used by the API, even when copied from a clone
// address. The caller still validates both segments before making a request.
export function repositoryPath(provider, input) {
  if (typeof input !== 'string') return '';
  const host = provider === 'bitbucket' ? /^(?:https:\/\/)?bitbucket\.(?:org|com)\//i : /^(?:https:\/\/)?github\.com\//i;
  return input.trim().replace(host, '').replace(/^\/|\/$/g, '').replace(/\.git$/i, '');
}
export const bitbucketPathHint = 'Enter the path after bitbucket.org/, such as acme/team-config.';
export const scratchBranch = /^scratch\/[A-Z0-9-]+-[a-f0-9]+$/;
const web = { bitbucket:'https://bitbucket.org/', github:'https://github.com/' };

export const commitUrl = (provider, repo, sha) =>
  web[provider] + repo + (provider === 'bitbucket' ? '/commits/' : '/commit/') + sha;
// Opens the provider's own form. ScratchSpace never creates or merges a pull request.
export const pullRequestUrl = (provider, repo, branch) => provider === 'bitbucket'
  ? web.bitbucket + repo + '/pull-requests/new?source=' + branch + '&t=1'
  : web.github + repo + '/compare/main...' + branch + '?quick_pull=1';
// GitHub pre-fills the token form except the repository, which the admin picks.
const githubToken = owner => new URLSearchParams({ name:'ScratchSpace', description:'Commits saved ScratchSpace configurations',
  ...(owner && { target_name:owner }), expires_in:'90', contents:'write' });
export function tokenPage(provider, repo) {
  const name = repositoryPath(provider,repo);
  const valid = repositoryName.test(name);
  if (provider === 'bitbucket') return web.bitbucket + (valid ? name + '/admin/access-tokens' : 'dashboard/repositories');
  return web.github + 'settings/personal-access-tokens/new?' + githubToken(valid && name.split('/')[0]);
}

const name = '(?!\\.+/)[\\w.-]+/(?!\\.+/)[\\w.-]+', branch = 'scratch/[A-Z0-9-]+-[a-f0-9]+';
const pages = [
  'https://bitbucket\\.org/dashboard/repositories',
  'https://github\\.com/settings/personal-access-tokens/new\\?name=ScratchSpace&[\\w=&%.+-]{0,300}',
  'https://github\\.com/' + name + '/commit/[a-f0-9]{40}',
  'https://github\\.com/' + name + '/compare/main\\.\\.\\.' + branch + '\\?quick_pull=1',
  'https://bitbucket\\.org/' + name + '/commits/[a-f0-9]{40}',
  'https://bitbucket\\.org/' + name + '/pull-requests/new\\?source=' + branch + '&t=1',
  'https://bitbucket\\.org/' + name + '/admin/access-tokens',
].map(pattern => new RegExp('^' + pattern + '$'));
// The browser opens only these pages, whatever a stored record contains.
export const trustedPage = url => typeof url === 'string' && pages.some(page => page.test(url));

// Accept repository-scoped credentials only. A personal Atlassian API token or
// a classic GitHub token reaches far beyond one repository.
export function tokenProblem(provider, token) {
  if (typeof token !== 'string' || !/^[\x21-\x7e]{20,500}$/.test(token)) return 'Paste the access token without spaces.';
  if (provider === 'bitbucket') {
    // Atlassian prefixes: ATAT API token, ATBB app password, ATCT access token.
    if (/^ATAT/.test(token)) return 'This is a personal Atlassian API token. Create a repository access token in Bitbucket instead.';
    if (/^ATBB/.test(token)) return 'Bitbucket app passwords no longer work. Create a repository access token instead.';
  } else if (!/^github_pat_/.test(token)) return 'Use a fine-grained GitHub token limited to this repository.';
  return null;
}
