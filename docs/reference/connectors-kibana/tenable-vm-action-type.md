---
navigation_title: "Tenable Vulnerability Management"
type: reference
description: "Search Tenable Vulnerability Management assets and vulnerabilities, run and stop scans, export findings and scan reports, and tag assets."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Tenable Vulnerability Management connector [tenable-vm-action-type]

Use the Tenable Vulnerability Management connector to find the assets and vulnerabilities that Tenable has recorded, read scans and their results, look up the plugins behind findings, and read asset tags. Other actions start and stop scans, add and remove asset tags, and export vulnerability findings and scan reports. The connector works with Tenable Vulnerability Management (formerly Tenable.io), the cloud service at `cloud.tenable.com`. Tested with Tenable Vulnerability Management API 1.0.0 (SaaS).

You can use this connector in **Agent Builder** and **Workflows**. Agents in Agent Builder can use these actions, which read data: `searchAssets`, `searchVulnerabilities`, `getPlugin`, `listScans`, `getScan`, `getScanResults`, `getScanHistory`, `listScanners`, `listTagValues`, and `listAssetTags`. The other actions aren't available to agents. Run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change data, if the Tenable user has the role for them. A workflow can also run them, including a workflow that an agent starts. To keep these actions from running, enable only the read actions on the connector (see **Actions** in [Connector configuration](#tenable-vm-connector-configuration)), and for a connector that only agents should use, generate the API keys for a Tenable user with the Basic role.
::::

## Prerequisites [tenable-vm-prerequisites]

Before you create the connector, make sure that:

* You have a Tenable Vulnerability Management subscription.
* You have a Tenable user for the connector, and you can sign in as that user to generate API keys.
* The Tenable user has the role for the actions you plan to use. Every action runs with that user's role and permissions, and the connector adds no checks of its own. See [Required roles](#tenable-vm-roles).

## Create connectors in {{kib}} [define-tenable-vm-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [tenable-vm-api-credentials]

The connector authenticates with the API keys of one Tenable user: an access key and a secret key.

1. Sign in to Tenable Vulnerability Management as the user the connector acts as.
2. Go to the **My Account** page and select the **API Keys** tab.
3. Select **Generate**. Generating keys replaces the user's existing API keys, so integrations that use the old keys stop working.
4. Copy the access key and the secret key. Tenable shows them only once. In the connector, enter them as one value in **API keys**, in the format `accessKey=<access key>;secretKey=<secret key>`.

### Connector configuration [tenable-vm-connector-configuration]

Tenable Vulnerability Management connectors have the following configuration properties:

API keys
:   The access key and the secret key of the Tenable user, in the format `accessKey=<access key>;secretKey=<secret key>`.

Actions
:   The actions that the connector allows. **All** (the default) allows every action. To allow only the actions that read data, select **Custom** and select the actions with the `read` scope. The `read` scope includes the six export actions, which agents can't use.

### Connector networking configuration [tenable-vm-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

* **Self-managed {{kib}}**: if you use the `xpack.actions.allowedHosts` setting, add `cloud.tenable.com` to it. If Tenable restricts API access by IP address for your Tenable account, allow the address that {{kib}} connects from.
* **{{ecloud}}**: on {{ech}} deployments on AWS or Azure, you can allow the [egress static IPs](https://www.elastic.co/docs/deploy-manage/security/elastic-cloud-static-ips) in Tenable. {{ech}} deployments on GCP and {{serverless-full}} projects have no fixed address to allow.

### Test connectors [tenable-vm-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test lists the scans the user can see. It confirms the access key, the secret key, and that the user can call the API. A user who sees no scans passes. A 401 error means the keys are wrong, aren't in the `accessKey=<access key>;secretKey=<secret key>` format, or were replaced by newer keys.

## Connector actions [tenable-vm-connector-actions]

The Tenable Vulnerability Management connector exposes the following actions.

### Assets and vulnerabilities [tenable-vm-asset-actions]

`searchAssets`
:   Finds assets by workbench filters, for example `{filter: "host.hostname", quality: "match", value: "web01"}`. Each filter has a name, an operator (`quality`), and a value. Tenable lists the valid filter names and operators in its [workbench filters](https://developer.tenable.com/docs/workbench-filters). `filterSearchType` combines the filters with `and` (default) or `or`, and `dateRange` limits the data to the last 1–90 days. Returns `assets` with each asset's `id`, IPv4 addresses, FQDNs, NetBIOS name, operating system, and last-seen time, and `total`. Set `allFields` to `true` to get every attribute of each asset. Requires at least one filter, because Tenable returns up to 5,000 assets in one response and has no paging.

`searchVulnerabilities`
:   With `assetId`, lists the vulnerabilities on that asset: plugin ID and name, severity, state, count, and Vulnerability Priority Rating (VPR) and Common Vulnerability Scoring System (CVSS) scores. Without `assetId`, lists the assets that have vulnerabilities matching the filters, for example `{filter: "plugin.attributes.cve.raw", quality: "eq", value: "CVE-2024-3400"}`, with each asset's ID, addresses, and counts by severity. Takes the same `filters`, `filterSearchType`, and `dateRange` inputs as `searchAssets`. Without `assetId`, at least one filter is required. Returns everything in one response, with no paging. For fixed findings or large result sets, use `requestVulnerabilityExport` in a workflow.

`getPlugin`
:   Gets a plugin, the check behind a finding, by `pluginId`: `id`, `name`, `family_name`, and `attributes`, which hold the description, solution, risk factor, CVE and other references, and CVSS and VPR values.

### Scans [tenable-vm-scan-actions]

`listScans`
:   Lists the scans the user can see: `id`, `schedule_uuid`, `name`, `status`, `owner`, `enabled`, and `last_modification_date`, and the folders. Returns all scans the user can see in one response, with no paging. Filter by `folderId`, by `lastModificationDate`, or by the start-time window of the latest run (`startedFrom`, `startedTo`), all times in Unix seconds.

`getScan`
:   Gets the latest status of a scan, for example `pending`, `running`, `completed`, `stopped`, `canceled`, or `aborted`. `scanId` is the numeric ID or the schedule UUID from `listScans`.

`getScanResults`
:   Gets the results of a scan run: `info` (status, targets, start and end time), `hosts` with their finding counts, `vulnerabilities` by plugin, and `history`. By default it reads the latest run. `historyId` selects an earlier run from `getScanHistory`. Tenable archives results after 35 days: an archived run has `info.is_archived` set to `true` and no hosts or vulnerabilities.

`getScanHistory`
:   Lists the earlier runs of a scan (`id`, `scan_uuid`, `status`, start and end time). `limit` (default 50, at most 200) and `offset` page through the runs, and `pagination.total` is the number of runs. `sort` takes `field:asc` or `field:desc`, for example `start_date:desc`. Set `excludeRollover` to `true` to leave rollover runs out.

`listScanners`
:   Lists the scanners and scanner groups of the account: `id`, `uuid`, `name`, `type`, `status`, network, and linked state. The scanner linking key and license details aren't returned. Needs the Scan Manager role.

`launchScan`
:   Not available to agents. Starts a configured scan and returns `scan_uuid` of the new run. `altTargets` replaces the saved targets for this run with hosts, IP addresses, ranges, or CIDR blocks. Set `rollover` to `true` to scan only the targets that an earlier run, which timed out, didn't reach. Every call starts a new run. Tenable refuses to start a disabled scan (403), and allows 25 active scans per account (429 above that). Check the run with `getScan`.

`stopScan`
:   Not available to agents. Stops a scan whose run is pending, running, or resuming, and returns `scanId` and `stopRequested`. Tenable queues the stop: check `getScan` until the run is `stopped` or `canceled`. A stopped run can't be resumed, and `launchScan` starts a new one. A scan in any other state fails with a 409 error.

### Asset tags [tenable-vm-tag-actions]

`listTagValues`
:   Lists tag values with their `uuid`, `category_name`, and `value`. `filter` takes `field:operator:value`, for example `category_name:eq:Location` or `value:match:prod`. `limit` (default 50, at most 200) and `offset` page through the values, and `sort` takes `field:asc` or `field:desc`.

`listAssetTags`
:   Lists the tags assigned to an asset by `assetUuid`: `value_uuid`, `category_name`, `value`, and `source`.

`tagAssets`
:   Not available to agents. Assigns tag values (`tags`, UUIDs from `listTagValues`) to assets (`assets`, UUIDs from `searchAssets`). Returns `job_uuid`. Tenable applies tag changes asynchronously: a result with a `job_uuid` means the change was accepted, not applied, so check the result with `listAssetTags`. Undo with `untagAssets`.

`untagAssets`
:   Not available to agents. Removes tag value assignments from assets, with the same inputs as `tagAssets`, and returns `job_uuid`. Tenable applies tag changes asynchronously: a result with a `job_uuid` means the change was accepted, not applied, so check the result with `listAssetTags`.

### Vulnerability exports [tenable-vm-export-actions]

`requestVulnerabilityExport`
:   Not available to agents. Starts an export of vulnerability findings and returns `export_uuid`. Filter by `cveIds` (up to 200), `severity`, `state` (`OPEN`, `REOPENED`, or `FIXED`), `pluginIds`, `tags` (category and value pairs), and `since` (Unix seconds). `numAssets` sets the assets per chunk, 50 to 5,000 (default 50). Use `properties` to return only some fields of each finding, and set `includePluginOutput` to `false` to keep the chunks small. On large tenants, also lower `numAssets`, because a very large chunk can exceed the download size limit. Tenable runs at most 10 exports at a time per account.

`getVulnerabilityExportStatus`
:   Not available to agents. Gets the status of an export by `exportUuid`: `status` (`QUEUED`, `PROCESSING`, `FINISHED`, `CANCELLED`, or `ERROR`), `chunks_available` (the chunk IDs that are ready), and the chunk counts.

`downloadVulnerabilityExportChunk`
:   Not available to agents. Reads one chunk of a finished export by `exportUuid` and `chunkId` (from `chunks_available`). Returns `records`, the findings with asset, plugin, severity, state, and dates, and `count`. Tenable removes chunks after a while: an expired chunk fails with a 404 error.

### Scan reports [tenable-vm-report-actions]

`exportScan`
:   Not available to agents. Starts building a report of a scan run in `csv`, `html`, `pdf`, or `nessus` format, and returns `file`, the file ID. `html` and `pdf` need at least one chapter in `chapters` (`vuln_hosts_summary`, `vuln_by_host`, `vuln_by_plugin`, or `remediations`) and are available only for scans up to 60 days old. `historyId` selects an earlier run.

`getScanExportStatus`
:   Not available to agents. Gets the status of a report by `scanId` and `fileId`. When `status` is `ready`, download it with `downloadScanExport`.

`downloadScanExport`
:   Not available to agents. Downloads a ready report and returns its content: `csv`, `html`, and `nessus` as text, `pdf` as base64. Pass the `format` used in `exportScan`. `maxBytes` sets the most content to return, 1 MiB by default and at most 10 MiB. Longer text is cut and `truncated` is `true`. A PDF larger than `maxBytes` isn't returned: `truncated` is `true` and `content` is empty. `sizeBytes` is the full size of the report. A report larger than 10 MiB can't be downloaded through the connector and fails with an error.

### Behavior of the actions [tenable-vm-action-behavior]

* **Exports.** Exports and scan reports are built in the background. A workflow runs `getVulnerabilityExportStatus` or `getScanExportStatus` again until the export is `FINISHED` or the report is `ready`, then downloads it.
* **Errors.** A failed request fails the action with the HTTP status that Tenable returned. In the response of [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute), check `status` and `message`: `status` is `error` when the action fails.
* **Rate limits.** Tenable limits the requests per API key and the concurrent exports and scans. When Tenable refuses a request with a 429 error, wait before you run the action again.

## Required roles [tenable-vm-roles]

Each action needs the user role in the following table, as the Tenable console names it, and the permission on the scan where one is listed. A custom role with the matching privilege also works.

| Action | User role |
| --- | --- |
| Connection test, `listScans` | Basic, with Can View on the scan |
| `searchAssets`, `searchVulnerabilities`, `getPlugin`, `listTagValues`, `listAssetTags`, `tagAssets`, `untagAssets` | Basic |
| `requestVulnerabilityExport` | Basic, with Can View on the exported assets |
| `getVulnerabilityExportStatus`, `downloadVulnerabilityExportChunk` | Basic |
| `getScan`, `getScanResults`, `getScanHistory`, `exportScan`, `getScanExportStatus`, `downloadScanExport` | Scan Operator, with Can View on the scan |
| `launchScan`, `stopScan` | Scan Operator, with Can Execute on the scan |
| `listScanners` | Scan Manager |
