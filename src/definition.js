import YAML from 'yaml';

const HOUR = 3600000;
export const MAX_ITEMS = 25;
export const schemes = ['workflows', 'screens', 'types', 'permissions'];
export const resources = ['components','versions','forms','features'];
export const standardWatch = [...schemes, ...resources];
export const categories = [...standardWatch, 'automation'];
export const watching = (def, type) => def.watch || standardWatch.filter(k => k !== 'features' || type === 'software');
export function sourceItem(def) {
  const key = def.seed?.jql?.match(/^key\s*=\s*([A-Z][A-Z0-9]+-\d+)$/i)?.[1]?.toUpperCase();
  return key?.startsWith(def.mirror + '-') ? key : undefined;
}

export function watchList(value) {
  requireThat(Array.isArray(value) && value.length && value.every(k => categories.includes(k)),
    'Choose at least one supported setting to watch.');
  return categories.filter(k => value.includes(k));
}

export const DEMO = 'incident-triage';

export function requireThat(ok, message) {
  if (!ok) throw new Error(message);
}

export function duration(ttl) {
  const m = /^([1-9]\d{0,2})([hd])$/.exec(ttl);
  const ms = m && Number(m[1]) * HOUR * (m[2] === 'd' ? 24 : 1);
  requireThat(ms && ms <= 30 * 24 * HOUR, 'Use a lifetime from 1h to 30d, such as 12h or 2d.');
  return ms;
}

export function validName(name) {
  requireThat(typeof name === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(name),
    'Use a name up to 40 characters, starting with a lowercase letter. Digits and dashes are allowed.');
  return name;
}

function fields(value, allowed, label) {
  requireThat(value && typeof value === 'object' && !Array.isArray(value), 'Expected a mapping for ' + label + '.');
  const unknown = Object.keys(value).find(key => !allowed.includes(key));
  requireThat(unknown === undefined, 'Unknown ' + label + ' field "' + unknown + '".');
}

function string(value, label, max) {
  requireThat(typeof value === 'string' && value.trim() && value.length <= max,
    label + ' must contain 1–' + max + ' characters.');
  return value.trim();
}

// Accept a condition, never a clause that can escape the enclosing project constraint.
export function condition(value) {
  const query = string(value, 'JQL', 500);
  let depth = 0;
  let quote = '';
  let plain = '';
  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    if (quote && ch === '\\') i++;
    else if (quote) { if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") quote = ch;
    else {
      plain += ch;
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      requireThat(depth >= 0, 'Unbalanced JQL parentheses.');
    }
  }
  requireThat(!quote && !depth && !/\border\s+by\b/i.test(plain),
    'Enter a balanced JQL condition without ORDER BY.');
  return query;
}

function seedOf(seed, mirror) {
  if ('scenario' in seed) {
    fields(seed, ['scenario'], 'scenario');
    requireThat(seed.scenario === DEMO && !mirror, 'The incident-triage scenario needs a fresh Kanban project.');
    return { scenario: DEMO };
  }
  if ('items' in seed) {
    fields(seed, ['items'], 'fixture');
    requireThat(Array.isArray(seed.items) && seed.items.length > 0 && seed.items.length <= MAX_ITEMS,
      'Provide between 1 and 25 work items.');
    return { items: seed.items.map(item => {
      fields(item, ['summary', 'description'], 'item');
      const summary = string(item.summary, 'Summary', 250);
      return item.description === undefined ? { summary } :
        { summary, description: string(item.description, 'Description', 3000) };
    }) };
  }
  fields(seed, ['jql', 'limit', 'asOf', 'withhold'], 'seed');
  requireThat(mirror, 'Choose a Jira project before adding a JQL seed.');
  const { limit = 10, asOf = 'current', withhold = [] } = seed;
  requireThat(Number.isInteger(limit) && limit >= 1 && limit <= MAX_ITEMS, 'Seed limit must be between 1 and 25.');
  requireThat(['created', 'current'].includes(asOf), 'Use created or current for asOf.');
  requireThat(Array.isArray(withhold) && withhold.every(field => ['labels', 'priority'].includes(field)),
    'You can withhold priority and labels.');
  return { jql: condition(seed.jql), limit, asOf, withhold: [...new Set(withhold)].sort() };
}

export function parseDefinition(yaml) {
  requireThat(typeof yaml === 'string' && yaml.length <= 24000, 'Provide up to 24,000 characters of YAML.');
  const raw = YAML.parse(yaml, { maxAliasCount: 0 });
  fields(raw, ['version', 'name', 'ttl', 'mirror', 'seed', 'checks', 'watch'], 'definition');
  const { version = 1, name, ttl = '1d', checks = [] } = raw;
  requireThat(version === 1, 'This app supports definition version 1.');
  validName(name);
  requireThat(typeof ttl === 'string', 'Use a duration such as 2h or 7d.');
  duration(ttl);
  const def = { version, name, ttl };
  if (raw.mirror !== undefined) {
    const key = string(raw.mirror, 'Mirror key', 10).toUpperCase();
    requireThat(/^[A-Z][A-Z0-9]{1,9}$/.test(key), 'Use a Jira project key such as PLAT.');
    def.mirror = key;
  }
  if (raw.watch !== undefined) {
    requireThat(def.mirror, 'Only a project mirror can watch settings.');
    def.watch = watchList(raw.watch);
  }
  if (raw.seed !== undefined) {
    fields(raw.seed, ['scenario', 'items', 'jql', 'limit', 'asOf', 'withhold'], 'seed');
    def.seed = seedOf(raw.seed, def.mirror);
  }
  requireThat(Array.isArray(checks) && checks.length <= 6, 'Provide a list of up to six checks.');
  const names = new Set();
  if (checks.length) def.checks = checks.map(check => {
    fields(check, ['name', 'jql', 'expect'], 'check');
    const name = string(check.name, 'Check name', 80);
    requireThat(!names.has(name), 'Give each check a distinct name.');
    names.add(name);
    requireThat(Number.isInteger(check.expect) && check.expect >= 0 && check.expect <= 100,
      'Expect an exact match count between 0 and 100.');
    return { name, jql: condition(check.jql), expect: check.expect };
  });
  return def;
}

export const printDefinition = def => YAML.stringify(def, { lineWidth: 0 });
