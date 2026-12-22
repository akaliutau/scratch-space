# ScratchSpace for Jira

<a href="docs/assets/ScratchSpace.png"><img align="right" width="150" src="docs/assets/Gold-Bound%20Architectural%20Drafts.png" alt="ScratchSpace project artwork for Codegeist 2026"></a>

**A lightweight, disposable Jira project for every test.**

ScratchSpace was designed to quickly create a lightweight disposable playgrounds in Atlassian, where one can test new workflows, bot automation, or new Atlassian apps.

[Watch the demo](https://youtu.be/HLuC6vjUTIU) · [Try it locally](#run-locally) · [Use the CLI](#use-the-cli)

[Install on Jira Cloud](https://developer.atlassian.com/console/install/79073e54-f681-45e7-b8ff-a55af71ca723?signature=AYABeOoe9z1DZX3p%2F6U5gAHWshkAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB8M8EeHEtPmV54aTJ5e7HiAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNFja6gCzyBWtNY5ygIBEIA7Kk9AF%2BpwFXLMqimfsvDBFJzYjsm2N27r%2F80ayoRoCJSz1BRLRwusVSbngUhqMEYDb8xXS1983jsDGiUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGLi4QaRCC%2BKnNDJGUarjZOAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMptUhcP5DD3VD%2FYXvAgEQgDvd4kiZKCjKyvRHyMovjDQI2tpTiydGTHQdeVRrc4SG6RRMwyNWtRtiToYSjZI0xRPVC4m54yx5s8MtxAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfnjsn9EEnjA%2BEokngv1BXAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxXMpi3vDX0cAPhWS4CARCAOxFVpC59dRkL%2FKZdhyXmglUx966UgSvFFde2TksYRktx1Be5iTVoE2%2F17p6xtKJ82rO%2FNl%2F%2BwAwcHOAuAgAAAAAMAAAQAAAAAAAAAAAAAAAAAGB%2BcVh8DuVvSZAO8nVEcHz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJIP5qk5Lk6j%2B8%2FblvqJRvHqCDY%2BaGcsyuXIqdj4Wt6cCIQnJ%2B6nxXjRSN8%2Fftm6lvQf0m7Hs2uJeK5cn0fpuWJTYI%3D&product=jira)


Built on Atlassian Forge for [Codegeist 2026 · Apps for Software Teams](https://devpost.com/software/scratch-space).

<br clear="right">

## Enable MCP after installation

The CLI and external coding agents need [MCP access](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)
on the site where you installed ScratchSpace. They act with your Jira permissions.

1. As a site or organization admin, open [Atlassian Administration](https://admin.atlassian.com/) → **Apps → Sites → your site → Connected apps → ScratchSpace → Details**.
2. Under **Tools**, turn on **Allow MCP-compatible applications to use this app’s tools** and confirm.
3. Open **Jira → Apps → ScratchSpace** and allow access with the account you’ll use for the CLI or agent.

## Try it with three work items

In the demo we copy three work items from **Platform Development** into
`test-space`. Use a company-managed project with at least three eligible
Stories, or [run the local preview](#run-locally) and choose **Platform (PLAT)**.

### 1. Create the space

Open **Jira → Apps → ScratchSpace** as a Jira admin on a test site, or use
a project enabled under **Team access**. Select **Create space**.

| Field | Demo value |
| --- | --- |
| Space name | `test-space` |
| Lifetime | `2h` |
| Starting point | Mirror a Jira project |
| Source project | Platform Development, or your own project |
| Work items | Copy from a JQL query |
| JQL condition | `issuetype = Story` |
| Item limit | `3` |

ScratchSpace limits the query to the selected project. Look for **Copy 3 work items**
in the plan, review the warnings and select **Create space**. When the status
reads **Ready**, the report lists the copies under a new Jira key starting with `SX`.

| Review the plan | Check the copy |
| --- | --- |
| [![Create space with a two-hour lifetime and three Stories](docs/assets/test-space-plan.png)](docs/assets/test-space-plan.png) | [![Ready test-space with three work items and a new project key](docs/assets/test-space-report.png)](docs/assets/test-space-report.png) |

*Local preview. Select either screenshot to see it full size.*

### 2. Run a test

**In Jira or the preview**, try **Require Code Review** on a compatible
Kanban workflow. If asked to add a site-wide status, approve only if you
want to keep it after cleanup.

ScratchSpace checks that the first copied item cannot skip review, then
moves it through **In Progress → Code Review → Done**. Look for **Checks passed**.
In the local demo, one item is now Done and two are still In Progress.
Expand **Changes → Workflows** to compare both versions.

**To test your own bot in Jira**, choose **Open in Jira**. Point the bot at
the new `SX…` project key. Return to **Report → Refresh** to see what
happened to the three work items.

### 3. Save the setup and run it again

Select **Save** on the running space. Under **Definitions**, pick
**Use definition**, give the next run a new name and select **Create space**.
Each run reads the current source and repeats the query.

To share the setup with a teammate, open **Definition → Download** on the
mirror. They can choose **Create space → Import YAML** and review the plan.
The [demo definition](examples/test-space.yml) works the same way.

You can **Extend** the lifetime or use **Delete → Delete space** to finish early.
An hourly cleanup moves expired projects to Jira trash. Saved definitions remain.

## What stays separate

| In the copy | On the same Jira site |
| --- | --- |
| Independent workflows, screens, work type schemes and permission schemes | Statuses, field definitions, work type definitions and user accounts stay shared. |
| Up to 25 eligible work items with new keys and initial statuses | Originals stay in place. Site-wide automation and notifications can still run. |

Check **What is isolated?** before copying sensitive data. Jira permissions still
control who can see the copied items. Project automation rules are outside the copy.

- **Watch** selects which settings to track, including components, unreleased versions, Advanced forms and supported project features.
- **Save** records the definition and a settings summary. Choose **Definitions → Download settings** to inspect the summary. Use **Save definition** in the editor to keep a recipe before creating a space.
- **Deploy changes** previews the destination and changes. An authorized maintainer or Jira admin selects the settings to apply and confirms the original project. Test work items stay in the copy.

For an independent Kanban project, choose **Empty space**. You can save it and
reuse the definition. On a new site, a Jira admin can also try **Sample project
→ Create sample** and use **End demo** to remove both temporary projects.

## Keep a history in Bitbucket or GitHub

Git is optional. A Jira admin can connect one private repository for the site.
Start with a commit on the default branch `main`.

1. Open the branch icon, **Repository connections**, and choose the host.
2. Enter the path after `bitbucket.org/`, such as `acme/jira-config`, or paste the HTTPS clone URL. For GitHub, use `owner/repository`.
3. In Bitbucket, open **Repository settings → Security → Access tokens**, create a repository token and grant **Repositories → Write**. For GitHub, create a fine-grained token for just that repository with **Contents → Read and write**.
4. Paste the token into ScratchSpace and select **Connect repository**.

An admin’s first **Save** creates a branch for that space. Save again after a
change and choose **View commit** to compare versions. The repository token
stays in Forge secret storage. [More about Save and access](docs/reference.md#repository-access).

## Rovo and MCP

In Rovo, choose **ScratchSpace Pilot**. Replace `PLAT` with your project key.

> Plan a two-hour mirror of PLAT called test-space. Copy up to three Stories.
> Show me the plan and wait for my approval. Leave the original project unchanged.

### Use the CLI

[Enable MCP](#enable-mcp-after-installation) before signing in. If you installed
your own Forge build, [set the app ID](#install-on-jira-cloud). Use Node.js 22
or later and sign in to the same Jira site in your browser.

```sh
npm install -g scratchspace
scratchspace login
scratchspace doctor
```

From the repository root, edit [examples/test-space.yml](examples/test-space.yml)
to use your project key. Choose another space name if `test-space` is in use.

```sh
scratchspace plan examples/test-space.yml
scratchspace create examples/test-space.yml --yes
```

Use the returned scratch key in place of `SX86312C7`.

```sh
scratchspace report SX86312C7
scratchspace compare SX86312C7
scratchspace save SX86312C7 --yes
```

Open **Spaces** in Jira to inspect the same project. Give parallel tests
different names. Coding agents such as Claude Code and Codex can use
[the ScratchSpace skill](skills/scratchspace/SKILL.md) and `--json` for structured results.

[CLI commands](cli/README.md) · [MCP tools and deployment controls](docs/reference.md#agent-tools)

## Run locally

From a checkout of this repository, use Node.js 22 and npm.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite and follow the [three-item demo](#try-it-with-three-work-items).
The preview simulates Jira and Git in memory. It needs no credentials and
resets when the server stops. Jira links and live JQL searches require Jira Cloud.

To use the same preview from another terminal, run
`node cli/scratchspace.mjs --preview list`. Use `--preview` on every local command.

## Install on Jira Cloud

To run your own copy, use a clean checkout, a Jira Cloud test site you
administer and the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/).
Replace `YOUR-SITE` with your site name. Run
[`forge register`](https://developer.atlassian.com/platform/forge/cli-reference/register/)
once in the new checkout. It writes your own app ID to `manifest.yml`.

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

Open **Jira → Apps → ScratchSpace** and allow access. For the CLI or coding
agents, [enable MCP on this installation](#enable-mcp-after-installation).
To point the published
CLI at your registration, replace `YOUR_APP_UUID` below with the UUID at the end
of `app.id` in `manifest.yml`. Set these variables in your terminal before
[signing in to the CLI](#use-the-cli).

```sh
export SCRATCHSPACE_APP_ID=YOUR_APP_UUID
export SCRATCHSPACE_ENVIRONMENT=development
```

## Project resources

- [Architecture](ARCH.md) covers isolation, permissions, storage and recovery.
- [Reference](docs/reference.md) covers team access, agent tools, deployment and tests.
- [Example definitions](examples/) include the demo, release checks and incident triage.
- [MIT license](LICENSE)
