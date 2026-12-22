# scratchspace

Test Jira configuration changes in a disposable copy before they reach the
live project, from your terminal or a coding agent.

`scratchspace` is the command-line client for **ScratchSpace**, a Forge app for
Jira Cloud. It mirrors a company-managed project into a temporary `SX…`
project with its own workflows, screens, work types and permissions, runs
checks on copied work items, compares the copy with the live source and
deploys only what you approve. The copy expires by itself.

```console
$ scratchspace quick PLAT-12 --yes
  Reading project settings…
  Creating the isolated project…
  Copying work items…
✓ review-plat-12  SXAB12CD  mirror of PLAT  ready  expires in 2h

$ scratchspace change SXAB12CD on --yes && scratchspace test SXAB12CD --yes
✓ review-plat-12  SXAB12CD  mirror of PLAT  ready  expires in 2h
  Code Review on · checks passed

$ scratchspace deploy SXAB12CD --only=workflows
Deployment preview  SXAB12CD → PLAT
  • workflows          Replace project scheme
Next  scratchspace deploy SXAB12CD --only=workflows --plan=4f1c… --yes
```

## Requirements

- Node.js 22 or later.
- ScratchSpace installed on your Jira Cloud site.

## Install and sign in

1. As a site or organization admin, open [Atlassian Administration](https://admin.atlassian.com/) → **Apps → Sites → your site → Connected apps → ScratchSpace → Details**.
2. Under **Tools**, turn on **Allow MCP-compatible applications to use this app’s tools** and confirm.
3. Open **Jira → Apps → ScratchSpace** and allow access. Use the same account and site when you sign in below.

```sh
npm install -g scratchspace
scratchspace login       # opens the Atlassian consent page in your browser
scratchspace doctor      # checks Node, sign-in, exposed tools and Jira access
```

Or without installing: `npx -y scratchspace doctor`.

The CLI signs in with Atlassian OAuth through
[mcp-remote](https://www.npmjs.com/package/mcp-remote). It never asks for a
password or an API token. The session is stored in `~/.config/scratchspace`
(`%APPDATA%\scratchspace` on Windows). `scratchspace logout` deletes it. To revoke
the consent itself, remove ScratchSpace under Connected apps in your
Atlassian account settings.

Every call runs with your own Jira permissions. Repository commits use the
site connection a Jira admin set up in the app. A ready standalone Kanban
project uses its own key for the branch. Mirrors use the source project or
work item key. The repository token stays in Forge.

## Commands

| Command | What it does |
| --- | --- |
| `login`, `logout`, `whoami`, `doctor` | Sign in, sign out, show your role and limits, diagnose the setup |
| `list` | Scratch spaces you can see |
| `quick <work-item> --yes` | Mirror the work item's project and copy that item for two hours |
| `plan <recipe.yml>`, `create <recipe.yml> --yes` | Preview and create a space from YAML |
| `report <key> [--details]` | Checks, work items and, with `--details`, issue text and resources |
| `change <key> on\|off --yes`, `test <key> --yes` | Toggle the Code Review step in the copy and walk the copied item through it |
| `workflow <key> [--proposed]`, `apply <key> <file> --yes` | Export or apply workflow YAML |
| `compare <key> [changeKey]` | What differs from the live source, with a unified diff per change |
| `save <key> --yes` | Save in ScratchSpace and commit to the connected Bitbucket or GitHub repository |
| `deploy <key> [--only=…]` | Preview a deployment to the recorded source, then confirm with `--plan=<id> --yes` |
| `watch`, `scan`, `inspect`, `move`, `resume`, `extend`, `destroy` | Everything else in the app's lifecycle |
| `completion bash\|zsh\|fish` | Shell completion script |
| `skill` | The agent skill file for Claude Code and other coding agents |

`scratchspace help <command>` shows a command's options and examples, like
`scratchspace help deploy`. Every change needs `--yes`. Deployments
need the exact plan ID from a preview, and permission changes need a separate
`--include-permissions`.

## Output for people and for agents

In a terminal, `scratchspace` prints tables, progress and the next command to run.
When stdout is not a terminal, or with `--json`, it prints the JSON the app
returns, and errors as `{"error": "...", "hint": "..."}` on stderr. Exit codes:
`0` success, `1` error, `2` a deployment in which Jira refused individual
feature changes.

For coding agents, save the skill where your agent reads skills, for example:

```sh
mkdir -p .claude/skills/scratchspace && scratchspace skill > .claude/skills/scratchspace/SKILL.md
```

## Configuration

| Variable | Purpose |
| --- | --- |
| `SCRATCHSPACE_ENVIRONMENT` | `development`, `staging` or `production` when a site exposes several |
| `SCRATCHSPACE_CONFIG_DIR` | Where the sign-in is stored |
| `SCRATCHSPACE_APP_ID` | Use another registration of the ScratchSpace app |
| `NO_COLOR` | Disable colour |
| `SCRATCHSPACE_DEBUG` | Print the sign-in bridge's log to stderr |

## License

MIT
