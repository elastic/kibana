---
navigation_title: "New Relic"
type: reference
description: "Use the New Relic connector to acknowledge and resolve AI issues, read issues and incidents, manage muting rules, run NRQL queries over NerdGraph, and start a workflow from an issue webhook."
applies_to:
  stack: preview 9.6
  serverless: preview
---

# New Relic connector [new-relic-action-type]

The New Relic connector connects directly to New Relic's NerdGraph (GraphQL) API. It lets a workflow or agent claim and close New Relic AI issues, read issues and their underlying incidents, suppress notifications during a deploy or maintenance window with muting rules, record deployment markers, and run arbitrary NRQL queries for enrichment. It can also start a workflow from a New Relic issue webhook.

You can use this connector in **Agent Builder** and **Workflows**.

## Overview

The New Relic connector uses New Relic's NerdGraph GraphQL API with API-key authentication.

## Create connectors in {{kib}} [define-new-relic-ui]

You can create a New Relic connector in **{{stack-manage-app}} > {{connectors-ui}}**.

### Connector configuration [new-relic-connector-configuration]

User API Key
:   A New Relic User API key (prefixed `NRAK-`). Create one under your user profile → API keys.

Account ID
:   The numeric New Relic account ID this connector operates against. Found in the New Relic UI under your account name, or in account-scoped URLs as `one.newrelic.com/accounts/<accountId>`. To manage another account, create a separate connector instance.

Region
:   The data center hosting your New Relic account: `us` (default), `eu`, or `jp`. Determines which NerdGraph endpoint is used.

## Receive New Relic webhook events [new-relic-inbound-events]
```{applies_to}
serverless: preview
stack: preview 9.7+
```

The connector can start a workflow from a New Relic workflow notification. A saved connector does not receive events until **Receive events** is turned on for that connector. After you save a new connector, {{kib}} shows the **Webhook URL** and the ingest token once. Copy them then. For an existing connector, save it, then select **Rotate ingest token**. A new token stops the previous one from working. This toggle appears when `xpack.actions.inboundEvents.enabled` is `true`.

In New Relic, you need permission to create a webhook destination and a workflow. New Relic must be able to reach a {{kib}} URL. New Relic cannot call `localhost`.

In {{kib}}, you need an Enterprise license and `server.publicBaseUrl` set to the host that New Relic uses to reach {{kib}}. `xpack.actions.inboundEvents.enabled` defaults to `true`. Set it to `false` to turn receive events off.

The connector supports one event. A workflow subscribes to it by using `new_relic.alert` as the trigger `type`. The webhook JSON is on `event.body`. A body without `id` or `state` does not start a workflow.

| Workflow event | When it runs | Fields |
| --- | --- | --- |
| `new_relic.alert` | An issue notification includes `id` and `state` | The raw JSON payload on `event.body` |

To make sure the payload includes `id` and `state`, use this JSON template as the payload of the New Relic workflow notification:

```json
{
  "id": {{ json issueId }},
  "issueUrl": {{ json issuePageUrl }},
  "title": {{ json issueTitle }},
  "priority": {{ json priority }},
  "impactedEntities": {{ json entitiesData.names }},
  "totalIncidents": {{ json totalIncidents }},
  "state": {{ json state }},
  "trigger": {{ json triggerEvent }},
  "isCorrelated": {{ json isCorrelated }},
  "createdAt": {{ json createdAt }},
  "updatedAt": {{ json updatedAt }},
  "sources": {{ json accumulations.sources }},
  "alertPolicyNames": {{ json accumulations.policyName }},
  "alertConditionNames": {{ json accumulations.conditionName }},
  "workflowName": {{ json workflowName }}
}
```

The managed New Relic alert translation workflow creates Elastic alerts with source `new_relic`.

- The issue `id` is the alert fingerprint.
- The alert event status is `inactive` when `state` is `CLOSED`, and `active` for other states. A New Relic issue sends several notifications over its life, for example when an incident is added or the priority changes. Each notification that isn't a close adds an `active` alert event to the same alert.
- The alert event time is `updatedAt`, which New Relic sends as epoch milliseconds. Notifications that arrive out of order keep their New Relic order. Without `updatedAt`, the workflow uses the time the notification is processed.
- The New Relic `priority` is kept in the alert data. It doesn't set the alert severity.

### Webhook URL and authentication [new-relic-inbound-url]

In New Relic, create a webhook destination with the **Webhook URL** as the endpoint URL. Set the authorization type to **Bearer token** and enter the ingest token. New Relic then sends `Authorization: Bearer <ingest-token>`.

The URL has one of these shapes. The default space has no `/s/<space-id>` prefix.

```text
https://<kibana-host>/api/actions/events/.new_relic/<connector-id>
https://<kibana-host>/s/<space-id>/api/actions/events/.new_relic/<connector-id>
```

The ingest token authenticates the webhook request. The workflow runs with the identity of the last user who saved the connector. The token is separate from the connector's User API key.

Then, in a New Relic workflow, add a webhook notification that uses this destination and the JSON payload template from [Receive New Relic webhook events](#new-relic-inbound-events). Send a test notification to confirm the setup.

- **HTTP 404.** The ingest token does not match the connector, or **Receive events** was not saved before the token was rotated.
- **HTTP 202 and no workflow run.** The body has no `id` or `state`, or no workflow is enabled and subscribed to `new_relic.alert`.
- **HTTP 202 and a workflow run.** {{kib}} accepted the issue notification.

### Subscribe a workflow to an event [new-relic-inbound-subscribe]

This workflow runs for `new_relic.alert`. Replace `<connector-id>` with the connector instance id. `"*"` subscribes to every connector of this type.

```yaml
version: "1"
name: New Relic issue notification
enabled: true
triggers:
  - type: new_relic.alert
    connector-id: "<connector-id>"
steps:
  - name: log_issue
    type: console
    with:
      message: "Issue {{ event.body.id }} {{ event.body.state }}: {{ event.body.title }}"
```

## Available actions [new-relic-available-actions]

All actions below operate on the account ID configured on the connector.

| Action | Description |
|--------|-------------|
| `acknowledgeIssue` | Acknowledge an AI issue via `aiIssuesAckIssue`. Parameters: `issueId` (required). |
| `unacknowledgeIssue` | Reverse an acknowledgment via `aiIssuesUnackIssue`. Parameters: `issueId` (required). |
| `resolveIssue` | Resolve/close an AI issue via `aiIssuesResolveIssue`. Parameters: `issueId` (required). |
| `listIssues` | List AI issues with optional `states`, `priority`, `entityGuids`, `since`/`until`, and `cursor` filters. |
| `listIncidents` | List the individual incidents grouped under issues, with the same filter shape as `listIssues`. |
| `createMutingRule` | Create a muting rule via `alertsMutingRuleCreate`. Parameters: `name`, `condition` (both required), `description`, `enabled`. |
| `updateMutingRule` | Update an existing muting rule via `alertsMutingRuleUpdate`. Parameters: `mutingRuleId` (required), `name`, `description`, `enabled`, `condition`. |
| `deleteMutingRule` | Delete a muting rule via `alertsMutingRuleDelete`. Parameters: `mutingRuleId` (required). |
| `listMutingRules` | List existing muting rules for the account. |
| `runNrqlQuery` | Run an NRQL query and return the results. Parameters: `nrql` (required), `timeoutSeconds`. |
| `createDeploymentMarker` | Record a change event via `changeTrackingCreateEvent`. Parameters: `entityGuid`, `version` (both required), `description`, `user`, `deploymentType`, `groupId`, `timestamp`. |
| `listAlertPolicies` | List alert policies, optionally filtered by name. Parameters: `nameFilter`, `cursor`. |
| `listNrqlConditions` | List the NRQL conditions under a policy. Parameters: `policyId` (required). |
| `createAlertPolicy` | Provision a new alert policy via `alertsPolicyCreate`. Parameters: `name` (required), `incidentPreference`. |
| `createNrqlCondition` | Create a static NRQL alert condition via `alertsNrqlConditionStaticCreate`. Parameters: `policyId`, `name`, `nrql`, `thresholdOperator`, `thresholdValue`, `thresholdDurationSeconds` (all required), `enabled`. |

## Connector networking configuration [new-relic-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

## Get API credentials [new-relic-api-credentials]

1. Log in to your [New Relic](https://one.newrelic.com/) account.
2. Go to your user profile menu > **API keys**.
3. Create a new **User** key.
4. Copy the key and store it securely.
5. Note your account ID (visible in the New Relic UI under your account name, or in account-scoped URLs) and which region your account is hosted in (US, EU, or JP) — you'll need both when configuring the connector.
6. When configuring the connector, enter the key as the User API Key, and set the Account ID and Region fields.
