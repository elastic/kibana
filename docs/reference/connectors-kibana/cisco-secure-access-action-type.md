---
navigation_title: "Cisco Secure Access"
type: reference
description: "Use the Cisco Secure Access connector to block destinations, end VPN sessions, revoke zero trust devices, and read reports, rules, and intelligence."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Cisco Secure Access connector [cisco-secure-access-action-type]

Use the Cisco Secure Access connector to look up destination lists, activity reports, access rules, remote-access VPN sessions, zero trust devices, and the domain, IP, and URL intelligence of Cisco Secure Access. Actions that change data can add destinations to a block or allow list, remove them, create and delete destination lists, disconnect VPN users, and revoke the trust of a zero trust device. The connector works with Cisco Secure Access, Cisco's cloud (SaaS) security service, through the Secure Access API of your organization's region.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data.

::::{note}
Six actions change data in Secure Access, so they aren't available to agents: `addDestination`, `removeDestination`, `createDestinationList`, `deleteDestinationList`, `disconnectVpnUser`, and `revokeDeviceTrust`. You can still run them in workflows, including a workflow that an agent starts, or with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way when the API key has write scopes. To keep these actions from running, enable only the read actions on the connector, or give the API key read-only scopes.
::::

## Prerequisites [cisco-secure-access-prerequisites]

Before you create a Cisco Secure Access connector:

- You need an Elastic subscription with Enterprise or higher (or an Elastic serverless project).
- You need a Cisco Secure Access organization and a dashboard account with the **Full Admin** role, which can add API keys under **Admin** → **API Keys**.
- You need a Cisco Secure Access API key. The connector accepts only the Secure Access token URLs, so API keys of a Cisco Umbrella-only subscription aren't supported.

## Create connectors in {{kib}} [define-cisco-secure-access-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cisco-secure-access-api-credentials]

The connector signs in with a Secure Access API key and its key secret, using the OAuth 2.0 client credentials grant.

1. Sign in to the Secure Access dashboard.
2. Go to **Admin** → **API Keys** and add an API key.
3. Select the scopes of the actions you plan to use. [Required scopes](#cisco-secure-access-scopes) lists the scope of each action. Select **Read-Only** for the actions that read and **Read/Write** for the actions that change data.
4. Create the key.
5. Copy the **API Key** into the **Client ID** field and the **Key Secret** into the **Client secret** field. Secure Access shows the key secret only once.

### Connector configuration [cisco-secure-access-connector-configuration]

Cisco Secure Access connectors have the following configuration properties:

Region
:   The Secure Access API region of your organization. The default is Global. The connector builds the API address from the region, as in the following table.

| Region | API address | Token URL |
| --- | --- | --- |
| Global | `https://api.sse.cisco.com` (default) | `https://api.sse.cisco.com/auth/v2/token` |
| Australia | `https://api.au.sse.cisco.com` | `https://api.au.sse.cisco.com/auth/v2/token` |

Reporting data region
:   Where Secure Access stores your organization's report data: `us` (North America, the default) or `eu` (Europe). Find it in Secure Access under **Admin** → **Log Management**, in the **Data Storage** area. The report actions (`listActivity`, `listTopThreats`, `listTopDestinations`, `listTopIdentities`, `listTopCategories`, `getSummary`, and `listUsers`) read `/reports.us/v2` or `/reports.eu/v2` of the API address.

Token URL
:   The token URL of the same region as **Region**, from the table. The connector accepts only these two token URLs.

Client ID
:   The API key.

Client secret
:   The key secret of the same API key. The connector sends the API key and secret with HTTP Basic authentication to the token URL. The access token lasts one hour, and {{kib}} requests a new one when it expires.

### Connector networking configuration [cisco-secure-access-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. The host of the API address must be in the {{kib}} allowed hosts list (`xpack.actions.allowedHosts`).

### Test connectors [cisco-secure-access-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test gets an access token and reads one destination list. It confirms the API key, the key secret, the region, and the **Policies** → **Destination Lists** read scope. A 403 error means the API key lacks that scope.

## Connector actions [cisco-secure-access-connector-actions]

The Cisco Secure Access connector exposes the following actions:

`listDestinationLists`
:   Lists the destination lists of the organization, one page per call: `id`, `name`, `access` (for example `block` or `allow`), `isGlobal`, and `meta.destinationCount`. `page` starts at 1 and `limit` is 1 to 100 (default 100).

    * With `destinationListId`, reads that one list.
    * With `name`, returns the lists whose name equals the value, ignoring case. The connector reads the lists itself, up to the first 10,000, and returns `count`, `pagesScanned`, and `complete` (`false` when it stopped before reading every list). No match returns an empty `data` list.
    * Don't use `name` and `destinationListId` together.

`listDestinations`
:   Lists the entries of one destination list, one page per call: `id`, `destination`, `type` (`domain`, `url`, or `ipv4`), `comment`, and `createdAt`. `meta.total` is the number of entries. The entry IDs are what `removeDestination` accepts as `destinationIds`.

`addDestination`
:   Adds 1 to 500 destinations (domains, URLs, or IPv4 addresses) to a destination list, with an optional `comment` stored on each entry. Secure Access derives the type of each value. Before adding, the connector reads the list (up to 10,000 entries) and leaves out the values already on it, matched exactly and ignoring case. When every value is already on the list, nothing is sent and `added` is empty. On a list with more than 10,000 entries, a value beyond the first 10,000 isn't detected as already present.

    Returns `requested`, `added`, `alreadyPresent`, `pagesScanned`, and the list's `data` (`id`, `name`, `meta.destinationCount`).

    A destination list blocks or allows traffic only through the access rules that reference it. Secure Access rejects some URLs of high-volume domains, so add the domain instead. It also limits an organization to 250,000 destinations across all lists. The connector returns the Secure Access error unchanged. Undo with `removeDestination`.

`removeDestination`
:   Removes destinations from a destination list. Provide exactly one of:

    * `destinations`: 1 to 500 values (domain, URL, or IP address). Secure Access removes entries only by ID, so the connector reads the list (up to 10,000 entries) to find the IDs, matching each value exactly and ignoring case. Values that aren't on the list are returned in `notFound` and not sent. When none of the values is on the list, the action fails and nothing is removed. When the list has more than 10,000 entries, the error says how many were read: pass `destinationIds` instead.
    * `destinationIds`: 1 to 500 entry IDs from `listDestinations`, sent as given.

    Returns `removedIds`, `notFound`, `pagesScanned`, and the list's `data`. Undo with `addDestination`.

`createDestinationList`
:   Creates an empty destination list with a `name` and an `access` type: `block` or `allow` for containment, or `url_proxy`, `no_decrypt`, `warn`, or `none`. A new list has no effect until an access rule references it. This connector doesn't change access rules.

    When a list with the same name (ignoring case) and the same access type exists, the connector returns it with `alreadyExists: true` instead of creating a second one. When the existing list has another access type, the action fails and nothing is created. When there are more than 10,000 destination lists, a list with the same name beyond the first 10,000 isn't detected as already existing. Otherwise, the action returns `alreadyExists: false` and the new list, whose `id` you pass to `addDestination`.

`deleteDestinationList`
:   Deletes a destination list and all its entries, and returns `destinationListId`, `deleted`, and the Secure Access `status`. A deleted list can't be restored. A list that doesn't exist fails with a 404 error. What Secure Access does with a list that an access rule still references isn't documented: its answer is returned unchanged.

`listAccessPolicies`
:   Lists access rules, optionally filtered by `ruleName` (the name or part of it), with each rule's ID, name, action, enabled state, default flag, priority, and modification time, and `count`, the total number of rules. `limit` is 1 to 1,000 (default 10). This action only reads rules.

`disconnectVpnUser`
:   Ends the active remote-access VPN sessions of 1 to 500 users given by email address, optionally only for one VPN profile (`profileName`) or VPN region (`vpnRegion`). The users can connect again. Returns `message`, `statusCode`, `failed` (the `usernames` and `sessions` that weren't disconnected), and `partialFailure`, which is `true` when Secure Access answers 207 because some users failed. A user without an active session is reported the way Secure Access answers. Confirm with `listVpnSessions`.

`listVpnSessions`
:   Lists active remote-access VPN sessions with the session ID, user name, device, public IP address, login time, and VPN profile, and `total`. `usernames` (1 to 30 email addresses, sent as one comma-separated value) limits the list to those users. An empty list for a user after `disconnectVpnUser` shows the user is disconnected. `limit` is 1 to 1,000 (default 100).

`revokeDeviceTrust`
:   Revokes the certificates of one zero trust device of a user and removes the device from Secure Access. Needs `userId` and `deviceId`. `listDeviceCertificates` gives the device ID. Returns `userId`, `deviceId`, and `revoked`. The device must enroll again to reconnect. A device that was already removed fails with a 404 error.

`listDeviceCertificates`
:   Lists a zero trust user's enrolled devices with `devices[].deviceId` and their certificates, each with `certificateId`, `status` (`active`, `expired`, or `revoked`), `createdAt`, and `expiresAt`.

`listActivity`
:   Lists activity events of one `type` (`dns`, `proxy`, or `firewall`) between `from` and `to`, newest first. `from` and `to` are timestamps in milliseconds or relative times such as `-1days` and `now`. Secure Access keeps 90 days of activity. `limit` is 1 to 5,000 (default 100). Optional filters: `domains` and `threats` (`dns` and `proxy` only), `urls` (`proxy` only), `ip`, `identityIds`, `verdict`, and `categories`, each a single value or comma-delimited values. A filter given for a type that doesn't take it fails the action before any request.

`listTopThreats`
:   Lists the top threats (threat, threat type, and count) in DNS and web traffic between `from` and `to`, highest first. Takes `limit` (1 to 5,000, default 100), `offset`, and the report filters `domains`, `ip`, `identityIds`, `verdict`, `categories`, and `threats`.

`listTopDestinations`
:   Lists destinations by request volume (domain, counts, categories, and rank) between `from` and `to`, highest first. Takes the same inputs as `listTopThreats`.

`listTopIdentities`
:   Lists identities by request volume (identity, requests, counts, and rank) between `from` and `to`, highest first. Takes the same inputs as `listTopThreats`.

`listTopCategories`
:   Lists content and security categories by request volume (category ID, label, and type, count, and rank) between `from` and `to`. Takes `offset` and the report filters. Secure Access has no page size for this report.

`getSummary`
:   Returns aggregate counts between `from` and `to`: `requests`, `requestsallowed`, `requestsblocked`, `domains`, `identities`, `categories`, `applications`, and `files`. Takes the report filters.

`listUsers`
:   Lists the identities known to Secure Access reports (`id`, `label`, `type`, and `deleted`), optionally filtered by `search` (text the label contains) and `identityTypes`. This is the reports identity list, not a user directory. Use the `id` as `identityIds` in the report actions. `limit` is 1 to 5,000 (default 100).

`getDomainIntel`
:   Returns a domain's `categorization` (`status`: `-1` malicious, `1` safe, `0` undetermined, with the security and content categories and their labels) and its `risk` (`risk_score` from 0 to 100 and the `indicators` behind it). The connector makes two reads, and the action fails when either one fails.

`getIpIntel`
:   Returns the passive DNS records of an IPv4 or IPv6 address in `pdns` (names, record types, first and last seen, and categories), one page per call (`limit` 1 to 10,000, default 50). For an IPv4 address it also returns the autonomous system (AS) data in `asn`. When that lookup fails, `asn` is `null` and `asnError` holds the error, and the passive DNS result is still returned. For IPv6, `asn` is `null`.

`getUrlIntel`
:   Rates an `http` or `https` URL by its hostname: returns `url`, `host`, and the host's `categorization` (`status`: `-1` malicious, `1` safe, `0` undetermined, with the security and content categories). The URL's path and query aren't rated, because Secure Access has no URL rating read.

### Behavior of the actions [cisco-secure-access-action-behavior]

* **Pagination.** List actions return one page per call. `listDestinationLists` and `listDestinations` page with `page` (from 1) and `limit` (at most 100). The report actions, `listVpnSessions`, `listAccessPolicies`, `listUsers`, and `getIpIntel` page with `offset` and `limit`: pass `offset` plus `limit` for the next page. Only the `name` search of `listDestinationLists` and the value lookups of `addDestination`, `removeDestination`, and `createDestinationList` read several pages, up to the first 10,000 lists or entries.
* **Effect of changes.** Read the change back with the list action named in each action's description.
* **Result size.** Agent Builder cuts a tool result above about 20,000 tokens. A passive DNS record of `getIpIntel` is about 270 bytes (50 records are about 14 KB), an access rule of `listAccessPolicies` about 420 bytes, and a destination list about 350 bytes. Keep `limit` low when an agent reads a large page.
* **Errors.** A failed request fails the action with the HTTP status and body that Secure Access returned. A 401 error means the API key, the key secret, or the region is wrong. A 403 error means the API key lacks the scope of the action. The **Reporting data region** must match where Secure Access stores your organization's report data (**Admin** → **Log Management** → **Data Storage**). When it doesn't, a report action fails with a message that names the **Reporting data region** setting.

## Required scopes [cisco-secure-access-scopes]

Each action needs the API key scope in the following table.

| Action | Scope |
| --- | --- |
| Connection test | Policies → Destination Lists: Read-Only |
| `listDestinationLists` | Policies → Destination Lists: Read-Only |
| `listDestinations` | Policies → Destinations: Read-Only |
| `addDestination` | Policies → Destinations: Read/Write (the connector reads the list first) |
| `removeDestination` | Policies → Destinations: Read/Write (the connector reads the list first when you give values) |
| `createDestinationList` | Policies → Destination Lists: Read/Write (the connector looks the name up first) |
| `deleteDestinationList` | Policies → Destination Lists: Read/Write |
| `listAccessPolicies` | Policies → Rules: Read-Only |
| `disconnectVpnUser` | Admin → VPN: Read/Write |
| `listVpnSessions` | Admin → VPN: Read-Only |
| `revokeDeviceTrust` | Admin → Zero Trust Enrollment: Read/Write |
| `listDeviceCertificates` | Admin → Zero Trust Users: Read-Only |
| `listActivity` | Reports → Granular Events: Read-Only |
| `listTopThreats`, `listTopDestinations`, `listTopIdentities`, `listTopCategories`, `getSummary` | Reports → Aggregations: Read-Only |
| `listUsers` | Reports → Utilities: Read-Only |
| `getDomainIntel`, `getIpIntel`, `getUrlIntel` | Investigate: Read-Only |
