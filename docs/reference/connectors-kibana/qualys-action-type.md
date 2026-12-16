---
navigation_title: "Qualys"
type: reference
description: "Use the Qualys connector to find vulnerable hosts, look up vulnerabilities by QID, run scans and reports, and manage remediation tickets in Qualys VMDR."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Qualys connector [qualys-action-type]

The Qualys connector connects {{kib}} to Qualys Vulnerability Management, Detection and Response (VMDR). Use it to answer whether hosts are affected by a vulnerability, enrich an IP address with its asset record and open detections, look up vulnerabilities in the Qualys KnowledgeBase by QID, launch and follow scans and reports, and update remediation tickets.

You can use this connector in **Agent Builder** and **Workflows**.

::::{note}
Five actions change your Qualys subscription, so they aren't available to agents: `launchScan`, `cancelScan`, `launchReport`, `editRemediationTicket`, and `addAsset`. You can still run them in workflows or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way.
::::

Qualys VMDR is a cloud service. The connector works with every shared Qualys platform and with private cloud platforms. It acts on Qualys through its VM and PC API. To bring Qualys host detections and KnowledgeBase data into {{es}}, use the [Qualys VMDR integration](https://www.elastic.co/docs/reference/integrations/qualys_vmdr) instead.

## Create connectors in {{kib}} [define-qualys-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [qualys-api-credentials]

The connector signs in with the username and password of a Qualys user.

1. Sign in to Qualys as a Manager.
2. Go to **Users** → **Users** and create or select the user the connector will use. Give it a role other than Contact:
   * The read actions need the Manager, Unit Manager, Scanner, or Reader role. They return only the hosts, scans, reports, and tickets in that user's scope.
   * `launchScan` and `cancelScan` need Manager, Unit Manager, or Scanner. A Scanner can cancel only its own scans.
   * `editRemediationTicket` needs Manager or Unit Manager.
   * `addAsset` needs Manager, or Unit Manager with the **Add assets** permission.
3. In the user's settings, under **Security**, allow API access.
4. `listVulnerabilities` needs the KnowledgeBase API on the subscription, and `launchReport` needs Report Share. If either is missing, ask Qualys support to turn it on.
5. Note the username and password.

### Connector configuration [qualys-connector-configuration]

Qualys connectors have the following configuration properties:

Qualys platform
:   The Qualys platform your account is on, for example `US1` (the default) or `EU2`. The [Qualys platform identification](https://www.qualys.com/platform-identification/) page lists the platforms and their API servers. The connector calls the API server of the platform you choose. Choose `CUSTOM` for a private platform.

Custom platform URL
:   Only for platform `CUSTOM`: the address of the API server of your private Qualys platform, for example `https://qualysapi.yourplatform.qualys.com`. It must use `https://`, be on a Qualys domain, and have no path.

Username
:   The Qualys user from [Get API credentials](#qualys-api-credentials).

Password
:   The password of that user.

### Connector networking configuration [qualys-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the API server of your platform, for example `qualysapi.qualys.com`.

### Test connectors [qualys-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test lists one asset group, which checks the platform, the username and password, and API access.

## Connector actions [qualys-connector-actions]

The Qualys connector exposes the following actions:

### Find vulnerable hosts [qualys-find-vulnerable-hosts]

`listHostDetections`
:   List hosts and their vulnerability detections: QID, type, severity, status (`New`, `Active`, `Re-Opened`, `Fixed`), and first and last found time. Set `showQds` to `true` to add the Qualys Detection Score. Filter by `ips`, `agIds`, `tagSetInclude`, `qids`, `status`, and `severities`; the filters combine with AND. Use `qids` to check whether hosts are affected by a vulnerability.

`listVulnerabilities`
:   Look up Qualys KnowledgeBase vulnerabilities by QIDs (`ids`) or by a QID range (`idMin`, `idMax`). Give at least one of them. Returns the QID, title, severity, category, CVSS scores, the CVE IDs of each QID, whether a patch exists, and the diagnosis and solution. Set `details` to `All` for every detail Qualys has, or to `None` for the QIDs only. `qidList` holds the QIDs comma separated, ready for the `qids` input of `listHostDetections`. This action can't search the KnowledgeBase by CVE: find the QIDs of a CVE in Qualys first.

### Read assets [qualys-read-assets]

`listAssetHosts`
:   List host assets with their ID, IP address, DNS and NetBIOS names, operating system, tracking method, and asset tags. Filter by `ips`, `agIds`, or `ids`. Set `details` to `Basic/AGs` or `All/AGs` to add the asset group IDs, and `showTags` to `false` to leave the tags out. Set `details` to `None` for the host IDs only; `hostIds` then holds the IDs and ID ranges comma separated, ready for the `ids` input.

`listAssetGroups`
:   List asset groups with their ID, title, and IP addresses and ranges. Filter by `ids` or by an exact `title`. The group ID is the input for `assetGroupIds` and `agIds`.

`addAsset` _(Not exposed to agents)_
:   Add IP addresses, ranges, or CIDR blocks to the subscription for Vulnerability Management (`enableVm`, `true` by default) and, with `enablePc`, for Policy Compliance. The IPs count against your licence, and you can't remove them through the API. IPs that are already in the subscription are accepted unchanged. A Unit Manager must give `assetGroupTitle`. Returns the Qualys message.

### Run and follow scans [qualys-scans]

`launchScan` _(Not exposed to agents)_
:   Launch a vulnerability scan on IP addresses (`ip`), asset groups (`assetGroupIds`), or both, with one option profile (`optionId` or `optionTitle`). Set `scannerName` to scan with your scanner appliances; without it, Qualys uses its external scanners. Every call starts a new scan. Returns `scanReference` at once. Qualys skips targets outside the subscription or the user's scope and says so in `message`.

`listScans`
:   List vulnerability scans with their state: `Running`, `Paused`, `Canceled`, `Finished`, `Error`, `Queued`, or `Loading`. Filter by `scanRef`, `state`, `target`, and launch time. Qualys returns the scans of the last 30 days unless you set `launchedAfterDatetime` or `scanRef`. Use it to follow a launched scan until it's `Finished`.

`getScanResults`
:   Fetch the results of a scan that is `Finished`, `Canceled`, `Paused`, or `Error`, by `scanRef`. With `outputFormat` `json` (the default) or `json_extended`, returns the result rows, at most 1,000. With `csv` or `csv_extended`, returns the CSV text, at most 250,000 characters. `truncated` is `true` when the output was cut. A Qualys answer larger than 10 MiB fails; narrow it with `ips`.

`cancelScan` _(Not exposed to agents)_
:   Cancel a scan that is `Running`, `Paused`, or `Queued`, by `scanRef`. Returns `outcome` `cancelled` and the Qualys message. Qualys cancels asynchronously: for up to about a minute, `listScans` can show the scan with `subState` `Cancel_Requested` before its state is `Canceled`. Poll `listScans` by `scanRef` to confirm the cancel. When Qualys has no scan with this `scanRef` that it can cancel, the action returns `outcome` `skipped` with the Qualys message. Qualys gives the same answer for a scan that already ended (`Canceled`, `Finished`, or `Error`) and for an unknown `scanRef`; use `listScans` to see the state. You can't resume a cancelled scan; launch it again instead.

### Run and read reports [qualys-reports]

`launchReport` _(Not exposed to agents)_
:   Launch a saved report from a report template (`templateId`) in `outputFormat`, optionally for `ips`, `assetGroupIds`, or `reportRefs` (the scan references a scan-based template needs). Template IDs belong to your account. Every call starts a new report. Returns `reportId` at once.

`listReports`
:   List saved reports with their state (`Running`, `Finished`, `Submitted`, `Canceled`, or `Errors`), output format, size, and expiry. Filter by `id`, `state`, `userLogin`, or `expiresBeforeDatetime`. Use it to follow a launched report until it's `Finished`.

`fetchReport`
:   Download a `Finished` saved report by `id` and return its text, at most 250,000 characters. `truncated` is `true` when the text was cut. A report larger than 10 MiB fails. A report that isn't `Finished`, has expired, or doesn't exist fails with the Qualys error code and text. Only CSV and XML reports are returned. A PDF, HTML, DOCX, online, or zipped report fails with an error naming the content type Qualys sent; launch the report as `csv` or `xml` instead.

### Work with remediation tickets [qualys-tickets]

`listRemediationTickets`
:   List remediation tickets filtered by `ticketNumbers`, `states` (`OPEN`, `RESOLVED`, `CLOSED`, `IGNORED`), `ticketAssignee`, `qids` (at most 10), `ips`, or `modifiedSinceDatetime`. Give at least one filter. Returns the ticket number, state, assignee, due date, IP address, QID, title, and severity of each ticket.

`editRemediationTicket` _(Not exposed to agents)_
:   Edit the tickets selected by `ticketNumbers`: set `changeState` (`OPEN`, `RESOLVED`, or `IGNORED`), `changeAssignee` (a user login), `addComment` (ASCII, at most 2,000 characters), and with `IGNORED`, `reopenIgnoredDays` (1 to 730). Returns the ticket numbers that changed and the ones Qualys skipped, with its reason, for example a ticket already in that state. Fails when Qualys knows none of the tickets. A closed ticket can't be set to `RESOLVED`.

## Filtering and paging [qualys-filtering]

`listHostDetections`, `listAssetHosts`, and `listAssetGroups` return one page per call:

* `truncationLimit` sets the page size, from 1 to 1,000. It defaults to 100.
* While `truncated` is `true`, call again with `idMin` set to the `nextIdMin` of the previous answer.

`listRemediationTickets` returns at most 1,000 tickets per call. While `truncated` is `true`, call again with `sinceTicketNumber` set to `nextSinceTicketNumber`.

`listScans` and `listReports` have no pages. Narrow them with their filters.

Dates and times are in UTC, as a date (`2026-01-31`) or a date and time without fractions (`2026-01-31T10:00:00Z`).

Lists of IP addresses, QIDs, IDs, and ticket numbers are comma separated, and accept ranges such as `10.0.0.1-10.0.0.9` or `68518-68522`.

## Errors and limits [qualys-errors]

Qualys reports most errors inside its answer, for example an invalid parameter or a scan that isn't in a state the action needs. The action then fails with the Qualys error code and text. When the API rate or concurrency limit of your subscription is reached, Qualys answers HTTP 409; wait and run the action again.
