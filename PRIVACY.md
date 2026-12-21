# ScratchSpace for Jira Privacy Policy

_Last updated 21 December 2026_

ScratchSpace lets teams test changes in temporary Jira Cloud projects. This policy covers the ScratchSpace app provided by Aliaksei Kaliutau and its optional command-line client.

## What we use and why

- **Account and access information.** We use Atlassian account IDs, display names and Jira permissions to check access, identify project owners and record who ran tests or deployed changes.
- **Project settings.** We read and store project identifiers, configuration, permissions, test results and deployment records to create copies, compare settings and support recovery.
- **Selected work items.** If you choose to copy work items, ScratchSpace can copy summaries, descriptions, work types, labels and priorities into the temporary Jira project. These fields and any text you include in saved definitions may contain personal information.

## Where information goes

Jira holds the projects and work items. Atlassian Forge holds the app’s records and saved definitions. Jira permissions govern access to copied work items. Existing site-wide rules and notifications may process them.

- **Bitbucket or GitHub.** If an administrator connects a private repository, saving can send configuration summaries, project or work item keys and a reduced definition to that repository. People with repository access can read those files. Forge secret storage holds the repository token.
- **Rovo, the CLI and other connected clients.** Clients receive the results of actions they request under your account. Detailed reports can include work item text. The CLI stores its sign-in session on your computer. Check the privacy practices of any external client you connect.
- **Optional automation inventory.** If an administrator pairs a local worker, it reads Jira rule metadata and returns summaries to ScratchSpace. Saves can include those summaries in the connected repository.

## Retention and deletion

You can delete a space early. An hourly job moves expired projects to Jira trash. Jira’s retention settings apply there. Pending operations or errors can delay cleanup. Deleting a space leaves previously deployed settings and repository history in place.

Saved definitions and summaries remain until you remove or replace them. The latest verified deployment recovery point is normally available for seven days. An active recovery can extend that period.

Remove saved setups under **Definitions**. An administrator can disconnect a repository to remove its stored token and revoke the token at the provider. Run `scratchspace logout` to clear the local CLI session.

Before uninstalling, delete any remaining scratch projects. Uninstalling stops scheduled cleanup. Atlassian’s [Forge storage policy](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/) governs retention of app records after uninstall.

## Privacy questions and requests

For access, correction or deletion of Jira data, contact your organization’s Jira administrator. For ScratchSpace questions or requests, use the email link on [Aliaksei Kaliutau’s contact page](https://akaliutau.github.io/). Include your site name and the relevant project key. Please leave out access tokens and sensitive work item content.
