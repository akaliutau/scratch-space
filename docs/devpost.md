# ScratchSpace

ScratchSpace is Lightweight Disposable Spaces for Atlassian

[Watch the demo](https://youtu.be/HLuC6vjUTIU) · [Source code](https://github.com/akaliutau/scratch-space)

[Install on Jira Cloud](https://developer.atlassian.com/console/install/79073e54-f681-45e7-b8ff-a55af71ca723?signature=AYABeOoe9z1DZX3p%2F6U5gAHWshkAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB8M8EeHEtPmV54aTJ5e7HiAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNFja6gCzyBWtNY5ygIBEIA7Kk9AF%2BpwFXLMqimfsvDBFJzYjsm2N27r%2F80ayoRoCJSz1BRLRwusVSbngUhqMEYDb8xXS1983jsDGiUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGLi4QaRCC%2BKnNDJGUarjZOAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMptUhcP5DD3VD%2FYXvAgEQgDvd4kiZKCjKyvRHyMovjDQI2tpTiydGTHQdeVRrc4SG6RRMwyNWtRtiToYSjZI0xRPVC4m54yx5s8MtxAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfnjsn9EEnjA%2BEokngv1BXAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxXMpi3vDX0cAPhWS4CARCAOxFVpC59dRkL%2FKZdhyXmglUx966UgSvFFde2TksYRktx1Be5iTVoE2%2F17p6xtKJ82rO%2FNl%2F%2BwAwcHOAuAgAAAAAMAAAQAAAAAAAAAAAAAAAAAGB%2BcVh8DuVvSZAO8nVEcHz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJIP5qk5Lk6j%2B8%2FblvqJRvHqCDY%2BaGcsyuXIqdj4Wt6cCIQnJ%2B6nxXjRSN8%2Fftm6lvQf0m7Hs2uJeK5cn0fpuWJTYI%3D&product=jira)


## Inspiration

Software development is a race against time. But nobody cancelled the quality control, and neither people nor AI agents are immune to making mistakes. Can a bot skip code review and move a story straight to Done? How can you quickly test your actual Jira workflow without risking the backlog, and what will break if you change a workflow? Corrupting records or settings can have serious consequences. 

ScratchSpace gives a place to test those safely.

## What it does

ScratchSpace is designed to quickly create and manage lightweight disposable playgrounds in Atlassian, where one can test new workflows, bot automation, or new Atlassian apps. One can set up and manage these spaces in three different ways: manually via UI, using Rovo + MCP and using our companion ScratchSpace CLI alongside the standard Forge CLI for terminal-based automation and massive parallel testing.

## How we built it

We built ScratchSpace on Atlassian Forge. When you choose a project, work items and a lifetime, the app records those choices in a reusable YAML definition. Forge uses Jira’s APIs to build the copy and checks hourly for expired projects to clean up. YAML definition is essentially an exhaustive  description of scratch space, similar to Infrastructure-as-a-Code approach. 
Here is an example of `test-space.yml`:

```
version: 1
name: test-space
ttl: 2h
mirror: PLAT
seed:
  jql: issuetype = Story
  limit: 3
```

ScratchSpace Pilot in Rovo and the scratchspace CLI use the same Forge actions. Through Atlassian MCP, a coding agent can run a test from the terminal while you follow the results in Jira.

## The hardest part

It's the complexity of delicate,  interwoven dependencies within Atlassian resources, of course. ScratchSpace relies on the ability to create deep copies of resources, but this is not always straightforward. For example, two Jira projects can share a single workflow, meaning that editing one could inadvertently change the other. To prevent this, ScratchSpace verifies that workflows are independent before copying any stories. 
Another challenge is that not every resource can be queried or changed via the API.

## Vision

**Testing a Jira change should be as routine as testing code.**

In our demo, it takes about **20 seconds** to copy a team’s workflow and three Stories. Before rolling out a new review rule, we can verify that a bot can’t skip Code Review and that a reviewed Story can still reach Done.

Developers and AI agents can run tests in parallel without waiting for a shared test project. The team can inspect the results in Jira, deploy only the settings they approve and reuse the saved setup before the next release.
