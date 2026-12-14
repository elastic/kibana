---
navigation_title: "Abnormal AI"
type: reference
description: "Investigate Abnormal AI email threats, cases, reported campaigns, and vendor cases, remediate threats, and update case status."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Abnormal AI connector [abnormal-security-action-type]

Use the Abnormal AI (formerly Abnormal Security) connector to investigate email threats in Abnormal AI, a cloud (SaaS) service. It reads the threats that Abnormal detected, Abnormal cases (account takeover and grouped incidents), the campaigns that users reported to the AI Security Mailbox, and suspected vendor compromise. It can also remediate or restore the messages of a threat, set the status of a case, and file a Detection 360 false-negative report for an attack that Abnormal missed. The connector calls the Abnormal REST API of your tenant's region.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data. The actions that change data in Abnormal (`remediateThreat`, `updateCaseStatus`, and `submitFalseNegativeReport`) aren't available to agents: run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change data. A workflow can also run them, including a workflow that an agent starts. To keep these actions from running, enable only the read actions on the connector.
::::

## Prerequisites [abnormal-security-prerequisites]

* An Enterprise license in {{kib}}.
* Administrator access to the Abnormal portal, to generate the API token.
* For the case actions (`listCases`, `getCase`, `updateCaseStatus`, `getCaseActionStatus`, and `getCaseAnalysis`), the Abnormal Account Takeover license. Without it, Abnormal returns a 403 error for them. The other actions need no extra license.

## Create connectors in {{kib}} [define-abnormal-security-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [abnormal-security-api-credentials]

The connector authenticates with an Abnormal REST API token.

1. Sign in to the Abnormal portal as an administrator.
2. Go to **Settings** → **Integrations** and select **Abnormal REST API**.
3. Generate a token and enter it in the connector's **API token** field.
4. If you restrict the token to allowlisted IP addresses, add the outbound address of {{kib}}.

The connector has the permissions of the token. Abnormal doesn't document per-action permissions.

### Connector configuration [abnormal-security-connector-configuration]

Abnormal AI connectors have the following configuration properties:

Region
:   The Abnormal region of your tenant. The connector builds the API address from the region, as in the following table. The default is US.

| Region | API address |
| --- | --- |
| US | `https://api.abnormalplatform.com` (default) |
| EU | `https://eu.rest.abnormalsecurity.com` |

API token
:   The Abnormal REST API token. The connector sends it in the `Authorization: Bearer` header.

### Connector networking configuration [abnormal-security-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. The host of the API address must be in the {{kib}} allowed hosts list (`xpack.actions.allowedHosts`).

### Test connectors [abnormal-security-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test lists threat IDs, which confirms the region and the API token. A 401 error means the token is missing or not valid. A 403 error means the {{kib}} address isn't on the token's IP allowlist.

## Connector actions [abnormal-security-connector-actions]

The Abnormal AI connector exposes the following actions:

`listThreats`
:   Lists threat IDs from the Abnormal Threat Log. Returns `threats` (each with `threatId`) and, when you pass `filter`, `pageNumber` and `nextPageNumber`.

    * `filter` is a UTC time window in the format `<key> gte YYYY-MM-DDTHH:MM:SSZ lte YYYY-MM-DDTHH:MM:SSZ`. Use `gte`, `lte`, or both. The key is `receivedTime` or `latestTimeRemediated`. Without a filter, Abnormal returns the top 100 threat IDs.
    * Narrow the list with `sender`, `recipient`, `subject`, `topic`, `attackType`, `attackVector`, `attackStrategy`, `impersonatedParty`, `source` (`all`, `attacks`, `borderline`, or `spam`), `remediationStatus` and `customerOverride` (lists), `subtenantId`, or `campaignId` (a threat ID). The enumerated filters take the values of the Abnormal API, with the same spelling and case.

`getThreat`
:   Gets one threat (an email campaign) by `threatId`: `recipientCount`, `tenantId`, `tenantName`, and its `messages`, each with the subject, sender, recipient, received time, attack type, attack strategy, attack vector, remediation status, and `abxMessageIdStr`. Abnormal returns at most 10 messages per threat.

`remediateThreat`
:   Remediates (removes from the mailboxes) or unremediates (restores) every message of a threat. `action` is `remediate` or `unremediate`. Abnormal accepts the request and runs it asynchronously: the action immediately returns `action_id`, `status_url`, `tenantId`, and `tenantName`. Check the result with `getThreatActionStatus`. Not available to agents.

`getThreatActionStatus`
:   Gets the state of a remediation from `threatId` and the `action_id` that `remediateThreat` returned. Returns `status` (`acknowledged`, `in_progress`, `done`, or `error`) and a `description` that explains an error.

`listCases`
:   Lists Abnormal cases with `caseId`, `description`, `severity_level`, `confidence`, `first_observed`, `last_modified`, and `created`. `filter` is a time window on `lastModifiedTime`, in the same format as for `listThreats`. Without a filter, Abnormal returns the top 100 cases. Requires the Account Takeover license.

`getCase`
:   Gets one case by `caseId`: `case_status`, `severity`, `affectedEmployee`, `threatIds`, `remediation_status`, `firstObserved`, and `genai_summary`. Requires the Account Takeover license.

`updateCaseStatus`
:   Sets the status of a case. Requires the Account Takeover license. Not available to agents.

    * `action` is `action_required`, `acknowledge_in_progress`, `acknowledge_resolved`, `acknowledge_not_an_attack`, or `remediated_externally`. `remediated_externally` records that the case was remediated outside Abnormal: Abnormal doesn't remediate anything.
    * You can pass `resolutionStatus` (`UNKNOWN`, `TRUE_POSITIVE`, `FALSE_POSITIVE`, or `TRUE_FALSE_POSITIVE`) and `comment` (up to 4,000 characters) only with `acknowledge_resolved`. The connector rejects them with any other status. Without `resolutionStatus`, Abnormal resolves the case as `UNKNOWN`.
    * The change runs asynchronously: the action returns `actionId` and `statusUrl`. Check the result with `getCaseActionStatus`.

`getCaseActionStatus`
:   Gets the state of a status change from `caseId` and the `actionId` that `updateCaseStatus` returned. Returns `status` (`acknowledged`, `in_progress`, `done`, or `error`) and a `description` that explains an error. Requires the Account Takeover license.

`getCaseAnalysis`
:   Gets the analysis of a case by `caseId`: `insights` (signal and description) and `eventTimeline` (risk events, sign-ins, mail rules, outbound messages, and multi-factor authentication events). Requires the Account Takeover license.

`listAbuseCampaigns`
:   Lists the campaign IDs of the AI Security Mailbox (formerly Abuse Mailbox), the emails that users reported. Returns `campaigns` (each with `campaignId`), `pageNumber`, and `nextPageNumber`.

    * `filter` is a time window on `lastReportedTime` or `receivedTime`, in the same format as for `listThreats`. Without a filter, Abnormal returns the reports of the last 24 hours.
    * Narrow the list with `sender`, `recipient`, `subject`, `reporter`, `attackType`, or `threatType` (`All`, `Malicious`, `Safe`, or `Spam`), and sort with `sortField` (`lastReportedTime` or `receivedTime`) and `sortOrder` (`asc` or `desc`).

`getAbuseCampaign`
:   Gets one AI Security Mailbox campaign by `campaignId`: `subject`, `fromAddress`, `fromName`, `recipientAddress`, `recipientName`, `messageId`, `firstReported`, `lastReported`, `judgementStatus`, and `attackType`.

`submitFalseNegativeReport`
:   Files a Detection 360 false-negative report for an attack email that Abnormal missed, with `recipientEmail`, `senderEmail`, `subject`, and optionally `receivedDate` (`YYYY-MM-DD`) and `description`. Each call files a new report, and you can't withdraw a report through the API. Abnormal returns no report ID, so the action returns `accepted: true`. Not available to agents.

`listVendorCases`
:   Lists vendor case IDs (suspected vendor and supply-chain email compromise). `filter` is a time window on `firstObservedTime` or `lastModifiedTime`, in the same format as for `listThreats`. Returns `vendorCases` (each with `vendorCaseId`), `pageNumber`, and `nextPageNumber`.

`getVendorCase`
:   Gets one vendor case by `caseId` (the `vendorCaseId` from `listVendorCases`): `vendorDomain`, `firstObservedTime`, `lastModifiedTime`, `insights`, and the `timeline` of related messages with the sender, recipient, subject, how Abnormal classified the message, and `threatId`.

### Behavior of the actions [abnormal-security-action-behavior]

* **Pagination.** `listThreats`, `listCases`, `listAbuseCampaigns`, and `listVendorCases` return one page per call. Abnormal paginates results only when you pass `filter`: pass `nextPageNumber` back as `pageNumber`, with the same filter, to read the next page. `nextPageNumber` is absent on the last page. `listAbuseCampaigns` can return `nextPageNumber` without a filter, but Abnormal applies `pageNumber` only with one, so pass `filter` to read the next pages. For these actions, `pageSize` is 1 to 100 and `pageNumber` is 1 to 100,000. The limit of 100 is a connector cap that keeps a page small enough for an agent. Abnormal's default page size is also 100.
* **Identifiers.** `threatId`, `actionId`, `campaignId`, and the `campaignId` filter of `listThreats` must have the UUID shape (8-4-4-4-12 hexadecimal digits). The `caseId` of `getVendorCase` takes the integer `vendorCaseId` that `listVendorCases` returns.
* **Input limits.** Abnormal documents a limit only for the comment of `updateCaseStatus`. The connector also limits the length of the other inputs and rejects a longer value before it sends a request.
* **Errors.** A failed request fails the action with the HTTP status Abnormal returned. A 404 error means the threat, case, vendor case, action, or campaign doesn't exist, or the filter isn't valid. A 429 error means too many concurrent requests for that resource type: try again later. In the response of [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute), check `status` and `message` (for example, `Request failed with status code 404`). Abnormal's HTTP status is in `error_meta.statusCode`.

## Usage notes [abnormal-security-usage-notes]

* Abnormal limits the number of concurrent requests per resource type and publishes no number for it.
* The connector doesn't read the Abnormal threat intelligence feed.
