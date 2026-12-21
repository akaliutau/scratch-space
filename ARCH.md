# ScratchSpace architecture

A person or coding agent can try a change in a real Jira project, test
it and discard the copy. Keeping a recipe, saving to Git and deploying
are all optional. The [walkthrough](README.md#try-it-with-three-work-items)
uses a company-managed project and three work items.

## One service for Jira and agents

```text
Jira Custom UI                       → Forge resolver ─┐
Rovo                                 → Forge actions ─┼→ Spaces → Jira + Forge KVS
Coding agent → optional CLI → MCP     → Forge actions ─┘            ↳ optional Bitbucket or GitHub Save
```

[Spaces](src/spaces.js) resolves the Jira caller on every request.
[Review](src/review.js) owns the mirror record. The global page, Forge
actions and [CLI](cli/scratchspace.mjs) use its generated key and UUID.
Refreshing or returning to the app reads progress. Only an explicit
request can resume a deployment. The browser caches a navigation hint.
The CLI keeps no second inventory or Jira credentials.

## Test the copy

```yaml
version: 1
name: review-plat-12
mirror: PLAT
ttl: 2h
seed:
  jql: key = PLAT-12
  limit: 1
watch: [workflows, components]
checks:
  - name: One Story available for the exercise
    jql: issuetype = Story
    expect: 1
```

1. **Prepare.** Preview the definition, selected data and expiry. Revalidate
   on apply. A repeated request for the same owner and definition opens
   the same mirror. Give simultaneous experiments distinct names.
2. **Isolate.** Copy and verify all four schemes before seeding, even
   when Watch covers fewer categories. Copy watched project resources
   and pair their Jira IDs. Store setup progress across short calls.
3. **Play.** Edit the temporary project in Jira or take an authorized
   scratch action. The Code Review switch tests the first compatible
   seeded item. It checks the absence of a direct route from In Progress
   to Done, then reaches Done through Code Review. Turning it off restores
   the original private workflow. Completed issues stay Done.
4. **Observe.** Report evaluates JQL and lists work items. The latest
   successful workflow test records its actor, item ID, time and workflow
   fingerprint. The service checks the fingerprint again before promotion.
   A failed check leaves the space usable. The local simulator recognizes
   a few simple JQL conditions and marks these results as simulated.
5. **Finish.** Discard the project, let it expire, or optionally save and
   deploy. **Definition → Fresh mirror** opens a separate draft using
   the same recipe and current Jira state.

Scope JQL to the source and select up to 25 eligible top-level items.
Exclude restricted items, attachments, comments and people. A fixed
`seed.items` fixture gives predictable inputs. A recipe re-reads the
current source when creating a fresh project.

## Three roles

[Team access](src/access.js) is disabled by default for each source.
A Jira admin approves the source by immutable Jira ID and key. The app
checks it can read the configuration with its own installation permissions.
[Project permissions](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-permissions/)
come from the signed-in Jira caller, including for MCP requests. A changed
source key, revoked approval or loss of Browse blocks delegated writes.

| Role | How Jira grants it | ScratchSpace actions |
| --- | --- | --- |
| Developer | Browse Projects on an approved source | Create up to three active mirrors, manage your own copies, run checks, save locally, share or discard |
| Maintainer | Also Administer Projects on that source | Developer actions plus deployment from your own or explicitly shared mirrors, excluding permission schemes |
| Jira admin | Administer Jira | Create from other supported sources, configure access and repository connections, approve global status creation, publish permission changes with separate confirmation and recover a deployment |

Mirrors start private in the ScratchSpace directory, with admin inventory
access. **Changes → Share with team** makes a mirror visible to teammates
who can browse both projects. Only the owner manages it. A maintainer
or another admin needs sharing to deploy it. Jira still enforces its own
permissions on native project content. A copied permission scheme may
grant access more broadly than the ScratchSpace directory. Statuses,
field definitions, work type definitions and identities remain site-wide.
Automation and notifications may run.

For delegated work, the server uses [Forge app identity](https://developer.atlassian.com/platform/forge/apis-reference/fetch-api-product.requestjira/)
for privileged configuration and project operations on the approved
pair. Searches, seed writes, issue reads, tests and transitions run as
the caller. Direct admin work runs as the caller. Scheduled cleanup runs
as the app. The app cannot grant missing Jira permissions to a person.
Bare Kanban projects and old demo pairs remain admin-only to create.

## Compare live in Jira

[Comparison](src/compare.js) uses the same Jira objects, paired IDs and
per-side baseline hashes as [deployment](src/mirror.js). Save never
advances a baseline. Rediscover watched resources on each request.
Return a compact list of changes, scope, operations, blockers and test
evidence first. Fetch the two YAML summaries only for the expanded key.

Show source drift even when it prevents deployment. Distinguish changes
in the copy, source or both, equal current values, unknown older baselines
and unavailable categories. Never infer update pairs from names. Compare
schemes as units, including dependent transition screens, and resources
individually. See [the supported settings](docs/reference.md#supported-settings). Keep rule
parameters, permission principals, template responses and credentials out
of the comparison. Some private differences have only a change marker.

[CodeMirror MergeView](https://codemirror.net/docs/ref/#merge.MergeView)
loads on expansion. Desktop shows two read-only panes. Narrow screens
show a unified comparison. Edit settings in Jira. Deployment always uses
verified Jira objects, never rendered YAML.

## Native storage and recovery

Jira holds live objects. Installation-scoped Forge KVS holds working state.
[Large payloads](src/storage.js) use gzip, bounded base64 chunks and a
manifest with a byte length and SHA-256. Old uncompressed records are
readable. Keep list entries small and separate from payloads.

| Record | Contents | Lifetime |
| --- | --- | --- |
| Space | Owner, IDs, marker, expiry, recipe, seed IDs, resource pairs, hashes and latest workflow evidence | Until cleanup |
| Saved definition | Owner's recipe and latest review summary | Until replaced or removed |
| Active operation | Selection, fingerprints, progress, Jira task IDs, pending writes and receipts | Until completion or reconciliation |
| Recovery point | Previous associations and hashes, selected resource values, verified post-deployment state, actor and time | Latest verified deployment per source for seven days |

The [recovery service](src/recovery.js) indexes the checkpoint by immutable
source ID so deleting a mirror leaves recovery intact. The hourly sweep
removes expired recovery data. A recovery already in progress stays
available for verification.

1. Bind a preview to the caller, source and scratch IDs, test, watched
   settings, current fingerprints and resource candidates. After approval,
   freeze the selected units and reserve the source across invocations.
   Require separate confirmation for permissions and supported status moves.
2. Write and verify the candidate checkpoint before the first source
   change. Preserve the previous point until completion. Record intent,
   apply each unit, re-read Jira and advance only verified baselines.
   Apply permissions last. Wait for Jira workflow switch tasks.
3. On an interrupted response, verify the pending write before retry.
   Stop remaining changes only at a verified boundary. Preserve recovery
   for completed units. Never trash a mirror with outstanding source writes.
4. **Spaces → Deployment recovery** checks current admin access and
   re-reads the previous and deployed states. Bind confirmation to the
   checkpoint and actor. Reattach only unchanged prior schemes. Restore
   existing resources only if the deployment result still matches.
   Stop on conflicts. Consume a verified undo without creating a redo chain.

New resources stay on the source. Changes that would require manually
clearing a date or component lead also stay in place. A settings restore
cannot replay issue history or retract notifications. After undo, create a
fresh mirror for further deployments if the original baseline has drifted.
Jira can retain schemes referenced by trashed projects.

## External clients and repositories

Enable only the [MCP actions](docs/reference.md#agent-tools) required for a task.
A client can plan, create, resume, change, exercise, inspect and dispose of
a mirror with Git, site status creation and deployment tools disabled.
`space-exercise` validates seed membership, marker, project, starting
status and available transition ID before a move and reads the result back.
There is no arbitrary REST proxy or uploaded agent code.

The CLI checks the remote input schema. It binds `--yes` to the reviewed
deployment and exact selection with `--plan`. An OAuth client has its
caller's rights. For a human deployment gate, leave `space-deploy` disabled
for agents and have an authorized person use Jira. A client boolean
cannot establish independent human approval. External list and report
results omit recipes and issue text by default. Explicit details and
comparison output reach the selected client. Treat Jira text as untrusted.

The CLI negotiates the MCP protocol and selects a single Forge environment.
Gateway retries are limited to reads. Before creating a mirror project,
the app saves its generated key, unique marker and creation intent. A lost
response can be reconciled by the same key, marker and lead on resume
or cleanup. The copy still has to pass scheme verification before seeding.
An explicit Jira feature refusal is recorded separately after checking the
unchanged destination. Only verified writes enter the recovery point.

A Jira admin connects one private repository with a Bitbucket repository
token or a fine-grained GitHub token. Forge stores the token in secret
storage and rechecks the repository ID on each save. The CLI and agents
use the site connection without receiving its token.

Save keeps a native summary first and commits changes to the space's branch
when a repository is connected. Standalone projects keep their numeric Jira
IDs for CLI operations. Their branches use the generated project key and a
stable suffix assigned on creation or first Git save for earlier projects.
Mirrors use the work item or source key and the mirror ID. Bitbucket commits
use the form-encoded `src` endpoint with the previous head as `parents`.
GitHub commits use `createCommitOnBranch` with `expectedHeadOid`. Both reject
a branch that moved since it was read. There are no pull requests, merge
hooks or Git-triggered deployments. The manifest declares backend access to
`api.bitbucket.org` and `api.github.com` and a legacy optional Automation
inventory endpoint, so the app is not eligible for Runs on Atlassian.
