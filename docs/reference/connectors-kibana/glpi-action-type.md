---
navigation_title: "GLPI"
type: reference
description: "Use the GLPI connector to create, search, read, and update tickets, and add follow-ups and solutions in GLPI."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# GLPI connector [glpi-action-type]

The GLPI connector creates, searches, reads, and updates tickets in GLPI. It also adds follow-ups and solutions to tickets and reads their timeline. It uses the high-level REST API of GLPI.

You can use this connector in **Agent Builder** and **Workflows**.

## Prerequisites [glpi-prerequisites]

Before you create a GLPI connector:

- You need an Elastic Enterprise subscription (or an Elastic serverless project).
- You need GLPI 11.0.3 or later.
- GLPI must be served over `https`.
- {{kib}} must be able to reach GLPI over the network.

{applies_to}`serverless: preview` GLPI must be reachable from the internet.

## Create connectors in {{kib}} [define-glpi-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [glpi-required-permissions]

The connector signs in with a GLPI account. That account needs the rights of the actions you plan to use:

| Actions | GLPI rights |
| --- | --- |
| `searchTickets`, `getTicket` | **See all tickets** |
| `createTicket` | **Create** |
| `updateTicket`, `addSolution` | **See all tickets** and **Update** |
| `getTicketTimeline` | **See all tickets**, and **See public ones** (followups) to read follow-ups. Tasks, documents, and approvals need their own rights in the GLPI profile. |
| `addFollowup` | **See all tickets** and **Add to all items** (followups) |

GLPI applies the rights of the account's **Default profile**, so the profile that has these rights must be the default one.

### Get API credentials [glpi-api-credentials]

These steps need a GLPI administrator. By default, only the **Super-Admin** profile can change the API settings and the OAuth clients. If you don't have it, ask the person who manages GLPI.

1. In GLPI, go to **Setup** → **General** → **API** and turn on **Enable API**. Use the **API** section, not **Legacy API**.
2. Go to **Setup** → **OAuth clients** and add a client. In **Grants**, select **Password**. In **Scopes**, select `api`. Save the client, open it again, and copy the **Client ID** and the **Client Secret**.
3. Go to **Administration** → **Profiles** and check on the **Assistance** tab that a profile has the [required rights](#glpi-required-permissions), or create one. **See all tickets** is only available in a profile that uses the **Standard interface**.
4. Go to **Administration** → **Users** and add an account for the connector. Under **Authorization**, select the profile and the entity that holds the tickets. If its child entities also hold tickets, set **Recursive** to **Yes**. Save the account, open it again, and select the profile as the **Default profile**.

### Connector configuration [glpi-connector-configuration]

GLPI connectors have the following configuration properties:

GLPI URL
:   The `https` address of GLPI, for example `https://glpi.example.com`. If GLPI is served from a folder, include the folder, for example `https://example.com/glpi`. Leave out `/api.php`, because the connector adds the API path.

Token URL
:   The address the connector signs in at: the GLPI URL followed by `/api.php/token`, for example `https://glpi.example.com/api.php/token`.

Username
:   The GLPI account the connector signs in with. Its default profile needs the [required rights](#glpi-required-permissions).

Password
:   The password of that account.

Client ID
:   The **Client ID** of a GLPI OAuth client that has the **Password** grant and the `api` scope.

Client secret
:   The **Client Secret** of the same OAuth client.

CA certificate (PEM)
:   Optional. The certificate authority (CA) that signed the GLPI certificate, as a `.pem` or `.crt` file. Leave the field empty if {{kib}} already trusts the authority.

Verification mode
:   Optional. How {{kib}} verifies the GLPI certificate. `full` verifies the certificate and the host name. `certificate` verifies the certificate but not the host name. `none` turns off verification and isn't recommended. When you leave the field empty, the {{kib}} TLS settings apply, which verify the certificate and the host name by default.

### Connector networking configuration [glpi-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the GLPI host to it.

### Test connectors [glpi-connector-test]

You can test a connector when you create or edit it in {{kib}}. The test signs in to GLPI and reads one ticket. It checks the URL, the certificate, the credentials, and the `api` scope.

The test doesn't check the rights of the account. It also succeeds when the account can't see any ticket or can't create or update tickets.

If the connection fails, use the HTTP status to find what to check:

- **HTTP 400**: the username and the password of the account.
- **HTTP 401**: the client ID and the client secret.
- **HTTP 403**: whether the API is turned on in GLPI and whether the OAuth client has the `api` scope.

## Connector actions [glpi-connector-actions]

The connector has the following actions. For the values of `status`, `type`, `urgency`, and `impact`, refer to [Ticket codes](#glpi-ticket-codes).

### Read actions [glpi-read-actions]

`searchTickets`
:   Searches tickets and returns one page of them, newest first. The search leaves out tickets in the trash. A ticket must match every filter you send (`status`, `externalId`, and `titleContains`). For `status`, matching any one of the codes is enough. Without a filter, the search matches every ticket the account can see, except those in the trash. Optional inputs:

    - `status`: a list of status codes.
    - `externalId`: the whole external ID of the ticket, with the same limits as `externalId` in `createTicket`. The search ignores case.
    - `titleContains`: text that the title contains, up to 255 characters, without double quotes, backslashes, or line breaks. The search ignores case, and `*` is a wildcard that matches any text.
    - `start` and `limit`: the page to return. Refer to [Paging](#glpi-paging).

    Returns `tickets` and `total`, the number of tickets that match.

`getTicket`
:   Gets one ticket. Required input: `ticketId`. Returns the ticket, with fields such as `status`, `priority`, `category`, and `external_id`. It also returns a ticket that is in the trash, with `is_deleted` set to `true`.

`getTicketTimeline`
:   Gets the follow-ups, tasks, documents, solutions, and approvals of a ticket. Required input: `ticketId`. Returns a list of entries, each with its `type` and its `item`. GLPI leaves out, without an error, the entries that the account isn't allowed to see. Private follow-ups are included only when the account has the **See private ones** right (followups). Tasks, documents, and approvals each depend on their own rights in the GLPI profile.

### Change actions [glpi-change-actions]

Agents in Agent Builder can use all the actions of the connector. When an agent calls one of the following four actions directly, Agent Builder doesn't ask for a confirmation first.

To keep agents from using these actions, set **Actions** to **Custom** on the connector they use. **Custom** starts with only the read actions selected. The selection also applies to workflows, so create a second connector if your workflows need more actions.

The `href` that some of these actions return is a path in the GLPI API, not a link to the ticket page.

`createTicket`
:   Creates a ticket. Required inputs:

    - `title`: up to 255 characters.
    - `description`: text or HTML, up to 100,000 characters.

    Optional inputs:

    - `type`, `urgency`, and `impact`: refer to [Ticket codes](#glpi-ticket-codes).
    - `categoryId`: the ID of a ticket category. To find it, read `category.id` on a ticket that has this category. If no category has this ID, GLPI leaves the ticket without a category.
    - `externalId`: your own ID for the ticket, such as an alert ID, up to 255 characters, without double quotes, backslashes, or line breaks. It can't be the word `null`. To avoid a second ticket for the same ID, refer to [Avoid duplicates](#glpi-duplicates).

    Returns the `id` of the ticket and its `href`.

`updateTicket`
:   Changes the fields you send and leaves the others as they are. Required inputs: `ticketId` and at least one field to change: `status`, or any input of `createTicket`. If no category has the `categoryId` you send, GLPI removes the current category of the ticket. To change a closed ticket, first send only `status` with the value `2` to reopen it. Then send the changes in a second call. Returns the updated ticket. Without the **Update** right, GLPI can ignore some fields without an error, so check the returned ticket.

`addFollowup`
:   Adds a follow-up (a comment) to a ticket. Required inputs: `ticketId` and `content` (text or HTML, up to 100,000 characters). Optional input: `isPrivate`. A follow-up is public by default. To make it private, set `isPrivate` to `true`. The action fails on a closed ticket, and GLPI reports this as a missing permission. A solved ticket accepts the follow-up but can stay solved. To reopen it, use `updateTicket` and send only `status` with the value `2`. Before you send a follow-up again after a timeout or an error, refer to [Avoid duplicates](#glpi-duplicates). Returns the `id` of the follow-up and its `href`.

`addSolution`
:   Adds a solution to a ticket, which sets the status of the ticket to Solved. Required inputs: `ticketId` and `content` (text or HTML, up to 100,000 characters). The action fails when the ticket is already solved or closed. For a closed ticket, GLPI reports this as a missing permission. Returns the `id` of the solution and its `href`.

### Ticket codes [glpi-ticket-codes]

The actions use the numeric codes of GLPI:

| Field | Codes |
| --- | --- |
| `status` | `1` New, `2` Processing (assigned), `3` Processing (planned), `4` Pending, `5` Solved, `6` Closed, `10` Approval |
| `type` | `1` Incident, `2` Request |
| `urgency`, `impact` | From `1` (very low) to `5` (very high) |

GLPI calculates the priority of a ticket from its urgency and its impact.

To check the status of a ticket that an action returns, compare `status.id`, not `status.name`. The name follows the language of the GLPI account.

### Paging [glpi-paging]

`searchTickets` returns one page per call. `start` is the index of the first ticket and defaults to `0`. `limit` is the number of tickets per page, from 1 to 100, and defaults to `20`. To read the next page, add `limit` to `start`. Continue while `start` is lower than `total`.

If a response is too large for {{kib}}, use a lower `limit`.

### Avoid duplicates [glpi-duplicates]

GLPI can create a ticket or add a follow-up even when the action ends with a timeout or an error. To avoid a second one:

- Put the ID of the alert in `externalId`, and search for it with `searchTickets` before you create a ticket. GLPI accepts two tickets with the same external ID.
- Don't add a retry to a `createTicket` or `addFollowup` step. If `createTicket` fails, run the whole workflow again, so that it searches first.
- Before you send a follow-up again, look for it with `getTicketTimeline`. If it was private and isn't there, check in GLPI, because the account might not have the right to see it.

## Workflow example [glpi-workflow-example]

Create a ticket for an alert, or add a private follow-up when the alert already has a ticket. The search leaves out closed tickets, so an alert whose ticket is closed gets a new one. A solved ticket gets the follow-up but can stay solved. To get a new ticket in that case too, remove `5` from `status`.

With the `concurrency` setting, a second run for the same alert waits until the first one ends, so it finds the ticket.

```yaml
name: GLPI documentation example
enabled: true
settings:
  concurrency:
    key: "glpi-{{ inputs.alertId }}"
    strategy: queue
triggers:
  - type: manual
    inputs:
      properties:
        alertId:
          type: string
        title:
          type: string
        description:
          type: string
steps:
  - name: find_ticket
    type: glpi.searchTickets
    connector-id: <connector-id>
    with:
      externalId: "{{ inputs.alertId }}"
      status: [1, 2, 3, 4, 5, 10]

  - name: is_new_alert
    type: if
    condition: "steps.find_ticket.output.total : 0"
    steps:
      - name: create_ticket
        type: glpi.createTicket
        connector-id: <connector-id>
        with:
          title: "{{ inputs.title }}"
          description: "{{ inputs.description }}"
          type: 1
          urgency: 4
          externalId: "{{ inputs.alertId }}"
    else:
      - name: add_followup
        type: glpi.addFollowup
        connector-id: <connector-id>
        with:
          ticketId: "${{ steps.find_ticket.output.tickets[0].id }}"
          content: "The alert was raised again."
          isPrivate: true
```

When `ticketId` comes from a template, write it with `${{ }}`, as in this example, to keep it a number. With `{{ }}`, it becomes text, and the action fails with `expected number, received string`.

For a text such as `externalId`, use `{{ }}`. If the template finds nothing, the text is empty and the action refuses it. `${{ }}` leaves the input out instead, so `searchTickets` runs without that filter and can return tickets that have nothing to do with the alert.
