# ScratchSpace

ScratchSpace is Lightweight Disposable Spaces for Atlassian

[Watch the demo](https://youtu.be/VFBd0FKNuOc) · [Source code](https://github.com/akaliutau/scratch-space)

[Install on Jira Cloud](https://developer.atlassian.com/console/install/79073e54-f681-45e7-b8ff-a55af71ca723?signature=AYABeOoe9z1DZX3p%2F6U5gAHWshkAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB8M8EeHEtPmV54aTJ5e7HiAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNFja6gCzyBWtNY5ygIBEIA7Kk9AF%2BpwFXLMqimfsvDBFJzYjsm2N27r%2F80ayoRoCJSz1BRLRwusVSbngUhqMEYDb8xXS1983jsDGiUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGLi4QaRCC%2BKnNDJGUarjZOAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMptUhcP5DD3VD%2FYXvAgEQgDvd4kiZKCjKyvRHyMovjDQI2tpTiydGTHQdeVRrc4SG6RRMwyNWtRtiToYSjZI0xRPVC4m54yx5s8MtxAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfnjsn9EEnjA%2BEokngv1BXAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxXMpi3vDX0cAPhWS4CARCAOxFVpC59dRkL%2FKZdhyXmglUx966UgSvFFde2TksYRktx1Be5iTVoE2%2F17p6xtKJ82rO%2FNl%2F%2BwAwcHOAuAgAAAAAMAAAQAAAAAAAAAAAAAAAAAGB%2BcVh8DuVvSZAO8nVEcHz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJIP5qk5Lk6j%2B8%2FblvqJRvHqCDY%2BaGcsyuXIqdj4Wt6cCIQnJ%2B6nxXjRSN8%2Fftm6lvQf0m7Hs2uJeK5cn0fpuWJTYI%3D&product=jira)


## Inspiration

Software development is a race against time. But nobody cancelled the quality control, and neither people nor AI agents are immune to making mistakes. ScratchSpace was designed to quickly create a lightweight disposable playgrounds in Atlassian, where one can test new workflows, bot automation, or new Atlassian apps.

That’s why we built ScratchSpace. It gives us a place to test with the workflows, settings and work items we already use in Jira.

## What it does

In our demo, a temporary copy of **Platform Development** with those three work items is ready in about **20 seconds**.

You can follow along on a Jira Cloud test site. The README covers installation and includes a local demo.

1. Open **Apps → ScratchSpace → Create space**.
2. Name it `test-space`, set a lifetime of `2h` and choose **Mirror a Jira project**.
3. Select a company-managed project. Choose **Copy from a JQL query**, enter `issuetype = Story` and set **Item limit** to `3`.
4. Review the plan and select **Create space**. When it’s ready, choose **Open in Jira**.

The copy has its own project key. Point your bot at that key and run it. Back in ScratchSpace, **Refresh** shows what happened to each work item. **Changes** shows how the project settings differ from the original.

## Keep the setup

Select **Save**. Next time, open **Definitions → Use definition** and give the new space a name. Share the YAML file with a teammate so they can run the same test.

For version history, a Jira admin can connect a private Bitbucket or GitHub repository. Each space gets its own branch.

## How we built it

We built ScratchSpace on **Atlassian Forge**. Jira hosts the temporary projects. Forge stores the definitions and cleans up expired copies.

Ask **ScratchSpace Pilot** in Rovo to plan a copy, or use the `scratchspace` CLI from your terminal. Through **Atlassian MCP**, coding agents can run tests side by side in separate projects. You can open the same projects in Jira and review the results.

## The hard part

Two Jira projects can share a workflow. Editing it in one can affect the other. ScratchSpace creates and verifies independent copies of the workflows before adding work items. Global statuses and fields stay shared, and site-wide automation can still run.

## What we’re proud of

You can compare the copy with the original, select the settings that worked and approve them for deployment. The test work items stay in the copy.

## What’s next

We’d like to run the same test against several workflow changes and show the results side by side.

**The project is disposable. The test is repeatable.**
