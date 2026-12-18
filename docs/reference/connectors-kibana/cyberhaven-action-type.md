---
navigation_title: "Cyberhaven"
type: reference
description: "Read and update Cyberhaven incidents, including their status, close reason, close note, and assignee, and look up Cyberhaven users."
applies_to:
  stack: preview 9.7+
  serverless: preview
---

# Cyberhaven connector [cyberhaven-action-type]

Use the Cyberhaven connector to read and update incidents in Cyberhaven, a data security platform that raises an incident when a policy matches a risky data movement, such as a sensitive file uploaded to a personal cloud account. The connector reads an incident's status, close reason, close note, and assignee, and changes them. It also looks up a Cyberhaven user, for example to turn the user ID of an incident's assignee into an email address. The connector works with a Cyberhaven tenant through the Cyberhaven public API (v2).

You can use this connector in **Agent Builder** and **Workflows**. Agents can use `getIncident` and `getUser`, which only read data. `updateIncident` changes incidents in Cyberhaven, so it isn't offered to agents: run it in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including `updateIncident`, if the API key's role allows it. A workflow can also run it, including a workflow that an agent starts. For a connector that only agents should use, give its API key a role without the Incidents update permission.
::::

## Prerequisites [cyberhaven-prerequisites]

Before you create the connector, make sure that:

* You have a Cyberhaven tenant with API access, and a Cyberhaven user who can create API keys.
* The {{kib}} host can reach the API host of your tenant over HTTPS (port 443).

## Create connectors in {{kib}} [define-cyberhaven-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cyberhaven-api-credentials]

The connector signs in with a Cyberhaven API key.

1. In the Cyberhaven console, go to **Settings** → **API keys**.
2. Create an API key with a role that includes the permissions of the actions you plan to use: Incidents read (`incident__read`), Incidents update (`incident__update`), and User read (`user__read`). [Required permissions](#cyberhaven-permissions) lists the permission of each action.
3. Set the validity date of the key. A key is valid for at most one year, so replace it in the connector before it expires.
4. Copy the key. Cyberhaven shows it only once.

Create a key for this connector alone, so you can revoke it without affecting anyone else's access.

### Connector configuration [cyberhaven-connector-configuration]

Cyberhaven connectors have the following configuration properties:

Cyberhaven API URL
:   The public API address of your Cyberhaven tenant: the `https` address you sign in at, followed by `/public`, for example `https://your-tenant.cyberhaven.io/public`. Only `https` addresses whose path ends in `/public` are accepted.

API key
:   The Cyberhaven API key, which the Cyberhaven API calls a refresh token. The connector exchanges it for an access token, which expires after 15 minutes. The key's role needs Incidents read (`incident__read`), Incidents update (`incident__update`), and User read (`user__read`); see [Required permissions](#cyberhaven-permissions).

### Connector networking configuration [cyberhaven-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. The host of the Cyberhaven API URL must be in the {{kib}} allowed hosts list (`xpack.actions.allowedHosts`).

### Test connectors [cyberhaven-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test exchanges the API key for an access token, which confirms the API URL and the API key. It doesn't check the permissions of the key's role. The access token is never shown.

## Connector actions [cyberhaven-connector-actions]

The Cyberhaven connector exposes the following actions:

`getIncident`
:   Reads one incident by its ID (`incidentId`). The ID is the `event.id` of the Cyberhaven incident documents in {{es}}. Returns the Cyberhaven response: `resources[0]` is the incident and `size` is `1`. The incident includes:

    * `status` (`open` or `closed`), `close_reason` (`reason_unspecified` while the incident is open), `close_note`, and `last_modified`.
    * `assigned_to`: a Cyberhaven user ID when the incident was assigned to a user, in the Cyberhaven console or with the user's email address through the API, or other text that was set through the API.
    * `policy` with its `id`, `name`, and `severity`, the user whose activity raised the incident in `user.id`, and the first and last events of the data movement in `event_lineage_id`.

    Cyberhaven has no request that reads a single incident, so the connector lists incidents filtered by the ID. When the answer has no incident with the ID and no Cyberhaven error, the action fails with a message that starts with `[404]`, a status that the connector sets. When Cyberhaven answers with an error instead of the incident, the message starts with `[200]`, the status of that answer, followed by the Cyberhaven error message.

`updateIncident`
:   Changes one or more of an incident's status, close reason, close note, and assignee. Pass the `incidentId` and at least one of the following:

    * `status`: `open` or `closed`. With `closed`, also pass `closeReason`.
    * `closeReason`: `valid`, `invalid_user_exempt`, `invalid_data_mislabled`, `invalid_destination_not_risk`, or `invalid_other`. Pass it together with the status `closed`. To change the reason of a closed incident, pass the status `closed` again.
    * `closeNote`: up to 4,000 characters.
    * `assignee`: the email address of a Cyberhaven user, a Cyberhaven user ID, or other text. For an email address, Cyberhaven stores the ID of the user who has it. A value with `@` that isn't the email address of a Cyberhaven user fails with a `400` error. Text without `@` is stored as given and isn't checked against the users.

    The connector asks for the status `closed` and a close reason together, because Cyberhaven closes an incident that gets no reason as `valid`, and accepts a reason for an open incident without applying it. Reopening an incident clears its close reason and keeps its close note.

    This action isn't available to agents.

`getUser`
:   Reads one Cyberhaven user by user ID (`userId`), for example the user ID in an incident's `assigned_to`, to get the user's email address. Returns the Cyberhaven response: `resources[0]` has the user's `id`, `name`, `email`, `status` (`active` or `disabled`), `role_ids`, and `scope_id`, and `size` is `1`. A value that isn't a user ID, such as an email address, fails with a `400` or `404` error.

### Behavior of the actions [cyberhaven-action-behavior]

* **Errors.** A failed request fails the action. The message starts with the HTTP status in square brackets, then the action name and the Cyberhaven error message: `[<status>] <action>: <message>`. The connector doesn't retry a failed request.
* **Authentication errors.** A `401` error means that Cyberhaven rejected the access token. A `403` error means that the API key is revoked or disabled, or that its role lacks the permission of the action. After either error, the connector drops its access token, and the next action exchanges the API key again.
* **Identifiers.** `incidentId`, `userId`, and `assignee` can be up to 256 characters. The connector removes leading and trailing spaces, refuses `.` and `..` as an ID, and encodes IDs that it places in the request path.

## Required permissions [cyberhaven-permissions]

Each action needs the following permission in the role of the API key.

| Action | Permission |
| --- | --- |
| Connection test | None. Any valid API key can be exchanged for an access token. |
| `getIncident` | Incidents read (`incident__read`) |
| `updateIncident` | Incidents update (`incident__update`) |
| `getUser` | User read (`user__read`) |
