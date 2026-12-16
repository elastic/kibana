---
navigation_title: "Rootly"
type: reference
description: "Use the Rootly connector to page on-call from Kibana alerts, declare and drive incidents through their lifecycle, and triage, acknowledge, and resolve alerts."
applies_to:
  stack: preview 9.6
  serverless: preview
---

# Rootly connector [rootly-action-type]

The Rootly connector connects directly to Rootly. It lets a workflow page on-call when a {{kib}} alert fires and close the page when the alert recovers. It also lets a workflow or agent declare an incident, read and query incidents and alerts, drive an incident through its lifecycle (triage, mitigate, resolve, cancel), track follow-up work, and acknowledge or resolve alerts.

You can use this connector in **Agent Builder** and **Workflows**.

## Overview

The Rootly connector authenticates in one of two ways, chosen when you create it:

* **API key**: for every action except `sendAlertEvent`. The connector uses Rootly's JSON:API-based REST API.
* **Kibana alert source secret**: for `sendAlertEvent` only. The connector sends alert events to a Kibana alert source in Rootly, which deduplicates them and pages on-call through the source's alert routes.

To use both, create two connectors.

## Create connectors in {{kib}} [define-rootly-ui]

You can create a Rootly connector in **{{stack-manage-app}} > {{connectors-ui}}**.

### Connector configuration [rootly-connector-configuration]

Authentication
:   One of:
    * **Bearer token**: a Rootly API key (**Organization Settings** > **API Keys**). Supports every action except `sendAlertEvent`.
    * **Kibana alert source secret**: the secret of a Kibana alert source in Rootly (**Alerts** > **Sources** > **Kibana**). Supports `sendAlertEvent` only.

## Available actions [rootly-available-actions]

| Action | Description |
|--------|-------------|
| `createIncident` | Declare a new incident. Parameters: `title` (required), `summary`, `severityId`, `serviceIds`, `groupIds`, `status`, `private`, `labels`. |
| `getIncident` | Get a single incident by ID. Parameters: `incidentId` (required). |
| `listIncidents` | List incidents with filters. Parameters: `status`, `severityId`, `serviceIds`, `teamIds`, `search`, `createdAtGte`, `createdAtLte`, `pageSize`, `pageNumber`. |
| `updateIncident` | Patch an incident's title, summary, severity, services, teams, or labels. Parameters: `incidentId` (required), `title`, `summary`, `severityId`, `serviceIds`, `groupIds`, `labels`. |
| `triageIncident` | Move an incident into triage. Parameters: `incidentId` (required). |
| `mitigateIncident` | Move an incident to mitigated. Parameters: `incidentId` (required), `message`. |
| `resolveIncident` | Move an incident to resolved. Parameters: `incidentId` (required), `message`. |
| `cancelIncident` | Cancel an incident as a false positive. Parameters: `incidentId` (required), `message`. |
| `assignIncidentUser` | Assign a responder to an incident role. Parameters: `incidentId`, `userId`, `incidentRoleId` (all required). |
| `addIncidentSubscribers` | Subscribe stakeholders to incident updates. Parameters: `incidentId` (required), `userIds` (required). |
| `createActionItem` | File a follow-up task on an incident. Parameters: `incidentId`, `summary` (required), `description`, `kind`, `priority`, `status`, `assignedToUserId`, `dueDate`. |
| `listActionItems` | List action items, scoped to an incident or org-wide. Parameters: `incidentId`, `status`, `priority`. |
| `createTimelineEvent` | Post a note/milestone to an incident's timeline. Parameters: `incidentId`, `event` (required), `visibility`. |
| `listSeverities` | List severity definitions and their resource IDs. |
| `listServices` | List the service catalog. Parameters: `name`. |
| `listTeams` | List teams. Parameters: `name`. |
| `listAlerts` | List alerts with filters. Parameters: `status`, `source`, `pageSize`, `pageNumber`. |
| `getAlert` | Get a single alert by ID. Parameters: `alertId` (required). |
| `acknowledgeAlert` | Acknowledge a triggered alert. Parameters: `alertId` (required). |
| `resolveAlert` | Resolve an alert, optionally cascading to linked incidents. Parameters: `alertId` (required), `resolutionMessage`, `resolveRelatedIncidents`. |
| `sendAlertEvent` | Page on-call through a Kibana alert source, or close the page. Parameters: `dedupKey` (required), `event` (`trigger` or `resolve`, default `trigger`), `title`, `description`, `url`, `urgency`, `labels`, `notificationTarget`, `kibana`. |

`sendAlertEvent` needs a connector created with a Kibana alert source secret, and every other action needs one created with an API key. `sendAlertEvent` is not exposed to agents, because paging people is not left to an agent. You can use it in workflows or run it with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

## Page on-call from {{kib}} alerts [rootly-page-on-call]

1. In Rootly, create a Kibana alert source and copy its secret.
2. In {{kib}}, create a Rootly connector with the **Kibana alert source secret**.
3. Create a workflow that runs when an alerting rule fires, and calls `sendAlertEvent` for each alert. Use the {{kib}} alert UUID as `dedupKey`, and send `resolve` when the alert recovers:

   ```yaml
   triggers:
     - type: alert
   steps:
     - name: page_rootly
       type: rootly.sendAlertEvent
       connector-id: <your-rootly-alert-source-connector>
       foreach: "{{ event.alerts }}"
       with:
         event: "{% if foreach.item.kibana.alert.status == 'recovered' %}resolve{% else %}trigger{% endif %}"
         dedupKey: "{{ foreach.item.kibana.alert.uuid }}"
         title: "{{ event.rule.name }}"
         url: "{{ event.ruleUrl }}"
         kibana:
           ruleId: "{{ event.rule.id }}"
           ruleName: "{{ event.rule.name }}"
           alertId: "{{ foreach.item.kibana.alert.uuid }}"
           spaceId: "{{ event.spaceId }}"
   ```

4. On the alerting rule, add the **Run workflow** action. To close pages when alerts recover, include recovered alerts in the action.

Rootly routes the alert with the alert source's alert routes. To page one service, team, escalation policy, user, functionality, or catalog entity directly, set `notificationTarget`.

A successful `sendAlertEvent` step means Rootly accepted the event. Rootly processes it afterwards, so an unknown `notificationTarget` or a `resolve` with no open alert does not fail the step.

## Connector networking configuration [rootly-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. If you use [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings), allow `api.rootly.com` for API key connectors and `webhooks.rootly.com` for alert source connectors.

## Get API credentials [rootly-api-credentials]

1. Log in to your [Rootly](https://rootly.com/) account.
2. Go to **Organization Settings** > **API Keys**.
3. Create a new API key (a Global API Key is recommended for org-wide access).
4. Copy the key and store it securely.
5. When configuring the connector, enter the key as the Bearer token.

To get a Kibana alert source secret instead:

1. In Rootly, go to **Alerts** > **Sources**.
2. Add a **Kibana** source.
3. Copy the source's secret.
4. When configuring the connector, choose **Kibana alert source secret** and enter the secret.
