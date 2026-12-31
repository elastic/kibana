---
navigation_title: "Upwind Security"
type: reference
description: "Investigate threats, cloud assets, and security findings in Upwind Security, and manage detections, asset tags, malware indicators, and policies."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Upwind Security connector [upwind-action-type]

The Upwind Security connector connects to the Upwind Management REST API of your organization's region. Use it to triage threat stories and detections and to list pending threat events. You can also look up inventory assets and search findings, API endpoints, malware indicators, and threat policies.

The connector works with Upwind Security (SaaS) in the US, EU, ME, and AU regions.

You can use this connector in **Agent Builder** and **Workflows**. The actions that change data in Upwind aren't available to agents: `updateDetection`, `updateStories`, `updateAsset`, `createMalwareIndicators`, and `updatePolicy`. You can still run them in workflows, including a workflow that an agent starts, or with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way.

## Prerequisites [upwind-prerequisites]

* On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
* An Upwind user who can create API credentials under **Settings** → **Credentials**.
* Network access from {{kib}} to the Upwind API host of your region and to `auth.upwind.io`. In self-managed {{kib}}, both hosts must be in the allowed hosts list (`xpack.actions.allowedHosts`). {{serverless-full}} projects have no such setting.

## Create connectors in {{kib}} [define-upwind-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [upwind-permissions]

Upwind limits API credentials by role. Reader roles are enough for the actions that read data. Actions that change data need the Editor role of the same area. The **Global Scope** default of a credential (Global Admin) covers every action.

| Action | Upwind role |
| --- | --- |
| `listDetections`, `getDetection`, `listThreatEvents`, `searchStories`, `getStory`, `listPolicies`, `searchMalwareIndicators` | Threats Reader |
| `updateDetection`, `updateStories`, `updatePolicy`, `createMalwareIndicators` | Threats Editor |
| `getAsset`, `searchAssets` | No Inventory role. The Reader roles in this table can read assets, and the console has no Inventory Reader role. |
| `updateAsset` | Inventory Editor |
| `searchConfigurationFindings`, `getConfigurationFinding` | Configurations Reader |
| `listVulnerabilityFindings`, `getVulnerabilityFinding` | Vulnerabilities Reader |
| `searchApiEndpoints` | Api Security Reader |
| `searchAsmFindings` | ASM Reader |

To give a credential read-only access to everything, use the Global Reader role. Check the roles in your Upwind console.

### Get API credentials [upwind-api-credentials]

1. Sign in to the Upwind console.
2. Go to **Settings** → **Credentials**, and select **Create** → **Single credential**.
3. Under **Select what credential is used for**, select **API**.
4. Under **Set permissions**, select **Custom**, then select the roles from [Required permissions](#upwind-permissions). To give the credential access to every action instead, keep the default, **Global Scope**.
5. Enter a name and select **Generate credentials**.
6. Copy the client ID and client secret. Upwind shows the secret only once, and a reset invalidates the old one. Leave the optional **Groups** step empty.
7. Copy your organization ID. Open the organization menu in the top-right bar of the console. The card shows the organization ID and the **Data residency** country.

### Connector configuration [upwind-connector-configuration]

Upwind Security connectors have the following configuration properties:

API URL
:   The API URL of the region of your Upwind organization. It matches the **Data residency** of your organization. Select one of the following. There is no default:

    | API URL | Region |
    | --- | --- |
    | `https://api.upwind.io` | US (data residency USA) |
    | `https://api.eu.upwind.io` | EU |
    | `https://api.me.upwind.io` | ME |
    | `https://api.au.upwind.io` | AU |

    The connector gets its access token from `https://auth.upwind.io/oauth/token` and uses the API URL as the audience of the token.

Organization ID
:   The Upwind organization ID shown in the Upwind console. The connector puts it in every API path. It can't contain slashes, `?`, `#`, `%`, or spaces.

Client ID and Client secret
:   The client ID and secret of Upwind API credentials. The connector gets an access token with the OAuth 2.0 client credentials grant. Refer to [Get API credentials](#upwind-api-credentials).

### Connector networking configuration [upwind-connector-networking-configuration]

In self-managed {{kib}}, use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. {{serverless-full}} projects don't have these settings.

### Test connectors [upwind-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test requests a token and lists one threat policy. This checks the client ID and secret, the API URL, and the organization ID.

## Connector actions [upwind-connector-actions]

The Upwind Security connector exposes the following actions, in the groups threats, assets, findings, and protection. [Paging and errors](#upwind-paging-and-errors) describes what all search actions share.

### Threats [upwind-actions-threats]

`listDetections`
:   Lists open detections, filtered by `status` (default `OPEN`), `severity`, `type`, `category`, `upwindAssetId`, `cloudProvider`, and first and last seen times such as `minLastSeenTime` (ISO 8601 with seconds). Upwind returns every match in one response, so narrow the list with filters. Returns `count` and `detections`. For the pending queue use `listThreatEvents`, and for detections grouped into incidents use `searchStories`.

`getDetection`
:   Returns one threat detection by `detectionId`, with its triggers, evidences, MITRE ATT&CK techniques, and the affected resource. A threat event ID from `listThreatEvents` is also a detection ID. For a threat event, `getDetection` formats times and `type` differently from `listThreatEvents`. For example, it returns a time as `2026-12-18T06:37:15Z` and `type` in lower case.

`updateDetection`
:   Archives one threat detection by `detectionId`. This action can't reopen a detection, but reopening its story with `updateStories` does. Upwind returns the detection and the action returns that answer unchanged.

`listThreatEvents`
:   Lists pending detections (threat events), filtered by `cloudAccountId`, `category`, `severity`, `upwindAssetId`, and first and last seen times. Returns one page per call, chosen with `page` (default 1) and `perPage` (1 to 100, default 50). Upwind returns no total. Instead, `isLastPage` is `true` when the page is shorter than `perPage`, and the page after a full last page is empty. For open detections use `listDetections`.

`searchStories`
:   Searches threat stories with at least one condition on `severity`, `status`, `create_time`, or `update_time`. Returns one page (`limit` 1 to 100, default 20) with `detection_ids` and `metadata.next_cursor`.

    Results show `status` and `severity` in lower case (`open`, `archived`, `critical`), and conditions on these fields ignore case. A date that can't be parsed matches no stories. Use this action to get detections grouped into incidents, then pass a detection ID to `getDetection`.

`getStory`
:   Returns one threat story by `storyId`, with its description, severity, status, status reason, and detection IDs.

`updateStories`
:   Archives or reopens one threat story.

    To archive, set `status: ARCHIVE` with a `statusReason` (up to 120 characters) and a `detectionsAction`. `ARCHIVE` also archives the story's detections, and `KEEP` leaves them open. To reopen, set `status: OPEN` without those two inputs. Reopening also reopens the story's archived detections.

    The action sends one request and returns the answer of Upwind. Upwind can reject a repeated request, for example with status 409 when you archive a story that is already archived.

### Assets [upwind-actions-assets]

`getAsset`
:   Returns one inventory asset by its Upwind asset ID (for example `resource.upwind_asset_id` of a detection), with its resource type and raw cloud data.

`searchAssets`
:   Searches inventory assets with at least one condition on an asset attribute such as `id`, `name`, `resource_type`, `cloud_provider`, or `cloud_account_id`, with the operators `eq`, `in`, `gt`, `gte`, `lt`, `lte`, and `contains`. Returns one page (`limit` 1 to 200, default 20) of assets, with custom tags in `custom_tags` as `key=value` strings, and `metadata.next_cursor`.

`updateAsset`
:   Replaces all custom tags of one inventory asset with the `customTags` list of `key` and `value` pairs. An empty list removes every custom tag. To keep existing tags, first read them from `custom_tags` with `searchAssets` (condition `id` `eq` the asset ID), then send the full list.

### Findings [upwind-actions-findings]

`searchConfigurationFindings`
:   Searches configuration (posture) findings with at least one condition on `status`, `severity`, the asset, the rule, the compliance framework, or the cloud provider. Returns one page (`limit` 1 to 100, default 10) and `metadata.next_cursor`.

`getConfigurationFinding`
:   Returns one configuration finding by `findingId`, with its rule, framework, resource, status, and severity. The `id` of a `searchConfigurationFindings` item works as `findingId`. The answer carries a longer composite `id`, a numeric `rule.id`, and more `framework` fields than the search item.

`listVulnerabilityFindings`
:   Searches vulnerability findings by CVE, severity (`low`, `medium`, `high`, `critical`, `unclassified`), asset, exploitability, fix availability, package, or image, with lower case values. Leave `conditions` out to match every finding. Returns one page (`limit` 1 to 30, default 10) and `metadata.next_cursor`. `sort` takes `severity`, `epss_severity`, or `first_seen_time` (default `first_seen_time:asc`).

`getVulnerabilityFinding`
:   Returns one vulnerability finding by `findingId`: the CVE details, package, image, affected resource, and remediation. The ID starts with `uvf-`, and Upwind answers 400 for other IDs.

    Values are in upper case (for example `source` `CLOUD_SCANNER`), and scores are strings. The result can lack `status`, severity, `scan_at_stage`, and `tracking_id`. To get the severity, use `listVulnerabilityFindings`.

`searchApiEndpoints`
:   Searches the API endpoints that Upwind discovered in your cloud by method, domain, authentication state, internet ingress, vulnerabilities, sensitive data, or asset. Returns up to 100 endpoints per page (`limit`, default 50) and `metadata.next_cursor`. `sort` takes `first_seen_time`, `last_seen_time`, or `last_24h_request_count`, each with an optional `:asc` or `:desc`, and several fields separated by commas.

    The Upwind cursor is a single timestamp. Endpoints that share a timestamp can be skipped between pages, and a small `limit` can miss endpoints. To read every endpoint, use a larger `limit` or narrower conditions.

`searchAsmFindings`
:   Searches attack surface findings (types `api` and `cloud_exposure`) by impact level, asset, cloud account, domain, or endpoint. Returns up to 100 attack surface findings per page (`limit`, default 50) and `metadata.next_cursor`. `impact_level` takes exposure levels such as `public_exposure`, not severities such as `high`, and `mode` takes values such as `read`. `sort` takes `impact_level`, `mode`, `first_seen_time`, or `last_evaluation_time`.

### Protection [upwind-actions-protection]

`createMalwareIndicators`
:   Creates 1 to 1,000 SHA-1 file hash indicators. `allow` marks a file as clean, and `detect` marks it as malicious. You can add a `reason` of up to 256 characters.

    The action doesn't look up existing indicators first and returns the answer of Upwind. To check for a hash, call `searchMalwareIndicators` before, for example in a workflow. The connector can't delete indicators. To remove one, use the Upwind console.

`searchMalwareIndicators`
:   Searches malware file hash indicators by `hash`, `hash_type`, `action`, or `create_time`. Use it to check whether a hash is already an indicator. Returns up to 100 indicators per page (`limit`, default 50) and `metadata.next_cursor`.

`listPolicies`
:   Searches threat policies by `name`, `policy_id`, `source_type`, `severity`, or `is_enabled`. Returns one page (`limit` 1 to 100, default 50) of policies with their `policy_id`, name, severity, and `is_enabled`, and `metadata.next_cursor`.

`updatePolicy`
:   Enables (`isEnabled: true`) or disables (`isEnabled: false`) one threat policy by `policyId` for the whole organization. Other policy settings stay as they are. Upwind returns the policy and the action returns that answer unchanged.

### Paging and errors [upwind-paging-and-errors]

Search actions take `conditions`, a list of `{field, operator, value}` objects where `value` is a list, for example `{"field": "severity", "operator": "in", "value": ["critical", "high"]}`. A search returns one page and `metadata.next_cursor` when more data exists. Pass it back as `cursor` with the same conditions to read the next page. Upwind can return `metadata.next_cursor` on the last page too, so stop when a page has no items.

Whether case matters in a condition value depends on the field:

* In `searchAssets`, `cloud_provider` takes `aws`, and `AWS` matches nothing.
* In `searchConfigurationFindings`, `status` `FAIL` and `severity` `HIGH` match like `fail` and `high`.
* In `listPolicies`, `name` matches in any case, but `severity` `LOW` matches nothing.
* In `searchApiEndpoints`, `method` and `cloud_provider` take upper case (`GET`, `AWS`). The value `get` fails with status 400, and `aws` matches nothing.

A value that matches nothing returns no results, not an error. The connector refuses an empty `value` list before it sends the request.

A get action fails for an unknown ID with the message `Upwind found no <resource> with ID <id>`.

If Upwind rejects any other request, the error shows the HTTP status. For example, a change to an unknown ID can fail with 404, and a change that conflicts with the current state can fail with 409. For most 4xx statuses, the error also shows the reason that Upwind sent.
