---
navigation_title: "Tenable Security Center"
type: reference
description: "Use the Tenable Security Center connector to search vulnerabilities and hosts, launch scans, and manage accept-risk rules."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Tenable Security Center connector [tenable-sc-action-type]

The Tenable Security Center connector connects {{kib}} to your Tenable Security Center server. Use it to find out which hosts are affected by a vulnerability and how badly, enrich a finding with its plugin details, launch a scan and follow its progress, and record an accepted risk with a justification.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data. The actions that change data in Security Center (`launchScan`, `acceptRisk`, `deleteAcceptRiskRule`, and `applyAcceptRiskRules`) aren't available to agents: run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change data. A workflow can also run them, including a workflow that an agent starts. To keep these actions from running, enable only the read actions on the connector.
::::

Security Center is Tenable's on-premises vulnerability management product. This connector works only with Security Center, not with the cloud product, Tenable Vulnerability Management.

This connector calls the Security Center REST API. To bring Security Center vulnerability data into {{es}}, use the [Tenable Security Center integration](https://www.elastic.co/docs/reference/integrations/tenable_sc) instead.

## Prerequisites [tenable-sc-prerequisites]

* An Enterprise license in {{kib}}.
* Security Center 5.13 or later, with API keys allowed. Step 1 of [Get API credentials](#tenable-sc-api-credentials) turns them on.
* A Security Center user for the connector. The actions see and change only what this user's role and repositories allow.

## Create connectors in {{kib}} [define-tenable-sc-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [tenable-sc-api-credentials]

The connector signs in with an API key pair of the Security Center user from [Prerequisites](#tenable-sc-prerequisites).

1. Sign in to Security Center as an administrator and turn on API keys: select **System** → **Configuration**, select the **Security** tile, turn on **Allow API Keys** under **Authentication Settings**, and select **Submit**. For details, refer to [Enable API key authentication](https://docs.tenable.com/security-center/Content/EnableAPIKeys.htm).
2. Select **Users** → **Users**, select the user the connector acts as, and select **API Keys** → **Generate API Key**, then **Generate**.
3. Enter both keys in the **API keys** field of the connector, in the format `accesskey=YOUR_ACCESS_KEY; secretkey=YOUR_SECRET_KEY;`. Security Center shows the secret key only once.

For details, refer to [Generate API keys](https://docs.tenable.com/security-center/Content/GenerateAPIKey.htm) in the Tenable documentation.

The connector doesn't offer username and password sign-in or ticket actions: Tenable deprecated the Token API, which username and password sign-in uses, and the Ticket API in Security Center 6.9.

### Connector configuration [tenable-sc-connector-configuration]

Tenable Security Center connectors have the following configuration properties:

Security Center URL
:   The address of your Security Center server, including `https://`, for example `https://securitycenter.example.com`. The connector adds the `/rest` path.

API keys
:   The access key and secret key from [Get API credentials](#tenable-sc-api-credentials), in the format `accesskey=YOUR_ACCESS_KEY; secretkey=YOUR_SECRET_KEY;`. The connector sends this value in the `x-apikey` header.

CA certificate (PEM)
:   Optional. The PEM-encoded certificate of the authority that issued the Security Center server certificate. Security Center creates a certificate from its own private authority at installation. If your server still uses it, or another certificate a public authority did not issue, upload that authority's certificate here.

Verification mode
:   How strictly to check the server certificate. Use `full` when the host name or IP address in the URL is on the server certificate. Use `certificate` when it isn't, for example when you reach the server by another name than the one on the certificate. `none` turns certificate checking off.

### Connector networking configuration [tenable-sc-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

Security Center is installed on your own network, so it must be reachable from {{kib}}.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the host of your Security Center server.

{applies_to}`serverless: preview` Security Center must be reachable from the internet.

### Test connectors [tenable-sc-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads the user the API keys belong to, which checks the URL, the certificate trust, and the keys.

## Connector actions [tenable-sc-connector-actions]

The Tenable Security Center connector exposes the following actions:

### Investigate hosts and vulnerabilities [tenable-sc-investigate]

`searchAssets`
:   Find hosts by IP address or by DNS host name, optionally limited to repositories. `ip` takes one address, a range such as `10.0.0.1-10.0.0.9`, a CIDR block, or a comma-separated list. A search by `ip` alone returns host inventory rows (`lookup` is `hosts`). A search with `hostname` returns per-host vulnerability summary rows with severity counts (`lookup` is `analysis`), and only for hosts that have at least one finding in the user's repositories.

`searchVulnerabilities`
:   Search vulnerability findings by CVE id, plugin id, IP address, DNS name, asset list, or scan result, and narrow them by severity, exploit availability, and repositories. Give at least one of `cveId`, `pluginId`, `ip`, `dnsName`, `assetListId`, or `scanResultId`. The filters combine with AND. Set `includeFixed` to `true` to read fixed findings instead of current ones. Set `scanResultId` to read the findings of one scan run once its import has finished. You can't combine `includeFixed` and `scanResultId`. Findings covered by an accept-risk rule are left out. Each finding carries host and plugin detail. For the page size, refer to [Behavior of the actions](#tenable-sc-action-behavior).

`getPlugin`
:   Get one plugin (vulnerability check) by id: name, family, description, synopsis, solution, risk factor, CVSS v3 and v4 base scores, VPR and EPSS scores, exploit availability, publication dates, and cross-references such as CVE ids.

`listRepositories`
:   List the repositories the user can see, with their id, name, type, and vulnerability count. Use a repository id to limit `searchAssets` or `searchVulnerabilities`, or as the repository of `acceptRisk`.

`listAssetLists`
:   List asset lists, the static, dynamic, DNS, and combination lists of hosts that Security Center calls assets, with their id, name, type, and IP count. Use an id as `assetListId` of `searchVulnerabilities`, or as the `hostValue` of `acceptRisk` with `hostType` `asset`. Set `scope` to `usable` or `manageable` to return one list only.

### Run scans [tenable-sc-run-scans]

`listScans`
:   List scan definitions with their id, UUID, name, targets, repository, zone, schedule, and policy. Set `scope` to return only usable or only manageable scans, and `name` to keep scans whose name contains the text.

`launchScan`
:   Start a scan definition by its id or UUID. Returns `scanID` and the new `scanResult` with its `id` and the status `Queued`. The scan sends real traffic to its targets. To stop a running scan, use Security Center. Not available to agents.

`getScanResult`
:   Get one scan result (run) by id: its status, such as `Running`, `Completed`, or `Error`, the import status, the error details, start and finish times, scanned and total IPs, and progress. Use it to wait for a scan started with `launchScan`: its findings can be read with `searchVulnerabilities` and `scanResultId` once `status` is `Completed` and `importStatus` is `Finished`, which can be a few minutes after the scan completes.

`listScanResults`
:   List scan results created in a time window, by default the last 30 days. Set `startTime` and `endTime` in epoch seconds, `state` to `running` or `completed`, and `scanId` to keep only the runs of one scan definition. The action returns a `usable` list and a `manageable` list. `limit` caps the rows of each list, from 1 to 1,000, and defaults to 100. `truncated` is `true` when a list had more rows than `limit`. To read the rest, narrow the time window or raise `limit`.

`listScanners`
:   List scanners with their id, name, status, and whether they can run agent scans. An administrator sees every scanner. An organization user sees only the agent-capable scanners of their organization, often none.

`listScanZones`
:   List scan zones with their IP ranges and scanners. An organization user may see no zones, because administrators manage them.

### Manage accepted risk [tenable-sc-accepted-risk]

`acceptRisk`
:   Create an accept-risk rule for one plugin on one repository. Set `hostType` to `all`, `asset` (an asset list id in `hostValue`), `ip`, `uuid`, or `hostUUID` (a comma-separated list in `hostValue`). `comments` takes the justification and is required. `port` and `protocol` default to `any`, and `expires` defaults to `-1`, which never expires. Returns the new rule with its id. Security Center applies the rule in the background, so the covered findings show as accepted risk, and are left out of the default views, shortly after the action returns. Running it again with the same values creates another rule with a new id, so check `listAcceptRiskRules` first. The user needs access to the repository. Not available to agents.

`listAcceptRiskRules`
:   List accept-risk rules, optionally only for one repository or one plugin, with the host scope, justification, expiry, and status of each. Use it to find the rule id that `deleteAcceptRiskRule` takes and the repository id that `applyAcceptRiskRules` takes.

`deleteAcceptRiskRule`
:   Delete an accept-risk rule by id. The findings the rule covered stay accepted until the accept-risk rules of its repository are applied again, so run `applyAcceptRiskRules` with the rule's repository id after the delete. An unknown id fails with the message Security Center returns. Returns the `ruleId`. Not available to agents.

`applyAcceptRiskRules`
:   Ask Security Center to apply the accept-risk rules of one repository again, by `repositoryId`. The action rejects `0`, which Security Center reads as all repositories. Run it after `deleteAcceptRiskRule` to show the findings of the deleted rule as open again. Returns `requested` as `true` once Security Center accepts the request. Security Center applies the rules in the background, and the findings reopen shortly after the action returns. `acceptRisk` doesn't need it, because Security Center applies a new rule by itself. Not available to agents.

### Behavior of the actions [tenable-sc-action-behavior]

* **Pagination.** `searchAssets`, `searchVulnerabilities`, and `listAcceptRiskRules` return one page per call. `limit` sets the page size, from 1 to 1,000, and defaults to 50. For `searchVulnerabilities` it's from 1 to 20 and defaults to 20, a connector cap that keeps a page small enough for an agent. `startOffset` sets the first row, starting at 0. For the next page, pass the previous `startOffset` plus `returnedRecords`, until you reach `totalRecords`. Security Center returns `totalRecords` as a numeric string. `listRepositories`, `listAssetLists`, `listScans`, `listScanners`, and `listScanZones` return the whole list in one answer.
* **Errors.** When Security Center refuses a call, the action fails with its name, the HTTP status, and the message Security Center returned. For example, wrong API keys give `listScans failed (HTTP 403): API Key login denied.`

## Workflow examples [tenable-sc-workflow-examples]

Check whether a host is vulnerable to a CVE, then read the plugin of the first finding:

```yaml
steps:
  - name: find_vulnerability
    type: tenable_sc.searchVulnerabilities
    connector-id: <connector-id>
    with:
      cveId: CVE-2016-2183
      ip: 192.0.2.10
      limit: 5

  - name: get_plugin
    type: tenable_sc.getPlugin
    connector-id: <connector-id>
    if: 'steps.find_vulnerability.output.returnedRecords > 0'
    with:
      pluginId: '{{ steps.find_vulnerability.output.results[0].pluginID }}'
```

Rescan after remediation. Launch a scan, wait, and read the status of the new scan result:

```yaml
steps:
  - name: launch_scan
    type: tenable_sc.launchScan
    connector-id: <connector-id>
    with:
      scanId: '2'

  - name: wait_for_scan
    type: wait
    with:
      duration: 30s

  - name: get_scan_result
    type: tenable_sc.getScanResult
    connector-id: <connector-id>
    with:
      scanResultId: '{{ steps.launch_scan.output.scanResult.id }}'
```

Accept a risk for a host, list the rules of the plugin, then delete the rule and apply the rules of its repository again:

```yaml
steps:
  - name: accept_risk
    type: tenable_sc.acceptRisk
    connector-id: <connector-id>
    with:
      repositoryId: '1'
      pluginId: '10180'
      hostType: ip
      hostValue: 192.0.2.10
      comments: Accepted until the next maintenance window

  - name: list_rules
    type: tenable_sc.listAcceptRiskRules
    connector-id: <connector-id>
    with:
      repositoryId: '1'
      pluginId: '10180'

  - name: delete_rule
    type: tenable_sc.deleteAcceptRiskRule
    connector-id: <connector-id>
    with:
      ruleId: '{{ steps.accept_risk.output.id }}'

  - name: apply_rules
    type: tenable_sc.applyAcceptRiskRules
    connector-id: <connector-id>
    with:
      repositoryId: '1'
```
