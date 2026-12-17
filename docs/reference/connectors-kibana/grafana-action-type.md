---
navigation_title: "Grafana"
type: reference
description: "Use the Grafana connector to read alerts and rules, manage silences, post dashboard annotations, search dashboards using the Grafana HTTP API, and start a workflow from a Grafana alert notification."
applies_to:
  stack: preview 9.6
  serverless: preview
---

# Grafana connector [grafana-action-type]

The Grafana connector connects directly to the Grafana HTTP API. It lets a workflow or agent read Grafana-managed alerts and rules, manage silences, post dashboard annotations, and search dashboards and notification configuration, for both self-hosted Grafana and Grafana Cloud. It can also start a workflow from a Grafana alert notification.

You can use this connector in **Agent Builder** and **Workflows**.

## Overview

The Grafana connector uses Grafana's REST API with Bearer token (service account) authentication. You configure your Grafana instance URL, an optional organization ID (for multi-org instances), and a service account token when creating the connector.

## Create connectors in {{kib}} [define-grafana-ui]

You can create a Grafana connector in **{{stack-manage-app}} > {{connectors-ui}}**.

### Connector configuration [grafana-connector-configuration]

Grafana instance URL
:   The base URL of your Grafana instance, for example `https://your-stack.grafana.net` (Grafana Cloud) or `https://grafana.example.com` (self-hosted).

Organization ID
:   Optional. Sent as the `X-Grafana-Org-Id` header on every request. Leave empty to use the token's default organization.

Authentication
:   Bearer token. Use a Grafana service account token (**Administration** > **Users and access** > **Service accounts**). Grafana Cloud tokens are typically prefixed `glsa_`.

## Receive Grafana alert notifications [grafana-inbound-events]

The connector can start a workflow from a Grafana alerting notification. A saved connector does not receive events until **Receive events** is turned on for that connector. After you save a new connector, {{kib}} shows the **Webhook URL** and the ingest token once, so copy them then. For an existing connector, save it, then select **Rotate ingest token**. A new token stops the previous one from working. This toggle appears when `xpack.actions.inboundEvents.enabled` is `true`.

In Grafana, you need permission to create a contact point and to route alerts to it with a notification policy. Grafana must be able to reach a {{kib}} URL. Grafana Cloud cannot call `localhost`.

In {{kib}}, you need an Enterprise license and `server.publicBaseUrl` set to the host that Grafana uses to reach {{kib}}. `xpack.actions.inboundEvents.enabled` defaults to `true`. Set it to `false` to turn receive events off.

The connector supports one event. A workflow subscribes to it by using `grafana.alert` as the trigger `type`. The webhook JSON is on `event.body`. Grafana groups alerts into one notification, so `event.body.alerts` holds one or more alerts, each with its own `status`. A body without a non-empty `alerts` array of objects does not start a workflow.

| Workflow event | When it runs | Fields |
| --- | --- | --- |
| `grafana.alert` | A webhook contact point notification includes at least one alert | The raw JSON payload on `event.body` |

The managed Grafana alert translation workflow creates one alert for each entry in `event.body.alerts`. It uses the Grafana alert `fingerprint` as the alert fingerprint. It sets status to `inactive` when the alert `status` is `resolved`, and to `active` otherwise. The alert stores the Grafana `labels`, the `summary` and `description` annotations, and the links to the rule, dashboard, panel, and silence.

### Webhook contact point [grafana-inbound-contact-point]

In Grafana, go to **Alerting** > **Contact points** and create a contact point with the **Webhook** integration:

URL
:   The connector **Webhook URL**. The default space has no `/s/<space-id>` prefix.

    ```text
    https://<kibana-host>/api/actions/events/.grafana/<connector-id>
    https://<kibana-host>/s/<space-id>/api/actions/events/.grafana/<connector-id>
    ```

HTTP method
:   `POST`.

Authorization header
:   Under **Optional Webhook settings**, set **Authorization Header - Scheme** to `Bearer` and **Authorization Header - Credentials** to the ingest token.

HTTP Basic Authentication
:   Leave **Username** and **Password** empty. {{kib}} rejects a request with an `Authorization: Basic` header, even when the URL also contains the token.

Custom payload
:   Leave unset. The connector expects the default Grafana webhook JSON.

Select **Test** to send a test notification, then route alerts to the contact point with a notification policy. The test notification is a firing alert named `TestAlert`, so the managed workflow creates an active Grafana alert for it. Grafana never sends a resolved notification for `TestAlert`, so that alert stays active until you deactivate it in {{kib}}.

The ingest token authenticates the webhook request. The workflow runs with the identity of the last user who saved the connector. The token is separate from the connector's service account token.

## Available actions [grafana-available-actions]

| Action | Description |
|--------|-------------|
| `getAlerts` | Fetch firing, pending, silenced, and inhibited alerts from Grafana-managed Alertmanager. Parameters: `active`, `silenced`, `inhibited`. |
| `listRules` | List all configured alert rules. |
| `getAlertRule` | Get a single alert rule by UID. Parameters: `uid` (required). |
| `listSilences` | List active and pending silences. |
| `getSilence` | Get a single silence by ID. Parameters: `silenceId` (required). |
| `createSilence` | Mute alerts matching label matchers for a time window. Parameters: `matchers`, `startsAt`, `endsAt`, `comment`, `createdBy` (all required). |
| `deleteSilence` | Expire a silence so matching alerts can fire again. Parameters: `silenceId` (required). |
| `listAnnotations` | List annotations, filterable by dashboard, tags, and time range. Parameters: `dashboardUID`, `tags`, `from`, `to`, `limit`. |
| `createAnnotation` | Post a dashboard annotation. Parameters: `text` (required), `dashboardUID`, `panelId`, `time`, `timeEnd`, `tags`. |
| `updateAnnotation` | Update an existing annotation's text, tags, or time range. Parameters: `annotationId` (required), `text`, `tags`, `time`, `timeEnd`. |
| `deleteAnnotation` | Delete an annotation. Parameters: `annotationId` (required). |
| `searchDashboards` | Search dashboards and folders by query or tag. Parameters: `query`, `tag`, `type`, `starred`, `limit`, `page`. |
| `getDashboard` | Get a dashboard by UID. Parameters: `uid` (required). |
| `listContactPoints` | List configured contact points (notification targets). Parameters: `name`. |
| `listMuteTimings` | List recurring silence schedules. |
| `getNotificationPolicyTree` | Read the notification policy routing tree. |

## Connector networking configuration [grafana-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. For a self-hosted Grafana instance, this instance must be network-reachable from Kibana.

## Get API credentials [grafana-api-credentials]

1. Log in to your Grafana instance.
2. Go to **Administration** > **Users and access** > **Service accounts**.
3. Create a service account and assign it the RBAC roles/permissions it needs, for example `alert.instances:read`, `alert.instances:create` (silences), `alert.rules:read` (rules), `annotations:read`, `annotations:write`, `annotations:delete`, and `dashboards:read`.
4. Add a service account token and copy it.
5. When configuring the connector, enter the token as the Bearer token, and your Grafana instance URL (and organization ID, if applicable) in the connector configuration fields.
