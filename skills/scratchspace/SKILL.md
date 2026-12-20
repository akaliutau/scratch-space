---
name: scratchspace
description: Test Jira configuration changes in a disposable mirror before they reach the live project. Use when asked to try, review, compare or deploy a Jira workflow, screen, work type, permission, component, version or form change, or to reproduce a Jira work item in isolation. Uses the `scratch` CLI or the ScratchSpace MCP tools.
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
npx -y scratchspace-cli doctor     # or: npm install -g scratchspace-cli
scratch login                       # a person completes the browser consent once
scratch whoami --json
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
scratch quick PLAT-12 --yes --json             # mirror PLAT and copy PLAT-12, for two hours
scratch workflow SXAB12CD --proposed > review.yml
#   edit review.yml, or toggle the built-in Code Review step:
scratch change SXAB12CD on --yes --json
scratch test SXAB12CD --yes --json             # walks the copied item through the new path
scratch compare SXAB12CD --json                # what differs from the live source
scratch compare SXAB12CD workflows --json      # left/right detail for one change
scratch save SXAB12CD --yes --json             # native record + commit to the connected repository
scratch deploy SXAB12CD --only=workflows --json            # preview: show it to the person
scratch deploy SXAB12CD --only=workflows --plan=<planId> --yes --json
scratch destroy SXAB12CD --yes --json          # moves the copy to Jira trash
```

`save` returns `sync.url` (the Bitbucket or GitHub commit) when a Jira admin
connected a repository for the source project. Without one it saves only in
Jira; that is not an error.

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

- `step` set, or an interrupted command: run `scratch report KEY --json`, then
  `scratch resume KEY --yes --json`. Never re-run `create` blindly.
- `Deployment still pending`: run the same `deploy` preview again before
  confirming anything.
- `sourceChanged: true`: the live project changed since the copy. Tell the
  person before deploying.
- Expired copies disappear by themselves. `extend KEY 2h --yes` keeps one longer.
