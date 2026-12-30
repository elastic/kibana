---
navigation_title: "Mimecast"
type: reference
description: "Trace and investigate email in Mimecast Email Security, manage held mail, remediate delivered threats, and manage URL, sender, and group controls."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Mimecast connector [mimecast-action-type]

Use the Mimecast connector to investigate email threats in Mimecast Email Security (Cloud Gateway). You can trace messages and read their delivery detail, review the hold queue, decode Mimecast rewritten links, and read threat remediation incidents, the threat intelligence malware feed, managed URLs, blocked-sender policies, and groups. Actions that change data can release or reject held messages, remove delivered mail with a remediation incident, block or permit URLs and senders, and change the members of a group created in Mimecast. The connector calls Mimecast API 2.0 through the gateway of the region you choose.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data. The actions that change data in Mimecast aren't offered to agents: run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action of the connector, including the actions that change data, if the API application's role allows them. A workflow can also run them, including a workflow that an agent starts.

To keep these actions from running, give the API application of the connector a role with read permissions only.
::::

## Prerequisites [mimecast-prerequisites]

* Requires Mimecast API 2.0 on a Mimecast Email Security account on Cloud Gateway (MX-based). `getThreatFeed` also needs the Threat Intel feature on the account.
* An administrator who can create an API 2.0 application and its role. [Get API credentials](#mimecast-api-credentials) describes the steps and [Required permissions](#mimecast-permissions) lists the permission of each action.
* {{kib}} must reach the Mimecast gateway of the selected region over HTTPS.

## Create connectors in {{kib}} [define-mimecast-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [mimecast-permissions]

Each action needs the permission in the following table in the role of the API application.

| Action | Permission |
| --- | --- |
| Connection test | **Gateway** \| **Policies** \| **Read** |
| `searchMessages` | **Gateway** \| **Tracking** \| **Read** |
| `getMessageInfo` | **Gateway** \| **Tracking** \| **Read** |
| `decodeUrl` | **Account** \| **Dashboard** \| **Read** |
| `listHeldMessages` | **Account** \| **Monitoring** \| **Held** \| **Read** |
| `releaseHeldMessage` | **Account** \| **Monitoring** \| **Held** \| **Edit** |
| `rejectHeldMessage` | **Account** \| **Monitoring** \| **Held** \| **Edit** |
| `createRemediationIncident` | **Services** \| **Threat Remediation** \| **Edit** |
| `getRemediationIncident` | **Services** \| **Threat Remediation** \| **Read** |
| `findRemediationIncidents` | **Services** \| **Threat Remediation** \| **Read** |
| `getThreatFeed` | **Services** \| **Gateway** \| **Tracking** \| **Read** |
| `createManagedUrl` | **URL Protection** \| **Edit** |
| `listManagedUrls` | **URL Protection** \| **Read** |
| `deleteManagedUrl` | **URL Protection** \| **Edit** |
| `permitOrBlockSender` | **Gateway** \| **Managed Senders** \| **Edit** |
| `removeManagedSender` | **Gateway** \| **Managed Senders** \| **Edit** |
| `listBlockedSenderPolicies` | **Gateway** \| **Policies** \| **Read** |
| `findGroups` | **Directories** \| **Groups** \| **Read** |
| `listGroupMembers` | **Directories** \| **Groups** \| **Read** |
| `addGroupMember` | **Directories** \| **Groups** \| **Edit** (Mimecast documents **Read** for this endpoint, which changes data, so give the role **Edit**) |
| `removeGroupMember` | **Services** \| **Directory Sync** \| **Edit** |

### Get API credentials [mimecast-api-credentials]

The connector signs in as a Mimecast API 2.0 application with the OAuth 2.0 client credentials grant.

1. Sign in to the Mimecast Administration Console with an administrator whose role can manage application roles.
2. Create an administration role for the application that holds the permissions of the actions you plan to use. [Required permissions](#mimecast-permissions) lists the permission of each action.
3. Go to **Administration** → **Services** → **API and Platform Integrations** → **Available Integrations**, locate the **Mimecast API 2.0** tile, and select **Generate Keys**.
4. Assign the role from step 2 to the application. In the same wizard, select the products that the actions you plan to use belong to, such as **Gateway**, **Threat Management**, **Policy Management**, and **User and Group Management**, and then complete the registration wizard.
5. Copy the **Client ID** and the **Client secret** into the connector.

The role and the products work together. A 403 response with `app_forbidden` means that the application doesn't have the product that the route belongs to. A 403 response that says the operation is forbidden for the address means that the role is missing a permission.

### Connector configuration [mimecast-connector-configuration]

Mimecast connectors have the following configuration properties:

Region
:   The Mimecast API 2.0 gateway the connector calls. The default is **global**. See the [API Overview](https://developer.services.mimecast.com/api-overview) page of the Mimecast developer portal for the gateways.

Token URL
:   The token endpoint of the same gateway as the region: `https://api.services.mimecast.com/oauth/token` (default), or `/oauth/token` on the `uk-api`, `us-api`, or `de-api` host. The connector accepts only these four token URLs. When the token URL and the region belong to different gateways, every action fails without calling the Mimecast API.

Client ID
:   The client ID of the Mimecast API 2.0 application.

Client secret
:   The client secret of the same application. The connector sends the client ID and secret in the body of the token request and requests no scope: the application's role decides what it may do.

The regions map to the following Mimecast API 2.0 gateways:

| Region | API address | Use |
| --- | --- | --- |
| global | `https://api.services.mimecast.com` (default) | Served by the nearest healthy instance. Traffic can leave your region. |
| uk | `https://uk-api.services.mimecast.com` | API traffic stays in the UK instance. |
| us | `https://us-api.services.mimecast.com` | API traffic stays in the US instance. |
| de | `https://de-api.services.mimecast.com` | API traffic stays in the Germany (DE) instance, with no failover. |

### Connector networking configuration [mimecast-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. If you use `xpack.actions.allowedHosts`, add the host of the selected gateway.

### Test connectors [mimecast-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test gets an access token and reads one blocked-sender policy. It confirms the client credentials and the **Gateway** | **Policies** | **Read** permission. A 403 response can mean that the role is missing that permission or that the application doesn't have the product that the route belongs to. [Get API credentials](#mimecast-api-credentials) explains how to tell them apart.

## Connector actions [mimecast-connector-actions]

The Mimecast connector exposes the following actions:

`searchMessages`
:   Searches message tracking and returns the first page of tracked messages in `data[0].trackedEmails`, each with the `id` that `getMessageInfo` takes.

    * Give at least one of `from`, `to`, `subject`, `senderIP`, or `url`.
    * Optional `start` (Mimecast refuses a start more than about 30 days ago) and `end`.
    * Optional `route` (for example `inbound`) and `status` (for example `held` or `rejected`).
    * Optional `searchReason`, which Mimecast records for audit.

`getMessageInfo`
:   Gets the tracking detail of one tracked message by `id`: recipient, delivery and retention information, spam information, and attachments with their MD5 and SHA-256 hashes and verdict.

`decodeUrl`
:   Decodes a Mimecast URL Protection rewritten link, for example `https://protect-xx.mimecast.com/...`, to its original URL. Returns `url` and `success`.

`listHeldMessages`
:   Lists the hold queue: hold reason, hold group, policy, sender, recipients, subject, and the secure `id` of each message. Returns one page of `pageSize` messages (default 25, at most 100).

    * Set `admin` to `true` for the whole account, or give a `mailbox`.
    * Optional filters are `start`, `end`, `searchBy`, and `filterBy`.

`releaseHeldMessage`
:   Releases one held message to its recipients, by its secure `id` from `listHeldMessages` (input `secureId`). Returns an error when Mimecast doesn't report the message as released: the message might be unknown, not held, or already handled. An error that Mimecast lists in `fail[]` is returned even when `data` reports `release` as `true`. This can't be undone.

`rejectHeldMessage`
:   Rejects one held message so it isn't delivered, by its secure `id` from `listHeldMessages` (input `secureId`). Optional `reasonType`, a `message` returned to the sender, and `notify` to deliver a rejection notification to the sender (default `false`). Returns an error when Mimecast doesn't report the message as rejected: the message might be unknown, not held, or already handled. An error that Mimecast lists in `fail[]` is returned even when `data` reports `reject` as `true`. This can't be undone.

`createRemediationIncident`
:   Opens a threat remediation incident that removes delivered mail from mailboxes. Set `searchBy` to `hash`, `url`, or `message_ids` and give the matching `hash`, `url`, or `messageIds` (up to 1,000 message IDs, with the `<` `>` delimiters), plus a `reason`. Optional `start` and `end` limit the delivery window. Without them, Mimecast searches the last calendar month up to now. Returns the incident `id` and `code`.

`getRemediationIncident`
:   Gets one remediation incident by `id`: type, reason, search criteria, and the counts identified, successful, failed, restored, and excluded.

`findRemediationIncidents`
:   Finds remediation incidents. Give at least one of the following inputs.

    * `start` or `end`.
    * `searchBy`, one search on `all`, `code`, `file_hash`, or `reason`.
    * `filterBy`, the incident type `notify_only`, `automatic`, `manual`, or `restore`.

    Returns one page of `pageSize` incidents (default 25, at most 100), each with `id`, `code`, `type`, `reason`, the create and modified times, `remediatedBy`, and the identified, successful, failed, restored, and excluded message counts.

`getThreatFeed`
:   Gets the threat intelligence malware feed as text in `content`.

    * `feedType` is `malware_customer` (your account, default) or `malware_grid` (all customers).
    * `fileType` is `csv` (default) or `stix`.
    * The window is at most the last 7 days.
    * Optional `token` from a previous response continues the feed.
    * Optional `maxLength`.

    `content` holds at most `maxLength` characters (default 20,000, up to 100,000), and `truncated` is `true` with the full length in `totalLength` when the feed is longer. The `malware_grid` feed can be several hundred kilobytes and fails above the {{kib}} action response limit (`xpack.actions.maxResponseContentLength`, 1 MB by default), so keep the window short. When Mimecast has no feed data for the window, `content` is empty and `noResults` is `true`. `nextToken` holds the token of the next part of the feed, or `null` when Mimecast returns none. To continue the feed, pass it back as `token`.

`createManagedUrl`
:   Creates a URL Protection managed URL entry that blocks or permits a URL or domain. `matchType` `explicit` matches the full URL, `domain` the whole domain. `disableRewrite` and `disableUserAwareness` apply to permitted entries, and `disableLogClick` turns off the logging of visits to the link. The URL can't contain a fragment (`#`). Returns the entry `id`.

`listManagedUrls`
:   Lists URL Protection managed URL entries. Give `domainOrUrl`, `domainOrComment`, or both. Optional `filterBy` on `overridetype` (`all`, `permitted`, or `blocked`) and `exactMatch`. With `exactMatch` set to `true`, Mimecast matches the whole URL, so a bare domain finds nothing. To search by domain, leave `exactMatch` unset. Returns one page of entries with their `id`, `domain`, `action`, and `matchType`. Optional `pageSize` is 1 to 100, and without it Mimecast uses its own page size.

`deleteManagedUrl`
:   Deletes one managed URL entry by `id`. Returns `id`, `deleted`, and `notFound`. An `id` that doesn't exist returns `deleted` as `false` and `notFound` as `true` instead of an error, so a repeated delete succeeds. Other errors fail the action.

`permitOrBlockSender`
:   Permits or blocks a `sender` (address or domain) for the recipient `to` in Managed Senders. `action` `permit` lets the sender bypass spam checks, and `block` rejects its mail. Returns the entry `id`, `sender`, `to`, and `type`.

`removeManagedSender`
:   Removes a `sender` (address or domain) from the Managed Senders entries of the recipient `to`, to undo `permitOrBlockSender`. Returns `sender`, `to`, and `removed`. Mimecast answers with no body and has no route that lists Managed Senders, so the removal can't be read back. A sender with no entry also returns success, so a repeated removal succeeds. Other errors fail the action.

`listBlockedSenderPolicies`
:   Lists the Cloud Gateway blocked-sender policies: `id`, description, option, from and to targets, validity window, and whether each is enabled. It lists policies only. It doesn't return the permitted or blocked sender entries that `permitOrBlockSender` writes to Managed Senders, because Mimecast API 2.0 has no endpoint that lists those entries. `pageSize` is 1 to 100 (default 25). Returns `policies` and `nextPage`.

`findGroups`
:   Finds groups. `source` is `cloud` (groups created in Mimecast, the only groups whose members can be changed) or `ldap` (synchronized groups). Without `source`, both kinds are returned. `query` is a case-insensitive contains filter on the group description. Returns one page of `pageSize` groups (default 100, at most 100) in `groups`, each with `id`, `description`, and `source`, and the next-page token in `nextPage`. A group that Mimecast repeats within a page is returned once. Pass the group `id` as `groupId` to the other group actions.

`listGroupMembers`
:   Lists the members of a group by `groupId`: `emailAddress`, `name`, `internal`, `domain`, `type`, and `note`. `type` tells how the entry was created, for example `CREATED_MANUALLY`, and is returned as Mimecast sends it. Optional `domain` filter. Returns one page of `pageSize` members (default 100, at most 100) in `groupMembers` and the next-page token in `nextPage`.

`addGroupMember`
:   Adds one email address or domain in `value` to a group created in Mimecast (`source` `cloud`), with an optional `note` of at most 100 characters. A `value` that contains `@` is added as an email address, and any other value as a domain. Returns `results` with `member` and `success`, plus `changed`. Synchronized (`ldap`) groups can't be changed. When Mimecast reports `success` as `false`, for example because the member is already in the group, `changed` is `false` instead of an error, so a repeated add succeeds.

`removeGroupMember`
:   Removes one email address or domain in `value` from a group created in Mimecast. A `value` that contains `@` is removed as an email address, and any other value as a domain. Returns `results` with `member` and `success`, plus `changed`. When Mimecast reports `success` as `false`, for example because the member isn't in the group, `changed` is `false` instead of an error, so a repeated remove succeeds.

## Usage notes [mimecast-usage-notes]

* **Pagination.** `listHeldMessages`, `findRemediationIncidents`, and `listManagedUrls` return the next-page token in `meta.pagination.next`, and `listBlockedSenderPolicies`, `findGroups`, and `listGroupMembers` return it in `nextPage`. Pass it back as `pageToken`. Each call returns one page. `searchMessages` returns the first page, because Mimecast offers no page input for it.
* **Date-times.** `start` and `end` take an ISO 8601 date-time with a time zone, for example `2026-12-01T00:00:00Z`. The connector converts them to UTC in the form Mimecast reads, `2026-12-01T00:00:00+0000`, without fractions of a second.
* **Input limits.** The connector sets a default `pageSize` of 25 (100 for `findGroups` and `listGroupMembers`) and caps the `pageSize` of `listHeldMessages`, `findRemediationIncidents`, and `listManagedUrls` at 100. It returns at most 20,000 characters of feed text by default, and you can change this with `maxLength`. Where Mimecast sets no limit, the connector also caps each input at a large size. These caps aren't Mimecast limits. Mimecast limits a remediation incident to 1,000 `messageIds`, the `pageSize` of `listBlockedSenderPolicies`, `findGroups`, and `listGroupMembers` to 1 to 100, and a group member `note` to 100 characters.
* **Errors.** A failed action returns Mimecast's error code and message, also when Mimecast reports the error in an HTTP 200 response. When Mimecast responds with an HTTP error, its status is in `error_meta.statusCode`.
* **Untrusted data.** Message subjects, senders, URLs, and feed content come from email and are untrusted data.
