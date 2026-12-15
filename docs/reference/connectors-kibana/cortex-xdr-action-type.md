---
navigation_title: "Cortex XDR"
type: reference
description: "Use the Cortex XDR connector to investigate endpoints, cases, issues, and XQL results, and to run response actions on endpoints, files, cases, and issues."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Cortex XDR connector [cortex-xdr-action-type]

The Cortex XDR connector uses the [Cortex XDR public API](https://cortex-docs.paloaltonetworks.com/xdr-api/readme.md) to investigate and respond in Cortex XDR from agents and workflows. It finds endpoints, checks their prevention policy, quarantined files, and device control violations, and reads cases, issues, indicators of compromise (IOCs), scripts in the script library, audit logs, risky users, and Cortex Query Language (XQL) query results. It also runs response actions. You can isolate, scan, and tag endpoints, quarantine, restore, and collect files, add hashes to the block and allow lists, run scripts, update cases and issues, and insert IOCs.

You can use this connector in **Agent Builder** and **Workflows**. Some actions are not exposed to agents. You can use them in workflows or run them with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

Agents can read data, start and cancel scans, add and remove endpoint tags, and update cases and issues. The actions marked _(Not exposed to agents)_ isolate hosts, remove or collect files, run scripts, or change tenant-wide lists and indicators.

## Prerequisites [cortex-xdr-prerequisites]

* A Cortex XDR tenant on version 6.0 or later. The connector uses the cases and issues APIs from the Cortex XDR 6.0 API reference.
* An API key with security level **Advanced** and a role that allows the actions you plan to use.

### Required permissions [cortex-xdr-required-permissions]

Cortex XDR controls API access with the role assigned to the API key. The following table maps each action to the role permission for the matching feature in the Cortex XDR console. Before you rely on it, check these permissions in your tenant's role settings.

| Role permission | Actions |
| --- | --- |
| Endpoint Administration: View | `getEndpoints`, `getPolicy`, `getDeviceControlViolations` |
| Script Library: View | `getScripts`, `getScriptResults` |
| Cases and Issues: View | `getCases`, `getCaseDetails`, `getCaseArtifacts`, `getIssues` |
| A role with more permissions than **Viewer** (exact permission not confirmed) | `getIndicators`, `getQuarantineStatus` |
| Auditing: View | `getAuditLogs` |
| Identity Analytics: View | `getRiskyUsers` |
| **Viewer** role | `runXqlQuery`, `getXqlResults` |
| Endpoint Administration: Isolation response action | `isolateEndpoint`, `unisolateEndpoint` |
| Endpoint Administration: Scan response action | `scanEndpoint`, `cancelScan` |
| Endpoint Administration: Quarantine response action | `quarantineFile`, `restoreFile` |
| Endpoint Administration: File Retrieval response action | `retrieveFile`, `getRetrievedFileDetails` |
| Endpoint Administration: Edit | `addEndpointTag`, `removeEndpointTag` |
| Action Center: View | `getActionStatus` |
| Script Library: Run Standard Scripts or Run High-Risk Scripts | `runScript` |
| Hash Exceptions: Edit | `blocklistFiles`, `allowlistFiles` |
| Cases and Issues: Edit | `updateCase`, `updateIssue` |
| Rules: Edit | `insertIndicators` |

Cortex XDR doesn't name the role permission of each API. The permissions of the response actions and of `getActionStatus`, `getRetrievedFileDetails`, and `getScriptResults` are not confirmed against a tenant.

With an API key that has the **Viewer** role, the connection test and these actions work: `getEndpoints`, `getScripts`, `getCases`, `getCaseDetails`, `getCaseArtifacts`, `getIssues`, `getDeviceControlViolations`, `getAuditLogs`, `runXqlQuery`, and `getXqlResults`. `getIndicators` and `getQuarantineStatus` return HTTP 403 with the **Viewer** role and work with the **Instance Administrator** role.

Cortex XDR returns HTTP 403 when the role lacks a permission. Setting `userSeverity` with `updateCase`, or `severity` with `updateIssue`, also needs the **Change Severity** permission. `getRiskyUsers` also needs the Identity Threat Module. Without the module, it returns HTTP 500 instead.

## Create connectors in {{kib}} [define-cortex-xdr-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cortex-xdr-api-credentials]

To create an API key for the connector:

1. In Cortex XDR, go to **Settings** → **Configurations** → **Integrations** → **API Keys**.
2. Select **New Key**.
3. Set **Security Level** to **Advanced**.
4. Assign a role that allows the actions you plan to use. For the permissions each action needs, refer to [Required permissions](#cortex-xdr-required-permissions).
5. Optionally, set an expiration date, then select **Generate**.
6. Copy the API key. Cortex XDR shows it only once.
7. In the **API Keys** table, note the key's **ID**.
8. Select **Copy API URL** to copy your tenant's API URL.
9. In {{kib}}, create the connector with the API URL, the API key ID, and the API key.

### Connector configuration [cortex-xdr-connector-configuration]

Cortex XDR connectors have the following configuration properties:

API URL
:   The API URL of your Cortex XDR tenant, for example `https://api-mytenant.xdr.us.paloaltonetworks.com`. To get it, select **Copy API URL** on the **API Keys** page. Each tenant has its own host in its region. Don't add `/public_api/v1`. The URL must use HTTPS and have the form `https://api-<tenant>.xdr.<region>.paloaltonetworks.com`.

API key ID
:   The **ID** of the API key, from the **ID** column on the **API Keys** page.

API key
:   An API key with security level **Advanced**. Cortex XDR rejects a **Standard** key. The connector doesn't send the key. Instead, it signs every request with the key and the current time. Because the signature includes the time, the {{kib}} host clock must be correct.

### Connector networking configuration [cortex-xdr-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

### Test connectors [cortex-xdr-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads one case, which checks the API URL, the key signature, and the View permission on Cases and Issues. The test fails when the API URL doesn't answer with a Cortex XDR case search result.

## Connector actions [cortex-xdr-connector-actions]

List actions return one page of up to `maxResults` rows (1 to 100, default 100). When `nextSearchFrom` in the result isn't empty, call the action again with `searchFrom` set to that value to read the next page. Times are epoch milliseconds, except `relativeTime`, which is a look-back window in milliseconds.

### Endpoints [cortex-xdr-endpoint-actions]

`getEndpoints`
:   Find endpoints by endpoint ID, hostname, IP address, platform, isolation state, connection status, or malware scan status. The action combines filters with AND. Without a filter, it lists every endpoint. Returns each endpoint's ID, name, IP addresses, status, isolation state, scan status, and tags. Parameters: `endpointIds`, `hostnames`, `ipList` (up to 100 each), `platform`, `isolate`, `endpointStatus`, `scanStatus`, `sortField`, `sortOrder`, `searchFrom`, `maxResults`.

`getPolicy`
:   Get the name of the prevention policy applied to one endpoint. For an unknown endpoint ID, Cortex XDR returns HTTP 500 with the message `No suitable agent found`. Parameters: `endpointId` (required).

`getQuarantineStatus`
:   Check whether files are quarantined. Specify either one file (`endpointId`, `fileHash`, and `filePath`) or up to 100 files in `files`, each with `endpointId`, `fileHash`, and `filePath`. Cortex XDR requires the file path: without it, it returns HTTP 500 with the message `file_path param is missing`. For a file that isn't quarantined, `status` is `false`.

`getDeviceControlViolations`
:   List device control violations, such as blocked USB drives. Parameters: `endpointIds`, `hostnames`, `types`, `timestampFrom`, `timestampTo`, `searchFrom`, `maxResults`.

`isolateEndpoint` _(Not exposed to agents)_
:   Isolate endpoints from the network. The action sends only the endpoints that need isolating. It lists endpoints that are already isolated or being isolated in `skipped`, and unknown IDs in `notFound`. When none of the IDs is known, the action fails. Returns the action ID for `getActionStatus`. Parameters: `endpointIds` (required, 1 to 100), `caseId`.

`unisolateEndpoint` _(Not exposed to agents)_
:   Release endpoints from network isolation. Works like `isolateEndpoint`, and lists endpoints that are already released or being released in `skipped`. Parameters: `endpointIds` (required, 1 to 100), `caseId`.

`getActionStatus`
:   Get the state of a response action on each endpoint, such as `PENDING`, `COMPLETED_SUCCESSFULLY`, or `FAILED`. Parameters: `actionId` (required, up to 9007199254740991).

`scanEndpoint`
:   Start a malware scan on specific endpoints. The action never scans all endpoints. Parameters: `endpointIds` (required, 1 to 1,000), `caseId`.

`cancelScan`
:   Cancel a pending or running malware scan on specific endpoints. Parameters: `endpointIds` (required, 1 to 1,000), `caseId`.

`addEndpointTag`
:   Add a tag to endpoints. Parameters: `endpointIds` (required, 1 to 1,000), `tag` (required, up to 128 characters).

`removeEndpointTag`
:   Remove a tag from endpoints. Parameters: `endpointIds` (required, 1 to 1,000), `tag` (required, up to 128 characters).

### Files [cortex-xdr-file-actions]

`quarantineFile` _(Not exposed to agents)_
:   Quarantine a file on endpoints. To check the result, use `getQuarantineStatus`. Parameters: `endpointIds` (required, 1 to 1,000), `filePath` (required), `fileHash` (required, SHA256).

`restoreFile` _(Not exposed to agents)_
:   Restore a quarantined file on one endpoint. Parameters: `fileHash` (required, SHA256), `endpointId` (required), `caseId`.

`blocklistFiles` _(Not exposed to agents)_
:   Add SHA256 hashes to the tenant-wide block list. The connector can't read or remove block list entries. To view the block list, go to **Investigation & Response** → **Response** → **Action Center** → **Block List** in Cortex XDR. Parameters: `hashList` (required, 1 to 1,000), `comment`, `caseId`.

`allowlistFiles` _(Not exposed to agents)_
:   Add SHA256 hashes to the tenant-wide allow list. The connector can't read or remove allow list entries. Cortex XDR refuses a hash that is already on the block list and doesn't move it between the lists. Parameters: `hashList` (required, 1 to 1,000), `comment`, `caseId`.

`retrieveFile` _(Not exposed to agents)_
:   Collect files from endpoints. Specify up to 20 paths in total, listed by operating system. Parameters: `endpointIds` (required, 1 to 10), `windowsPaths`, `linuxPaths`, `macosPaths` (at least one path), `caseId`.

`getRetrievedFileDetails`
:   Get the download route of the archive that `retrieveFile` collected from each endpoint. Returns `files`, with the `endpointId` and `downloadPath` of each endpoint, and `ready`, which is `false` until an endpoint has a route. The connector doesn't download the archive. Parameters: `actionId` (required, up to 9007199254740991).

### Scripts [cortex-xdr-script-actions]

`getScripts`
:   List the scripts in the script library, with each script's `script_uid`, platforms, and high-risk flag. Parameters: `names` (up to 50), `windowsSupported`, `linuxSupported`, `macosSupported`, `isHighRisk`.

`runScript` _(Not exposed to agents)_
:   Run a script from the script library on endpoints. A script runs code on the endpoints and can't be undone. Returns the action ID as `actionId`. Parameters: `scriptUid` (required), `endpointIds` (required, 1 to 1,000), `parameters` (up to 50), `timeout` (1 to 3,600 seconds, default 600), `caseId`.

`getScriptResults`
:   Get the results of a `runScript` action on each endpoint, such as the execution status, standard output, and retrieved files. Parameters: `actionId` (required).

### Cases and issues [cortex-xdr-case-actions]

`getCases`
:   Search cases by case ID, status, severity, creation time, or modification time. To sort, set `sortField`. The action rejects `sortOrder` without `sortField`. Parameters: `caseId`, `status`, `severity`, `createdAfter`, `createdBefore`, `modifiedAfter`, `modifiedBefore`, `sortField`, `sortOrder`, `searchFrom`, `maxResults`.

`getCaseDetails`
:   Get one case with one request. Returns `found` and the case, including its `issue_ids`. For an unknown case ID, the result has `found` set to `false`. To read the case's issues, pass its `issue_ids` to `getIssues` as `ids` (up to 100 per call). To read its artifacts, use `getCaseArtifacts`. Parameters: `caseId` (required).

`getCaseArtifacts`
:   Get the file and network artifacts of one case with one request. Returns the case's `case_id`, `file_artifacts`, and `network_artifacts`, each with a `DATA` list and a `TOTAL_COUNT`. File artifacts include the file name, SHA256 hash, and WildFire verdict. For an unknown case ID, Cortex XDR returns HTTP 500 with the message `An error occurred while processing API call Error running API`. Parameters: `caseId` (required).

`getIssues`
:   Search issues by ID, detection method, severity, status, or creation time. `detectionMethod` takes the API names of the detection methods, such as `TRAPS`, not their display names. Issue rows use flat keys with dots in their names, such as `detection.method` and `status.progress`. To sort, set `sortField`. The action rejects `sortOrder` without `sortField`. Parameters: `ids`, `severity`, `detectionMethod`, `status`, `insertedAfter`, `insertedBefore`, `includeEvidences`, `sortField`, `sortOrder`, `searchFrom`, `maxResults`.

`updateCase`
:   Update the status, severity, assignee, or notes of one case. To resolve a case, set `status` to `Resolved` and give `resolveReason`. An empty `userSeverity` clears the manual severity. Parameters: `caseId` (required), `status`, `resolveReason`, `resolveComment`, `userSeverity`, `assignedUser`, `notes` (at least one).

`updateIssue`
:   Update the status, severity, or resolution of issues. The action updates the issues in the order given. At the first failed update, it stops and returns the IDs in `succeeded`, `failed`, `uncertain`, and `notAttempted`. An ID in `failed` got an HTTP 4xx answer and didn't change. An ID in `uncertain` got an HTTP 5xx answer or no answer, so the update might have been applied: check it with `getIssues` before you send it again. When the first update fails, the action fails. After an HTTP 4xx answer, nothing changed. After an HTTP 5xx answer or no answer, the update might have been applied, and the error message says so. To resolve issues, set `status` to `Resolved` and give `resolutionReason`. Parameters: `issueIds` (required, 1 to 50), `status`, `severity`, `resolutionReason`, `resolutionComment` (at least one).

### XQL, indicators, audit logs, and users [cortex-xdr-investigation-actions]

`runXqlQuery`
:   Start an XQL query and return its query ID. Each query uses the tenant XQL quota. Parameters: `query` (required), and optionally `relativeTime` (look-back window in milliseconds) or both `fromTime` and `toTime`.

`getXqlResults`
:   Get the status and results of an XQL query, up to 1,000 rows. By default, the call returns immediately with status `PENDING` while the query runs. Call it again until the query finishes. Parameters: `queryId` (required), `limit` (1 to 1,000), `pendingFlag`, `format`.

`getIndicators`
:   List IOCs by value, type, or severity. Severities use the API names `SEV_010_INFO`, `SEV_020_LOW`, `SEV_030_MEDIUM`, `SEV_040_HIGH`, and `SEV_050_CRITICAL`. Parameters: `indicator`, `type`, `severity`, `extendedView`, `searchFrom`, `maxResults`.

`insertIndicators` _(Not exposed to agents)_
:   Insert IOCs. Returns `success` and `validation_errors`, the indicators that Cortex XDR refused. The action fails when Cortex XDR rejects all the indicators. Parameters: `indicators` (required, 1 to 1,000, each with `indicator`, `type`, and `severity`: `INFO`, `LOW`, `MEDIUM`, `HIGH`, or `CRITICAL`). The optional `expirationDate` of an indicator takes epoch milliseconds. Cortex XDR also accepts `Never`, which this connector doesn't offer.

`getAuditLogs`
:   Read the management audit log (what users and API keys did) or the agent audit log (reports from endpoint agents). Parameters: `logType` (required: `management` or `agent`), `timestampFrom`, `timestampTo`, `types`, `subTypes`, `results`, `emails` (management log only), `endpointIds` (agent log only), `searchFrom`, `maxResults`.

`getRiskyUsers`
:   List the users Cortex XDR rates as most risky, highest score first. Needs the Identity Threat Module license. Without the module, Cortex XDR returns HTTP 500 with the message `No identity threat`. No parameters.

## Usage notes [cortex-xdr-usage-notes]

* Cortex XDR allows 10 API requests per second per tenant, shared by all API keys. The connector doesn't retry. A rate-limited request returns an error. Call the action again later.
* When Cortex XDR answers a request with an error, the connector returns the error with the HTTP status and the response body from Cortex XDR. When a request gets no answer, the error names the route and the network error code.
* The connector doesn't return more than 1,000 XQL rows. Narrow the query or add a `limit`.
* `isolateEndpoint`, `unisolateEndpoint`, `scanEndpoint`, `cancelScan`, `quarantineFile`, `restoreFile`, `retrieveFile`, and `runScript` run asynchronously. A successful call means that Cortex XDR accepted the request. To follow the action, call `getActionStatus` with the returned action ID until each endpoint shows a final state.
* Actions on endpoints need explicit endpoint IDs. No action targets all endpoints.
