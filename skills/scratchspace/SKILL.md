---
name: scratchspace
description: Test Jira configuration changes in a disposable mirror before they reach the live project. Use when asked to try, review, compare or deploy a Jira workflow, screen, work type, permission, component, version or form change, or to reproduce a Jira work item in isolation. Uses the `scratchspace` CLI or the ScratchSpace MCP tools.
---

# ScratchSpace

ScratchSpace copies a company-managed Jira project into a temporary `SX…`
project with its own workflows, screens, work types and permissions. Change
the copy, test it on copied work items, compare it with the live source and
deploy only the changes a person approved. The copy expires by itself.

## Connect

Use the CLI when you have a shell, otherwise the MCP tools of the same names
(`space-list`, `space-plan`, …) at `https://mcp.atlassian.com/forge/<appId>`.

```sh
npm install -g scratchspace
scratchspace doctor
scratchspace login                       # a person completes the browser consent once
scratchspace whoami --json
```

If `doctor` reports missing tools, stop and tell the person: a site admin must
enable them under Atlassian Administration → Apps → Sites → site → Connected
apps → ScratchSpace → Tools. If a call fails with a consent error, ask the
person to open ScratchSpace once in Jira and allow access.

Always pass `--json` and read stdout. Errors arrive on stderr as
`{"error": "...", "hint": "..."}`.

## Rules

- Every change needs `--yes`. Never add `--yes` to a command the person has
  not approved in this conversation, and never to `deploy`, `destroy` or
  `apply --add-status` without explicit approval of that exact preview.
- Deployment changes the live source project. Show the preview (`deploy KEY`
  without `--yes`) and wait. Then deploy with the exact `--plan=<planId>` it
  returned and the same `--only` selection.
- Permission changes need a separate approval: add `--include-permissions`
  only after the person confirms who gains or loses access.
- Use only scratch keys returned by `list` or `quick`. There is no target
  override: ScratchSpace deploys to the source it recorded.
- `report --details` returns issue text and resource names. Use it only when
  the person allows you to read that data.

## Typical session

```sh
scratchspace quick PLAT-12 --yes --json             # mirror PLAT and copy PLAT-12, for two hours
scratchspace workflow SXAB12CD --proposed > review.yml
#   edit review.yml, or toggle the built-in Code Review step:
scratchspace change SXAB12CD on --yes --json
scratchspace test SXAB12CD --yes --json             # walks the copied item through the new path
scratchspace compare SXAB12CD --json                # what differs from the live source
scratchspace compare SXAB12CD workflows --json      # left/right detail for one change
scratchspace save SXAB12CD --yes --json             # native record + commit to the connected repository
scratchspace deploy SXAB12CD --only=workflows --json            # preview: show it to the person
scratchspace deploy SXAB12CD --only=workflows --plan=<planId> --yes --json
scratchspace destroy SXAB12CD --yes --json          # moves the copy to Jira trash
```

`save` returns `sync.url` (the Bitbucket or GitHub commit) when a Jira admin
connected a repository for the Jira site. Without a connection, the definition and
settings are saved in ScratchSpace.

## Reading results

| Command | Look at |
| --- | --- |
| `list`, `quick`, `report` | `key`, `status` (`ready`, `pending`), `step` (setup still running), `expires`, `tested`, `verified` |
| `report` | `checks[].pass`, `items[]` with `id` for `inspect` and `move` |
| `compare` | `rows[].key` to pass to `--only`, `rows[].status`, `sourceChanged` |
| `deploy` preview | `parts`, `changes`, `skipped[].reason`, `permissionWarning`, `planId` |
| `deploy` result | `deployed.parts`, `deployed.rejected`, `partialDeployment` |
| `save` | `sync.committed`, `sync.url` |

Exit codes: `0` success, `1` error, `2` deployment finished but Jira refused
individual feature changes (listed in `deployed.rejected`; they stay unchanged).

## Recovery

- `step` set, or an interrupted command: run `scratchspace report KEY --json`, then
  `scratchspace resume KEY --yes --json`. Never re-run `create` blindly.
- `Deployment still pending`: run the same `deploy` preview again before
  confirming anything.
- `sourceChanged: true`: the live project changed since the copy. Tell the
  person before deploying.
- Expired copies disappear by themselves. `extend KEY 2h --yes` keeps one longer.
