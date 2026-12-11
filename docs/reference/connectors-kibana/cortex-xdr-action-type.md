---
navigation_title: "Cortex XDR"
type: reference
description: "Use the Cortex XDR connector to find endpoints and read cases, issues, indicators, audit logs, and XQL results."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Cortex XDR connector [cortex-xdr-action-type]

The Cortex XDR connector uses the [Cortex XDR public API](https://cortex-docs.paloaltonetworks.com/xdr-api/readme.md) to investigate in Cortex XDR from agents and workflows. It finds endpoints, checks their prevention policy, quarantined files, and device control violations, and reads cases, issues, indicators of compromise (IOCs), scripts in the script library, audit logs, risky users, and Cortex Query Language (XQL) query results. The connector doesn't change anything in Cortex XDR.

You can use this connector in **Agent Builder** and **Workflows**.

## Prerequisites [cortex-xdr-prerequisites]

* A Cortex XDR tenant on version 6.0 or later. The connector uses the cases and issues APIs from the Cortex XDR 6.0 API reference.
* An API key with security level **Advanced** and a role that allows the actions you plan to use.

### Required permissions [cortex-xdr-required-permissions]

Cortex XDR controls API access with the role assigned to the API key. The following table maps each action to the role permission for the matching feature in the Cortex XDR console. Before you rely on it, check these permissions in your tenant's role settings.

| Role permission | Actions |
| --- | --- |
| Endpoint Administration: View | `getEndpoints`, `getPolicy`, `getDeviceControlViolations` |
| Script Library: View | `getScripts` |
| Cases and Issues: View | `getCases`, `getCaseDetails`, `getCaseArtifacts`, `getIssues` |
| A role with more permissions than **Viewer** (exact permission not confirmed) | `getIndicators`, `getQuarantineStatus` |
| Auditing: View | `getAuditLogs` |
| Identity Analytics: View | `getRiskyUsers` |
| **Viewer** role | `runXqlQuery`, `getXqlResults` |

With an API key that has the **Viewer** role, the connection test and these actions work: `getEndpoints`, `getScripts`, `getCases`, `getCaseDetails`, `getCaseArtifacts`, `getIssues`, `getDeviceControlViolations`, `getAuditLogs`, `runXqlQuery`, and `getXqlResults`. `getIndicators` and `getQuarantineStatus` return HTTP 403 with the **Viewer** role and work with the **Instance Administrator** role.

Cortex XDR returns HTTP 403 when the role lacks a permission. `getRiskyUsers` also needs the Identity Threat Module. Without the module, it returns HTTP 500 instead.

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

List actions return one page of up to `maxResults` rows (default 100, at most 100). When `nextSearchFrom` in the result isn't empty, call the action again with `searchFrom` set to that value to read the next page. Times are epoch milliseconds, except `relativeTime`, which is a look-back window in milliseconds.

### Endpoints [cortex-xdr-endpoint-actions]

`getEndpoints`
:   Find endpoints by endpoint ID, hostname, IP address, platform, isolation state, connection status, or malware scan status. The action combines filters with AND. Without a filter, it lists every endpoint. Returns each endpoint's ID, name, IP addresses, status, isolation state, scan status, and tags. Parameters: `endpointIds`, `hostnames`, `ipList` (up to 100 each), `platform`, `isolate`, `endpointStatus`, `scanStatus`, `sortField`, `sortOrder`, `searchFrom`, `maxResults`.

`getPolicy`
:   Get the name of the prevention policy applied to one endpoint. For an unknown endpoint ID, Cortex XDR returns HTTP 500 with the message `No suitable agent found`. Parameters: `endpointId` (required).

`getQuarantineStatus`
:   Check whether files are quarantined. Specify either one file (`endpointId`, `fileHash`, and `filePath`) or up to 100 files in `files`, each with `endpointId`, `fileHash`, and `filePath`. Cortex XDR requires the file path: without it, it returns HTTP 500 with the message `file_path param is missing`. For a file that isn't quarantined, `status` is `false`.

`getDeviceControlViolations`
:   List device control violations, such as blocked USB drives. Parameters: `endpointIds`, `hostnames`, `types`, `timestampFrom`, `timestampTo`, `searchFrom`, `maxResults`.

### Scripts [cortex-xdr-script-actions]

`getScripts`
:   List the scripts in the script library, with each script's `script_uid`, platforms, and high-risk flag. Parameters: `names` (up to 50), `windowsSupported`, `linuxSupported`, `macosSupported`, `isHighRisk`.

### Cases and issues [cortex-xdr-case-actions]

`getCases`
:   Search cases by case ID, status, severity, creation time, or modification time. To sort, set `sortField`. The action rejects `sortOrder` without `sortField`. Parameters: `caseId`, `status`, `severity`, `createdAfter`, `createdBefore`, `modifiedAfter`, `modifiedBefore`, `sortField`, `sortOrder`, `searchFrom`, `maxResults`.

`getCaseDetails`
:   Get one case with one request. Returns `found` and the case, including its `issue_ids`. For an unknown case ID, the result has `found` set to `false`. To read the case's issues, pass its `issue_ids` to `getIssues` as `ids` (up to 100 per call). To read its artifacts, use `getCaseArtifacts`. Parameters: `caseId` (required).

`getCaseArtifacts`
:   Get the file and network artifacts of one case with one request. Returns the case's `case_id`, `file_artifacts`, and `network_artifacts`, each with a `DATA` list and a `TOTAL_COUNT`. File artifacts include the file name, SHA256 hash, and WildFire verdict. For an unknown case ID, Cortex XDR returns HTTP 500 with the message `An error occurred while processing API call Error running API`. Parameters: `caseId` (required).

`getIssues`
:   Search issues by ID, detection method, severity, status, or creation time. `detectionMethod` takes the API names of the detection methods, such as `TRAPS`, not their display names. Issue rows use flat keys with dots in their names, such as `detection.method` and `status.progress`. To sort, set `sortField`. The action rejects `sortOrder` without `sortField`. Parameters: `ids`, `severity`, `detectionMethod`, `status`, `insertedAfter`, `insertedBefore`, `includeEvidences`, `sortField`, `sortOrder`, `searchFrom`, `maxResults`.

### XQL, indicators, audit logs, and users [cortex-xdr-investigation-actions]

`runXqlQuery`
:   Start an XQL query and return its query ID. Each query uses the tenant XQL quota. Parameters: `query` (required), and optionally `relativeTime` (look-back window in milliseconds) or both `fromTime` and `toTime`.

`getXqlResults`
:   Get the status and results of an XQL query, up to 1,000 rows. By default, the call returns immediately with status `PENDING` while the query runs. Call it again until the query finishes. Parameters: `queryId` (required), `limit` (1 to 1,000), `pendingFlag`, `format`.

`getIndicators`
:   List IOCs by value, type, or severity. Severities use the API names `SEV_010_INFO`, `SEV_020_LOW`, `SEV_030_MEDIUM`, `SEV_040_HIGH`, and `SEV_050_CRITICAL`. Parameters: `indicator`, `type`, `severity`, `extendedView`, `searchFrom`, `maxResults`.

`getAuditLogs`
:   Read the management audit log (what users and API keys did) or the agent audit log (reports from endpoint agents). Parameters: `logType` (required: `management` or `agent`), `timestampFrom`, `timestampTo`, `types`, `subTypes`, `results`, `emails` (management log only), `endpointIds` (agent log only), `searchFrom`, `maxResults`.

`getRiskyUsers`
:   List the users Cortex XDR rates as most risky, highest score first. Needs the Identity Threat Module license. Without the module, Cortex XDR returns HTTP 500 with the message `No identity threat`. No parameters.

## Usage notes [cortex-xdr-usage-notes]

* Cortex XDR allows 10 API requests per second per tenant, shared by all API keys. The connector doesn't retry. A rate-limited request returns an error. Call the action again later.
* When Cortex XDR answers a request with an error, the connector returns the error with the HTTP status and the response body from Cortex XDR. When a request gets no answer, the error names the route and the network error code.
* The connector doesn't return more than 1,000 XQL rows. Narrow the query or add a `limit`.
