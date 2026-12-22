---
navigation_title: "Upwind Security"
type: reference
description: "Investigate threat detections, stories, and events, cloud assets, and configuration, vulnerability, and attack surface findings in Upwind Security."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Upwind Security connector [upwind-action-type]

The Upwind Security connector connects to the Upwind Management REST API of your organization's region. Use it to triage threat stories and detections and to list pending threat events. You can also look up inventory assets and search findings, API endpoints, malware indicators, and threat policies.

The connector works with Upwind Security (SaaS) in the US, EU, and ME regions. It uses the Upwind Management REST API v2, and v1 for `listDetections`, `getDetection`, `updateDetection`, `getVulnerabilityFinding`, and `listThreatEvents`, which v2 doesn't cover. The connector is verified against the published v1 and v2 specifications.

You can use this connector in **Agent Builder** and **Workflows**. Actions that change data in Upwind aren't available to agents. Workflows can still call them, and so can a user with the **Actions and Connectors** {{kib}} privilege through the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API.

## Prerequisites [upwind-prerequisites]

* An Enterprise license for {{kib}}.
* An Upwind user who can generate API credentials under **Settings** → **Credentials**.
* Network access from {{kib}} to the Upwind API host of your region and to `auth.upwind.io`. In self-managed {{kib}}, both hosts must be in the allowed hosts list (`xpack.actions.allowedHosts`). {{serverless-full}} projects have no such setting.

## Create connectors in {{kib}} [define-upwind-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [upwind-api-credentials]

1. Sign in to the Upwind console.
2. Go to **Settings** → **Credentials** and select **Generate New Credentials**.
3. Select the token scopes. Read actions need `GET` and `POST`, because the search actions send their filter in a `POST` body. Actions that change data also need `PATCH`. [Required permissions](#upwind-permissions) lists the methods of each action.
4. Copy the client ID and client secret into **Client ID** and **Client secret** in the connector.
5. In **Organization ID**, enter the organization ID shown in the Upwind console. In **Region**, select the region of your Upwind organization, and in **Token URL** select the token URL of the same region.

### Connector configuration [upwind-connector-configuration]

Upwind Security connectors have the following configuration properties:

Region
:   The Upwind region of your organization. The default is US. Each region has its own API address:

    | Region | API address | Token URL |
    | --- | --- | --- |
    | US | `https://api.upwind.io` (default) | `https://auth.upwind.io/oauth/token?audience=https://api.upwind.io` (default) |
    | EU | `https://api.eu.upwind.io` | `https://auth.upwind.io/oauth/token?audience=https://api.eu.upwind.io` |
    | ME | `https://api.me.upwind.io` | `https://auth.upwind.io/oauth/token?audience=https://api.me.upwind.io` |

Organization ID
:   The Upwind organization ID shown in the Upwind console. The connector puts it in every API path. It can't contain slashes, `?`, `#`, `%`, or spaces.

Token URL
:   The Upwind token URL of your region, from the table under **Region**. Upwind accepts only a token whose audience is the API address of the region, so the token URL and the region must match. An action fails before it sends a request when they don't.

Client ID and Client secret
:   The client ID and secret of Upwind API credentials. The connector gets an access token from the token URL with the OAuth 2.0 client credentials grant. Refer to [Get API credentials](#upwind-api-credentials).

### Connector networking configuration [upwind-connector-networking-configuration]

In self-managed {{kib}}, use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. {{serverless-full}} projects don't have these settings.

### Test connectors [upwind-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test requests a token and lists one threat story. This checks the client ID and secret, the region and token URL, and the organization ID.

## Connector actions [upwind-connector-actions]

Search actions take `conditions`, a list of `{field, operator, value}` objects where `value` is a list, for example `{"field": "severity", "operator": "in", "value": ["critical", "high"]}`. A search returns one page and `metadata.next_cursor` when more data exists. Pass it back as `cursor` with the same conditions to read the next page. Upwind can return `metadata.next_cursor` on the last page too, so stop when a page has no items.

Upwind compares some condition values case-sensitively and others not:

* In `searchAssets`, `cloud_provider` takes `aws`, and `AWS` matches nothing.
* In `searchConfigurationFindings`, `status` `FAIL` and `severity` `HIGH` match like `fail` and `high`.
* In `listPolicies`, `name` matches in any case, but `severity` `LOW` matches nothing.
* In `searchApiEndpoints`, `method` and `cloud_provider` take upper case (`GET`, `AWS`). The value `get` fails with status 400, and `aws` matches nothing.

A value that matches nothing returns no results, not an error. The connector refuses an empty `value` list before it sends the request.

In `searchApiEndpoints`, the Upwind cursor is a single timestamp, so endpoints that share a timestamp can be skipped between pages, and a small `limit` can miss endpoints. Use a larger `limit` or narrower conditions to read every endpoint.

A get action fails for an unknown ID with the message `Upwind found no <resource> with ID <id>`. A change action fails for an unknown ID and changes nothing. Any other failed request fails the action with the HTTP status that Upwind returned. A list or search answer without the expected list, such as a sign-in page, fails with `Upwind returned an unexpected response`.

For a 4xx status other than 401, 403, 404, 409, and 429, the message also carries the error code, message, and field that Upwind sent, up to 300 characters. For example, `impact_level` `high` in `searchAsmFindings` fails with `Request failed with status code 400: InvalidParameter: Unsupported value for field 'impact_level': 'high' (field impact_level)`.

The Upwind Security connector exposes the following actions:

`listDetections`
:   Lists open detections, filtered by `status` (default `OPEN`), `severity`, `type`, `category`, `upwindAssetId`, `cloudProvider`, and first and last seen times such as `minLastSeenTime` (ISO 8601 with seconds). Upwind returns every match in one response, so narrow the list with filters. Returns `count` and `detections`. For the pending queue use `listThreatEvents`, and for detections grouped into incidents use `searchStories`.

`getDetection`
:   Returns one threat detection by `detectionId`, with its triggers, evidences, MITRE ATT&CK techniques, and the affected resource. A threat event ID from `listThreatEvents` is also a detection ID. For a threat event, the times and `type` are formatted differently than in `listThreatEvents` (`2026-12-18T06:37:15Z`, lower case `type`).

`updateDetection`
:   Archives one threat detection by `detectionId`. This action can't reopen a detection, but reopening its story with `updateStories` does. Returns `outcome: archived`, or `outcome: skipped` when the detection is already archived. The action fails when the Upwind answer doesn't show the detection as archived.

`listThreatEvents`
:   Lists pending detections (threat events), filtered by `cloudAccountId`, `category`, `severity`, `upwindAssetId`, and first and last seen times. Returns one page per call, chosen with `page` (default 1) and `perPage` (1 to 100, default 50, about 740 bytes per event). Upwind returns no total, so `isLastPage` is `true` when the page is shorter than `perPage`, and the page after a full last page is empty. For open detections use `listDetections`.

`searchStories`
:   Searches threat stories with at least one condition on `severity`, `status`, `create_time`, or `update_time`. Returns one page (`limit` 1 to 100, default 20, about 2 KB per story with 30 detection IDs) with `detection_ids` and `metadata.next_cursor`. `status` and `severity` are lower case (`open`, `archived`, `critical`), conditions on them ignore case, and an unparsable date matches no stories. Use it for detections grouped into incidents (IDs go to `getDetection`).

`getStory`
:   Returns one threat story by `storyId`, with its description, severity, status, status reason, and detection IDs.

`updateStories`
:   Archives (`status: ARCHIVE`) or reopens (`status: OPEN`, with no other input) one threat story, and reopening also reopens its archived detections. Archiving needs `statusReason` (up to 120 characters) and `detectionsAction`, where `ARCHIVE` also archives the story's detections and `KEEP` leaves them open. Returns `outcome: updated`, or `outcome: skipped` when the story is already in that state. The action fails when the Upwind answer doesn't show the story in the new state.

`getAsset`
:   Returns one inventory asset by its Upwind asset ID (for example `resource.upwind_asset_id` of a detection), with its resource type and raw cloud data.

`searchAssets`
:   Searches inventory assets with at least one condition on an asset attribute such as `id`, `name`, `resource_type`, `cloud_provider`, or `cloud_account_id`, with the operators `eq`, `in`, `gt`, `gte`, `lt`, `lte`, and `contains`. Returns one page (`limit` 1 to 200, default 20) of assets, with custom tags in `custom_tags` as `key=value` strings, and `metadata.next_cursor`.

`updateAsset`
:   Replaces all custom tags of one inventory asset with the `customTags` list of `key` and `value` pairs. An empty list removes every custom tag, so first read the current tags from `custom_tags` of `searchAssets` (condition `id` `eq` the asset ID) and send the full list. The action fails when the Upwind answer doesn't list the asset.

`searchConfigurationFindings`
:   Searches configuration (posture) findings with at least one condition on `status`, `severity`, the asset, the rule, the compliance framework, or the cloud provider. Returns one page (`limit` 1 to 100, default 10, about 5 KB per finding) and `metadata.next_cursor`. Upwind documents up to 1,000, but a larger page can exceed the default 1 MB response size limit of connectors.

`getConfigurationFinding`
:   Returns one configuration finding by `findingId`, with its rule, framework, resource, status, and severity. The `id` of a `searchConfigurationFindings` item works as `findingId`. The answer carries a longer composite `id`, a numeric `rule.id`, and more `framework` fields than the search item.

`listVulnerabilityFindings`
:   Searches vulnerability findings by CVE, severity (`low`, `medium`, `high`, `critical`, `unclassified`), asset, exploitability, fix availability, package, or image, with lower case values. Leave `conditions` out to match every finding. Returns one page (`limit` 1 to 30, default 10, about 2 KB per finding) and `metadata.next_cursor`, and paging doesn't skip findings. `sort` takes `severity`, `epss_severity`, or `first_seen_time` (default `first_seen_time:asc`).

`getVulnerabilityFinding`
:   Returns one vulnerability finding by `findingId`: the CVE details, package, image, affected resource, and remediation. The ID starts with `uvf-`, and Upwind answers 400 for other IDs. The answer comes from API v1, so its values are upper case (for example `source` `CLOUD_SCANNER`) and scores are strings. It can lack the severity, `scan_at_stage`, and `tracking_id` that the `listVulnerabilityFindings` item has, and it can have no `status`.

`searchApiEndpoints`
:   Searches the API endpoints that Upwind discovered in your cloud by method, domain, authentication state, internet ingress, vulnerabilities, sensitive data, or asset. Returns up to 100 endpoints per page (`limit`, default 50) and `metadata.next_cursor`. `sort` takes `first_seen_time`, `last_seen_time`, or `last_24h_request_count`, each with an optional `:asc` or `:desc`, and several fields separated by commas.

`searchAsmFindings`
:   Searches attack surface findings (types `api` and `cloud_exposure`) by impact level, asset, cloud account, domain, or endpoint. Returns up to 100 attack surface findings per page (`limit`, default 50) and `metadata.next_cursor`. `impact_level` takes exposure levels such as `public_exposure`, not severities such as `high`, and `mode` takes values such as `read`. `sort` takes `impact_level`, `mode`, `first_seen_time`, or `last_evaluation_time`.

`createMalwareIndicators`
:   Creates 1 to 1,000 SHA-1 file hash indicators: `allow` marks a file as clean, `detect` as malicious, with an optional `reason` (1 to 256 characters after trimming). Hashes that exist with the same action are returned in `skipped`. A hash that exists with the other action fails the action before anything is created. Returns `created` and `skipped`, or fails and names the hashes Upwind didn't confirm.

`searchMalwareIndicators`
:   Searches malware file hash indicators by `hash`, `hash_type`, `action`, or `create_time`. Use it to check whether a hash is already an indicator. Returns up to 100 indicators per page (`limit`, default 50) and `metadata.next_cursor`.

`listPolicies`
:   Searches threat policies by `name`, `policy_id`, `source_type`, `severity`, or `is_enabled`. Returns one page (`limit` 1 to 100, default 50) of policies with their `policy_id`, name, severity, and `is_enabled`, and `metadata.next_cursor`.

`updatePolicy`
:   Enables (`isEnabled: true`) or disables (`isEnabled: false`) one threat policy by `policyId` for the whole organization. Other policy settings stay as they are. Returns `outcome: updated`, or `outcome: skipped` when the policy is already in that state. The action fails when the Upwind answer doesn't show the new enabled flag.

## Required permissions [upwind-permissions]

Upwind limits each credential by the HTTP methods in its token scopes. Each action needs the methods in the following table.

| Action | Token scope methods |
| --- | --- |
| `listDetections` | `GET` |
| `getDetection` | `GET` |
| `updateDetection` | `GET` and `PATCH` |
| `listThreatEvents` | `GET` |
| `searchStories` | `POST` |
| `getStory` | `GET` |
| `updateStories` | `GET` and `PATCH` |
| `getAsset` | `GET` |
| `searchAssets` | `POST` |
| `updateAsset` | `PATCH` |
| `searchConfigurationFindings` | `POST` |
| `getConfigurationFinding` | `GET` |
| `listVulnerabilityFindings` | `POST` |
| `getVulnerabilityFinding` | `GET` |
| `searchApiEndpoints` | `POST` |
| `searchAsmFindings` | `POST` |
| `createMalwareIndicators` | `POST` |
| `searchMalwareIndicators` | `POST` |
| `listPolicies` | `POST` |
| `updatePolicy` | `POST` and `PATCH` |
