---
navigation_title: "Qualys"
type: reference
description: "Use the Qualys connector to find vulnerable hosts, look up vulnerabilities by QID, run scans and reports, and manage remediation tickets in Qualys."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Qualys connector [qualys-action-type]

Use the Qualys connector to work with Qualys Vulnerability Management from {{kib}}. You can check whether hosts are affected by a vulnerability, enrich an IP address with its asset record and open detections, look up vulnerabilities in the Qualys KnowledgeBase by QID, run scans and reports, and update remediation tickets.

You can use this connector in **Agent Builder** and **Workflows**.

::::{note}
You can run the five actions that make changes in Qualys in workflows or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API: `launchScan`, `cancelScan`, `launchReport`, `editRemediationTicket`, and `addAsset`. They aren't available to agents. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them.
::::

The connector works with every shared Qualys platform and with private cloud platforms. To collect Qualys host detections and KnowledgeBase data in {{es}}, use the [Qualys VMDR integration](https://www.elastic.co/docs/reference/integrations/qualys_vmdr) instead.

## Prerequisites [qualys-prerequisites]

The Qualys user the connector signs in with needs a role other than Contact. The role decides which actions it can run:

* The read actions need the Manager, Unit Manager, Scanner, or Reader role. They return only the hosts, scans, reports, and tickets in that user's scope.
* `launchScan` and `cancelScan` need Manager, Unit Manager, or Scanner. A Scanner can cancel only its own scans.
* `editRemediationTicket` needs Manager or Unit Manager.
* `addAsset` needs Manager, or Unit Manager with the **Add assets** permission.

`listVulnerabilities` needs the KnowledgeBase API on the subscription, and `launchReport` needs Report Share. If either is missing, ask Qualys support to turn it on.

## Create connectors in {{kib}} [define-qualys-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [qualys-api-credentials]

The connector signs in with the username and password of a Qualys user.

1. Sign in to Qualys as a Manager.
2. Go to **Users** → **Users** and create or select the user the connector will use. Give it a role other than Contact, as described in [Prerequisites](#qualys-prerequisites).
3. In the user's settings, under **Security**, allow API access.
4. Note the username and password.

### Connector configuration [qualys-connector-configuration]

Qualys connectors have the following configuration properties:

Qualys platform
:   The Qualys platform your account is on, for example `US1` (the default) or `EU2`. The [Qualys platform identification](https://www.qualys.com/platform-identification/) page lists the platforms and their API servers. The connector calls the API server of the platform you select. For a private platform, select `CUSTOM`.

Custom platform URL
:   The address of the API server of your private Qualys platform, for example `https://qualysapi.yourplatform.qualys.com`. It must use `https://`, be on a Qualys domain, and have no path. It's required when the platform is `CUSTOM` and ignored for other platforms.

Username
:   The Qualys user from [Get API credentials](#qualys-api-credentials).

Password
:   The password of that user.

### Connector networking configuration [qualys-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the API server of your platform, for example `qualysapi.qualys.com`.

### Test connectors [qualys-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test confirms the platform, the username and password, and API access by listing one asset group.

## Connector actions [qualys-connector-actions]

The Qualys connector exposes the following actions:

### Find vulnerable hosts [qualys-find-vulnerable-hosts]

`listHostDetections`
:   List hosts with their vulnerability detections: QID, type, severity, status (`New`, `Active`, `Re-Opened`, or `Fixed`), and first and last found time. To check whether hosts are affected by a vulnerability, filter by `qids`. You can also filter by `ips`, `agIds`, `tagSetInclude`, `status`, and `severities`. A detection must match every filter you set. Set `showQds` to `true` to add the Qualys Detection Score. The action doesn't return the detection result text, so it asks Qualys to leave it out.

`listVulnerabilities`
:   Look up Qualys KnowledgeBase vulnerabilities by QID (`ids`) or by a QID range (`idMin` and `idMax`). Set at least one of them. Returns the QID, title, severity, category, CVSS scores, the CVE IDs of each QID, whether a patch exists, and the diagnosis and solution. Set `details` to `All` for every detail Qualys has, or to `None` for the QIDs only. To check hosts for these vulnerabilities, pass `qidList` as the `qids` input of `listHostDetections`. It holds the QIDs comma separated. This action can't search the KnowledgeBase by CVE. To find the QIDs of a CVE, look them up in Qualys first.

### Read assets [qualys-read-assets]

`listAssetHosts`
:   List host assets with their ID, IP address, DNS and NetBIOS names, operating system, tracking method, and asset tags. Filter by `ips`, `agIds`, or `ids`. Set `details` to `Basic/AGs` or `All/AGs` to add the asset group IDs, and `showTags` to `false` to leave the tags out. To get the host IDs only, set `details` to `None`. The `hostIds` output then holds the IDs and ID ranges comma separated, ready to use as the `ids` input.

`listAssetGroups`
:   List asset groups with their ID, title, and IP addresses and ranges. Filter by `ids` or by an exact `title`. The group ID is the input for `assetGroupIds` and `agIds`.

### Add assets [qualys-add-assets]

`addAsset` _(Not exposed to agents)_
:   Add IP addresses, ranges, or CIDR blocks to the subscription for Vulnerability Management (`enableVm`, `true` by default) and, with `enablePc`, for Policy Compliance. The IPs count against your license. You can't remove them through the API. IPs that are already in the subscription are accepted unchanged. If the Qualys user is a Unit Manager, `assetGroupTitle` is required. Returns the Qualys message.

### Run and follow scans [qualys-scans]

`launchScan` _(Not exposed to agents)_
:   Launch a vulnerability scan on IP addresses (`ip`), asset groups (`assetGroupIds`), or both, with one option profile (`optionId` or `optionTitle`). By default, Qualys scans with its external scanners. To scan with your own scanner appliances, set `scannerName`. Every call starts a new scan and returns its `scanReference` right away. Qualys skips targets outside the subscription or the user's scope and says so in `message`.

`listScans`
:   List vulnerability scans with their state: `Running`, `Paused`, `Canceled`, `Finished`, `Error`, `Queued`, or `Loading`. Filter by `scanRef`, `state`, `target`, and launch time. Qualys returns the scans of the last 30 days unless you set `launchedAfterDatetime` or `scanRef`. Use it to follow a launched scan until it's `Finished`.

`getScanResults`
:   Fetch the results of a scan that is `Finished`, `Canceled`, `Paused`, or `Error`, by `scanRef`. With `outputFormat` `json` (the default) or `json_extended`, returns the result rows: 100 by default, and up to 1,000 with `maxRows`. With `csv` or `csv_extended`, returns the CSV text: 50,000 characters by default, and up to 250,000 with `maxChars`. `truncated` is `true` when the output was cut. To narrow the results, set `ips`. If the Qualys answer is larger than the {{kib}} response size limit, the action fails. Refer to [Errors and limits](#qualys-errors).

`cancelScan` _(Not exposed to agents)_
:   Cancel a scan that is `Running`, `Paused`, or `Queued`, by `scanRef`. Returns `outcome` `requested` and the Qualys message, because Qualys only queues the cancel. Qualys cancels asynchronously. For up to about a minute, `listScans` can show the scan with `subState` `Cancel_Requested` before its state is `Canceled`.

    To confirm the cancel, poll `listScans` by `scanRef`. If Qualys has no scan with this `scanRef` that it can cancel, the action returns `outcome` `skipped` with the Qualys message. Qualys gives the same answer for a scan that already ended (`Canceled`, `Finished`, or `Error`) and for an unknown `scanRef`. To see the state, use `listScans`. You can't resume a canceled scan. Launch it again instead.

### Run and read reports [qualys-reports]

`launchReport` _(Not exposed to agents)_
:   Launch a saved report from a report template (`templateId`) in `outputFormat`. Optionally limit it to `ips` or `assetGroupIds`. For a scan-based template, set the scan references it needs in `reportRefs`. Template IDs belong to your account. Find yours in Qualys. To read the report with `fetchReport`, launch it as `csv` or `xml`. Every call starts a new report and returns its `reportId` right away.

`listReports`
:   List saved reports with their state (`Running`, `Finished`, `Submitted`, `Canceled`, or `Errors`), output format, size, and expiry. Filter by `id`, `state`, `userLogin`, or `expiresBeforeDatetime`. Use it to follow a launched report until it's `Finished`.

`fetchReport`
:   Download a `Finished` saved report by `id` and return its text: 50,000 characters by default, and up to 250,000 with `maxChars`. `truncated` is `true` when the text was cut.

    The action fails with the Qualys error code and text if the report isn't `Finished`, has expired, or doesn't exist. It also fails if the report is larger than the {{kib}} response size limit. The action returns only CSV and XML reports. For a PDF, HTML, DOCX, online, or zipped report, it fails with an error that names the content type Qualys sent. To avoid this, launch the report as `csv` or `xml`.

### Work with remediation tickets [qualys-tickets]

`listRemediationTickets`
:   List remediation tickets filtered by `ticketNumbers`, `states` (`OPEN`, `RESOLVED`, `CLOSED`, `IGNORED`), `ticketAssignee`, `qids` (at most 10), `ips`, or `modifiedSinceDatetime`. Give at least one filter. Returns the ticket number, state, assignee, due date, IP address, QID, title, and severity of each ticket.

`editRemediationTicket` _(Not exposed to agents)_
:   Edit the tickets in `ticketNumbers`. You can set `changeState` (`OPEN`, `RESOLVED`, or `IGNORED`), `changeAssignee` (a user login), and `addComment` (ASCII, at most 2,000 characters). With `IGNORED`, you can also set `reopenIgnoredDays` (1 to 730). Returns the ticket numbers that changed and the ones Qualys skipped, with its reason, for example a ticket already in that state. Fails when Qualys knows none of the tickets. A closed ticket can't be set to `RESOLVED`.

## Paging and input formats [qualys-filtering]

`listHostDetections`, `listAssetHosts`, and `listAssetGroups` return one page per call:

* `truncationLimit` sets the page size, from 1 to 1,000. It defaults to 100.
* While `truncated` is `true`, call again with `idMin` set to the `nextIdMin` of the previous answer.

`listRemediationTickets` returns at most 1,000 tickets per call. While `truncated` is `true`, call again with `sinceTicketNumber` set to `nextSinceTicketNumber`.

`listScans` and `listReports` have no pages. Narrow them with their filters.

Dates and times are in UTC, as a date (`2026-01-31`) or a date and time without fractions (`2026-01-31T10:00:00Z`).

Lists of IP addresses, QIDs, IDs, and ticket numbers are comma separated, and accept ranges such as `10.0.0.1-10.0.0.9` or `68518-68522`.

## Errors and limits [qualys-errors]

If Qualys rejects a request, for example because of an invalid parameter or a scan that isn't in the state the action needs, the action fails with the Qualys error code and text. If your subscription reaches its API rate or concurrency limit, Qualys answers with HTTP 409 and the action fails with the action name, the status, and how many seconds Qualys asks you to wait. Wait, then run the action again.

The actions follow the {{kib}} response size limit, `xpack.actions.maxResponseContentLength`, which is 1 MB by default. A large report or extended scan result can pass it, and the action then fails with a message that names the setting. To read it, raise the limit, or narrow the request. In a workflow, also raise the limit on the step with `max-step-size`, for example `10mb`. `fetchReport` and `getScanResults` return 50,000 characters or 100 rows by default, so an agent turn stays small. Set `maxChars` or `maxRows` to read more.
