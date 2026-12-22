# ScratchSpace for Jira

[![Jira Cloud on Atlassian Forge](https://img.shields.io/badge/Jira_Cloud-Forge-1868DB?logo=atlassian&logoColor=white)](manifest.yml)
[![Atlassian MCP · 15 tools](https://img.shields.io/badge/MCP-15_tools-6554C0)](docs/reference.md#agent-tools)
[![ScratchSpace CLI on npm](https://img.shields.io/npm/v/scratchspace?label=CLI&logo=npm&logoColor=white&color=CB3837)](https://www.npmjs.com/package/scratchspace)
[![Node.js 22 or later](https://img.shields.io/badge/Node.js-22%2B-388E3C?logo=nodedotjs&logoColor=white)](cli/README.md)
[![MIT license](https://img.shields.io/badge/license-MIT-007A76)](LICENSE)

<a href="docs/assets/ScratchSpace.png"><img align="right" width="150" src="docs/assets/Gold-Bound%20Architectural%20Drafts.png" alt="ScratchSpace project artwork for Codegeist 2026"></a>

ScratchSpace is designed to quickly create and manage lightweight disposable playgrounds in Atlassian, where one can test new workflows, bot automation, or new Atlassian apps. One can set up and manage these spaces in three different ways: manually via UI, using Rovo + MCP and using our companion ScratchSpace CLI alongside the standard Forge CLI for terminal-based automation and massive parallel testing.

**[Install on Jira Cloud][install]** · [Watch the demo](https://youtu.be/HLuC6vjUTIU) · [Try it locally](#run-locally)

Built on Atlassian Forge for [Codegeist 2026 · Apps for Software Teams](https://devpost.com/software/scratch-space).

<br clear="right">

**Navigate** · [Sandboxes](#when-to-use-a-sandbox) · [Setup](#install-on-jira-cloud) · [Walkthrough](#try-it-with-three-work-items) · [Architecture](#why-we-built-it-this-way) · [Git](#keep-a-history-in-bitbucket-or-github) · [Rovo and MCP](#rovo-and-mcp) · [CLI](#use-the-cli) · [Project structure](#project-structure)

## When to use a sandbox

The best use of **ScratchSpace** is when you can scope the test to one project. 

| Decision | ScratchSpace | [Atlassian sandbox](https://support.atlassian.com/organization-administration/docs/what-are-sandboxes/) |
| --- | --- | --- |
| Where you test | A temporary project on your current site | A separate environment with its own site URL |
| What you copy | Supported project settings and up to 25 eligible work items, selected by key or JQL | [All or selected projects](https://support.atlassian.com/organization-administration/docs/copy-production-data-to-sandbox/) from production |
| Good fit | Test a transition, run a bot or give each coding agent its own copy | Test an app installation or changes to site-wide settings |

**Use a sandbox for changes that affect the whole site.** In ScratchSpace,
site-wide automation and notifications can still run. Review **What is isolated?**
and the project's permissions before copying sensitive work items.

## Install on Jira Cloud

1. As a site admin, open the [installation link][install], choose a Jira Cloud test site and approve.
2. For the CLI or external coding agents, [enable MCP](#enable-mcp-after-installation) on that site.
3. Open **Jira → Apps → ScratchSpace** and allow access with the account you'll use for testing.

To let developers create their own copies, a Jira admin enables **Team access**
for a company-managed project. Developers with **Browse Projects** can then
create up to three active copies each. [See the access rules](ARCH.md#three-roles).

### Enable MCP after installation

1. As a site or organization admin, open [Atlassian Administration](https://admin.atlassian.com/) → **Apps → Sites → your site → Connected apps → ScratchSpace → Details**.
2. Under **Tools**, turn on **Allow MCP-compatible applications to use this app’s tools** and confirm.
3. Return to Jira and grant access in ScratchSpace before [signing in to the CLI](#use-the-cli). Connected clients act with your [Jira permissions](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/).

## Quick start

<details>
<summary><strong>No source project? Try the built-in sample or start with an empty space.</strong></summary>

A Jira admin can choose **Sample project → Create sample** to create a temporary
source and a copy. If prompted, approve the site-wide **Code Review** status
only if you want to keep it after cleanup.

1. Turn on **Require Code Review**. Wait for **Checks passed** on the copy (`SX…`).
2. Select **Deploy changes** and confirm the temporary source (`DM…`). **Verified** means the Story requires review and the Bug can still go straight to Done.
3. Select **End demo** and confirm to move both temporary projects to Jira trash.

For a blank Kanban project, choose **Empty space**. You can save and reuse its definition.

</details>

### 1. Create the space

Open **Jira → Apps → ScratchSpace → Create space**. Use a company-managed
project with at least three eligible Stories. In the local preview, select **Platform (PLAT)**.

1. Name the space `test-space` and set **Lifetime** to `2h`.
2. Choose **Mirror a Jira project** and select your source project.
3. Under **Work items**, choose **Copy from a JQL query**. Enter `issuetype = Story` and set **Item limit** to `3`.
4. Look for **Copy 3 work items** in the plan, review the warnings and select **Create space**.

The query runs only against the selected project. When the space is **Ready**,
the report shows three copies with new keys under an `SX…` project.

| Review the plan | Check the copy |
| --- | --- |
| [![Create space with a two-hour lifetime and three Stories](docs/assets/test-space-plan.png)](docs/assets/test-space-plan.png) | [![Ready test-space with three work items and a new project key](docs/assets/test-space-report.png)](docs/assets/test-space-report.png) |

*Local preview. Select either screenshot to see it full size.*

### 2. Run a test

On a compatible Kanban workflow, turn on **Require Code Review**. If Jira needs
a new site-wide status, review the prompt before approving it.

ScratchSpace checks both paths on the first copied Story.

| From In Progress | Expected result |
| --- | --- |
| Go straight to Done | Jira offers no direct transition. |
| Go through Code Review, then Done | Both transitions succeed. |

Look for **Checks passed**. In the local preview, one Story is now Done and two
are still In Progress. Open **Changes → Workflows** to compare the two versions.

To try your own bot, choose **Open in Jira** and point the bot at the new
`SX…` key. Return to **Report → Refresh** to see what happened to each Story.

### 3. Save the setup and run it again

Select **Save**. Under **Definitions → Use definition**, give the next run
a new name and select **Create space**. Each run reads the current project and
repeats the query, so the matching Stories can change.

The form produces a [YAML definition](examples/test-space.yml) you can review,
share or run from the CLI. Replace `PLAT` with your source project key.

```yaml
version: 1
name: test-space
ttl: 2h
mirror: PLAT
seed:
  jql: issuetype = Story
  limit: 3
```

Share the file with **Definition → Download**. A teammate can select
**Create space → Import YAML** and review the plan. For identical input text
on every run, use [fixed sample items](examples/release-check.yml).

Use **Extend** for more time or **Delete → Delete space** to finish early.
An hourly Forge job moves expired projects to Jira trash. Saved definitions remain.

## Why we built it this way

### What stays separate

Two Jira projects can share a workflow. Adding a review step to one could
change how both teams work. ScratchSpace copies workflows and the screens their
transitions open. **Before adding the first Story**, it reads the settings
back from Jira. Setup stops if Jira attached a shared or unexpected scheme.

A mirror also gets independent work type and permission schemes. Statuses,
field definitions, work type definitions and user accounts stay shared. Copied
items start with new keys and initial statuses. Comments, attachments, history
and project automation rules stay on the source.

Jira's APIs limit what can be recreated. ScratchSpace copies Advanced forms
as unpublished templates and flags unsupported items such as Jira surveys.
[See what each setting includes](docs/reference.md#supported-settings).

### One project across Jira, Rovo and the terminal

The Jira interface, Rovo and the CLI use [one Forge service](src/spaces.js).
A test started in a terminal shows up under **Spaces** in Jira. All three
clients check access through the same service, and Jira holds the live results.

Creating a project can take several requests. Forge stores progress between
steps so **Resume setup** can pick up after an interruption. Forge also tracks
expiry, so cleanup still runs after you close the browser.

### Saving and deploying are separate decisions

| Action | What it does |
| --- | --- |
| **Watch** | Pick the settings to compare, including components, unreleased versions, forms and project features. |
| **Save** | Keep the definition and a settings summary in Forge. Open **Definitions → Download settings** to inspect the summary. |
| **Deploy changes** | Preview the original project and select which settings to apply. Test work items stay in the copy. |

A teammate may have edited the source while your test ran. ScratchSpace
compares the live settings with those recorded at creation and blocks
conflicting deployments. A maintainer or Jira admin confirms the destination.
Permission changes require a Jira admin's separate approval.
[See how deployment and recovery work](docs/reference.md#deploy-and-recover).

## Keep a history in Bitbucket or GitHub

Git is optional. A Jira admin can connect one private repository for the site.
Start with a commit on the default branch `main`.

1. Open the branch icon, **Repository connections**, and choose the host.
2. Enter the path after `bitbucket.org/`, such as `acme/jira-config`, or paste the HTTPS clone URL. For GitHub, use `owner/repository`.
3. In Bitbucket, open **Repository settings → Security → Access tokens**, create a repository token and grant **Repositories → Write**. For GitHub, create a fine-grained token for just that repository with **Contents → Read and write**.
4. Paste the token into ScratchSpace and select **Connect repository**.

When an admin selects **Save**, ScratchSpace creates or updates the
[branch for that space](docs/reference.md#repository-access). Choose **View commit**
to review the settings and reduced definition. The token stays in Forge secret
storage. For the full JQL query, use **Definition → Download**.

A Git merge leaves Jira unchanged. Use **Deploy changes** to apply settings.

## Rovo and MCP

Choose **ScratchSpace Pilot** in Rovo. Replace `PLAT` with your project key.

> Plan a two-hour mirror of PLAT called test-space. Copy up to three Stories.
> Show me the plan and wait for my approval. Leave the original project unchanged.

The CLI and external coding agents use [Atlassian MCP tools](docs/reference.md#agent-tools).
Give parallel runs distinct names so each gets its own project. Claude Code
and Codex can use the [ScratchSpace skill](skills/scratchspace/SKILL.md)
and `--json` for structured results.

### Use the CLI

[Enable MCP](#enable-mcp-after-installation) and use Node.js 22 or later.
If you deployed your own build, [set the app ID](#deploy-your-own-forge-build) first.

```sh
npm install -g scratchspace
scratchspace login
scratchspace doctor
scratchspace list
```

Sign in to the same site you opened in Jira. With every tool enabled,
`doctor` reports **15 of 15**. To inspect an existing copy, use its key
from `list`. To create one from this repository, set `mirror` in
[examples/test-space.yml](examples/test-space.yml) to your project key
and choose an unused name.

```sh
scratchspace plan examples/test-space.yml
scratchspace create examples/test-space.yml --yes
```

Replace `SX86312C7` with the returned key. Open **Spaces** in Jira to follow along.

```sh
scratchspace report SX86312C7
scratchspace compare SX86312C7
scratchspace save SX86312C7 --yes
```

[CLI command reference](cli/README.md) · [Workflow test from the terminal](docs/reference.md#cli-examples)

## Run locally

With Node.js 22 and npm, run these commands from the repository root.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite and follow the [three-Story walkthrough](#try-it-with-three-work-items).
The preview simulates Jira and Git in memory, needs no credentials and resets
when the server stops. Jira links and live JQL searches require Jira Cloud.

In a second terminal, run `node cli/scratchspace.mjs --preview list`.
Include `--preview` on every local CLI command.

## Project structure

To follow **Create space** through the code, start in the [editor](ui/Editor.jsx).
The [Forge resolver](src/index.js) sends the plan to [Spaces](src/spaces.js),
which checks access and starts the [copy and verification steps](src/mirror.js).

| Path | Where to start |
| --- | --- |
| [`manifest.yml`](manifest.yml) | Forge modules, Jira page, scheduled cleanup, Rovo agent, MCP tools and permissions. |
| [`ui/`](ui/) | React [navigation](ui/main.jsx), [test reports](ui/Review.jsx) and [settings comparison](ui/Changes.jsx). |
| [`src/`](src/) | [Access checks](src/access.js), [Jira requests](src/jira.js), [workflow tests](src/review.js), [Git saves](src/sync.js) and [deployment recovery](src/recovery.js). |
| [`cli/`](cli/) | [Commands](cli/scratchspace.mjs), [MCP tool calls](cli/tools.mjs) and [sign-in](cli/session.mjs). |
| [`skills/scratchspace/`](skills/scratchspace/) | Instructions for coding agents to plan, test and review a change. |
| [`examples/`](examples/) | YAML definitions for a [project mirror](examples/test-space.yml), [release checks](examples/release-check.yml) and [incident triage](examples/incident-triage.yml). |
| [`test/`](test/) | [In-memory Jira preview](test/preview.js), automated tests and the [browser walkthrough](test/ui.mjs). |
| [`docs/`](docs/) | [Feature reference](docs/reference.md), [Devpost draft](docs/devpost.md) and screenshots. |

After `npm ci`, run `npm test` for the automated tests or `npm run test:ui`
for the local browser walkthrough with Google Chrome. Both run without Jira credentials.

## Deploy your own Forge build

Use a clean checkout, a Jira Cloud test site you administer and the
[Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/).
Run [`forge register`](https://developer.atlassian.com/platform/forge/cli-reference/register/)
once to write your own app ID to `manifest.yml`. Replace `YOUR-SITE` below.

```sh
npm ci
npm install -g @forge/cli
forge login
forge register ScratchSpace
npm run build
forge lint
forge deploy --environment development
forge install --environment development --product Jira --site YOUR-SITE.atlassian.net
```

Open **Jira → Apps → ScratchSpace** and allow access. To use the CLI,
[enable MCP](#enable-mcp-after-installation) for this installation and set
the UUID from the end of `app.id` in `manifest.yml` before signing in.

```sh
export SCRATCHSPACE_APP_ID=YOUR_APP_UUID
export SCRATCHSPACE_ENVIRONMENT=development
```

## Project resources

[Architecture](ARCH.md) · [Reference](docs/reference.md) · [Privacy policy](PRIVACY.md) · [MIT license](LICENSE) · [Back to top](#scratchspace-for-jira)

[install]: https://developer.atlassian.com/console/install/79073e54-f681-45e7-b8ff-a55af71ca723?signature=AYABeOoe9z1DZX3p%2F6U5gAHWshkAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB8M8EeHEtPmV54aTJ5e7HiAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNFja6gCzyBWtNY5ygIBEIA7Kk9AF%2BpwFXLMqimfsvDBFJzYjsm2N27r%2F80ayoRoCJSz1BRLRwusVSbngUhqMEYDb8xXS1983jsDGiUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGLi4QaRCC%2BKnNDJGUarjZOAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMptUhcP5DD3VD%2FYXvAgEQgDvd4kiZKCjKyvRHyMovjDQI2tpTiydGTHQdeVRrc4SG6RRMwyNWtRtiToYSjZI0xRPVC4m54yx5s8MtxAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfnjsn9EEnjA%2BEokngv1BXAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxXMpi3vDX0cAPhWS4CARCAOxFVpC59dRkL%2FKZdhyXmglUx966UgSvFFde2TksYRktx1Be5iTVoE2%2F17p6xtKJ82rO%2FNl%2F%2BwAwcHOAuAgAAAAAMAAAQAAAAAAAAAAAAAAAAAGB%2BcVh8DuVvSZAO8nVEcHz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJIP5qk5Lk6j%2B8%2FblvqJRvHqCDY%2BaGcsyuXIqdj4Wt6cCIQnJ%2B6nxXjRSN8%2Fftm6lvQf0m7Hs2uJeK5cn0fpuWJTYI%3D&product=jira

---
*Built exclusively for the [Codegeist 2026 Challenge](https://devpost.com/software/scratch-space) organized by Atlassian.* <br>
*ScratchSpace: Safe Tesing for the Agentic Era*




