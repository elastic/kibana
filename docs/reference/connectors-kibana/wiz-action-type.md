---
navigation_title: "Wiz"
type: reference
description: "Use the Wiz connector to triage and resolve cloud security issues and runtime threats in Wiz, and to look up the affected resources, vulnerabilities, and misconfigurations."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Wiz connector [wiz-action-type]

Wiz is a cloud security platform that finds risks and threats in cloud environments. Use the Wiz connector to work with cloud security findings from {{kib}}. You can triage Wiz issues and Wiz Defend threats and move them through their lifecycle. You can also find the cloud resource behind an alert, list its vulnerabilities and misconfigurations, and look up the team that owns it.

You can use this connector in **Agent Builder** and **Workflows**.

Agents can't use the actions marked _(Not exposed to agents)_. These actions change data in Wiz or run a query that you write.

This limit applies to agents only. A workflow can run them, including a workflow that an agent starts. You can also run them with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way.

For a connector that only agents should use, grant its service account read permissions only. To limit what agents, workflows, and users can run, use the **Actions** setting of the connector. Refer to [Limit a connector's actions](docs-content://explore-analyze/ai-features/agent-builder/connectors.md#limit-a-connectors-actions).

## Prerequisites [wiz-prerequisites]

Before you create a Wiz connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
- The connector works with Wiz on the commercial cloud (`app.wiz.io`) and with Wiz for Gov (`app.wiz.us`). You need a tenant on one of them.
- You need a Wiz administrator who can create a service account and grant its permissions.
- To use `copyResourceToForensics`, you need a forensics account that is set up in Wiz.

## Create connectors in {{kib}} [define-wiz-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [wiz-required-permissions]

Grant only the permissions of the actions you use. The names can differ between Wiz tenants, so compare them with the list that Wiz shows when you create the service account.

The following table lists the permissions for each action:

| Actions | Permissions |
| --- | --- |
| Connector test, `listIssues`, `getIssue` | `read:issues`, `read:posture_issues`, `read:threat_issues` |
| `listThreats`, `getThreat` | `read:issues`, `read:threat_issues` |
| `searchResources`, `getResource` | `read:resources` |
| `listVulnerabilityFindings` | `read:vulnerabilities` |
| `listConfigurationFindings` | `read:cloud_configuration` |
| `getProjectTeam` | `read:projects` |
| `setIssueInProgress`, `reopenIssue` | `write:issue_status`, `update:posture_issue_status`, `write:threat_issue_status` |
| `setThreatInProgress`, `reopenThreat` | `write:issue_status`, `write:threat_issue_status` |
| `resolveIssue`, `resolveThreat` | `write:threat_issue_status`, `write:threat_issues` |
| `rejectIssue` | `update:posture_issue_ignore`, `write:issue_ignore` |
| `setIssueDueDate` | `write:issue_due_at`, `write:threat_issue_due_at` |
| `addIssueNote`, `addThreatComment` | `write:comments` |
| `rescanResource` | Wiz can refuse this action for a service account |
| `copyResourceToForensics` | `admin:run_copy_resource_forensics` |
| `runGraphQLQuery` | The read permissions of the data that your query selects |

If Wiz refuses `resolveIssue` or `resolveThreat` with these permissions, also grant `write:issue_status`.

Wiz can refuse a `rescanResource` request from a service account. The action then fails with the Wiz error message.

### Get API credentials [wiz-api-credentials]

You need the client ID and client secret of a Wiz service account. A Wiz administrator creates the account:

1. In Wiz, go to **Settings** → **Access Management** → **Service Accounts** and add a service account.
2. Select the **Custom Integration (GraphQL API)** type.
3. Grant the permissions for the actions you plan to use. Refer to [Required permissions](#wiz-required-permissions).
4. Copy the client ID and the client secret.
5. Open your user profile page in Wiz and copy the API endpoint URL.

### Connector configuration [wiz-connector-configuration]

Wiz connectors have the following configuration properties:

API endpoint URL
:   The API endpoint of your Wiz tenant, for example `https://api.us1.app.wiz.io/graphql`. It must be an `https` address on a Wiz API host, with the path `/graphql`.

Token URL
:   The Wiz address that issues access tokens. Select the one that matches your API endpoint:

    * `https://auth.app.wiz.io/oauth/token` for an API endpoint on `app.wiz.io`.
    * `https://auth.app.wiz.us/oauth/token` for an API endpoint on `app.wiz.us` (Wiz for Gov).

Client ID
:   The client ID of the Wiz service account.

Client secret
:   The client secret of the same service account.

### Connector networking configuration [wiz-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add both hosts that the connector calls: the host of your API endpoint, for example `api.us1.app.wiz.io`, and the host of the token URL, `auth.app.wiz.io` or `auth.app.wiz.us`.

These settings aren't available on {{serverless-full}}.

### Test connectors [wiz-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test checks the API endpoint URL, the token URL, the client credentials, and the permission to read issues.

## Connector actions [wiz-connector-actions]

The Wiz connector exposes the following actions:

### Read issues [wiz-read-issues]

`listIssues`
:   List issues: posture findings, toxic combinations, and threat detections.

    All filters are optional: `severity`, `status`, `types`, up to 50 `projectIds`, and `resourceId`. For `resourceId`, use `graphEntity.id` from `searchResources`, or `entitySnapshot.id` of another issue.

    Each issue has its status, severity, due date, affected resource, linked tickets, and rule names.

`getIssue`
:   Get one issue by `issueId`, with its description, affected resource, linked tickets, and the first 20 evidence records. It also returns the rules behind the issue with their description and, where Wiz has it, remediation guidance.

### Change issues [wiz-change-issues]

`setIssueInProgress` _(Not exposed to agents)_
:   Set the status of an issue to `IN_PROGRESS`. The assignee stays the same.

`resolveIssue` _(Not exposed to agents)_
:   Resolve an issue with a `resolutionReason` and an optional `resolutionNote`. Use it for threat detections. Wiz can refuse to resolve other types of issues. To dismiss a posture issue, use `rejectIssue`.

    If you resolve an issue again without a `resolutionNote`, Wiz removes the stored note.

    `resolutionReason` is one of these values:

    * General reasons: `ISSUE_FIXED`, `OBJECT_DELETED`, `FALSE_POSITIVE`, `EXCEPTION`, or `WONT_FIX`
    * As a verdict on a threat detection: `MALICIOUS_THREAT`, `NOT_MALICIOUS_THREAT`, `SECURITY_TEST_THREAT`, `PLANNED_ACTION_THREAT`, or `INCONCLUSIVE_THREAT`

`rejectIssue` _(Not exposed to agents)_
:   Reject an issue with the `resolutionReason` `FALSE_POSITIVE`, `EXCEPTION` (accepted risk), or `WONT_FIX`. You can add a `resolutionNote` and an expiry date (`expiresAt`). Some Wiz tenants require the note. For a threat detection, use `resolveThreat`, because Wiz can refuse to reject it.

`reopenIssue` _(Not exposed to agents)_
:   Set a resolved or rejected issue back to `OPEN`.

`setIssueDueDate` _(Not exposed to agents)_
:   Set or replace the due date of an issue (`dueAt`). This action can't clear a due date.

`addIssueNote` _(Not exposed to agents)_
:   Add a `note` to an issue as a comment. Returns the ID of the comment thread.

### Read threats [wiz-read-threats]

A Wiz Defend threat is an issue of the type `THREAT_DETECTION`.

`listThreats`
:   List threats.

    All filters are optional: `severity`, `status`, up to 50 `projectIds`, up to 50 `cloudAccountIds`, `resourceId`, and `createdAfter`.

    * For `cloudAccountIds`, use the Wiz IDs of cloud accounts or organizations.
    * For `resourceId`, use the ID of a resource involved in the threat, for example `threatDetectionDetails.resources[].id` from `getThreat`.

    Each threat has the same fields as an issue in `listIssues`.

`getThreat`
:   Get one threat by `threatId`, with its description, actors, resources, main detection, and number of detections. If the ID belongs to another type of issue, `threatDetectionDetails` is `null`.

### Change threats [wiz-change-threats]

`setThreatInProgress` _(Not exposed to agents)_
:   Set the status of a threat to `IN_PROGRESS`, without a change of assignee.

`resolveThreat` _(Not exposed to agents)_
:   Resolve a threat, with a `resolutionNote` if you want to record details. Set the verdict in `resolutionReason` when you know it, because Wiz can require it: `MALICIOUS_THREAT`, `NOT_MALICIOUS_THREAT`, `SECURITY_TEST_THREAT`, `PLANNED_ACTION_THREAT`, or `INCONCLUSIVE_THREAT`. If you resolve a threat again without a `resolutionNote`, Wiz removes the stored note.

`reopenThreat` _(Not exposed to agents)_
:   Set a resolved threat back to `OPEN`.

`addThreatComment` _(Not exposed to agents)_
:   Add a `comment` to a threat. Returns the ID of the comment thread.

### Find resources and owners [wiz-resources]

`searchResources`
:   Find cloud resources from the details in an alert.

    All filters are optional. You can't filter by IP address.

    * `search`: a name or other text
    * `providerUniqueId`: an exact cloud provider ID, such as an Amazon Resource Name (ARN)
    * `externalId`: an exact external ID, such as an instance ID
    * `types`: up to 50 resource types, such as `VIRTUAL_MACHINE`

    Each resource has two IDs:

    * `id`, for `getResource`, the findings actions, and `copyResourceToForensics`
    * `graphEntity.id`, for the `resourceId` filter of `listIssues` and for `rescanResource`

`getResource`
:   Get one resource by `resourceId`, with its type, cloud account, region, tags, and projects. For virtual machines, it also returns the IP addresses. Use the `id` of a `searchResources` result. For the affected resource of an issue, first run `searchResources`: use `entitySnapshot.providerId` of the issue as `providerUniqueId`, or `entitySnapshot.externalId` as `externalId`.

`getProjectTeam`
:   Get the owners and security champions of a Wiz project by `projectId`, with their names and email addresses, and the business unit. Use a project ID from the issue's `projects` field.

### Read findings [wiz-read-findings]

`listVulnerabilityFindings`
:   List vulnerability findings, filtered by `severity`, `status`, and `resourceId`. All filters are optional. Each finding has the vulnerability name, severity, score, known exploits, fixed version, remediation, and affected resource.

`listConfigurationFindings`
:   List cloud configuration findings, filtered by `severity`, `status`, `result` (`PASS`, `FAIL`, `ERROR`, or `NOT_ASSESSED`), and `resourceId`. All filters are optional. Each finding has the rule, its remediation instructions, and the checked resource.

### Run your own query [wiz-run-query]

`runGraphQLQuery` _(Not exposed to agents)_
:   Run a GraphQL query for Wiz data that the other actions don't cover. Set the document in `query` (up to 20,000 characters) and its values in `variables`. The action refuses mutations and subscriptions. If Wiz returns part of the data, the result has both `data` and `errors`.

### Scan and collect evidence [wiz-scan-collect]

`rescanResource` _(Not exposed to agents)_
:   Request a scan of a virtual machine (`VIRTUAL_MACHINE`) or a disk (`VOLUME`). Set `resourceId` and `type`. The action queues the scan and returns its `systemActivityId`, not the scan result.

`copyResourceToForensics` _(Not exposed to agents)_
:   Copy a resource, as a volume snapshot, to the forensics account that is set up in Wiz. Set `resourceId`. The action queues the copy and returns its `systemActivityGroupId`.

    ::::{warning}
    This action copies data into another cloud account and can add cloud costs. You can't choose the destination in {{kib}}, and the connector can't undo the copy.
    ::::

## Usage notes [wiz-usage-notes]

* **Lists come one page at a time.** `first` sets the page size, from 1 to 100. It defaults to 25. While `pageInfo.hasNextPage` is `true`, call the action again with `after` set to `pageInfo.endCursor` and the same filters.
* **Status, severity, and issue type filters take fixed values.** `status` is `OPEN`, `IN_PROGRESS`, `RESOLVED`, or `REJECTED`. For issues and threats, `severity` is `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, or `INFORMATIONAL`. For findings, `severity` has `NONE` instead of `INFORMATIONAL`. In `listIssues`, `types` is `TOXIC_COMBINATION`, `THREAT_DETECTION`, `CLOUD_CONFIGURATION`, `ATTACK_SURFACE`, or `RISK_TOXIC_COMBINATION`.
* **Dates are in ISO 8601 format.** `dueAt`, `expiresAt`, and `createdAfter` take a date and time with a time zone, for example `2027-01-31T00:00:00Z`.
* **Notes and comments can have up to 1,400 characters.** This also applies to `resolutionNote`. Every call to `addIssueNote` or `addThreatComment` adds another comment.
* **Large pages can exceed the response size limit.** If an action fails because the response is too large, set a smaller `first` or add filters. In a workflow, you can also raise the limit for the step with `max-step-size`.
