---
navigation_title: "iTop"
type: reference
description: "Use the iTop connector to create, search, update, and resolve tickets, and to find who owns a machine and which applications depend on it in iTop."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# iTop connector [itop-action-type]

The iTop connector creates, searches, reads, updates, assigns, resolves, and reopens tickets in Combodo iTop, and adds entries to their logs. It also reads the configuration items of iTop, such as servers and applications, to find who owns a machine and what depends on it. It uses the [REST/JSON API](https://www.itophub.io/wiki/page?id=latest:advancedtopics:rest_json) of iTop.

You can use this connector in **Agent Builder** and **Workflows**.

## Prerequisites [itop-prerequisites]

Before you create an iTop connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
- You need iTop 3.2 or later.
- iTop must be served over `https`.
- {{kib}} must be able to reach iTop over the network.

{applies_to}`serverless: preview` iTop must be reachable from the internet.

## Create connectors in {{kib}} [define-itop-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [itop-required-permissions]

The connector signs in with an iTop application token. The token needs the **REST/JSON** scope and the profiles of the actions you plan to use:

| Actions | iTop profiles |
| --- | --- |
| All actions | **REST Services User** and **Support Agent** |
| Read actions only, with iTop 3.3 or later | **REST Services User**, **Ticket ReadOnly**, **Configuration ReadOnly**, and **Service Catalog ReadOnly** |

If the token is limited to some organizations, the connector doesn't find the objects of the other organizations.

### Get API credentials [itop-api-credentials]

These steps need an iTop administrator.

1. In iTop, go to **User accounts** and create an **Application Token**.
2. In **Remote application**, enter a name for the connector. iTop shows this name in the history of the tickets that the connector changes.
3. In **Scope**, select **REST/JSON**.
4. In **Profiles**, add the [required profiles](#itop-required-permissions).
5. Optional: To limit the connector to some organizations, add them in **Allowed Organizations**.
6. Create the token. In the message that iTop shows, copy the value after `auth_token=`. iTop shows it only once.

### Connector configuration [itop-connector-configuration]

iTop connectors have the following configuration properties:

iTop URL
:   The `https` address of iTop, for example `https://itop.example.com`. If iTop is served from a folder, include the folder, for example `https://example.com/itop`. Leave out `/webservices/rest.php`, because the connector adds the API path.

Token
:   The value of the application token. It needs the [required scope and profiles](#itop-required-permissions).

CA certificate (PEM)
:   Optional. The certificate authority (CA) that signed the iTop certificate, as a `.pem` or `.crt` file. Leave the field empty if {{kib}} already trusts the authority.

Verification mode
:   Optional. How {{kib}} verifies the iTop certificate. `full` verifies the certificate and the host name. `certificate` verifies the certificate but not the host name. `none` turns off verification and isn't recommended. When you leave the field empty, the {{kib}} TLS settings apply, which verify the certificate and the host name by default.

### Connector networking configuration [itop-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the iTop host to it.

### Test connectors [itop-connector-test]

You can test a connector when you create or edit it in {{kib}}. The test lists the operations of the iTop API. It checks the URL, the certificate, the token, its scope, and the **REST Services User** profile.

The test doesn't check the rights on tickets and configuration items. It also succeeds when the token has no other profile.

If the test fails, refer to [Troubleshooting](#itop-troubleshooting).

## Connector actions [itop-connector-actions]

The connector has the following actions. For the values of `class`, `status`, `urgency`, and `impact`, refer to [Ticket classes and states](#itop-ticket-classes).

IDs are strings of digits. In YAML, write them between quotes, for example `"12"`. Every action that returns an object gives its ID in `id`.

### Read actions [itop-read-actions]

`searchTickets`
:   Searches the tickets of one class and returns one page of them, newest first. A ticket must match every filter you send. Required input: `class`. Optional inputs:

    - `text`: Text to find in the reference, the title, or the description, up to 255 characters. The search ignores case and has no wildcards.
    - `status`: A list of one to three values from `ongoing`, `resolved`, and `closed`.
    - `configurationItemId`: The ID of a configuration item linked to the ticket.
    - `limit` and `page`: The page to return. Refer to [Paging](#itop-paging).

    Returns `items` and `total`, the number of tickets that match.

`getTicket`
:   Gets one ticket. Required inputs: `class` and `ticketId`. Returns the ticket, with fields such as `status`, `operational_status`, `priority`, `description`, `solution`, `functionalcis_list` (the linked configuration items), `public_log`, and `private_log`.

`searchReferenceData`
:   Finds the IDs that the other actions need. Required input: `type`, one of `Organization`, `Person`, `Team`, `Service`, or `ServiceSubcategory`. Optional inputs: `nameContains`, a part of the name up to 255 characters, `limit`, and `page`. Returns `items` and `total`. Each item has its name in `friendlyname`.

    For a person, `nameContains` also searches the email address. Without `nameContains`, the action lists everything of the `type` you send. A team comes with its members in `persons_list`.

`searchConfigurationItems`
:   Finds machines, applications, and other configuration items. Required input: either `nameContains`, a part of the name up to 255 characters, or `ipAddress`, a whole IPv4 address. Optional inputs: `limit` and `page`. Returns `items` and `total`.

    With `ipAddress`, the search looks for the address on the management address and on the network interfaces of devices and virtual machines. The search by address needs the **Virtualization** option of the iTop installation, which is selected by default.

`getConfigurationItem`
:   Gets one configuration item. Required input: `configurationItemId`. Returns its class, organization, and business criticality, and what is linked to it directly: contacts, services, applications, and tickets.

`getImpactedItems`
:   Lists what depends on a configuration item, directly or not: applications, business processes, software, virtual machines, and databases, with the linked persons and teams. Required input: `configurationItemId`. Returns `items`, which include the configuration item itself, and `relations`, the links between the items, each written as `<class>::<id>`.

    The action doesn't return services. To find them, refer to [Find the affected services](#itop-affected-services).

### Change actions [itop-change-actions]

Agents in Agent Builder can use all the actions of the connector. When an agent calls one of the following actions directly, Agent Builder doesn't ask for a confirmation first.

To keep agents from using these actions, set **Actions** to **Custom** on the connector they use. By default, **Custom** selects only the read actions. The selection also applies to workflows and the Run a connector API. If your workflows need more actions, create a second connector for them and don't assign it to your agents. Refer to [Limit a connector's actions](docs-content://explore-analyze/ai-features/agent-builder/connectors.md#limit-a-connectors-actions).

Each of these actions returns the ticket after the change, with its `id`, `ref`, `title`, `status`, `operational_status`, `priority`, team, and agent.

`createTicket`
:   Creates a ticket. Required inputs:

    - `class`: `Incident` or `UserRequest`.
    - `organizationId`: The ID of the organization of the ticket.
    - `title`: Up to 255 characters.
    - `description`: Plain text, up to 65,535 bytes. Refer to [Usage notes](#itop-usage-notes).

    Optional inputs:

    - `urgency` and `impact`: iTop sets the priority from them.
    - `origin`: `monitoring`, `phone`, `mail`, `portal`, `chat`, or `in_person`. If your server has the `Incident` class, use `monitoring` with this class only.
    - `requestType`: `incident` or `service_request`, for a `UserRequest` only.
    - `callerId`: The ID of the person who asks for the ticket.
    - `serviceId` and `serviceSubcategoryId`: The IDs of the service and of its subcategory.
    - `configurationItemIds`: The IDs of up to 100 configuration items that the ticket is about.

    To avoid a second ticket for the same alert, refer to [Avoid duplicates](#itop-duplicates).

`updateTicket`
:   Changes the fields you send and leaves the others as they are. Required inputs: `class`, `ticketId`, and at least one field to change: `title`, `description`, `urgency`, `impact`, `requestType`, `callerId`, `serviceId`, `serviceSubcategoryId`, `teamId`, or `agentId`.

    A new description replaces the whole description. This action can't change the state of the ticket.

`addLogEntry`
:   Adds an entry to a log of the ticket. Required inputs: `class`, `ticketId`, `message` (plain text, up to 65,535 characters), and `visibility`, either `private` or `public`. The person who asked for the ticket can read a public entry.

`assignTicket`
:   Assigns the ticket to a team and an agent. Required inputs: `class`, `ticketId`, `teamId`, and `agentId`.

    iTop doesn't check that the agent is in the team. Take both IDs from `searchReferenceData` with the type `Team`.

    For a ticket that is already assigned, use `updateTicket`.

`resolveTicket`
:   Resolves the ticket. Required inputs: `class`, `ticketId`, and `solution` (plain text, with the same limit as a `description`). Optional input: `resolutionCode`. iTop comes with the codes `assistance`, `bug fixed`, `hardware repair`, `other`, `software patch`, `system update`, and `training`, and uses `assistance` when you don't send one.

`reopenTicket`
:   Reopens a resolved ticket, or a rejected `UserRequest`. Required inputs: `class` and `ticketId`. The old solution and the old resolution date stay on the ticket.

### Ticket classes and states [itop-ticket-classes]

The classes depend on how iTop was installed:

| Option selected in the iTop installer | Classes |
| --- | --- |
| **Simple Ticket Management** | `UserRequest` only. Its `requestType` is `incident` or `service_request`. Send it when you create the ticket, because `assignTicket` needs it. |
| **ITIL Compliant Tickets Management** | `Incident`, which has no `requestType`, and `UserRequest`, whose `requestType` is `service_request` only. |

`operational_status` sums up the state of a ticket. The `status` input of `searchTickets` uses the same values:

- `ongoing`: Every state before the resolution, including pending and escalated tickets.
- `resolved`: A resolved ticket.
- `closed`: A closed or a rejected ticket.

These actions change the state of a ticket, and fail when the ticket is in another state:

| Action | From the status | To the status |
| --- | --- | --- |
| `assignTicket` | `new`, `escalated_tto`, `pending`, or `approved` | `assigned` |
| `resolveTicket` | `assigned` or `escalated_ttr` | `resolved` |
| `reopenTicket` | `resolved` | `assigned` |
| `reopenTicket` | `rejected` | `new` |

For `urgency`, use a number from `1` (the highest) to `4` (the lowest). For `impact`, use a number from `1` (the highest) to `3` (the lowest).

### Paging [itop-paging]

`searchTickets`, `searchReferenceData`, and `searchConfigurationItems` return one page per call. `page` starts at `1`, which is the default. `limit` is the number of items per page, from 1 to 100, and defaults to `20`. To read the next page, add 1 to `page`. Continue while `page` multiplied by `limit` is lower than `total`.

{{kib}} refuses a response over 1 MB by default. If a search returns too much, use a lower `limit`. `getTicket`, `getConfigurationItem`, and `getImpactedItems` have no `limit`. For these actions, raise the limit of the workflow step with `max-step-size`, for example `10mb`.

{applies_to}`stack: preview 9.7` To raise the limit for every connector, set [`xpack.actions.maxResponseContentLength`](/reference/configuration-reference/alerting-settings.md#action-settings).

### Avoid duplicates [itop-duplicates]

iTop can create a ticket or add a log entry even when the action ends with a timeout or an error. To avoid a second one:

- Put the ID of the alert in the title of the ticket, for example between parentheses, and search for it with `searchTickets` before you create a ticket. Include the parentheses in the search. Without them, a search for `alert-1` also finds the ticket of `alert-10`.
- Don't add a retry to a `createTicket` or `addLogEntry` step. If `createTicket` fails, run the whole workflow again. The workflow then searches for the ticket before it creates one.
- Before you send a log entry again, look for it with `getTicket`.

## Workflow example [itop-workflow-example]

This workflow creates a ticket for an alert, or adds a private log entry when the alert already has a ticket. If that ticket is resolved, the workflow reopens it first. The search leaves out closed tickets. When the ticket of an alert is closed, the workflow creates a new one.

The example uses the `Incident` class, which iTop has only with **ITIL Compliant Tickets Management**. If your iTop uses **Simple Ticket Management**, the installer default, make the changes listed after the example.

The `concurrency` setting makes a second run for the same alert wait until the first one ends. The second run then finds the ticket.

```yaml
name: Keep one open iTop ticket per alert
enabled: true
settings:
  concurrency:
    key: "itop-{{ inputs.alertId }}"
    strategy: queue
triggers:
  - type: manual
    inputs:
      properties:
        alertId:
          type: string
          minLength: 1
        organizationId:
          type: string
        title:
          type: string
        description:
          type: string
      required: [alertId, organizationId, title, description]
steps:
  - name: find_ticket
    type: itop.searchTickets
    connector-id: <connector-id>
    with:
      class: Incident
      text: "({{ inputs.alertId }})"
      status: [ongoing, resolved]

  - name: is_new_alert
    type: if
    condition: "steps.find_ticket.output.total : 0"
    steps:
      - name: create_ticket
        type: itop.createTicket
        connector-id: <connector-id>
        with:
          class: Incident
          organizationId: "{{ inputs.organizationId }}"
          title: "{{ inputs.title }} ({{ inputs.alertId }})"
          description: "{{ inputs.description }}"
          origin: monitoring
          urgency: 2
    else:
      - name: is_resolved
        type: if
        condition: "steps.find_ticket.output.items[0].status : resolved"
        steps:
          - name: reopen_ticket
            type: itop.reopenTicket
            connector-id: <connector-id>
            with:
              class: Incident
              ticketId: "{{ steps.find_ticket.output.items[0].id }}"

      - name: add_log_entry
        type: itop.addLogEntry
        connector-id: <connector-id>
        with:
          class: Incident
          ticketId: "{{ steps.find_ticket.output.items[0].id }}"
          message: "The alert was raised again."
          visibility: private
```

If iTop was installed with **Simple Ticket Management**, replace `Incident` with `UserRequest` in the `find_ticket`, `create_ticket`, `reopen_ticket`, and `add_log_entry` steps, and add `requestType: incident` to the `create_ticket` step.

To find the `organizationId`, use `searchReferenceData` with the type `Organization`.

When `urgency`, `impact`, `limit`, or `page` comes from a template, write it with `${{ }}` to keep it a number. With `{{ }}`, it becomes text, and the action fails with `expected number, received string`.

For an ID, or for a text input such as `text`, use `{{ }}`. If the template finds nothing, the text is empty and the action refuses it. `${{ }}` leaves the input out instead, which means that `searchTickets` runs without that filter and can return tickets that have nothing to do with the alert. In the example, an empty `alertId` would search for `()` and could match unrelated tickets. For this reason, the workflow requires an `alertId`.

## Usage notes [itop-usage-notes]

- Descriptions, solutions, and log entries are plain text. Line breaks are kept, and HTML tags are shown as text.
- iTop limits a description or a solution to 65,535 bytes. Accented and non-Latin letters, characters such as `<` and `&`, and line breaks count for more than one byte. This means that iTop can refuse a text that is well under 65,535 characters.
- Dates have no time zone. They use the time zone set in the iTop configuration.
- The connector can't close a ticket, because iTop can't reopen a closed one. Close resolved tickets in iTop.
- To link to a ticket, use its class and its ID: `https://<iTop>/pages/UI.php?operation=details&class=Incident&id=12`.

### Find the affected services [itop-affected-services]

`getImpactedItems` doesn't return services. To know which services an incident on a machine can affect:

1. Read `services_list` of the machine with `getConfigurationItem`.
2. List what depends on the machine with `getImpactedItems`.
3. Read `services_list` of each application it returns with `getConfigurationItem`.

## Troubleshooting [itop-troubleshooting]

`Error: Invalid login`
:   Check that the token is complete, that it still exists in iTop, and that its scope is **REST/JSON**. If an administrator rebuilt the token, enter the new value in the connector.

`This user is not authorized to use the web services`
:   Add the **REST Services User** profile to the token. Administrators need it too.

`iTop did not return an API response`
:   Check that the iTop URL is the address of iTop, with its folder, and not the address of a portal or a proxy. If the URL is right, check the token.

HTTP 404
:   Check the folder in the iTop URL.

`Unknown class 'Incident'`, `class 'Incident' is not valid`, or `class: 'Incident' is not a valid class'`
:   Your iTop was installed with **Simple Ticket Management**. Use `UserRequest` as the `class`. Refer to [Ticket classes and states](#itop-ticket-classes).

`Invalid stimulus`
:   The status of the ticket doesn't allow the change. Read `status` with `getTicket`, and compare it with [the states of each action](#itop-ticket-classes).

`Missing mandatory attribute(s) for applying the stimulus: request_type`
:   Set `requestType` with `updateTicket`, then assign the ticket again.

`iTop found no Incident with ID 9999, or the account has no right to see it`, or `Invalid object Incident::9999`
:   Check the ID and the class of the ticket. If they are right, check the profiles and the allowed organizations of the token.

`The current user does not have enough permissions for creating data of class Incident`, or the same message with `modifying`
:   The profiles of the token don't allow this change. Add the **Support Agent** profile to the token.
