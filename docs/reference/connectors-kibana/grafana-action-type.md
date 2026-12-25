---
navigation_title: "Grafana"
type: reference
description: "Use the Grafana connector to read alerts and rules, manage silences, post dashboard annotations, and search dashboards through the Grafana HTTP API. The connector can also start a workflow from a Grafana alert notification."
applies_to:
  stack: preview 9.6
  serverless: preview
---

# Grafana connector [grafana-action-type]

The Grafana connector connects directly to the Grafana HTTP API. It lets a workflow or agent read Grafana-managed alerts and rules, manage silences, post dashboard annotations, and search dashboards and notification configuration, for both self-hosted Grafana and Grafana Cloud.

You can use this connector in **Agent Builder** and **Workflows**.

{applies_to}`{ serverless: preview, stack: preview 9.7+ }` The connector can also start a workflow from a Grafana alert notification.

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
```{applies_to}
serverless: preview
stack: preview 9.7+
```

The connector can start a workflow from a Grafana alerting notification.

### Prerequisites [grafana-inbound-prerequisites]

- In {{kib}}, you need an Enterprise license and `server.publicBaseUrl` set to the host that Grafana uses to reach {{kib}}. `xpack.actions.inboundEvents.enabled` defaults to `true`. Set it to `false` to turn receive events off.
- In Grafana, you need permission to create a contact point and to route alerts to it with a notification policy.
- Grafana must be able to reach a {{kib}} URL. Grafana Cloud cannot call `localhost`.

### Turn on receive events [grafana-inbound-enable]

A saved connector does not receive events until **Receive events** is turned on for that connector. After you save a new connector, {{kib}} shows the **Webhook URL** and the ingest token only once. Copy them at that point. For an existing connector, save it, then select **Rotate ingest token**. A new token stops the previous one from working. This toggle appears when `xpack.actions.inboundEvents.enabled` is `true`.

### Workflow event [grafana-inbound-event]

The connector supports one event. A workflow subscribes to it by using `grafana.alert` as the trigger `type`. The webhook JSON is on `event.body`. Grafana groups alerts into one notification. `event.body.alerts` holds each alert in the group, with its own `status`. A body without a non-empty `alerts` array of objects does not start a workflow.

| Workflow event | When it runs | Fields |
| --- | --- | --- |
| `grafana.alert` | A webhook contact point notification includes at least one alert | The raw JSON payload on `event.body` |

The managed Grafana alert translation workflow creates one alert for each entry in `event.body.alerts`. It uses the Grafana alert `fingerprint` as the alert fingerprint. It sets status to `inactive` when the alert `status` is `resolved`, and to `active` otherwise. The alert stores the Grafana `labels`, the `summary` and `description` annotations, and the links to the rule, dashboard, panel, and silence.

### Webhook URL and authentication [grafana-inbound-url]

The URL has one of these shapes. The default space has no `/s/<space-id>` prefix.

```text
https://<kibana-host>/api/actions/events/.grafana/<connector-id>
https://<kibana-host>/s/<space-id>/api/actions/events/.grafana/<connector-id>
```

Send the ingest token as `Authorization: Bearer <ingest-token>`. The Grafana webhook integration sets this header from its **Authorization Header** settings. Do not set HTTP Basic Authentication on the contact point. {{kib}} rejects a request with an `Authorization: Basic` header, even when the URL also contains the token.

The ingest token authenticates the webhook request. The workflow runs with the identity of the last user who saved the connector. The token is separate from the connector's service account token.

## Start a workflow from Grafana alert notifications [grafana-inbound-howto]
```{applies_to}
serverless: preview
stack: preview 9.7+
```

To run a {{kib}} workflow when a Grafana alert fires or resolves, create a webhook contact point and route alerts to it. {{kib}} does not create the contact point for you.

Before you start, meet the [prerequisites](#grafana-inbound-prerequisites) and [turn on **Receive events**](#grafana-inbound-enable) on the connector. Create the contact point after the connector is saved. Only alerts that a notification policy routes to the contact point are delivered.

### Create the Grafana contact point [grafana-inbound-contact-point]

In Grafana, go to **Alerting** → **Contact points** and create a contact point with the **Webhook** integration. Set **URL** to the connector **Webhook URL**, then expand **Optional Webhook settings** and set:

- **HTTP Method**: `POST`.
- **Authorization Header - Scheme**: `Bearer`.
- **Authorization Header - Credentials**: the ingest token.
- **Username** and **Password**: leave empty.
- **Custom payload**: leave unset. The connector expects the default Grafana webhook JSON.

Save the contact point. Then go to **Alerting** → **Notification policies** and route the alerts you want in {{kib}} to it.

### Confirm that Grafana calls {{kib}} [grafana-inbound-confirm]

Select **Test** on the contact point, or wait for a routed alert to fire. Then open the workflow execution.

- **A connection error.** The URL is not reachable from Grafana. Use a public host, and set `server.publicBaseUrl` to that host.
- **HTTP 404.** The ingest token does not match the connector, **Receive events** is off, or the contact point sends HTTP Basic Authentication.
- **HTTP 202 and no workflow run.** The body has no non-empty `alerts` array of objects, or no enabled workflow is subscribed to `grafana.alert`.
- **HTTP 202 and a workflow run.** {{kib}} accepted the notification.

The test notification is a firing alert named `TestAlert`. The managed workflow creates an active Grafana alert for it. Grafana never sends a resolved notification for `TestAlert`. The alert stays active until you select **Resolve** on it in the {{kib}} alerts list.

### Subscribe a workflow to an event [grafana-inbound-subscribe]

This workflow runs for `grafana.alert` and logs each alert in the notification. Replace `<connector-id>` with the connector instance id. `"*"` subscribes to every connector of this type.

```yaml
version: "1"
name: Grafana alert notification
enabled: true
triggers:
  - type: grafana.alert
    connector-id: "<connector-id>"
steps:
  - name: for_each_alert
    type: foreach
    foreach: "{{ event.body.alerts }}"
    steps:
      - name: log_alert
        type: console
        with:
          message: "{{ foreach.item.labels.alertname }} is {{ foreach.item.status }}: {{ foreach.item.annotations.summary }}"
```

### Test with a sample event [grafana-inbound-example]

POST this body to the ingest URL. It starts `grafana.alert` with one firing alert.

```bash
curl -X POST \
  'https://<kibana-host>/api/actions/events/.grafana/<connector-id>' \
  -H 'Authorization: Bearer <ingest-token>' \
  -H 'Content-Type: application/json' \
  -d '{
    "receiver": "kibana",
    "status": "firing",
    "alerts": [
      {
        "status": "firing",
        "labels": { "alertname": "HighCPU", "instance": "web-1" },
        "annotations": { "summary": "CPU load is high" },
        "fingerprint": "57c6d9296de2ad39"
      }
    ]
  }'
```

The managed Grafana alert translation workflow also runs for this body and creates an active `HighCPU` alert. To deactivate it, post the same body with both `status` values set to `resolved`.

When you test the trigger in the workflow editor, use the emitted fields as the sample event:

```json
{
  "body": {
    "receiver": "kibana",
    "status": "firing",
    "alerts": [
      {
        "status": "firing",
        "labels": { "alertname": "HighCPU", "instance": "web-1" },
        "annotations": { "summary": "CPU load is high" },
        "fingerprint": "57c6d9296de2ad39"
      }
    ]
  }
}
```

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
