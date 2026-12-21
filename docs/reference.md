# ScratchSpace reference

[Three-item walkthrough](../README.md#try-it-with-three-work-items) · [CLI commands](../cli/README.md) · [Architecture](../ARCH.md)

## Team access

A Jira admin opens **Team access**, selects a company-managed source and
chooses **Enable**. ScratchSpace checks the signed-in user’s permissions for
that project on each request.

| Role | Access |
| --- | --- |
| Developer with **Browse Projects** | Create up to three active mirrors of approved sources. Manage your own copies, run checks, save in ScratchSpace and share. |
| Maintainer with **Administer Projects** | Also deploy supported changes from your own or explicitly shared mirrors, except permission schemes. |
| Jira admin | Manage sources and repository connections, create standalone projects, approve global statuses, publish permission changes and recover deployments. |

Use **Changes → Share with team** to show a running mirror to teammates with
access to both projects. **Stop sharing** removes it from their ScratchSpace
view. The native Jira projects still follow their own permission schemes.
Review those schemes before copying work item text.

## Supported settings

Every new mirror gets its own copies of the four project schemes. **Watch**
selects what to compare, save and consider for deployment. Use **Refresh**
after editing the copy in Jira.

| Area | What ScratchSpace tracks | Limits |
| --- | --- | --- |
| Workflows | Published workflows, transitions, screens and work type mappings | Status definitions remain shared. |
| Screens | Screen schemes, screens, tabs and field order | Field definitions, contexts and options remain shared. |
| Work types | Scheme membership, order and default type | Type definitions remain shared. |
| Permissions | Project scheme and grants | Identities and roles remain shared. Deployment requires separate approval. |
| Components | Jira component names, descriptions, leads and assignment settings | External components are excluded. |
| Versions | Unreleased versions and dates | Release and archive actions are excluded. |
| Advanced forms | Template design, created unpublished | Excludes submissions, standard forms and Jira Surveys. |
| Project features | Supported Jira Software switches | Jira can lock or refuse individual switches. |

**Work items.** The default is **Start empty**. To seed a mirror, use
**Copy one work item** or **Copy from a JQL query**. Supply a condition
without `ORDER BY`. ScratchSpace considers the newest 25 matches from the
source and skips restricted items, subtasks and higher-level work. Choose
current values or **As filed** and optionally omit labels or priority.
Comments, attachments and history stay on the source. Jira assigns new keys,
dates and initial statuses.

**Checks.** Use **Add check** to give a JQL condition and an expected count.
For example, `statusCategory = Done` with **Matches** set to `0` flags a
premature closure. Open [release-check.yml](../examples/release-check.yml)
with **Import YAML** to try this with fixed items. For a standalone test of
two labeling rules, import [incident-triage.yml](../examples/incident-triage.yml).

**Automation.** A paired development installation can include a read-only
inventory of project rules in a repository save. Copying or deploying the
rules is outside the scope of this feature. Site-wide automations and
notifications can still run on copied work items.

## Repository access

Follow the [connection steps](../README.md#keep-a-history-in-bitbucket-or-github).
The site uses one private repository. For Bitbucket, use a repository
access token. For GitHub, limit a fine-grained token to just the target
repository. Reconnect the same repository with **Replace token** to rotate
it. **Disconnect** removes the stored token from Forge. Revoke it at the
provider as well.

A Jira admin’s first save to a connected repository creates a branch from
`main` with a unique suffix. The branch name starts with the source key
for a mirror, the work item key for a single-key query, or the scratch key
for a standalone project. For example, `test-space` uses `scratch/PLAT-…`.

- **Definitions → Download settings** retrieves the latest saved summary.
  Use **Definition → Download** on the running mirror for the full reusable YAML.
- Git stores a reduced recipe under `scenarios/` and review files under
  `projects/`. General JQL queries, checks and copied work item bodies
  are omitted from the Git recipe. Use the full definition to repeat a query.
- **View commit** opens the saved revision. **Open pull request** opens
  the provider’s form. A Git commit or merge never deploys a Jira change.
- If a branch moves outside ScratchSpace, reconcile it before saving.
  A space already saved to one repository remains tied to it.

## Deploy and recover

1. In **Changes**, expand a row to review the live source and copy. If
   the source has changed, use **Definition → Fresh mirror** to start
   from the latest settings.
2. Choose **Deploy changes**. Check the original project key and select
   schemes or individual resources. Review separate prompts for permission
   changes or moving items out of Code Review.
3. **Deploy to** followed by the source key changes the original project.
   Verify the result in Jira. Use **Resume deployment** after an interruption.

For seven days a Jira admin can review **Spaces → Deployment recovery →
Undo last deployment** for the most recent verified deployment on each source.
Newly created resources, issue history and notifications remain. See
[recovery limits](../ARCH.md#native-storage-and-recovery).

## Agent tools

Follow [Rovo and MCP](../README.md#rovo-and-mcp) before signing in. For a direct
MCP client, the server URL for the project’s Forge registration is
`https://mcp.atlassian.com/forge/79073e54-f681-45e7-b8ff-a55af71ca723`.
Use your own app UUID for a separate registration. Sign in to the site
where the app is installed. If the site cannot be selected, check the
installation’s MCP settings in Atlassian Administration.

`scratchspace doctor` checks access and identifies missing tools. Expose
only the tools the client should use. To keep source deployment in Jira,
leave `space-deploy` disabled for external clients where individual tool
selection is available. Use `--json` for structured CLI output. Only request
`scratchspace report SXEXAMPLE --details` if the client may read work item text and resource names.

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
| `space-review` | `spaceId`, `key` and `operation` set to `resume`, `change`, `test` or `save`. For a standalone Kanban save, use its numeric space ID. |
| `space-deploy` | `spaceId`, `key`, `planId`, `sourceKey` and `confirm`. Optional comma-separated `selected` keys. Separately confirm permissions and review migrations. |
| `space-triage` | Demo `name`, project `key`, comma-separated `urgentKeys` or `none` |
| `space-extend` | `spaceId`, `name`, `key`, additional `ttl` |
| `space-destroy` | `spaceId`, `name`, confirmed `key` |

## CLI examples

To test a single work item, substitute a real key for `PLAT-12` and use
the scratch key returned by `quick` in the remaining commands. The change
command needs a compatible workflow and an existing Code Review status.

```sh
scratchspace quick PLAT-12 --yes
scratchspace change SXEXAMPLE on --yes
scratchspace test SXEXAMPLE --yes
scratchspace compare SXEXAMPLE workflows
scratchspace save SXEXAMPLE --yes
scratchspace deploy SXEXAMPLE --only=workflows
```

The last command previews the change. Only after reviewing the source
and selection, pass that exact `planId` and the same selection to confirm.

```sh
scratchspace deploy SXEXAMPLE --only=workflows --plan=REVIEWED_PLAN_ID --yes
```

Use `--include-permissions` only after approving the access changes.
`--restore-review` approves the previewed status migration. To resume
a deployment, preview again without `--only` and confirm the new plan.
Exit code 2 means Jira refused individual feature updates. Check
`deployed.changes` and `deployed.rejected` in the JSON output before retrying.

| Task | Command |
| --- | --- |
| Resume interrupted setup | `scratchspace resume SXEXAMPLE --yes` |
| Export the proposed Code Review workflow | `scratchspace workflow SXEXAMPLE --proposed > review.yml` |
| Apply the reviewed proposal to the copy | `scratchspace apply SXEXAMPLE review.yml --yes` |
| Watch two settings | `scratchspace watch SXEXAMPLE workflows,components --yes` |
| Inspect an item from the report | `scratchspace inspect SXEXAMPLE ITEM_ID` |
| Move an item using a transition returned by inspect | `scratchspace move SXEXAMPLE ITEM_ID TRANSITION_ID --from="In Progress" --yes` |
| Remove the temporary project | `scratchspace destroy SXEXAMPLE --yes` |

Use `--add-status` on `apply` only with explicit approval to create a
site-wide status. For sign-in, shell completion, environment selection and
agent setup, see [the CLI guide](../cli/README.md).

## Development and tests

Run from the repository root after `npm ci`. The browser suite uses an
installed Google Chrome and runs against a fresh in-memory preview.

```sh
npm test
npm run test:ui
npm run build
```

`npm run build:cli` builds the local client. `npm run link:cli` installs it
from this checkout, `npm run unlink:cli` removes the link and `npm run pack:cli`
creates a local package. For a development preview on a different port,
set `SCRATCHSPACE_PREVIEW_URL` to the loopback URL printed by Vite.

### Optional live checks

Run only against authorized test sites or repositories. Keep credentials
out of Git. The Bitbucket test creates and removes branches in a private
repository using `BB_TOKEN` from an ignored `.env` file.

```sh
TEST_BITBUCKET=yes SCRATCHSPACE_BITBUCKET_REPO=acme/team-config node --env-file=.env test/bitbucket-live.mjs
```

The Jira tests read `MY_URL`, `MY_EMAIL` and `ATLASSIAN_API_TOKEN` from an
untracked `../.env`. They create and trash temporary projects. Use a
company-managed project key for `TEST_MIRROR`.

```sh
node --env-file=../.env test/live.mjs
TEST_MIRROR=PLAT node --env-file=../.env test/live.mjs
TEST_MIRROR=FAC TEST_SETTINGS_ONLY=yes node --env-file=../.env test/live.mjs
node --env-file=../.env test/workflow-live.mjs
TEST_MIRROR=PLAT node --env-file=../.env test/github-live.mjs
```

Review the opt-in flags in [the workflow test](../test/workflow-live.mjs)
and [the mirror test](../test/github-live.mjs) before running them. Status
creation, repository writes and source deployment require separate opt-ins.
[The CLI integration test](../test/cli-live.mjs) exercises a development
installation with browser consent and independent Jira checks.
