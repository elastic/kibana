---
navigation_title: "Recorded Future"
type: reference
description: "Use the Recorded Future connector to enrich indicators, triage classic alerts and Playbook Alerts, manage watch and block lists, and search leaked credentials, detection rules, and analyst notes."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Recorded Future connector [recorded-future-action-type]

Use the Recorded Future connector to look up the risk of an indicator (an IP address, domain, URL, file hash, or CVE) and to triage Recorded Future alerts: classic alerts and Playbook Alerts. It also reads and changes Recorded Future lists, such as watch lists and block lists, and searches leaked credentials, Insikt Group detection rules, and analyst notes. The connector calls the Recorded Future API at `https://api.recordedfuture.com` and signs in with an API token.

This connector works with the Recorded Future cloud service (SaaS) through the Recorded Future Connect API v2 and Alert API v3.

You can use this connector in **Agent Builder** and **Workflows**.

`removeEntityFromList` deletes data from a list, so it isn't available to agents. You can still run it in workflows or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run it that way.

## Prerequisites [recorded-future-prerequisites]

Before you create a Recorded Future connector:

- You need an Elastic subscription with Enterprise or higher (or an Elastic serverless project).
- You need a Recorded Future subscription and an Enterprise Administrator who can generate an API token.

## Create connectors in {{kib}} [define-recorded-future-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [recorded-future-api-credentials]

The connector uses a Recorded Future API token. What each action can read depends on the modules your organization licenses:

| Actions | Recorded Future module |
| --- | --- |
| `enrichIndicator` for IP addresses, domains, and URLs | SecOps Intelligence, Threat Intelligence, or Brand Intelligence |
| `enrichIndicator` for file hashes | SecOps Intelligence or Threat Intelligence |
| `enrichIndicator` for CVEs | Vulnerability Intelligence |
| `searchAlerts`, `getAlert`, `searchAlertRules`, `updateAlertStatus` | Any module except SecOps Intelligence |
| `searchPlaybookAlerts`, `getPlaybookAlert`, `updatePlaybookAlert` | Autonomous Threat Operations add-on |
| `searchDetectionRules` | SecOps Intelligence or Threat Intelligence |
| `searchIdentityCredentials` | Identity Intelligence |
| `searchLists`, `getListEntities`, `addEntityToList`, `removeEntityFromList`, `fetchAnalystNotes` | Any module |

To get a token:

1. Ask an Enterprise Administrator of your Recorded Future organization to generate an API token, as described in [Obtain a Recorded Future API token](https://support.recordedfuture.com/hc/en-us/articles/55907858748051-Obtain-a-Recorded-Future-API-Token-and-oAuth-Credentials).
2. Copy the token. If a module is added to your organization later, generate a new token so that it includes the new module.

### Connector configuration [recorded-future-connector-configuration]

Recorded Future connectors have the following configuration property:

API token
:   The Recorded Future API token.

The connector always calls `https://api.recordedfuture.com`, so there is no URL to set.

### Connector networking configuration [recorded-future-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

### Test connectors [recorded-future-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test searches for one list and confirms that Recorded Future accepts the API token. It needs no module beyond the ones every token has. A 401 error means the token is wrong or was revoked.

## Connector actions [recorded-future-connector-actions]

The Recorded Future connector exposes the following actions.

### Indicators [recorded-future-indicator-actions]

`enrichIndicator`
:   Looks up one indicator and returns its risk score (`data.risk.score`, 0 to 99), the risk rules it triggered with their evidence (`data.risk.evidenceDetails`), and the link to its Intelligence Card. Give the `type` (`ip`, `domain`, `url`, `hash`, or `vulnerability`) and the indicator value in `id`, for example `8.8.8.8` or `CVE-2021-44228`. Optional: `fields`, the Intelligence Card fields to return (default `entity`, `risk`, and `intelCard`, others include `sightings`, `metrics`, and `timestamps`), and `metadata: true` to also return the description of each field.

### Classic alerts [recorded-future-alert-actions]

`searchAlertRules`
:   Finds alert rules by text in their name (`freetext`) and returns their IDs and titles in `data.results`. `limit` is 1 to 1,000 (default 10).

`searchAlerts`
:   Searches classic alerts. Optional filters: `alertRule` (a rule ID from `searchAlertRules`), `statusInPortal` (`New`, `Resolved`, `Pending`, `Dismissed`, or `Flag for Tuning`), `triggered` (a time such as `-24h`, or a range such as `[2026-01-01, 2026-01-31]`), `assignee` (an email address, or `NONE` for unassigned alerts), and `freetext`. Returns one page of alert summaries in `data` (`id`, `title`, `type`, `review`, `rule`, `url`, and `log` with the triggered time), with `counts.returned` and `counts.total`. `limit` is 1 to 1,000 (default 10), and `direction` sorts by triggered time (`desc` by default). `fields` picks other response fields. For the next page, set `from` to the previous `from` (or 0) plus `limit`. Recorded Future returns only the first 1,000 alerts of a search, so `from` plus `limit` can't exceed 1,000.

`getAlert`
:   Returns one classic alert (`alertId`) with its alert rule, review status (`review.status_in_portal`), triggered time, and enriched entities. The matched entities (`hits`) and the evidence (`triggered_by`) are returned only when you name them in `fields`, for example `id,hits`. They can be very large. The `hits` of one alert can be over the {{kib}} response size limit (`xpack.actions.maxResponseContentLength`, 1 MB by default), which fails the request, and its `triggered_by` can come close to that limit.

`updateAlertStatus`
:   Sets the review status (`statusInPortal`), assignee, or note of one or more classic alerts in one request. `alerts` takes up to 100 entries, each `{id, statusInPortal, assignee, note}` with at least one change. Returns `success` with the updated alerts. If any alert can't be updated, the action fails and names each failed alert with its reason. The alerts that were updated keep the change.

### Playbook Alerts [recorded-future-playbook-alert-actions]

`searchPlaybookAlerts`
:   Searches Playbook Alerts. Optional filters: `category`, `statuses` (`New`, `InProgress`, `Dismissed`, `Resolved`), `priority` (`High`, `Moderate`, `Informational`), `assignee` (IDs in `uhash:` form), `entity` (entity IDs), `created_range` and `updated_range` (each `{from, until}`, ISO 8601). The categories are `domain_abuse`, `malicious_sites`, `cyber_vulnerability`, `code_repo_leakage`, `third_party_risk`, `identity_novel_exposures`, `geopolitics_facility`, `dark_web`, `socmed_impersonation`, and `malware_report`. Sort with `order_by` (`created` or `modified`) and `direction`. Returns one page of alert previews in `data`, with `counts` and `next_offset`. `limit` is 1 to 500 (Recorded Future returns 100 alerts when it's omitted). Recorded Future allows up to 10,000, but the connector caps `limit` at 500 because a larger page can go over the {{kib}} response size limit (`xpack.actions.maxResponseContentLength`, 1 MB by default). For the next page, pass `next_offset` as `offset`.

`getPlaybookAlert`
:   Returns one Playbook Alert (`playbookAlertId`). Without `category`, it returns the common preview: status, priority, assignee, title, and category. With `category` (as returned by the search or the preview), it returns the detail of that category: the evidence panels and the recommended actions. With `category`, `panels` can limit the result to some panels, such as `status`, `summary`, `dns`, or `whois`.

`updatePlaybookAlert`
:   Changes one Playbook Alert (`playbookAlertId`): `status` (`InProgress` to acknowledge, `Resolved` to resolve, `Dismissed` to dismiss, `New` to reopen), `priority`, `assignee` (a `uhash:` ID), or `reopen`, or adds a log entry (`log_entry`, up to 5,000 characters). `reopen` sets whether the alert reopens on new evidence and goes with a status: `Never` with `Dismissed`, and `Never` or `SignificantUpdates` with `Resolved`. Recorded Future returns only a status message, so read the alert back with `getPlaybookAlert` to confirm the change.

### Lists [recorded-future-list-actions]

`searchLists`
:   Finds lists by text in their name (`name`) and by list `type` (for example `entity`, `ip`, `domain`, or `hash`), and returns their `id`, `name`, and `type`. `limit` is 1 to 100 (default 25). Recorded Future returns at most 100 lists and has no next page, so narrow the name to find a list that isn't returned.

`getListEntities`
:   Returns every entity on a list (`listId`) in `entities` and the number of entities in `total`. Each entity has its `status` (`pending`, `processing`, or `ready`), the time it was added, and its context. Recorded Future returns the whole list in one answer with no next page, so a long list gives a large result.

`addEntityToList`
:   Adds one entity to a list (`listId`). Give the entity as `entityId` (for example `ip:192.0.2.10`), or as `entityType` (`IpAddress`, `InternetDomainName`, `Hash`, or `CyberVulnerability`) with `entityName`. Optional `context` is a JSON object stored with the entity. Its `annotation` key is shown in the Recorded Future portal, and a new context replaces the old one. Returns `result`: `added`, `updated` (the context changed), or `unchanged` (already on the list). A new entity is `pending` at first and becomes `ready` once Recorded Future has processed it.

`removeEntityFromList`
:   Removes one entity from a list (`listId`), given as `entityId` or as `entityType` with `entityName`. Returns `result`: `removed`, or `unchanged` when the entity wasn't on the list. The entity's context is lost.

### Leaked credentials and research [recorded-future-research-actions]

`searchIdentityCredentials`
:   Searches Identity Intelligence for leaked credentials. Give exactly one of:

    * `domains`: up to 100 domains approved for your organization. Returns the compromised identities of these domains. `domain_types` matches them as `Email` domains (the default), `Authorization` domains (the sign-in page), or both.
    * `identity`: an email address, or a username together with `identityDomain`. Returns the credential exposures of that identity, such as the source, the malware family, and when they were first and last downloaded.

    Optional: `latest_downloaded_gte` and `first_downloaded_gte` (ISO 8601) and `organization_id` (`uhash:` form). `limit` is 0 to 1,000. For the next page, pass `next_offset` as `offset`. The action never returns exposed password values, password hashes, or cookie values: it removes them from the result.

`searchDetectionRules`
:   Searches Insikt Group detection rules by `types` (`sigma`, `yara`, `snort`), `entities` (entity IDs that every rule must refer to), `title`, `doc_id` (an Insikt Group note ID), and `created` or `updated` ranges (each `{after, before}`, ISO 8601). Returns the rule sets with their rule content in `result`, plus `count`, `total_count`, and `next_offset`. Rule content is large, so keep `limit` small (default 10). For the next page, pass `next_offset` as `offset`.

`fetchAnalystNotes`
:   Searches published analyst notes, from Insikt Group and from your organization, by `entity`, `topic`, `title`, or `published` (an absolute date such as `2026-01-01` or a relative one such as `-3d`). `serialization` sets the detail of the entities each note refers to: `id`, `min` (ID and name), or `full` (also type and description, the default). Every level returns the note text, so `limit` is 1 to 25 (default 10). Recorded Future allows up to 1,000, but the connector caps `limit` at 25 because a larger page can go over the {{kib}} response size limit (`xpack.actions.maxResponseContentLength`, 1 MB by default). `enterprise_only: true` returns only your organization's notes. Returns one page in `data` with `counts` and `next_offset`. For more notes, pass `next_offset` as `from` to get the next page.

## Usage notes [recorded-future-usage-notes]

* **Input limits.** The limits stated in the action descriptions for classic alert search (1,000 alerts), list search (100 lists), Playbook Alert log entries (5,000 characters), and leaked-credential domains (100 domains) are Recorded Future's. The analyst note `limit` of 25 and the Playbook Alert search `limit` of 500 are the connector's own limits, set below Recorded Future's 1,000 and 10,000 to keep a page under the {{kib}} response size limit.
* **Repeat calls.** Setting a status, priority, or assignee that an alert already has succeeds and changes nothing. A note or log entry is added again on every call.
* **Errors.** A failed request fails the action with the HTTP status code that Recorded Future returned. A 401 error means the API token is wrong or was revoked. A 403 error means the token's organization doesn't license the module for that action (see the table in [Get API credentials](#recorded-future-api-credentials)), or the account has no access to that data. For `searchIdentityCredentials`, a 403 error can also mean that a domain isn't approved for your organization. A 404 error means the alert, Playbook Alert, or list doesn't exist. A 429 error means too many requests: wait and try again.
