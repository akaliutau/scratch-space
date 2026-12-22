# ScratchSpace

ScratchSpace is Lightweight Disposable Spaces for Atlassian

[Watch the demo](https://youtu.be/HLuC6vjUTIU) · [Source code](https://github.com/akaliutau/scratch-space)

[Install on Jira Cloud](https://developer.atlassian.com/console/install/79073e54-f681-45e7-b8ff-a55af71ca723?signature=AYABeOoe9z1DZX3p%2F6U5gAHWshkAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB8M8EeHEtPmV54aTJ5e7HiAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNFja6gCzyBWtNY5ygIBEIA7Kk9AF%2BpwFXLMqimfsvDBFJzYjsm2N27r%2F80ayoRoCJSz1BRLRwusVSbngUhqMEYDb8xXS1983jsDGiUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGLi4QaRCC%2BKnNDJGUarjZOAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMptUhcP5DD3VD%2FYXvAgEQgDvd4kiZKCjKyvRHyMovjDQI2tpTiydGTHQdeVRrc4SG6RRMwyNWtRtiToYSjZI0xRPVC4m54yx5s8MtxAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfnjsn9EEnjA%2BEokngv1BXAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxXMpi3vDX0cAPhWS4CARCAOxFVpC59dRkL%2FKZdhyXmglUx966UgSvFFde2TksYRktx1Be5iTVoE2%2F17p6xtKJ82rO%2FNl%2F%2BwAwcHOAuAgAAAAAMAAAQAAAAAAAAAAAAAAAAAGB%2BcVh8DuVvSZAO8nVEcHz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJIP5qk5Lk6j%2B8%2FblvqJRvHqCDY%2BaGcsyuXIqdj4Wt6cCIQnJ%2B6nxXjRSN8%2Fftm6lvQf0m7Hs2uJeK5cn0fpuWJTYI%3D&product=jira)


## Inspiration

Software development is a race against time. But nobody cancelled the quality control, and neither people nor AI agents are immune to making mistakes. ScratchSpace was designed to quickly create a lightweight disposable playgrounds in Atlassian, where one can test new workflows, bot automation, or new Atlassian apps.

That’s why we built ScratchSpace. It gives us a place to test with the workflows, settings and work items we already use in Jira.

## What it does

In our demo, a temporary copy of **Platform Development** with those three work items is ready in about **20 seconds**.

To use the CLI or a coding agent after installation, open [Atlassian Administration](https://admin.atlassian.com/) as a site admin. Go to **Apps → Sites → your site → Connected apps → ScratchSpace → Details**. Under **Tools**, turn on **Allow MCP-compatible applications to use this app’s tools** and confirm.

1. Open **Jira → Apps → ScratchSpace**, allow access and select **Create space**.
2. Name it `test-space`, set a lifetime of `2h` and choose **Mirror a Jira project**.
3. Select a company-managed project. Choose **Copy from a JQL query**, enter `issuetype = Story` and set **Item limit** to `3`.
4. Review the plan and select **Create space**. When it’s ready, choose **Open in Jira**.

The copy has its own project key. Point your bot at that key and run it. Back in ScratchSpace, **Refresh** shows what happened to each work item. **Changes** shows how the project settings differ from the original.

## Keep the setup

Select **Save**. Next time, open **Definitions → Use definition** and give the new space a name. Share the YAML file with a teammate so they can run the same test.

For version history, a Jira admin can connect a private Bitbucket or GitHub repository. Each space gets its own branch.

## How we built it

We built ScratchSpace on **Atlassian Forge**. When you choose a project, work items and a lifetime, the app records those choices in a reusable YAML definition. Forge uses Jira’s APIs to build the copy and checks hourly for expired projects to clean up.

**ScratchSpace Pilot** in Rovo and the `scratchspace` CLI use the same Forge actions. Through **Atlassian MCP**, a coding agent can run a test from the terminal while you follow the results in Jira.

## The hardest part

Two Jira projects can share a workflow. Add a review step to one, and you could change how both teams work.

To make a deep copy, we had to trace each workflow to the screens it opens when a Story changes status. ScratchSpace copies both and verifies that the new project has its own workflows before adding the first Story. Site-wide statuses and fields stay shared.

Jira’s APIs also limit what apps can read or recreate. For example, ScratchSpace can copy an Advanced form template but can’t recreate a Jira survey. It flags these gaps so you know what your test covers.

## What we’re proud of

You can compare the copy with the original, select the settings that worked and approve them for deployment. The test work items stay in the copy.

## What’s next

We’d like to run the same test against several workflow changes and show the results side by side.

**The project is disposable. The test is repeatable.**
