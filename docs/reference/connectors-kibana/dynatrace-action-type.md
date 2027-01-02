---
navigation_title: "Dynatrace"
type: reference
description: "Use the Dynatrace connector to triage Davis problems, ingest events, query metrics and entities, manage maintenance windows, and start a workflow from a problem notification."
applies_to:
  stack: preview 9.6
  serverless: preview
---

# Dynatrace connector [dynatrace-action-type]

The Dynatrace connector connects directly to the Dynatrace Environment API v2. It lets a workflow or agent triage Davis problems (list, read, comment, and close), ingest events, query metrics and entities, and manage maintenance windows without opening the Dynatrace console.

You can use this connector in **Agent Builder** and **Workflows**.

{applies_to}`{ serverless: preview, stack: preview 9.7+ }` The connector can also start a workflow from a Dynatrace problem notification webhook.

## Overview

The Dynatrace connector uses Dynatrace's REST API with `Authorization: Api-Token` authentication. You configure your environment URL and an API access token when creating the connector.

## Create connectors in {{kib}} [define-dynatrace-ui]

You can create a Dynatrace connector in **{{stack-manage-app}} > {{connectors-ui}}**.

### Connector configuration [dynatrace-connector-configuration]

Environment URL
:   Environment API base URL, without a trailing `/api/v2`. SaaS must use `https://your-environment-id.live.dynatrace.com` (not the `*.apps.dynatrace.com` UI host — including trial/sandbox). Managed example: `https://your-domain/e/your-environment-id`. Environment ActiveGate example: `https://your-activegate-domain:9999/e/your-environment-id`.

Authentication
:   API token. Paste the raw Dynatrace API token value only (for example `dt0c01....`) — do not include a prefix. The connector sends `Authorization: Api-Token <token>` automatically. Required scopes: `problems.read`, `problems.write`, `events.read`, `events.ingest`, `metrics.read`, `entities.read`, `settings.read`, `settings.write`.

## Receive Dynatrace problem notifications [dynatrace-inbound-events]

```{applies_to}
serverless: preview
stack: preview 9.7+
```

The connector can start a workflow from a Dynatrace problem notification webhook. A saved connector does not receive events until **Receive events** is turned on for that connector. After you save a new connector, {{kib}} shows the **Webhook URL** and the ingest token. Copy the token then, because {{kib}} shows it only once. For an existing connector, save it, then select **Rotate ingest token**. A new token stops the previous one from working. The **Receive events** toggle appears when `xpack.actions.inboundEvents.enabled` is `true`.

{{kib}} starts the workflows that are enabled and subscribed to the matching event. To send problems from Dynatrace, refer to [Start a workflow from Dynatrace problems](#dynatrace-inbound-howto).

### Prerequisites [dynatrace-inbound-prerequisites]

In Dynatrace, you need:

- Permission to create a workflow with an HTTP request action, or a classic problem notification that uses a webhook.
- Permission to add a credential to the Dynatrace credential vault.
- A {{kib}} URL that Dynatrace can reach. Dynatrace cannot call `localhost`.

In {{kib}}, you need:

- On {{serverless-full}}, a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include it.
- On {{stack}} deployments or clusters, an [Enterprise subscription](https://www.elastic.co/subscriptions), and `server.publicBaseUrl` set to the host that Dynatrace uses to reach {{kib}}.

On {{stack}} deployments or clusters, `xpack.actions.inboundEvents.enabled` defaults to `true`. Set it to `false` to turn receive events off.

### Events and alert fields [dynatrace-inbound-fields]

The connector supports one event. A workflow subscribes to it by using `dynatrace.alert` as the trigger `type`. The webhook JSON is on `event.body`. A body without `PID` or `State` does not start a workflow.

| Workflow event | When it runs | Fields |
| --- | --- | --- |
| `dynatrace.alert` | A problem notification includes `PID` and `State` | The raw JSON payload on `event.body` |

The managed Dynatrace alert translation workflow creates an Elastic alert with source `dynatrace` for each problem, and recovers it when the problem is resolved:

| Dynatrace field | {{kib}} alert |
| --- | --- |
| `PID` | The alert fingerprint. Every notification for the same problem updates the same alert. |
| `State` | The alert status. `RESOLVED` sets the alert to `inactive`. Any other state, such as `OPEN`, sets it to `active`. A Dynatrace workflow reports a closed problem as `CLOSED`. The payload in [Send problems with a Dynatrace workflow](#dynatrace-inbound-workflows) converts it to `RESOLVED`. |
| `ProblemTitle` | `data.rule_name` |
| `ProblemURL` | `data.source_alert_url` |
| `ProblemSeverity` | `data.priority` |
| `ProblemID` | `data.display_id` |
| `ProblemImpact` | `data.impact` |
| `ImpactedEntity` | `data.impacted_entity` |
| `ImpactedEntities` | `data.impacted_entities` |
| `Tags` | `data.tags` |

The alert event time is when {{kib}} receives the notification.

### Webhook URL and authentication [dynatrace-inbound-url]

Dynatrace does not send the ingest token unless you add it. In a Dynatrace workflow, store the token in a credential and authenticate the HTTP request with it, as described in [Send problems with a Dynatrace workflow](#dynatrace-inbound-workflows). In a classic problem notification, add `Authorization` with the value `Bearer <ingest-token>` to **Additional HTTP headers**, or append `?token=<ingest-token>` to the webhook URL. The **Webhook URL** field in {{kib}} does not include the token.

The URL has one of these shapes. The default space has no `/s/<space-id>` prefix.

```text
https://<kibana-host>/api/actions/events/.dynatrace/<connector-id>
https://<kibana-host>/s/<space-id>/api/actions/events/.dynatrace/<connector-id>
```

The ingest token authenticates the webhook request. The workflow runs with the identity of the last user who saved the connector. The token is separate from the connector's API token.

## Start a workflow from Dynatrace problems [dynatrace-inbound-howto]

```{applies_to}
serverless: preview
stack: preview 9.7+
```

To run a {{kib}} workflow when Dynatrace opens or resolves a problem, make Dynatrace call the connector's webhook. {{kib}} does not set this up in Dynatrace for you. Use a Dynatrace workflow. If your environment still has classic problem notifications, you can use one of those instead.

Before you start, meet the [prerequisites](#dynatrace-inbound-prerequisites) and turn on **Receive events** on the connector. Create the Dynatrace workflow or notification after the connector is saved.

### Send problems with a Dynatrace workflow [dynatrace-inbound-workflows]

Use this option in current Dynatrace environments. Dynatrace recommends workflows over classic problem notifications, as its [upgrade guide for alert notifications](https://docs.dynatrace.com/docs/platform/upgrade/keep-problems-and-alerting-working/upgrade-guide-alert-notification) describes. Some newer environments, such as new trials, do not offer the classic ones.

1. Store the ingest token in the Dynatrace credential vault. Create a credential of the **Token** type, and paste the raw ingest token only. Do not add the word `Bearer`, because the request action adds it. Then set the credential scope to **AppEngine**, allow access for the **Workflows** app, and make sure the workflow actor can use the credential.
2. If Dynatrace blocks outgoing requests to hosts that are not allowed, add the {{kib}} host to the allowed hosts for external requests in the Dynatrace settings.
3. Create a workflow with the **Problem trigger**:
   - Set **Event state** to **active or closed**, so the workflow runs when a problem opens and when it closes.
   - Set **Event category** to include every category of problem that you want to forward. The field is required and filters problems. For example, a problem from a custom alert is not forwarded when only **Availability** is selected.
4. Add an **HTTP request** action and configure it:
   - **Method**: `POST`.
   - **URL**: The webhook URL from the connector.
   - **Authentication**: Use the credential from the vault. Select the **Token** type and the `Bearer` scheme.
   - **Headers**: `Content-Type: application/json`.
   - **Payload**: The JSON in the following example.
   - **Fail on HTTP response codes**: Turn it on for `400-599`. A rejected notification then fails the task instead of looking like a success.
5. Deploy the workflow. A workflow that is only saved as a draft does not run.

This payload sends the fields that the {{kib}} workflow reads, except `ImpactedEntity` and `Tags`. It converts the Dynatrace `CLOSED` status to `RESOLVED`, and sends an empty entity list for problems that are not tied to an entity, such as a custom alert for the environment.

```text
{
  "State": {{ ('RESOLVED' if event().get('event.status') == 'CLOSED' else 'OPEN') | to_json }},
  "PID": {{ event().get('event.id') | to_json }},
  "ProblemID": {{ event().get('display_id') | to_json }},
  "ProblemTitle": {{ event().get('event.name') | to_json }},
  "ProblemURL": {{ problem_link() | to_json }},
  "ProblemSeverity": {{ event().get('event.category') | to_json }},
  "ProblemImpact": {{ event().get('dt.davis.impact_level') | to_json }},
  "ImpactedEntities": {{ (event().get('smartscape.affected_entities') or []) | to_json }}
}
```

Behavior to expect:

- **Repeated notifications.** With this setup, Dynatrace runs the workflow when a problem opens and again when it closes. To also run it when an open problem changes, select fields under **Updates** in the advanced options of the trigger. {{kib}} applies every notification to the same alert, including notifications that arrive together.
- **Running the workflow by hand.** Dynatrace fills a manual run with the event from the last successful execution. Without one, `PID` is empty and {{kib}} creates no alert. Use a real problem, or the test in [Test with a sample event](#dynatrace-inbound-example).

### Send problems with a classic problem notification [dynatrace-inbound-webhook]

Use this option only when your Dynatrace environment still has classic problem notifications. In Dynatrace, add a problem notification that uses a webhook integration. For the Dynatrace steps, refer to [Send Dynatrace notifications via webhooks](https://docs.dynatrace.com/docs/analyze-explore-automate/notifications-and-alerting/problem-notifications/webhook-integration).

- **Webhook URL**: The webhook URL from the connector.
- **Additional HTTP headers**: `Authorization: Bearer <ingest-token>`. Do not set a `Content-Type` header. If you set a different content type, Dynatrace skips JSON validation and does not escape the payload.
- **Custom payload**: The following JSON. `PID` and `State` are required. A body without them does not start a workflow. Leave `{ImpactedEntities}` without quotes, because Dynatrace fills it with a JSON array.

```json
{
  "State": "{State}",
  "PID": "{PID}",
  "ProblemID": "{ProblemID}",
  "ProblemTitle": "{ProblemTitle}",
  "ProblemURL": "{ProblemURL}",
  "ProblemSeverity": "{ProblemSeverity}",
  "ProblemImpact": "{ProblemImpact}",
  "ImpactedEntity": "{ImpactedEntity}",
  "ImpactedEntities": {ImpactedEntities},
  "Tags": "{Tags}"
}
```

Dynatrace sends a notification when a problem is detected and when it is resolved. Select **Call webhook if new events merge into existing problems** to also send a notification when new events merge into an open problem. {{kib}} applies each notification to the same alert. A problem that opened before the notification existed is not delivered.

### Confirm that Dynatrace calls {{kib}} [dynatrace-inbound-confirm]

With a classic problem notification, select **Send test notification**, or wait for a problem. With a Dynatrace workflow, wait for a problem, open the execution and its **HTTP request** task, then read the status code in the result. Then, for either setup, open the {{kib}} workflow execution.

- **A connection error.** The URL is not reachable from Dynatrace. Use a public host, and set `server.publicBaseUrl` to that host.
- **HTTP 404.** The ingest token does not match the connector, or **Receive events** was not saved before the token was rotated. If you rotated the token, update it in Dynatrace as well.
- **HTTP 429.** {{kib}} is limiting how many requests the connector accepts at once. Wait for the `Retry-After` interval, and then send the notification again.
- **HTTP 202 and no workflow run.** The body has no `PID` or `State`, or the workflow is not enabled and subscribed to `dynatrace.alert`.
- **HTTP 202 and a workflow run.** {{kib}} accepted the notification.

### Subscribe a workflow to an event [dynatrace-inbound-subscribe]

This workflow runs for `dynatrace.alert`. Replace `<connector-id>` with the connector instance id. `"*"` subscribes to every connector of this type.

```yaml
version: "1"
name: Dynatrace problem notification
enabled: true
triggers:
  - type: dynatrace.alert
    connector-id: "<connector-id>"
steps:
  - name: log_problem
    type: console
    with:
      message: "Problem {{ event.body.ProblemID }} is {{ event.body.State }}: {{ event.body.ProblemTitle }}"
```

### Test with a sample event [dynatrace-inbound-example]

POST this body to the ingest URL. It starts `dynatrace.alert` with `PID` `-5125468176648254814_1684144800000V2` and `State` `OPEN`.

```bash
curl -X POST \
  'https://<kibana-host>/api/actions/events/.dynatrace/<connector-id>' \
  -H 'Authorization: Bearer <ingest-token>' \
  -H 'Content-Type: application/json' \
  -d '{
    "State": "OPEN",
    "PID": "-5125468176648254814_1684144800000V2",
    "ProblemID": "P-2307288",
    "ProblemTitle": "High CPU on web-01",
    "ProblemSeverity": "RESOURCE_CONTENTION",
    "ImpactedEntities": [{ "type": "HOST", "name": "web-01", "entity": "HOST-1" }]
  }'
```

Send the same body with `"State": "RESOLVED"` and the alert becomes inactive.

When you test the trigger in the workflow editor, use the emitted fields as the sample event:

```json
{
  "body": {
    "State": "OPEN",
    "PID": "-5125468176648254814_1684144800000V2",
    "ProblemID": "P-2307288",
    "ProblemTitle": "High CPU on web-01"
  }
}
```

## Available actions [dynatrace-available-actions]

| Action | Description |
|--------|-------------|
| `listProblems` | List Davis problems. Parameters: `problemSelector`, `entitySelector`, `from`, `to`, `fields`, `sort`, `pageSize`, `nextPageKey`. |
| `getProblem` | Get one problem by ID. Parameters: `problemId` (required), `fields`. |
| `closeProblem` | Close a problem with a comment. Parameters: `problemId` (required), `message` (required). |
| `addProblemComment` | Post a comment on a problem. Parameters: `problemId` (required), `message` (required), `context`. |
| `listProblemComments` | List comments on a problem. Parameters: `problemId` (required), `pageSize`, `nextPageKey`. |
| `ingestEvent` | Ingest a custom event. Parameters: `eventType` (required), `title` (required), `entitySelector`, `properties`, `startTime`, `endTime`, `timeout`. |
| `listEvents` | List events. Parameters: `eventSelector`, `entitySelector`, `from`, `to`, `pageSize`, `nextPageKey`. |
| `getEvent` | Get one event by ID. Parameters: `eventId` (required). |
| `queryMetrics` | Query metric data points. Parameters: `metricSelector` (required), `from`, `to`, `resolution`, `entitySelector`. |
| `listMetrics` | Discover metric keys/descriptors. Parameters: `metricSelector`, `text`, `fields`, `pageSize`, `nextPageKey`. |
| `getMetricDescriptor` | Get one metric descriptor. Parameters: `metricId` (required), `fields`. |
| `listEntities` | List monitored entities. Parameters: `entitySelector` (required), `from`, `to`, `fields`, `pageSize`, `nextPageKey`. |
| `getEntity` | Get one entity by ID. Parameters: `entityId` (required), `fields`, `from`, `to`. |
| `createMaintenanceWindow` | Create a once-off maintenance window (Settings API). Parameters: `name` (required), `filter` (required DQL), `startDateTime` (required), `durationMinutes` (required), `description`, `enabled`, `autoDelete`, `timezone`. |
| `listMaintenanceWindows` | List maintenance windows. Parameters: `pageSize`, `nextPageKey`, `fields`. |
| `deleteMaintenanceWindow` | Delete a maintenance window by Settings object ID. Parameters: `objectId` (required). |

## Test connectors [dynatrace-action-configuration]

You can test connectors as you're creating or editing the connector in {{kib}}. The connectivity test lists a single problem (`pageSize=1`) against your environment.

## Get API credentials [dynatrace-api-credentials]

To use the Dynatrace connector, you need to:

1. Open your Dynatrace environment. For SaaS (including trial/sandbox), use the Environment API host `https://{environment-id}.live.dynatrace.com` — not the `*.apps.dynatrace.com` UI URL from the browser address bar.
2. Go to **Access tokens** and create an API token with these scopes: `problems.read`, `problems.write`, `events.read`, `events.ingest`, `metrics.read`, `entities.read`, `settings.read`, `settings.write`.
3. When creating the connector in {{kib}}, paste the raw token value (without an `Api-Token` prefix) and set the Environment URL to the base URL from step 1.
