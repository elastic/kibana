---
navigation_title: "Netskope"
type: reference
description: "Search Netskope alerts, incidents, and events, update incidents, and manage URL lists and SCIM group membership."
applies_to:
  stack: preview 9.7+
  serverless: preview
---

# Netskope connector [netskope-action-type]

Use the Netskope connector to search the alerts, incidents, and events of a Netskope tenant, and to list System for Cross-domain Identity Management (SCIM) users and policy URL lists. Actions that change data can update an incident, change and deploy URL lists, and change SCIM group membership. The connector works with the Netskope cloud tenant at `https://<tenant>.goskope.com`, through Netskope REST API v2.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use the read actions: `listAlerts`, `listIncidents`, `listEvents`, `listUrlLists`, and `listScimUsers`. The other actions aren't available to agents. You can run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change data, if the API token has write access to their endpoints. A workflow can also run them, including a workflow that an agent starts.

To keep these actions from running, enable only the read actions on the connector. For a connector that only agents should use, also give the token's service account a role with **Read** access only.
::::

The changes that `appendToUrlList`, `updateUrlList`, and `deleteUrlList` make stay pending until `deployUrlLists` runs. Agents can't run any of the actions that change data, including `deployUrlLists`, so a person or a workflow runs them.

## Create connectors in {{kib}} [define-netskope-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [netskope-api-credentials]

The connector uses one Netskope REST API v2 token. The token belongs to a service account, and the role of the service account sets which endpoints the token can use.

1. Sign in to the Netskope admin console with the predefined **Tenant Admin** role. A copy of that role can't create service accounts.
2. Go to **Settings** → **Administration** → **Administrators & Roles** → **Roles** and create a role. Allow only the permissions that the actions you plan to use need, and set the other permissions to **None**. [Required permissions](#netskope-permissions) lists the endpoint of each action.
3. Go to **Administrators** → **Service Account** and add a service account. Select the role and set how long the token is valid.
4. Copy the token when it appears. It's shown only once.
5. Paste the token into the connector's **API token** field.

### Required permissions [netskope-permissions]

The role of the service account must allow the permissions that cover the endpoints in the following table. The read actions need **Read**; the actions that change data need **Read + Write**. To see which endpoints a permission covers, point to its information icon in the role editor.

| Action | Endpoint | Access |
| --- | --- | --- |
| Connection test, `listUrlLists` | `/api/v2/policy/urllist` | Read |
| `listAlerts`, `listIncidents` | `/api/v2/events/datasearch` | Read |
| `listEvents` | `/api/v2/events/datasearch`, and `/api/v2/events/data` for `audit` and `infrastructure` | Read |
| `listScimUsers` | `/api/v2/scim/Users` | Read |
| `updateIncident` | `/api/v2/incidents/update` | Read + Write |
| `appendToUrlList`, `updateUrlList`, `deleteUrlList` | `/api/v2/policy/urllist` | Read + Write |
| `deployUrlLists` | `/api/v2/policy/urllist/deploy` | Read + Write |
| `updateScimGroupMembership` | `/api/v2/scim/Groups` | Read + Write |

### Connector configuration [netskope-connector-configuration]

Netskope connectors have the following configuration properties:

Tenant URL
:   The address of your Netskope tenant, for example `https://<tenant>.goskope.com`, without a path. The connector accepts only `https` addresses on `goskope.com`.

API token
:   The Netskope REST API v2 token. Paste the token only, without a prefix.

### Connector networking configuration [netskope-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the Netskope host to it.

### Test connectors [netskope-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads the names of the policy URL lists. It confirms the tenant URL, the API token, and the token's access to `/api/v2/policy/urllist`.

## Connector actions [netskope-connector-actions]

The Netskope connector exposes the following actions:

`listAlerts`
:   Searches alerts in a time range. `startTime` and `endTime` are Unix epoch seconds.

    `alertType` limits the search to one type: `policy`, `dlp`, `malware`, `uba`, `Compromised Credential`, or `watchlist`. `query` adds a Netskope query, combined with `alertType` using `and`. `fields` selects the returned fields.

    Returns `result` with the alert records, and `status`.

`listIncidents`
:   Searches incidents, such as data loss prevention (DLP) incidents, in a time range, optionally by `severity` (`Low`, `Medium`, `High`), `status` (`new`, `in_progress`, `resolved`), `policy` (the matched policy name), and `query`. The filters are combined with `and`.

    Netskope needs a start and an end time for this search, so the connector fills in a missing one. A missing `endTime` becomes the current time, and a missing `startTime` becomes 24 hours before `endTime`.

    Each record has the `object_id` that `updateIncident` needs, the matched `policy` and `rule`, `severity`, `status`, `assignee`, `file`, and `user`.

`updateIncident`
:   Changes one field of an incident. If `oldValue` doesn't match the incident's current value, Netskope doesn't find the incident and the update fails.

    Required inputs: `incidentId` (the incident's `object_id`), `field`, `newValue`, `oldValue` (the field's current value as `listIncidents` shows it), and `user` (the email address of the Netskope user making the change). `field` is `status` (`new`, `in_progress`, or `resolved`), `severity` (`Low`, `Medium`, or `High`), or `assignee` (an email address or `None`).

    Returns `incidentId`, `field`, `newValue`, `ok`, and Netskope's response in `result`.

`listEvents`
:   Searches events of one `eventType` in a time range: `page`, `application`, or `network` (with an optional `query`), `audit` (filtered with `auditType`, without `query`), or `infrastructure`. Returns `result` and `status`.

    For `audit` and `infrastructure`, Netskope needs a start and an end time, so the connector fills in a missing one. A missing `endTime` becomes the current time, and a missing `startTime` becomes 24 hours before `endTime`.

`listUrlLists`
:   Lists the policy URL lists with their `id`, `name`, `data.urls`, `data.type`, and `pending` flag. `pending: "1"` returns only lists with changes that aren't deployed, and `pending: "0"` only deployed lists. `field` returns one attribute, for example `name`. With `listId`, it reads that one list instead.

`appendToUrlList`
:   Adds URLs to an existing URL list and keeps its entries. Adding a URL that is already in the list changes nothing. The change stays pending until `deployUrlLists` runs.

    Required inputs: `listId` and `urls` (at least 1 and at most 10,000 per call). Optional inputs: `name` and `type` (`exact` or `regex`). When you omit them, the list keeps its current name and match type.

    Returns the list.

`updateUrlList`
:   Replaces all entries of a URL list with `urls`. To remove an entry, read the current entries with `listUrlLists` first and send them without it. Netskope refuses an empty `urls` array, so this action can't empty a list. The change stays pending until `deployUrlLists` runs.

    Required inputs: `listId` and `urls` (at least 1 and at most 10,000 per call). Optional inputs: `name` and `type` (`exact` or `regex`). When you omit them, the list keeps its current name and match type.

    Returns the list.

`deployUrlLists`
:   Deploys all pending URL list changes of the tenant, including deletions, so they take effect in policy. Netskope can't deploy one list alone, so this also deploys pending changes that other administrators made. Takes no input and returns all URL lists.

`deleteUrlList`
:   Deletes a URL list by `listId` and returns `listId` and `deleted`. The list is removed only after `deployUrlLists` runs. Netskope doesn't document this endpoint in its public API reference, so it might change. A list that doesn't exist fails with a not-found error.

`listScimUsers`
:   Lists SCIM users with `id`, `userName`, `emails`, and `active`, optionally with a SCIM `filter` such as `userName eq "a@example.com"`. The `id` is the `userId` that `updateScimGroupMembership` needs. Returns `Resources` and `totalResults`. Netskope can return more users than `count`, so the connector keeps only the first `count` users. Netskope sends all the users before the connector keeps the first `count`, so on a tenant with many users the response can exceed the {{kib}} response size limit (`xpack.actions.maxResponseContentLength`, 1 MB by default) and the action fails. Narrow the response with a `filter`.

`updateScimGroupMembership`
:   Adds a user to a SCIM group or removes the user from it. The connector reads the group, replaces the whole member list, and then reads the group again to confirm the change. The read and the replace aren't atomic, so the connector might overwrite a change that someone else makes to the same group at the same time. Don't run two membership changes for the same group at the same time.

    Required inputs: `groupId`, `userId`, and `operation` (`add` or `remove`).

    When the user is already in the requested state, nothing is written and the action succeeds with `outcome` `alreadyMember` or `notMember`. Returns `outcome` (`added`, `removed`, `alreadyMember`, `notMember`, or `pending`) and `memberCount`, the number of members in the last read. The action returns `added` or `removed` only when the second read shows the change. When Netskope accepts the change but the second read doesn't show it yet, the action returns `pending` with a `message`. Run the action again to check: it returns `alreadyMember` or `notMember` once the group shows the change. If the second read fails, the action fails with an error that says the change was sent but not confirmed.

### Behavior of the actions [netskope-action-behavior]

* **Pagination.** Each list action returns one page per call. `listAlerts`, `listIncidents`, and `listEvents` page with `offset` and `limit`. The default `limit` is 25, and the maximum is 1,000 for `listAlerts` and `listEvents` and 40 for `listIncidents`. `listScimUsers` pages with `startIndex` and `count` (up to 1,000). URL lists come in one response.
* **Errors.** A failed request fails the action with the HTTP status and the error message Netskope returned. A search that Netskope reports as failed arrives with HTTP 200 and fails the action with Netskope's status code and message.

## Usage notes [netskope-usage-notes]

* Netskope REST API v2 allows 4 requests per second per endpoint.
