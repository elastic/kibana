---
navigation_title: "Cloudflare"
type: reference
description: "Use the Cloudflare connector to block or challenge attackers at the edge, manage WAF custom rules, IP lists and DNS records, purge the cache, and read firewall events."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Cloudflare connector [cloudflare-action-type]

The Cloudflare connector connects {{kib}} to Cloudflare. Use it to contain a web attack at the Cloudflare edge: block or challenge a source with an IP Access Rule, add a WAF custom rule, add an address to an account IP list, read the firewall events of a zone, purge cached content, manage DNS records, and raise the zone security level.

You can use this connector in **Agent Builder** and **Workflows**.

::::{note}
Fifteen actions change your Cloudflare configuration, so they are not available to agents: `blockIp`, `challengeIp`, `deleteIpAccessRule`, `createFirewallRule`, `updateFirewallRule`, `deleteFirewallRule`, `addIpListItem`, `removeIpListItem`, `createIpList`, `deleteIpList`, `purgeCache`, `createDnsRecord`, `updateDnsRecord`, `deleteDnsRecord`, and `setZoneSecurityLevel`. Workflows can still call them, and you can run them with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API.
::::

This connector acts on your Cloudflare configuration. It is separate from the Cloudflare log integrations, which read Cloudflare logs into {{es}}.

## Requirements [cloudflare-requirements]

Tested with the Cloudflare API v4 (SaaS). Cloudflare is a cloud service, so there is nothing to install.

You need a Cloudflare account and an API token with the permissions of the actions you plan to use. The token owner must be able to read and change the account and zones you point the connector at. The actions work on every Cloudflare plan. Where an action needs a higher plan, the action says so.

{{kib}} reaches Cloudflare at `api.cloudflare.com` over HTTPS on port 443.

## Create connectors in {{kib}} [define-cloudflare-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cloudflare-api-credentials]

The connector authenticates with a Cloudflare API token, sent as a bearer token.

1. In the Cloudflare dashboard, go to **My Profile** → **API Tokens** for a user token, or **Manage Account** → **Account API Tokens** for a token owned by the account.
2. Select **Create Token**, then **Create Custom Token**.
3. Add the permissions of the actions you plan to use. Read-only use needs only the read permissions.
   * **Zone** → **Zone** → **Read**: `listZones` and the connection test.
   * **Zone** → **Firewall Services** → **Read** or **Edit**: IP Access Rules of a zone.
   * **Account** → **Account Firewall Access Rules** → **Read** or **Edit**: IP Access Rules of the account.
   * **Zone** → **Zone WAF** → **Read** or **Edit**: WAF custom rules.
   * **Account** → **Account Filter Lists** → **Read** or **Edit**: IP lists.
   * **Analytics** → **Read** for the zone: `getFirewallEvents`. Cloudflare's GraphQL Analytics guide builds this
     token as **Account** → **Account Analytics** → **Read** and then selects the zone under **Zone Resources**;
     a token with **Zone** → **Analytics** → **Read** for that zone also grants it.
   * **Zone** → **Cache Purge** → **Purge**: `purgeCache`.
   * **Zone** → **DNS** → **Read** or **Edit**: DNS records.
   * **Zone** → **Zone Settings** → **Read** or **Edit**: the zone security level.
4. Under **Account Resources** and **Zone Resources**, select the account and the zones the connector may act on.
5. Create the token and copy it. Cloudflare shows it only once.

### Connector configuration [cloudflare-connector-configuration]

Cloudflare connectors have the following configuration properties:

Account ID
:   The 32-character account ID shown on the account home page in the Cloudflare dashboard. IP lists and account-level IP Access Rules use it, and `listZones` lists the zones of this account.

Default zone ID
:   Optional. The 32-character hexadecimal zone ID shown on the zone overview page. Every zone action takes a `zoneId` that overrides it, so one connector can act on one zone or many. When it is empty, every zone action needs a `zoneId`.

API token
:   The API token from [Get API credentials](#cloudflare-api-credentials).

The connector calls the single global Cloudflare API host, `api.cloudflare.com`, so there is no URL or region to choose.

### Connector networking configuration [cloudflare-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add `api.cloudflare.com`. {{serverless-short}} projects have no `xpack.actions.*` settings, so there is nothing to add there.

### Test connectors [cloudflare-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads the first zones of the account and fails when the token is not valid or cannot read them.

## Connector actions [cloudflare-connector-actions]

The Cloudflare connector exposes the following actions. Every zone action takes an optional `zoneId`, and every account action an optional `accountId`. Without them, the connector uses the IDs of the connection.

### Block or challenge a source [cloudflare-access-rules]

`blockIp`
:   Block an IP address, a CIDR range, an autonomous system (for example `AS13335`), or a two-letter country code with an IP Access Rule. Set `scope` to `zone` for one zone or `account` for every zone of the account. When `targetType` is not given, the kind of target is derived from the value. Returns the rule with its `id`. Use `deleteIpAccessRule` with that `id` to lift the block. Country rules need an Enterprise plan, and Cloudflare rejects a second rule for the same target.

`challengeIp`
:   Challenge a source instead of blocking it. Takes the same inputs as `blockIp` and a `mode`: `managed_challenge`, `js_challenge`, or `challenge`.

`listIpAccessRules`
:   List the IP Access Rules of a zone or the account, one page per call, optionally filtered by `target`, `targetType`, and `mode`. Use it to check whether a source is already blocked and to find a rule ID.

`deleteIpAccessRule`
:   Delete an IP Access Rule by its ID, lifting the block or challenge. On a zone rule, `cascade` set to `basic` or `aggressive` also deletes matching rules on the other zones of the same owner. Returns the `id` of the deleted rule. For a rule that does not exist or was already deleted, Cloudflare answers with success and an empty `result`, and the action then fails with `IP Access Rule <ruleId> not found`.

### Manage WAF custom rules [cloudflare-waf-rules]

`createFirewallRule`
:   Add a WAF custom rule to the zone's custom rules. A rule is an `expression` in the Cloudflare Rules language with an `action`: `block`, `challenge`, `js_challenge`, `managed_challenge`, `log`, or `skip`. The new rule goes at the end of the zone's custom rules, and a zone with no custom rules yet gets them with this rule. The `skip` action needs `actionParameters`. Returns the ruleset and `ruleId`, the ID of the new rule.

`listFirewallRules`
:   Return the zone's WAF custom rules in a compact form. The answer holds `total`, the ruleset ID in `result.id`, and every rule in `result.rules` with its ID, description, action, `enabled` state, expression, and `last_updated` time. An expression longer than 256 characters is cut, and that rule's `expressionTruncated` is `true`. Set `raw` to `true` to get Cloudflare's full ruleset instead. A zone without custom rules returns an empty list.

`updateFirewallRule`
:   Change the expression, action, description, or `enabled` state of a WAF custom rule by its ID. Only the fields you give change. The rest of the rule keeps its current values. A rule ID the zone's custom ruleset does not hold fails before anything is written, and the error names the ID. Returns the ruleset.

`deleteFirewallRule`
:   Delete a WAF custom rule by its ID. Returns the remaining ruleset.

The rule actions need **Zone WAF** → **Read** as well as **Edit**.

### Manage IP lists [cloudflare-ip-lists]

`listIpLists`
:   List the custom lists of the account in a compact form. The answer holds `total` and every list in `result` with its ID, name, kind, number of items, and description. IP lists have the kind `ip`. Set `raw` to `true` to get Cloudflare's full response instead.

`createIpList`
:   Create an IP list from a `name` (letters, digits, and underscores, up to 50 characters) and an optional description (up to 500 characters). Returns the list ID.

`deleteIpList`
:   Delete an IP list and every item in it, by its list ID from `listIpLists`. You cannot undo it. The answer holds the deleted list ID and no `operation_id`, so there is nothing to read with `getIpListBulkOperation`.

`addIpListItem`
:   Add an IP address or CIDR range with an optional comment to an IP list. Cloudflare applies the change asynchronously: the action returns `result.operation_id`.

`removeIpListItem`
:   Remove items from an IP list by their item IDs, from `listIpListItems`. Cloudflare applies the change asynchronously: the action returns `result.operation_id`.

`listIpListItems`
:   List the items of an IP list, one page per call. `search` returns only items that start with the value.

`getIpListBulkOperation`
:   Read the status of an IP list change once: `pending`, `running`, `completed`, or `failed` with an error. A change that fails shows up only here. Cloudflare runs one list change per account at a time and rejects another while one is pending.

### Read firewall events [cloudflare-firewall-events]

`getFirewallEvents`
:   Read the WAF and firewall events of a zone between `datetimeStart` and `datetimeEnd`, newest first, from the Cloudflare GraphQL Analytics API. Each event has the action, the rule ID, the Cloudflare product that acted, the client IP address, ASN and country, the request path, query and user agent, and the Ray ID. Filter on `action` and `clientIp`. `limit` takes 1 to 100 events and defaults to 100. The widest and oldest time range you can read depends on your plan.

### Purge the cache [cloudflare-purge-cache]

`purgeCache`
:   Purge cached content of a zone by exactly one of `files` (full URLs), `tags`, `hosts`, `prefixes` (host and path without the scheme), or `purgeEverything` set to `true`. Cloudflare accepts up to 100 files per call, 500 on Enterprise zones. A successful answer means Cloudflare accepted the purge, which then runs asynchronously. Cloudflare also accepts files on a host that the zone does not serve, so check the URLs before you purge.

### Manage DNS records [cloudflare-dns]

`listZones`
:   List the zones of the account, one page per call, optionally by exact domain `name`. Use it to find the zone ID other actions take.

`listDnsRecords`
:   List the DNS records of a zone, one page per call, optionally by exact `name` and `type`. Use it to find a record ID.

`createDnsRecord`
:   Create a DNS record of type `A`, `AAAA`, `CNAME`, `TXT`, `MX`, `NS`, `SRV`, `CAA`, or `PTR`. `SRV` and `CAA` records take `data`, the other types take `content`, and `MX` records need a `priority`. A `ttl` of 1 means automatic. Returns the record with its ID. Record `tags` need a paid plan: on a Free plan zone, Cloudflare rejects them with HTTP 400.

`updateDnsRecord`
:   Change a DNS record by its ID. Only the fields you give change.

`deleteDnsRecord`
:   Delete a DNS record by its ID.

### Change the zone security level [cloudflare-security-level]

`getZoneSecurityLevel`
:   Read the security level of a zone: `off`, `essentially_off`, `low`, `medium`, `high`, or `under_attack`.

`setZoneSecurityLevel`
:   Set the security level of a zone. `under_attack` challenges every visitor. Read the current level first with `getZoneSecurityLevel`, so you can restore it.

## Paging, limits, and errors [cloudflare-paging-limits]

The list actions return one page per call. `listIpAccessRules`, `listZones`, and `listDnsRecords` take `page`, starting at 1, and `perPage`: `listZones` takes 5 to 50 zones per page, and `listIpAccessRules` and `listDnsRecords` take 1 to 100 rules or records per page. `listIpListItems` takes `perPage` from 1 to 500 and a `cursor`: pass `result_info.cursors.after` of the previous answer. Cloudflare does not page `listIpLists` and `listFirewallRules`. Both return every list or rule of the account or zone in one answer, in a compact form by default and in full with `raw`. Measured on a live zone, a compact rule takes about 310 bytes (at most 450 bytes) and a full rule about 440 bytes (at most 680 bytes). On a zone or account with many rules or lists, prefer the compact form: the full form can be too large for an agent to read.

Some limits are the connector's own. Cloudflare documents no maximum for these inputs:

* 4,096 characters for a WAF rule expression.
* 1,024 characters for notes, WAF rule descriptions, DNS record comments, and IP list item comments.
* 2,048 characters for DNS record content and for the IP list cursor.
* 1,000 item IDs for `removeIpListItem`.
 These keep each answer small enough for an agent: 100 rules per page for `listIpAccessRules`, 100 records per page for `listDnsRecords`, and 100 events for `getFirewallEvents`. Cloudflare still applies its own checks and plan limits.

Cloudflare allows 1,200 API requests per five minutes for each user or account token. Above that, it answers HTTP 429 and the connector returns the error. Cloudflare's errors, such as an invalid input, a missing permission, or an object that does not exist, are returned with their HTTP status and Cloudflare's own error codes and messages.

The connector does not read an access rule, a DNS record, or an IP list before it changes it. Deleting a WAF custom rule or a DNS record that does not exist, or that was already deleted, returns Cloudflare's error for the unknown ID. `updateFirewallRule` is different: it reads the zone's custom rules first, so an ID they do not hold fails before anything is written and the error names the ID. When the zone has no WAF custom rules at all, `updateFirewallRule` and `deleteFirewallRule` both say so. `deleteIpList` is the exception: Cloudflare answers success for an IP list ID it does not know and returns that ID, so a successful answer does not prove the list existed. Cloudflare also refuses to delete an IP list that a WAF custom rule still refers to, with HTTP 400 and the message `This list is referenced by at least one ruleset rule`. Change or delete that rule first. Running a create action twice sends two requests. Depending on the object, Cloudflare rejects the duplicate or creates a second one. `removeIpListItem` sends the item IDs as given. Read the result of each change with `getIpListBulkOperation`.
