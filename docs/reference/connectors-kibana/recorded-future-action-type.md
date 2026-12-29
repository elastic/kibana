---
navigation_title: "Recorded Future"
type: reference
description: "Use the Recorded Future connector to enrich indicators, triage classic alerts and Playbook Alerts, manage watch and block lists, search leaked credentials, detection rules, and analyst notes, and analyze files and URLs in the Recorded Future Sandbox."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Recorded Future connector [recorded-future-action-type]

Use the Recorded Future connector to look up the risk of an indicator (an IP address, domain, URL, file hash, or CVE) and to triage Recorded Future alerts: classic alerts and Playbook Alerts. It also reads and changes Recorded Future lists, such as watch lists and block lists, and searches leaked credentials, Insikt Group detection rules, and analyst notes.

The connector also submits files and URLs to the Recorded Future Sandbox and reads the analysis reports. The Sandbox has its own API key and its own hosts, so it needs a second connector: one connector holds either the API token or the Sandbox API key. Each action works only on a connector with the credential it needs. On the other kind of connector it fails before sending any request, and the error names the action and the credential it needs.

This connector works with the Recorded Future cloud service (SaaS) through the Recorded Future Connect API v2, Alert API v3, and Sandbox API v0.

You can use this connector in **Agent Builder** and **Workflows**.

`updateAlertStatus` changes the status, assignee, or note of alerts, `addEntityToList` and `removeEntityFromList` change the entities on a list, and `sandboxSubmitFile` and `sandboxSubmitUrl` run the submitted file or URL in the Sandbox. These five actions aren't available to agents, but you can still run them in workflows or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way.

## Prerequisites [recorded-future-prerequisites]

Before you create a Recorded Future connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
- You need a Recorded Future subscription and an Enterprise Administrator who can generate an API token.
- For the Sandbox actions, you need a Recorded Future Sandbox API key and its Sandbox region.

## Create connectors in {{kib}} [define-recorded-future-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [recorded-future-api-credentials]

A connector uses either a Recorded Future API token, for every action except the Sandbox actions, or a Recorded Future Sandbox API key, for the Sandbox actions only.

What each action can read with the API token depends on the modules your organization licenses:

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

The Recorded Future API token doesn't work on the Sandbox. To use the Sandbox actions (`sandboxSubmitFile`, `sandboxSubmitUrl`, `sandboxGetSample`, `sandboxGetOverviewReport`, `sandboxGetStaticReport`, `sandboxGetDynamicReport`, `sandboxSearchSamples`, and `sandboxListSamples`), get a Sandbox API key from your Recorded Future account team, and note the Sandbox region your organization uses.

### Connector configuration [recorded-future-connector-configuration]

Recorded Future connectors have the following configuration properties:

Authentication
:   Choose one credential per connector. To use both, create two connectors.

    * **API token**: The Recorded Future API token, for every action except the Sandbox actions. The platform actions always call `https://api.recordedfuture.com`, and the Sandbox actions call the host of the selected Sandbox region. There's no URL to set.
    * **Sandbox API key**: The Recorded Future Sandbox API key, for the Sandbox actions only.

Sandbox region
:   The Sandbox region of your Sandbox API key: **Global** (`https://sandbox.recordedfuture.com/api/v0`, the default), **US** (`https://us-sandbox.recordedfuture.com/api/v0`), or **APJ** (`https://apj-sandbox.recordedfuture.com/api/v0`). The Sandbox actions call this host. A connector that uses the API token ignores it.

### Connector networking configuration [recorded-future-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

### Test connectors [recorded-future-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. With the API token, the test searches for one list and confirms that Recorded Future accepts the token. It needs no module beyond the ones every token has. With the Sandbox API key, the test lists one Sandbox sample on the host of the selected Sandbox region. For the Sandbox, a 401 error means the Sandbox API key is wrong or was revoked, or the Sandbox region isn't the region of your key.

## Connector actions [recorded-future-connector-actions]

The Recorded Future connector exposes the following actions.

### Indicators [recorded-future-indicator-actions]

`enrichIndicator`
:   Looks up one indicator and returns its risk score (`data.risk.score`, 0 to 99), the risk rules it triggered with their evidence (`data.risk.evidenceDetails`), and the link to its Intelligence Card. Give the `type` (`ip`, `domain`, `url`, `hash`, or `vulnerability`) and the indicator value in `id`, for example `8.8.8.8` or `CVE-2021-44228`. Optional: `fields`, the Intelligence Card fields to return (default `entity`, `risk`, and `intelCard`, others include `sightings`, `metrics`, and `timestamps`), and `metadata: true` to also return the description of each field.

### Classic alerts [recorded-future-alert-actions]

`searchAlertRules`
:   Finds alert rules by text in their name (`freetext`) and returns their IDs and titles in `data.results`. `limit` is 1 to 1,000 (default 10).

`searchAlerts`
:   Searches classic alerts. Optional filters: `alertRule` (a rule ID from `searchAlertRules`), `statusInPortal` (`New`, `Resolved`, `Pending`, `Dismissed`, or `Flag for Tuning`), `triggered` (a time such as `-24h`, or a range such as `[2026-01-01, 2026-01-31]`), `assignee` (an email address, or `NONE` for unassigned alerts), and `freetext`.

    Returns one page of alert summaries in `data` (`id`, `title`, `type`, `review`, `rule`, `url`, and `log` with the triggered time), with `counts.returned` and `counts.total`. `limit` is 1 to 1,000 (default 10), and `direction` sorts by triggered time (`desc` by default). `fields` picks other response fields.

    For the next page, set `from` to the previous `from` (or 0) plus `limit`. Recorded Future returns only the first 1,000 alerts of a search. The sum of `from` and `limit` can't exceed 1,000.

`getAlert`
:   Returns one classic alert (`alertId`) with its alert rule, review status (`review.status_in_portal`), triggered time, and enriched entities. The matched entities (`hits`) and the evidence (`triggered_by`) are returned only when you name them in `fields`, for example `id,hits`. They can be very large.

    If the `hits` of one alert go over the {{kib}} response size limit (`xpack.actions.maxResponseContentLength`, 1 MB by default), the request fails. The `triggered_by` evidence can come close to that limit.

`updateAlertStatus` _(Not exposed to agents)_
:   Sets the review status (`statusInPortal`), assignee, or note of one or more classic alerts in one request. `alerts` takes up to 100 entries, each `{id, statusInPortal, assignee, note}` with at least one change. Returns `success` with the updated alerts and `error` with each alert that couldn't be updated and its reason. Check `error`: the alerts in `success` keep the change.

### Playbook Alerts [recorded-future-playbook-alert-actions]

`searchPlaybookAlerts`
:   Searches Playbook Alerts. Optional filters: `category`, `statuses` (`New`, `InProgress`, `Dismissed`, `Resolved`), `priority` (`High`, `Moderate`, `Informational`), `assignee` (IDs in `uhash:` form), `entity` (entity IDs), `created_range` and `updated_range` (each `{from, until}`, ISO 8601). The categories are `domain_abuse`, `malicious_sites`, `cyber_vulnerability`, `code_repo_leakage`, `third_party_risk`, `identity_novel_exposures`, `geopolitics_facility`, `dark_web`, `socmed_impersonation`, and `malware_report`.

    Sort with `order_by` (`created` or `modified`) and `direction`. Returns one page of alert previews in `data`, with `counts` and `next_offset`. For the next page, pass `next_offset` as `offset`.

    `limit` is 1 to 500 (Recorded Future returns 100 alerts when it's omitted). Recorded Future allows up to 10,000, but the connector caps `limit` at 500 because a larger page can go over the {{kib}} response size limit (`xpack.actions.maxResponseContentLength`, 1 MB by default).

`getPlaybookAlert`
:   Returns one Playbook Alert (`playbookAlertId`). Without `category`, it returns the common preview: status, priority, assignee, title, and category. With `category` (as returned by the search or the preview), it returns the detail of that category: the evidence panels and the recommended actions. With `category`, `panels` can limit the result to some panels, such as `status`, `summary`, `dns`, or `whois`.

`updatePlaybookAlert`
:   Changes one Playbook Alert (`playbookAlertId`): `status` (`InProgress` to acknowledge, `Resolved` to resolve, `Dismissed` to dismiss, `New` to reopen), `priority`, `assignee` (a `uhash:` ID), or `reopen`, or adds a log entry (`log_entry`, up to 5,000 characters). `reopen` sets whether the alert reopens on new evidence and goes with a status: `Never` with `Dismissed`, and `Never` or `SignificantUpdates` with `Resolved`. Recorded Future returns only a status message. To confirm the change, read the alert back with `getPlaybookAlert`.

### Lists [recorded-future-list-actions]

`searchLists`
:   Finds lists by text in their name (`name`) and by list `type` (for example `entity`, `ip`, `domain`, or `hash`), and returns their `id`, `name`, and `type`. `limit` is 1 to 100 (default 25). Recorded Future returns at most 100 lists and has no next page. To find a list that isn't returned, narrow the name.

`getListEntities`
:   Returns every entity on a list (`listId`) in `entities` and the number of entities in `total`. Each entity has its `status` (`pending`, `processing`, or `ready`), the time it was added, and its context. Recorded Future returns the whole list in one answer with no next page, so a long list gives a large result.

`addEntityToList` _(Not exposed to agents)_
:   Adds one entity to a list (`listId`). Give the entity as `entityId` (for example `ip:192.0.2.10`), or as `entityType` (`IpAddress`, `InternetDomainName`, `Hash`, or `CyberVulnerability`) with `entityName`. Optional `context` is a JSON object stored with the entity. Its `annotation` key is shown in the Recorded Future portal, and a new context replaces the old one. Returns `result`: `added`, `updated` (the context changed), or `unchanged` (already on the list). A new entity is `pending` at first and becomes `ready` once Recorded Future has processed it.

`removeEntityFromList` _(Not exposed to agents)_
:   Removes one entity from a list (`listId`), given as `entityId` or as `entityType` with `entityName`. Returns `result`: `removed`, or `unchanged` when the entity wasn't on the list. The entity's context is lost.

### Leaked credentials and research [recorded-future-research-actions]

`searchIdentityCredentials`
:   Searches Identity Intelligence for leaked credentials. Give exactly one of:

    * `domains`: up to 100 domains approved for your organization. Returns the compromised identities of these domains. `domain_types` matches them as `Email` domains (the default), `Authorization` domains (the sign-in page), or both.
    * `identity`: an email address, or a username together with `identityDomain`. Returns the credential exposures of that identity, such as the source, the malware family, and when they were first and last downloaded.

    Optional: `latest_downloaded_gte` and `first_downloaded_gte` (ISO 8601) and `organization_id` (`uhash:` form). `limit` is 0 to 1,000. For the next page, pass `next_offset` as `offset`. The action never returns exposed password values, password hashes, or cookie values. It removes them from the result.

`searchDetectionRules`
:   Searches Insikt Group detection rules by `types` (`sigma`, `yara`, `snort`), `entities` (entity IDs that every rule must refer to), `title`, `doc_id` (an Insikt Group note ID), and `created` or `updated` ranges (each `{after, before}`, ISO 8601). Returns the rule sets with their rule content in `result`, plus `count`, `total_count`, and `next_offset`. Rule content is large. Keep `limit` small (default 10). For the next page, pass `next_offset` as `offset`.

`fetchAnalystNotes`
:   Searches published analyst notes, from Insikt Group and from your organization, by `entity`, `topic`, `title`, or `published` (an absolute date such as `2026-01-01` or a relative one such as `-3d`). `enterprise_only: true` returns only your organization's notes. `serialization` sets the detail of the entities each note refers to: `id`, `min` (ID and name), or `full` (also type and description, the default).

    Returns one page in `data` with `counts` and `next_offset`. For more notes, pass `next_offset` as `from` to get the next page.

    Every level returns the note text. `limit` is 1 to 25 (default 10). Recorded Future allows up to 1,000, but the connector caps `limit` at 25 because a larger page can go over the {{kib}} response size limit (`xpack.actions.maxResponseContentLength`, 1 MB by default).

### Sandbox [recorded-future-sandbox-actions]

The Sandbox actions need a connector set up with the Sandbox API key. They don't wait for an analysis to finish: submit a sample, then call `sandboxGetSample` again until its `status` is `reported`, then read the reports.

`sandboxSubmitFile` _(Not exposed to agents)_
:   Uploads a file to the Sandbox for analysis. Give the file content in `file` as standard base64 with padding, up to 32 MB once decoded, and optionally its name in `fileName` (default `sample`) and the `password` of an encrypted archive. Like every input, the password is saved with the workflow run. Returns the new sample with its `id` and `status` `pending`. Each call creates a new sample. Not available to agents.

`sandboxSubmitUrl` _(Not exposed to agents)_
:   Submits a URL (`url`, http or https) to the Sandbox. With `kind` `url` (the default), the Sandbox analyzes the web page in a browser. With `kind` `fetch`, it downloads the file behind the URL and analyzes that file. Returns the new sample with its `id` and `status` `pending`. Each call creates a new sample. Not available to agents.

    Both submit actions take these optional analysis settings: `target` (the file name inside the analysis), `userTags` (your own strings, such as a case ID, at most 1 KB together), `analysisTimeout` (how long the analysis runs, in seconds, 1 to 3,600, Recorded Future default 120), and `network` (`drop`, `internet`, `tor`, `sim200`, `sim404`, `simnx`, or `vpn`, Recorded Future default `internet`). With `vpn`, `geolocation` is required.

`sandboxGetSample`
:   Returns one sample (`sampleId`): its `status`, `kind`, file name or URL, SHA-256, and its analysis `tasks`. A task ID, such as `behavioral1`, is the `taskId` of `sandboxGetDynamicReport`.

`sandboxGetOverviewReport`
:   Returns the overview report of a reported sample (`sampleId`): the score from 0 to 10, the malware family and tags, the signatures with their ATT&CK techniques, the targets with their indicators, the extracted configuration, and the analysis tasks.

`sandboxGetStaticReport`
:   Returns the static analysis report of a sample (`sampleId`): file metadata and hashes, and the score and signatures found without running the sample.

`sandboxGetDynamicReport`
:   Returns the behavioral report of one analysis task (`sampleId` and `taskId`): the score, signatures, process tree, network activity, extracted configuration, and dumped files. A report over the {{kib}} response size limit fails. Use `sandboxGetOverviewReport` for the summary of the sample.

`sandboxSearchSamples`
:   Searches Sandbox analyses with the Sandbox query language in `query`, for example `sha256:<hash>`, `family:emotet`, `tag:ransomware`, `domain:example.com`, or `ip:192.0.2.1`, combined with `AND`, `OR`, `NOT`, and `from:<date>`. Returns one page of samples in `data` and `next`. `limit` is 1 to 200 (default 50). For the next page, pass `next` as `offset`.

`sandboxListSamples`
:   Lists Sandbox samples, newest first. `subset` picks `owned` (your samples, the default), `org` (your organization's), or `public`. Returns one page of samples in `data` and `next`. `limit` is 1 to 200 (default 50). For the next page, pass `next` as `offset`.

## Usage notes [recorded-future-usage-notes]

* **Sandbox sizes.** The 32 MB file limit of `sandboxSubmitFile` is the connector's own: Recorded Future documents none. A file sent through the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API is also bound by the {{kib}} request body size limit (`server.maxPayload`, 1 MB by default), and base64 makes a file a third larger. The Sandbox reports are returned whole: a report over the {{kib}} response size limit (`xpack.actions.maxResponseContentLength`, 1 MB by default) fails the request. Behavioral reports can be large.
* **Repeat calls.** Setting a status, priority, or assignee that an alert already has succeeds and changes nothing. A note or log entry is added again on every call.
* **Errors.** A failed request fails the action with the HTTP status code that Recorded Future returned. A 401 error means the API token is wrong or was revoked. A 403 error means the token's organization doesn't license the module for that action (see the table in [Get API credentials](#recorded-future-api-credentials)), or the account has no access to that data. For `searchIdentityCredentials`, a 403 error can also mean that a domain isn't approved for your organization. A 404 error means the alert, Playbook Alert, list, Sandbox sample, or Sandbox task doesn't exist, or the Sandbox report isn't available. A 429 error means too many requests: wait and try again.
