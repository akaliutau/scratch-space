# ScratchSpace for Jira

Mirror a Jira project, copy selected work items, test settings in isolation
and deploy verified changes back to the original project. Reuse the setup
from YAML and optionally record changes in a private Bitbucket or GitHub
repository. Coding agents drive the same actions through MCP or the `scratch`
CLI. See [the design](ARCH.md), the [agent skill](skills/scratchspace/SKILL.md)
and [how to publish](PUBLISH.md).

## Quick Start

Open **Jira → Apps → ScratchSpace**. Choose an existing company-managed
project and a Story or Task on a standard Kanban workflow. The [walkthrough](WALKTHROUGH.md)
uses a real work item and one temporary project. On a site without a
suitable project, a Jira admin can select **Sample project**. It creates a
small `DM…` source and its `SX…` copy, so the whole flow runs on throwaway
data. **What is isolated?** on the start page lists what the copy owns and
what stays shared with the site.

1. Select **Mirror a Jira project**. Choose **Copy one work item** and enter
   its key, or copy a set of items with JQL. Review the plan and create the space.
2. Use **Watch** to pick settings. **Save** records the starting configuration.
3. Edit the private schemes in Jira or enable **Require Code Review** on a
   compatible workflow. The switch tests the new path on the copied item.
4. Open **Changes** and expand a setting to compare it with the live source.
   **Save** keeps a native summary and, when a Jira admin connected a
   repository for the source, commits the changed files. **View commit** and
   **Open pull request** open Bitbucket or GitHub.
5. **Deploy changes** previews the original project. Check individual changes
   and confirm **Deploy to [source key]**. Reopen the mirror to resume after
   an interruption. Verify the source in Jira and remove the mirror.

Jira admins can use this flow directly. For other users, enable [team access](ARCH.md#three-roles) for the source. Use a test site
and a project you can safely change. Deployment affects the source project.
Site-wide rules may run. Adding a missing global Code Review status requires
explicit approval. It survives cleanup. A repository, a local worker and
API tokens are optional.

## Team access and recovery

A Jira admin can open **Team access** in the header to enable a source.
Developers with Browse Projects can create and manage up to three mirrors.
Use **Changes → Share with team** so a maintainer with Administer Projects
can inspect and deploy changes. Only Jira admins can publish permissions.
Access to the underlying Jira projects follows their permission schemes.

A Jira admin can restore the last verified deployment per source under
**Spaces → Deployment recovery** for seven days. New resources remain
in Jira. See [recovery limits](ARCH.md#native-storage-and-recovery).

## Use your own work

- **Empty space** starts with a fresh Kanban project. A fixed list of sample
  issues in [release-check.yml](examples/release-check.yml) demonstrates
  reusable fixtures and a check. Import it from the editor, apply, move one
  item to Done in Jira, then refresh the report.
- **Mirror a Jira project** copies workflows, screens, work type schemes
  and permissions into independent Jira resources. The default copies only
  settings. Optional JQL selects up to 25 eligible items. Check access and
  automation before copying. Status, work type and field definitions remain
  site-wide. Use **Create isolated copy** on older shared mirrors.
- **Open in Jira** to edit and publish changes on the copy. **Refresh** reads
  the seeded work items and checks. Site rules and notifications may run.
- **Watch** beside Refresh selects the configuration categories that Save
  and Deploy read. The default covers the four schemes, Jira components,
  unreleased versions, Advanced form templates and unlocked Jira Software
  feature switches. Jira Surveys are excluded. See [supported resources](CONFIGURATION.md#what-a-mirror-copies).
- **Save** keeps the recipe and a configuration summary. On a project with
  a connected repository it also makes one commit when files have changed.
  A Jira admin connects a private Bitbucket or GitHub repository under
  **Repository connections**, the branch icon in the header, with a
  repository-scoped access token. No pull request or webhook is created.
  See [Connect a repository](CONFIGURATION.md#connect-a-repository).
- **Deploy changes** previews the original project and changed categories.
  Choose schemes and individual resources. Permissions and reversing a
  deployed Code Review requirement each require separate confirmation.
  Work items stay in the scratch project.
- **Extend** changes the expiry. **Delete** moves the scratch project to
  Jira trash. Hourly cleanup handles expired copies. Deployed settings
  and saved definitions survive cleanup.

## Read-only Automation inventory

On a paired development site, an optional operator can add rule summaries
to repository saves. [Setup and data boundaries](CONFIGURATION.md#automation-rules).
Automation rules are excluded from deployment. All four Jira scheme
categories work without a worker.

## Coding agent CLI

The `scratch` CLI calls the same Forge actions through Atlassian MCP. It
signs in with your Atlassian account in the browser. It never asks for an
API token or a repository credential. Install it from npm (Node 22 or later):

```sh
npm install -g scratchspace-cli     # or run once: npx scratchspace-cli doctor
scratch login                       # browser consent, saved for this computer
scratch doctor                      # Node, sign-in, exposed tools, Jira access
scratch whoami
```

A site admin must first expose the tools, as described in
[Rovo and MCP](#rovo-and-mcp). `scratch doctor` names any missing tool and
the admin step. `scratch logout` removes only this CLI's saved sign-in.

```sh
scratch quick PLAT-12 --yes                 # mirror PLAT and copy PLAT-12 for two hours
scratch change SXEXAMPLE on --yes           # add the Code Review step to the copy
scratch test SXEXAMPLE --yes                # walk the copied item through it
scratch compare SXEXAMPLE workflows         # unified diff against the live source
scratch save SXEXAMPLE --yes                # native save and a commit, with its URL
scratch deploy SXEXAMPLE --only=workflows   # preview with a plan ID
scratch deploy SXEXAMPLE --only=workflows --plan=REVIEWED_PLAN_ID --yes
scratch destroy SXEXAMPLE --yes
```

In a terminal the CLI prints tables, progress and the next command. Piped,
or with `--json`, it prints the JSON the actions return, and errors as
`{"error","hint"}` on stderr. Agents should always pass `--json`. Install
completions with `scratch completion bash|zsh|fish`. `scratch skill` prints
the [agent skill](skills/scratchspace/SKILL.md) for Claude Code and other
coding agents.

```sh
scratch plan recipe.yml
scratch create recipe.yml --yes
scratch report SXEXAMPLE --details
scratch workflow SXEXAMPLE --proposed > /tmp/review.yml
scratch apply SXEXAMPLE /tmp/review.yml --yes
scratch watch SXEXAMPLE workflows,screens,types,permissions,components,versions,forms,features --yes
```

Use `report SXEXAMPLE --details` when the agent is allowed to read issue text
and resource names. It includes the watched project resources and feature
states. After interrupted setup, check `report` and use
`resume SXEXAMPLE --yes` to continue the recorded mirror.

The `quick` shortcut takes a real work item key and creates one two-hour
mirror. For a custom mirror, add `mirror: PLAT` and `seed: {jql: key = PLAT-12, limit: 1}`
to the recipe, substituting the real project and work item keys.
Use the returned scratch project key. Save and deployment are independent.

For a scratch-only run, use `change SXEXAMPLE on --yes` and `test SXEXAMPLE --yes`.
Use `inspect SXEXAMPLE ITEM_ID` with an ID from report. A move requires
`move SXEXAMPLE ITEM_ID TRANSITION_ID --from="In Progress" --yes`.

The preview identifies the original by its recorded Jira ID and key.
Copy the printed `planId` into `--plan` with the same selection.
Use `--only=workflows,components/123` with keys from the current preview
to preview and deploy a subset. To resume, preview again without `--only` and confirm the new token. To undo a previous review requirement, turn
the switch off and approve the previewed migration with `--restore-review`.
If the preview includes permissions, review who could gain or lose access.
Only after separate approval use `deploy SXEXAMPLE --plan=REVIEWED_PLAN_ID --yes --include-permissions`.
There is no target override. Use `--add-status` on apply only with approval
to create the global status. Clean up using `destroy SXEXAMPLE --yes`.

For automation, inspect `skipped` in the preview. A successful CLI command
exits with code 0. Code 1 means an error. If Jira explicitly refuses individual
feature changes and confirms they remain unchanged, deployment finishes the
other approved changes and exits with code 2. Read the JSON on stdout.
`partialDeployment` is true, `deployed.changes` lists verified resources
and `deployed.rejected` identifies each refusal. Inspect before retrying.

If several environments are exposed, set `SCRATCHSPACE_ENVIRONMENT` to
`development`, `staging` or `production`. The CLI refuses to mix tools from
different environments. `SCRATCHSPACE_CONFIG_DIR` moves the saved sign-in
(default `~/.config/scratchspace`, `%APPDATA%\scratchspace` on Windows).
`SCRATCHSPACE_APP_ID` points the CLI at another registration of the app.

Until the package is on npm, `npm run link:cli` installs the same `scratch`
command from this checkout, the way `npm install -g` will; rebuilding with
`npm run build:cli` updates it and `npm run unlink:cli` removes it. For offline
testing, run `npm run dev` and add `--preview` to every CLI invocation. The
CLI and browser share that server's in-memory data until it exits.

## Rovo and MCP

With Rovo available, select **ScratchSpace Pilot** and ask it to plan a
mirror for a specific Jira work item. Check the source key, selected data
and lifetime before approving the plan. Refresh Spaces to see the result.

The [Forge MCP module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)
exposes the same actions. For an external client, a site or organization
admin chooses tools under **Atlassian Administration → Apps → Sites → Connected
apps → ScratchSpace** for that installation. Enable **Expose tools to
MCP-compatible apps** and the tools you want to use. If **Site** is disabled
on the OAuth page, check this setting in [organization administration](https://admin.atlassian.com/)
and restart the command. Personal account settings show existing connections.
For this registration the remote
server URL is `https://mcp.atlassian.com/forge/a047ca88-f2e2-4d3d-9844-f6da0a60cd0a`.
Connect as a user who can access the app on the selected site. Calls without
Jira authorization fail closed.

| Action | Input |
| --- | --- |
| `space-list` | Optional `filter` |
| `space-status` | Optional `sources` to list the team-enabled sources and your role on each. Read-only. |
| `space-plan` | `definition` as YAML |
| `space-apply` | Approved `definition` and returned `planId`. For a mirror with a pending step send only `spaceId` and `key`. |
| `space-report` | `name`, include `spaceId` for mirrors. Optional `details` includes issue text and resource inventory. |
| `space-compare` | `spaceId`, `key`, optional `changeKey` for a read-only comparison |
| `space-change` | `spaceId`, `key`, `enabled` to toggle Code Review with an existing status |
| `space-exercise` | `spaceId`, `key`, operation `test`, `inspect` or `move`. Inspect requires `itemId`. Move also needs `expectedStatus` and `transitionId`. |
| `space-workflow` | `operation` of `deployPlan` or `workflow`, with `spaceId`, `key` and optional `proposed` for exports |
| `space-watch` | Operation `watch` and comma-separated categories or `scan` for a paired inventory. |
| `space-review` | `spaceId`, `key` and one of `resume`, `change`, `test` or `save` as `operation`. |
| `space-deploy` | `spaceId`, `key`, `planId`, `sourceKey` and `confirm`. Optional comma-separated `selected` keys. Separately confirm permissions and review migrations. |
| `space-triage` | Demo `name`, project `key`, comma-separated `urgentKeys` or `none` |
| `space-extend` | `spaceId`, `name`, `key`, additional `ttl` |
| `space-destroy` | `spaceId`, `name`, confirmed `key` |

## Development

Use Node 22, npm, and an authenticated Forge CLI. Run from `scratchspace/`.

```sh
npm ci
npm test
npm run test:ui
npm run dev
```

The browser test uses installed Google Chrome. Standalone Vite uses an
in-memory Jira substitute for local UI development. Its JQL results are
illustrative. The built Forge resource always uses the Forge bridge.

Build and pack the npm CLI. [PUBLISH.md](PUBLISH.md) covers publishing it
and releasing the Forge app.

```sh
npm run build:cli      # cli/dist/scratch.mjs, one file plus SKILL.md and LICENSE
npm run link:cli       # the scratch command on your PATH, pointing at this checkout
npm run pack:cli       # cli/scratchspace-cli-<version>.tgz, exactly what npm publishes
```

```sh
npm run build
forge lint
forge deploy --environment development
forge install --environment development --product Jira --site YOUR-SITE.atlassian.net
```

For an existing installation, redeploy code updates and use
`forge install --upgrade` when scopes change. Register a separate app first
if working in your own developer space. The repository manifest points at
the team's development app.

The optional integration tests use `MY_URL`, `MY_EMAIL` and
`ATLASSIAN_API_TOKEN` from an untracked parent `.env`. Run only on an
authorized test site. The [live CLI test](LIVE-TESTS.md) exercises all eight
categories through OAuth and checks Jira directly. The first two commands
below create and trash their own project. The second
copies three eligible items from a project you choose. These tests call
the same Jira adapter as Forge, with temporary in-memory state.

```sh
node --env-file=../.env test/live.mjs
TEST_MIRROR=PLAT node --env-file=../.env test/live.mjs
TEST_MIRROR=FAC TEST_SETTINGS_ONLY=yes node --env-file=../.env test/live.mjs
```

The settings-only check verifies the component leads and template copies
in a fresh disposable mirror, then checks for an empty comparison and
deployment preview. It never applies changes to the source.

Two additional opt-in checks exercise the workflow integrations. The first
requires the global Code Review status to exist unless `ALLOW_STATUS=yes`
is explicitly set. The second creates its own source and mirror. It tests deployment to that
source only. Set `TEST_ALL_SETTINGS=yes` to test a change in all four
families. Add `TEST_RESOURCES=yes` to verify a component update, an
unreleased version, a Calendar feature toggle, an unpublished Advanced
form and a separately confirmed workflow reversal. Add `TEST_UNDO=yes` to exercise full checkpoint recovery instead. To save a baseline and a changed
workflow on one branch using synthetic data, set `TEST_BITBUCKET=yes` with
`SCRATCHSPACE_BITBUCKET_REPO` and `SCRATCHSPACE_BITBUCKET_TOKEN`,
`TEST_GITHUB_TOKEN=yes` with `SCRATCHSPACE_GITHUB_REPO` and
`SCRATCHSPACE_GITHUB_TOKEN`, or `TEST_GITHUB=yes` for the operator GitHub App.
See [repository connections](LIVE-TESTS.md#repository-connections).

```sh
node --env-file=../.env test/workflow-live.mjs
TEST_MIRROR_DEPLOY=yes node --env-file=../.env test/github-live.mjs
```

## License

[MIT](LICENSE).
