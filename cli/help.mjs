// Every command in one table. It drives the overview, `scratchspace help <command>`,
// the --yes rule and completions, so they cannot drift apart.
const yes = ['--yes', 'Confirm the change'];
const groups = {
  Session: {
    login: { summary: 'Sign in to Atlassian in the browser',
      about: 'Opens the Atlassian consent page and keeps the session on this computer. ScratchSpace never asks for a password or an API token.' },
    logout: { summary: "Remove this computer's saved sign-in",
      about: 'Deletes only the ScratchSpace session files. To withdraw the consent itself, remove ScratchSpace under Connected apps in your Atlassian account settings.' },
    whoami: { summary: 'Show your name, role, site and limits',
      options: [['--sources', 'Also list the sources enabled for you and your role']] },
    doctor: { summary: 'Check the setup and explain what to fix',
      about: 'Checks Node.js, the sign-in, the tools a site admin exposed and access to Jira. It never opens a browser.' },
  },
  Create: {
    quick: { args: '<work-item>', summary: "Mirror a work item's project for two hours", change: true,
      about: 'Copies the project settings into a new isolated project and copies that one work item.',
      examples: ['scratchspace quick PLAT-12 --yes'] },
    plan: { args: '<recipe.yml>', summary: 'Preview a space definition' },
    create: { args: '<recipe.yml>', summary: 'Create a space from a definition', change: true },
    resume: { args: '<key>', summary: 'Continue an interrupted setup', change: true },
  },
  Inspect: {
    list: { summary: 'List the spaces you can see' },
    report: { args: '<key>', summary: 'Show checks and copied work items',
      options: [['--details', 'Include issue text and project resources']] },
    compare: { args: '<key> [change]', summary: 'Compare the copy with the live source',
      about: 'Lists what differs from the source. Name one change to print its diff.',
      examples: ['scratchspace compare SXAB12CD', 'scratchspace compare SXAB12CD workflows'] },
    workflow: { args: '<key>', summary: "Print the copy's workflow as YAML",
      options: [['--proposed', 'Print it with the Code Review step added']] },
    inspect: { args: '<key> <item>', summary: 'List transitions of a copied work item',
      about: 'Takes a work item ID from scratchspace report.' },
  },
  'Change and test': {
    change: { args: '<key> on|off', summary: 'Turn the Code Review step on or off', change: true },
    apply: { args: '<key> <workflow.yml>', summary: 'Apply workflow YAML to the copy', change: true,
      about: 'Use --add-status only with approval. The global status survives cleanup.',
      options: [['--add-status', 'Create the global Code Review status if missing']] },
    test: { args: '<key>', summary: 'Walk the copied item through the workflow', change: true },
    move: { args: '<key> <item> <transition>', summary: 'Move a copied work item', change: true,
      options: [['--from=<status>', 'The status the item is in now']],
      examples: ['scratchspace move SXAB12CD 10042 31 --from="In Progress" --yes'] },
    watch: { args: '<key> <categories>', summary: 'Choose the settings Save and Deploy read', change: true,
      about: 'Categories: workflows, screens, types, permissions, components, versions, forms, features.',
      examples: ['scratchspace watch SXAB12CD workflows,screens,components --yes'] },
    scan: { args: '<key>', summary: 'Refresh the Automation inventory', change: true },
  },
  'Save and deploy': {
    save: { args: '<key>', summary: 'Save and commit to the connected repository', change: true,
      about: 'Saves the definition and current settings of a new Kanban project or a mirror. With a site repository connected, Save commits changed files on the space’s branch and prints the commit link.' },
    deploy: { args: '<key>', summary: 'Preview, then deploy changes to the source',
      about: 'Without --yes it prints a preview and a plan ID. Repeat the command with that --plan and --yes to deploy exactly that preview to the project the copy was made from.',
      options: [['--only=<keys>', 'Only these changes, e.g. workflows,components/123'],
        ['--plan=<plan-id>', 'The plan ID from the preview'], ['--yes', 'Deploy. Requires --plan.'],
        ['--include-permissions', 'Also confirm a permission scheme change'],
        ['--restore-review', 'Confirm reversing a deployed Code Review step']],
      examples: ['scratchspace deploy SXAB12CD --only=workflows', 'scratchspace deploy SXAB12CD --only=workflows --plan=<plan-id> --yes'] },
  },
  Lifecycle: {
    extend: { args: '<key> <duration>', summary: 'Keep a space longer', change: true, examples: ['scratchspace extend SXAB12CD 2h --yes'] },
    destroy: { args: '<key>', summary: 'Move a space to Jira trash', change: true,
      about: 'Removes the copy, or both projects of a sample pair. Deployed settings and saved definitions stay.' },
  },
  Setup: {
    completion: { args: 'bash|zsh|fish', summary: 'Print a shell completion script',
      examples: ['scratchspace completion bash >> ~/.bashrc', 'scratchspace completion zsh > "${fpath[1]}/_scratchspace"',
        'scratchspace completion fish > ~/.config/fish/completions/scratchspace.fish'] },
    skill: { summary: 'Print the skill file for coding agents',
      examples: ['mkdir -p .claude/skills/scratchspace',
        'scratchspace skill > .claude/skills/scratchspace/SKILL.md'] },
    version: { summary: 'Print the CLI version' },
  },
};

export const spec = Object.fromEntries(Object.values(groups).flatMap(Object.entries));
export const commands = [...Object.keys(spec), 'help'];
export const changes = commands.filter(name => spec[name]?.change);

const global = [['--json', 'Print JSON, also in a terminal'], ['--preview', 'Use the local preview server from npm run dev'],
  ['--no-color', 'Print without colour (or set NO_COLOR)'], ['-h, --help', 'Show help for a command'], ['-v, --version', 'Print the version']];
const rows = (list, width) => list.map(([left, right]) => '  ' + left.padEnd(width) + '  ' + right);
const wrap = (text, width = 78) => text.split(' ').reduce((lines, word) => {
  const last = lines.at(-1);
  if (last !== undefined && (last + ' ' + word).length <= width) lines[lines.length - 1] = last + ' ' + word;
  else lines.push(word);
  return lines;
}, []);
const environment = [['SCRATCHSPACE_ENVIRONMENT', 'development, staging or production'],
  ['SCRATCHSPACE_CONFIG_DIR', 'Where the sign-in is kept'], ['SCRATCHSPACE_APP_ID', 'Use another registration of the app'],
  ['SCRATCHSPACE_PREVIEW_URL', 'The local preview server for --preview']];
const signature = name => (name + ' ' + (spec[name].args || '')).trim();

export function usage(name) {
  if (!name) {
    const width = Math.max(...Object.keys(spec).map(n => signature(n).length));
    return ['Usage: scratchspace <command> [options]', '',
      'Test Jira configuration changes in a disposable copy, then deploy what passed.',
      ...Object.entries(groups).flatMap(([title, entries]) =>
        ['', title, ...rows(Object.keys(entries).map(n => [signature(n), spec[n].summary]), width)]),
      '', 'Options', ...rows([['--yes', 'Confirm a change. Every change needs it.'], ...global], width),
      '', 'Environment', ...rows(environment, width),
      '', 'Run scratchspace help <command> for its options and examples.',
      'Output is readable in a terminal, and JSON when piped or with --json.',
      'Exit codes: 0 success, 1 error, 2 a deployment with changes Jira refused.',
    ].join('\n');
  }
  const { args, summary, about, options = [], examples = [], change } = spec[name];
  const own = [...options, ...(change && !options.some(([flag]) => flag === '--yes') ? [yes] : [])];
  const width = Math.max(...[...own, ...global].map(([flag]) => flag.length));
  return ['Usage: scratchspace ' + name + (args ? ' ' + args : '') + ' [options]', '', summary + '.',
    ...(about ? ['', ...wrap(about)] : []),
    ...(own.length ? ['', 'Options', ...rows(own, width)] : []),
    '', 'Global options', ...rows(global, width),
    ...(examples.length ? ['', 'Examples', ...examples.map(e => '  ' + e)] : []),
  ].join('\n');
}
