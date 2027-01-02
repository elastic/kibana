---
navigation_title: "EasyVista Service Manager"
type: reference
description: "Use the EasyVista Service Manager connector to create, search, read, update, and close tickets, and to assign actions to support groups in EasyVista Service Manager."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# EasyVista Service Manager connector [easyvista-service-manager-action-type]

The EasyVista Service Manager connector creates, searches, reads, updates, and closes tickets, such as incidents and service requests. It can also ask a support group to act on a ticket. Each connector works with one EasyVista account.

You can use this connector in **Agent Builder** and **Workflows**.

::::{important}
EasyVista counts API calls. Your plan includes a number of calls per month, and EasyVista bills the calls above that number. Every action and every connector test makes one call. Don't query EasyVista in a loop. For the limits of each plan, refer to the [EasyVista REST API documentation](https://docs.easyvista.com/docs/webservice-rest).
::::

## Prerequisites [easyvista-service-manager-prerequisites]

Before you create an EasyVista Service Manager connector, make sure you have:

- On {{serverless-full}}, a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, an [Enterprise subscription](https://www.elastic.co/subscriptions).
- EasyVista Service Manager 2023.1 or later. The `offset` input, which reads later pages of results, needs 2024.3. The `appendDescription` input of `updateTicket` needs 2025.3.
- HTTPS access from {{kib}} to your EasyVista server.

## Create connectors in {{kib}} [define-easyvista-service-manager-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [easyvista-service-manager-required-permissions]

Every action runs with the rights of the EasyVista user that the access token belongs to. The user of the token needs a profile with **REST API** selected and these methods allowed: `GET`, `POST`, and `PUT/PATCH` on `requests`, `POST` on the `actions` of `requests`, and `GET` on `catalog-requests`. The user also needs access to the domains of the tickets.

### Get API credentials [easyvista-service-manager-api-credentials]

Ask an EasyVista administrator to do these steps and to give you the token and the account number.

1. In EasyVista, go to **Administration** → **Access Management** → **User Profiles** and create a profile. Select **REST API**, then select the wheel icon next to it and select the methods listed in [Required permissions](#easyvista-service-manager-required-permissions).
2. In **References** → **Directory** → **Employees**, create a user for the connector. Assign the profile to this user, and give the user access to the domains of the tickets.
3. Go to **Administration** → **Access Management** → **Access Tokens** and select **+ New**. Enter a name, select the user, and select **Generate**. Copy the token right away, because EasyVista shows it only once.

A token can have an expiry date. Before that date, generate a new token and update the connector.

### Connector configuration [easyvista-service-manager-connector-configuration]

EasyVista Service Manager connectors have the following configuration properties:

EasyVista URL
:   The `https` address of the EasyVista server, for example `https://ev.example.com`. Add the port when it isn't 443. Leave out the path, because the connector adds it.

Account number
:   The number after `/api/v1/` in the addresses of the EasyVista REST API, for example `50004`. Keep the leading zeros if there are any.

Access token
:   The token generated in [Get API credentials](#easyvista-service-manager-api-credentials). Paste the token only, without the `Bearer` prefix.

Server CA certificate (PEM)
:   Optional. The certificate authority (CA) that signed the server certificate, as a `.pem` or `.crt` file. Leave the field empty if {{kib}} already trusts the authority.

Verification mode
:   Optional. How {{kib}} verifies the server certificate. `full` verifies the certificate and the host name. `certificate` verifies the certificate but not the host name. Use it when the EasyVista URL doesn't match the name in the certificate. `none` turns off verification and isn't recommended. When you leave the field empty, the {{kib}} TLS settings apply. By default, they verify the certificate and the host name.

### Connector networking configuration [easyvista-service-manager-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`serverless: preview` If you host the EasyVista server yourself, it must be reachable from the internet.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the host of the EasyVista server to it.

### Test connectors [easyvista-service-manager-connector-test]

You can test a connector when you create or edit it in {{kib}}. The test reads one ticket number to check the URL, the certificate, the account, the token, and the right to read tickets. It doesn't check the right to create or update tickets, to list catalog entries, or to create EasyVista actions.

## Connector actions [easyvista-service-manager-connector-actions]

Agents in Agent Builder can use every action except `closeTicket`, because EasyVista doesn't allow any change to a ticket after it's closed.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including `closeTicket`. A workflow can also run it, including a workflow that an agent starts. A workflow published as an Agent Builder tool doesn't ask for confirmation by default. Before you give such a workflow to an agent, set its **Require user confirmation** option to **Always**. The option applies only in Agent Builder conversations. Clients of the Agent Builder MCP server can still run the workflow without confirmation.
::::

When an agent calls `createTicket`, `updateTicket`, or `createTicketAction` directly, Agent Builder doesn't ask for a confirmation first. To keep agents from using these actions, set **Actions** to **Custom** on the connector they use. **Custom** starts with only the read actions selected. The selection also applies to workflows. If your workflows need more actions, create a second connector.

### Common inputs and results [easyvista-service-manager-common-inputs]

- `ticketNumber` is the number of a ticket, for example `I161019_000003`. `searchTickets` returns it as `RFC_NUMBER`.
- `fields` is a list of EasyVista field names separated by commas. Name only the fields you need, because `searchTickets` and `getTicket` can return the contact details of the requester and the recipient.
- `END_DATE_UT` tells you whether a ticket is closed. It's empty while the ticket is open. When you use `fields`, include `end_date_ut` to get it. Don't rely on the status label, which is in the language of the user of the token.
- `urgencyId` and `impactId` are whole numbers that differ on each site. Ask your EasyVista administrator for them.
- `catalogGuid` and `statusGuid` accept a GUID with or without braces.
- `customFields` sets the fields that your site added to its tickets. Refer to [Custom fields](#easyvista-service-manager-custom-fields).
- In a workflow, write a number or a `true` or `false` value that comes from a template with `${{ }}`. With `{{ }}`, it becomes text, and the action fails. For `urgencyId`, `impactId`, `actionTypeId`, and `groupId`, the value itself must be a number. The action refuses an ID that EasyVista returns as text. `customFields` is the exception. It takes text only, so use `{{ }}` there.
- When a template finds nothing, `${{ }}` leaves the input out, and a search then runs without that filter. `{{ }}` puts an empty text in its place, for example `external_reference:""`. Make sure that the value exists before you use it.

### Read actions [easyvista-service-manager-read-actions]

These actions return the EasyVista response unchanged.

`searchTickets`
:   Search tickets. Returns the tickets in `records`, with `record_count` and `total_record_count`. Optional inputs:

    - `search`: A filter in the [EasyVista search syntax](https://docs.easyvista.com/docs/rest-api-options-for-fields), up to 2,000 characters. For example, `external_reference:"alert-123"` searches by external reference, and `end_date_ut:"is_null"` finds open tickets. Separate two conditions with a comma, for example `status.status_en:"In Progress",submit_date_ut:this_week`. Without `search`, nothing is filtered out.
    - `fields`: The fields to return, for example `rfc_number,end_date_ut,external_reference`. Without it, EasyVista returns a default set of fields.
    - `sort`: A field name, optionally followed by a space and `asc` or `desc`, for example `submit_date_ut desc`. Separate several fields with commas.
    - `maxRows` and `offset`: Refer to [Paging](#easyvista-service-manager-paging).

`getTicket`
:   Read one ticket. Required input: `ticketNumber`. Optional input: `fields`, for example `end_date_ut,external_reference`. Without it, the response is long. The description and the comment come back as links, and no action reads their text.

`listCatalogEntries`
:   Find the catalog entries whose title contains your search text, then use one of them in `createTicket`. The connector asks for the GUID, code, path, and title of each entry. Required input: `text` (up to 200 characters, without double quotes). Optional inputs:

    - `language`: The language of the titles. `en` (default), `fr`, `ge` (German), `it`, `po` (Portuguese), `sp` (Spanish), or `l1` to `l6` for the languages that your site added.
    - `maxRows` and `offset`: Refer to [Paging](#easyvista-service-manager-paging).

### Change actions [easyvista-service-manager-change-actions]

These actions return `ticketNumber` and `href`. The `href` value is the address of the ticket in the EasyVista REST API, not a link to the ticket page. For `createTicketAction`, it's the address of the EasyVista action, and it's missing when EasyVista doesn't return it.

`createTicket`
:   Create one ticket from a catalog entry. EasyVista also [starts its own workflow for the new ticket](https://docs.easyvista.com/docs/rest-api-create-an-incident-request). Before you use this action in a {{kib}} workflow, refer to [Avoid duplicate tickets](#easyvista-service-manager-duplicates). Required input: `catalogGuid` or `catalogCode`, which are `CATALOG_GUID` and `CODE` in the result of `listCatalogEntries`. Use the code when the GUID is missing. Optional inputs:

    - `title`: Up to 500 characters.
    - `description`: Up to 10,000 characters.
    - `urgencyId` and `impactId`.
    - `requestorEmail` and `recipientEmail`: The email addresses of the requester and the recipient. EasyVista refuses the ticket when it doesn't know the person or when the person is outside the domains of the user of the token.
    - `externalReference`: The reference of the ticket in another system, for example the ID of an alert. Up to 255 characters.
    - `customFields`: Refer to [Custom fields](#easyvista-service-manager-custom-fields).

`updateTicket`
:   Change one ticket. Each value you give replaces the current one. Make sure first that `END_DATE_UT` is empty, because you can't change a closed ticket. Required inputs: `ticketNumber` and at least one of `description`, `urgencyId`, `impactId`, `externalReference`, and `customFields`, with the same limits as in `createTicket`. Optional input: `appendDescription`, which defaults to `false`.

    To keep the current text and add the description after it, set `appendDescription` to `true`. In that call, send only `ticketNumber`, `description`, and `appendDescription`. Don't use `appendDescription` on a version older than 2025.3, where the new text might replace the current one.

    Don't add a retry to a step that appends, because EasyVista can add the text twice. After a timeout or an error, look at the ticket in EasyVista first.

    EasyVista can accept an update and ignore some of its values. To check the urgency, the impact, or the external reference, run `getTicket` with `urgency_id`, `impact_id`, or `external_reference` in `fields`. You can't check the text of the description this way. A value that's missing from the response doesn't show that EasyVista ignored it. In that case, check the ticket in EasyVista. For custom fields, refer to [Custom fields](#easyvista-service-manager-custom-fields).

`createTicketAction`
:   Create one EasyVista action on a ticket, to ask a support group to do something. Make sure first that `END_DATE_UT` is empty. Required inputs:

    - `ticketNumber`.
    - `actionTypeId` or `actionTypeName`: The type of the action. Give only one of them. The name is in the language of the user of the token.
    - `groupId` or `groupName`: The support group. Give only one of them.

    Optional input: `description`, what the group must do, up to 10,000 characters.

    The action types and the groups that EasyVista accepts depend on your site and on the catalog entry of the ticket. The connector doesn't list them. Ask your EasyVista administrator for them.

    EasyVista can refuse a new action when the same group already has several actions on the ticket. In that case, create the action in EasyVista. If the result has no `href`, look at the ticket in EasyVista to make sure that the action exists.

    In a workflow, don't add a retry to the `createTicketAction` step, because the ticket can then get the same EasyVista action twice. After a timeout or an error, look at the ticket in EasyVista first.

`closeTicket` _(Not exposed to agents)_
:   Close one ticket and stop its workflow in EasyVista. This is final. To check the result, read `END_DATE_UT` with `getTicket`. Required input: `ticketNumber`. Optional inputs:

    - `comment`: A comment on the closure, up to 10,000 characters.
    - `statusGuid`: The GUID of the final status. Defaults to `C3D9DFA7-7A21-46C2-B3A3-8BC50C9FF4F3`, the **Closed** status. For the **Solved** status, use `DC97DD1D-0F35-4153-B0E1-0F2E0155365D`.

### Custom fields [easyvista-service-manager-custom-fields]

A site can add its own fields to its tickets. EasyVista puts `e_` before their names. `createTicket` and `updateTicket` set them with `customFields`, up to 50 names and values per call. For example, in an `updateTicket` step:

```yaml
with:
  ticketNumber: "I161019_000003"
  customFields:
    e_host: "{{ inputs.host_name }}"
    e_risk_score: "73"
```

- Names start with `e_` and contain only letters, digits, and underscores. Ask your EasyVista administrator for them.
- Values are text, up to 10,000 characters each. Put numbers and dates in quotes, and use `{{ }}` for a value that comes from a template. Ask your administrator for the date format too, because the order of the day and the month can differ.
- The action refuses an empty value, so you can't clear a custom field with the connector.
- EasyVista can ignore an unknown name and return no error. To check the values, run `getTicket` with these names in `fields`, for example `e_host,e_risk_score`. If you don't find `e_host` in the response, look for `E_HOST`. If a value is missing from the response, check the ticket in EasyVista.

### Paging [easyvista-service-manager-paging]

`searchTickets` and `listCatalogEntries` return one page per call. `maxRows` is the number of results per page, from 1 to 1,000, and defaults to `25`. `offset` is the number of results to skip.

To read the next page, keep the other inputs the same and add `maxRows` to `offset`. `total_record_count` is the number of results on all pages. In a condition, don't compare it or `record_count` with a number, because EasyVista can return them as text.

If a response is too large for {{kib}}, use a lower `maxRows` or fewer `fields`.

## Avoid duplicate tickets [easyvista-service-manager-duplicates]

A ticket can exist even when `createTicket` ends with an error such as a timeout. To avoid a second ticket for the same alert:

- Put the ID of the alert in `externalReference`, and search for it before you create a ticket.
- Reuse a ticket that the search finds only if its `EXTERNAL_REFERENCE` is the ID you searched for and its `END_DATE_UT` is empty. Include `external_reference` and `end_date_ut` in `fields`.
- Don't add a retry to the `createTicket` step. Run the whole workflow again instead. The workflow then searches before it creates.

### Workflow example [easyvista-service-manager-workflow-example]

Keep one open ticket per alert. The workflow searches for the tickets of the alert and creates one only when none of them is open.

```yaml
name: Keep one open EasyVista ticket per alert
enabled: true
settings:
  concurrency:
    key: "easyvista-{{ inputs.alert_id }}"
    strategy: queue
triggers:
  - type: manual
    inputs:
      properties:
        alert_id:
          type: string
          pattern: '^[\w-]+$'
        title:
          type: string
        catalog_guid:
          type: string
      required:
        - alert_id
        - title
        - catalog_guid
steps:
  - name: find_tickets
    type: easyvista_service_manager.searchTickets
    connector-id: <connector-id>
    with:
      search: 'external_reference:"{{ inputs.alert_id }}"'
      fields: rfc_number,end_date_ut,external_reference
      sort: submit_date_ut desc
      maxRows: 100

  - name: keep_open_tickets
    type: data.set
    with:
      open_tickets: >-
        ${{ steps.find_tickets.output.records
        | where: "EXTERNAL_REFERENCE", inputs.alert_id
        | where_exp: "ticket", "ticket.END_DATE_UT == blank"
        | map: "RFC_NUMBER" }}

  - name: has_no_open_ticket
    type: if
    condition: ${{ variables.open_tickets.size == 0 }}
    steps:
      - name: create_ticket
        type: easyvista_service_manager.createTicket
        connector-id: <connector-id>
        with:
          catalogGuid: "{{ inputs.catalog_guid }}"
          title: "{{ inputs.title }}"
          description: "Created for Elastic alert {{ inputs.alert_id }}"
          externalReference: "{{ inputs.alert_id }}"

      - name: log_new_ticket
        type: console
        with:
          message: "Ticket created: {{ steps.create_ticket.output.ticketNumber }}"
    else:
      - name: log_open_ticket
        type: console
        with:
          message: 'Ticket already open: {{ variables.open_tickets | join: ", " }}'
```

For `catalog_guid`, use the `CATALOG_GUID` of an entry that `listCatalogEntries` returns. If the entry has no GUID, replace `catalogGuid` with `catalogCode` in the `create_ticket` step, and enter the `CODE` instead.

While a ticket for the alert is open, another run with the same `alert_id` shows its number in `log_open_ticket` and changes nothing in EasyVista. When all the tickets of the alert are closed, the next run creates a new one. The workflow ignores a ticket whose `EXTERNAL_REFERENCE` isn't exactly the `alert_id`. If the search fails, it stops before it creates anything. The search reads the 100 newest tickets of the alert. An open ticket is one of them as long as only this workflow creates tickets with this external reference, because it creates a ticket only after the others are closed. If people or other tools also create tickets with this reference, the search can miss an older open ticket when the alert has more than 100 tickets.

The pattern of `alert_id` accepts only letters, digits, underscores, and hyphens, because an empty value or a double quote would change the search. With the `concurrency` setting, a second run for the same alert waits until the first one ends. Without it, both runs can search before either of them creates its ticket.
