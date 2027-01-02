---
navigation_title: "WithSecure Elements"
type: reference
description: "Use the WithSecure Elements connector to investigate incidents and devices, isolate or scan devices, end processes, and update incidents in WithSecure Elements."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# WithSecure Elements connector [withsecure-elements-action-type]

The WithSecure Elements connector reads the incidents of WithSecure Elements, their detections, and the devices they touch. It also isolates or scans a device, ends processes, and comments on, updates, or closes an incident. WithSecure also calls an incident a Broad Context Detection.

You can use this connector in **Agent Builder** and **Workflows**. Some actions aren't exposed to agents. You can use them in workflows or run them with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

To bring WithSecure Elements incidents and security events into {{es}}, use the [WithSecure Elements integration](https://www.elastic.co/docs/reference/integrations/withsecure_elements).

::::{warning}
This connector can cut computers off from the network. Before you isolate a computer, refer to [Isolation](#withsecure-elements-isolation).
::::

## Prerequisites [withsecure-elements-prerequisites]

Before you create a WithSecure Elements connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
- To use `terminateProcess`, you need WithSecure Elements Endpoint Detection and Response (EDR), with **Advanced response** turned on in the profile of the device. In WithSecure Elements, go to **Profiles**, open the profile, and select **General settings**. Under **Integrations**, turn on **Advanced response**, and then select **Save and Publish**.
- To isolate Windows computers, their group policies must allow WithSecure to control Windows Firewall.

## Create connectors in {{kib}} [define-withsecure-elements-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [withsecure-elements-required-permissions]

The connector signs in with an Elements API client. The access rights of the API client decide what the connector can do:

| Access rights of the API client | Scope to enter in the connector | Actions |
| --- | --- | --- |
| Read-only | `connect.api.read` | Every action whose name starts with `list`, and the connector test |
| Read and write | `connect.api.read connect.api.write` | Every action |

WithSecure has no finer permission. An API client that can write can change everything that the Elements API gives access to, including what this connector has no action for, such as deleting devices. If you only need to read, create a read-only API client.

To create an API client in WithSecure, you need the **IAM Administrator** role.

### Get API credentials [withsecure-elements-api-credentials]

If you don't manage WithSecure Elements, ask your WithSecure administrator to do these steps and give you the client ID and the secret.

1. In Elements Security Center, under **Management**, select **Organization Settings**, and then select the **API Clients** tab.
2. In the scope selector, select the organization that the API client is for.
3. Select **Add new** and enter a description. For an API client that can only read, select **Read-only**. For one that can also change WithSecure, clear it. WithSecure doesn't let you change an API client later.
4. Select **Add**.
5. Copy the client ID and the secret. WithSecure shows the secret only once.
6. Select **I have copied and stored the secret**, and then **Done**.

### Connector configuration [withsecure-elements-connector-configuration]

WithSecure Elements connectors have the following configuration properties:

Client ID
:   The client ID of the Elements API client.

Client secret
:   The secret of the Elements API client.

Scope
:   What the connector asks for when it signs in: `connect.api.read connect.api.write`, separated by a space. For a read-only API client, enter only `connect.api.read`. The actions that change WithSecure then fail.

### Connector networking configuration [withsecure-elements-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add `api.connect.withsecure.com` to it.

### Test connectors [withsecure-elements-connector-test]

You can test a connector when you create or edit it in {{kib}}. The test reads the identity of the API client to check the client ID, the client secret, and the scope. It doesn't check that the API client can change WithSecure.

If the test fails with `invalid_scope`, the API client is probably read-only. Enter only `connect.api.read` in **Scope**. To use the actions that change WithSecure, create another API client with **Read-only** cleared.

## Connector actions [withsecure-elements-connector-actions]

Each action sends one request to WithSecure. The following rules apply to all actions:

- `incidentId`, `organizationId`, `deviceId`, and `actionId` are UUIDs. The short incident ID that Elements Security Center shows, such as `3599-4F9929A4`, isn't accepted.
- When a number, a `true` or `false` value, or a list comes from another workflow step, write it with `${{ }}`. With `{{ }}`, it becomes text, and the action fails.
- When a `${{ }}` expression finds nothing, the input is left out, and a search runs without that filter. An optional list input of the workflow is different: when nobody fills it, {{kib}} passes an empty list, and the action refuses it.
- For a text input, use `{{ }}`. When the expression finds nothing, the text is empty, and the action refuses it. The spaces and line breaks around a text are removed.
- Dates are in ISO 8601 format with a time zone, for example `2026-01-31T09:00:00Z`.

An API client that belongs to a partner can see several organizations. Give `organizationId` in every search: without it, WithSecure uses the organization of the API client. An incident gives its organization in `organizationId`, and a device in `company.id`.

### Actions that agents can use [withsecure-elements-agent-actions]

Agents in Agent Builder can use every action that reads. They can also use these actions, which change something in WithSecure or start work on a device: `updateIncidentStatus`, `addIncidentComment`, and `scanDevice`. Agent Builder doesn't ask for a confirmation before an agent runs them.

To keep agents from using these actions, set **Actions** to **Custom** on the connector they use. By default, **Custom** selects only the read actions. The selection also applies to workflows and the Run a connector API. If your workflows need more actions, create a second connector for them and don't assign it to your agents. Refer to [Limit a connector's actions](docs-content://explore-analyze/ai-features/agent-builder/connectors.md#limit-a-connectors-actions).

The actions marked _(Not exposed to agents)_ isolate a device, lift an isolation, or end processes. Agents can't use them, but a {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector. A workflow can also run them, including a workflow that an agent starts.

A workflow published as an Agent Builder tool doesn't ask for confirmation by default. Before you give it to an agent, set its **Require user confirmation** option to **Always**. The option applies only in Agent Builder conversations. Clients of the Agent Builder MCP server can still run the workflow without confirmation.

### Incidents [withsecure-elements-incident-actions]

`listIncidents`
:   List incidents, or read one with `incidentId`. Without `incidentId`, archived incidents are left out. Optional inputs:

    - `incidentId`: The ID of one incident.
    - `organizationId`: The organization of the incidents.
    - `status`: A list of `new`, `acknowledged`, `inProgress`, `monitoring`, `closed`, or `waitingForCustomer`.
    - `riskLevel`: A list of `info`, `low`, `medium`, `high`, or `severe`.
    - `resolution`: A list of `unconfirmed`, `incident`, `falsePositive`, `securityTest`, `acceptedRisk`, `acceptedBehavior`, `inconclusive`, `merged`, `autoUnconfirmed`, `autoFalsePositive`, or `confirmed`. An incident closed by a suppression rule can also have `autoAcceptedBehavior`, which the filter doesn't accept.
    - `createdAfter` and `createdBefore`, or `updatedAfter` and `updatedBefore`: The time the incident was created or updated. The action refuses a search that uses both pairs.
    - `archived`: Set it to `true` to include archived incidents.
    - `order`: `asc` or `desc`. WithSecure uses `desc` by default.
    - `limit` (1 to 50, `20` by default) and `anchor`.

`listDetections`
:   List the detections of one incident. Each one can have the `deviceId`, the process (`exeName`, `exePath`, `exeHash`, `pid`, and the start of its command line in `cmdl`), the user name, and the MITRE ATT&CK techniques. An incident can touch several devices, and a detection can name none. Required input: `incidentId`. Optional inputs: `organizationId`, `limit` (1 to 100, `20` by default), `anchor`.

`listIncidentUpdates`
:   List the history of one incident, such as its comments, its changes of status, and its response actions. Required input: `incidentId`. Optional inputs:

    - `organizationId`: The organization of the incident.
    - `type`: `capabilityNeeds`, `categories`, `closeElevationMessage`, `comment`, `detection`, `elevateIncidentMessage`, `elevationMessage`, `merge`, `patch`, `responseAction`, `risk`, `threatInvestigationResult`, or `threatValidationResult`.
    - `limit` (1 to 100, `50` by default) and `anchor`.

`updateIncidentStatus`
:   Change the status of one incident. Required inputs: `incidentId` and `status`, one of the values of `listIncidents`. To close an incident, also give a `resolution`: `unconfirmed`, `incident`, `falsePositive`, `securityTest`, `acceptedRisk`, `acceptedBehavior`, or `inconclusive`. With any other status, leave `resolution` out.

    The action fails if WithSecure refuses the change.

`addIncidentComment`
:   Add a comment to one incident, and return it. Required inputs: `incidentId` and `comment` (up to 10,000 characters).

    In a workflow, don't add a retry to the step that runs `addIncidentComment`. After a timeout or an error, read `listIncidentUpdates` before you send the comment again, because it might already be there.

### Devices [withsecure-elements-device-actions]

`listDevices`
:   List devices, or read one with `deviceId`. The connector leaves out the license key of each device (`subscription.key`). Optional inputs:

    - `deviceId`: The ID of one device. WithSecure then ignores every other filter, `organizationId` and `state` included.
    - `organizationId`: The organization of the devices.
    - `name`: The exact name of the device, up to 255 characters.
    - `type`: `computer`, `connector`, or `mobile`.
    - `state`: `active`, `blocked`, or `inactive`. Without it, WithSecure returns active devices only.
    - `online`: `true` for the devices that contacted WithSecure in the last 12 hours, `false` for the others.
    - `protectionStatusOverview`: `isolated`, `inactive`, `critical`, `warning`, or `allOk`.
    - `publicIpAddress`: The public IP address of the device.
    - `serialNumber`: The exact serial number, up to 128 characters.
    - `label`: One label of the device, up to 255 characters.
    - `limit` (1 to 200, `20` by default) and `anchor`.

`listDeviceOperations`
:   List the operations requested on one device, such as an isolation or a scan. The `id` of each one is the `operationId` that the request returned. The `status` is `pending`, `ongoing`, `finished`, `failed`, `internalError`, or `unknownError`. Required input: `deviceId`.

    An empty list doesn't mean that an operation is finished. Refer to [Isolation](#withsecure-elements-isolation).

`isolateDevice` _(Not exposed to agents)_
:   Ask WithSecure to isolate one computer from the network. Required input: `deviceId`. Optional input: `message`, a text to show to the user of the computer, up to 512 characters. Returns the `operationId` of the request.

    The action fails if WithSecure refuses the request, for example because the computer isn't active.

    To confirm the isolation, refer to [Isolation](#withsecure-elements-isolation).

`releaseDevice` _(Not exposed to agents)_
:   Ask WithSecure to lift the isolation of one computer. Required input: `deviceId`. Returns the same result as `isolateDevice`.

`scanDevice`
:   Ask WithSecure to scan one computer or mobile device for malware. Required input: `deviceId`. Returns the same result as `isolateDevice`. To follow the scan, use `listDeviceOperations`.

### Processes [withsecure-elements-process-actions]

`terminateProcess` _(Not exposed to agents)_
:   End processes on one device, which must be online. Returns the `id` of the response action, which doesn't prove that a process ended. To check the result, read `state` and `result` with `listResponseActions`. Required inputs:

    - `organizationId`: The company of the device, `company.id` in `listDevices`.
    - `deviceId`: The ID of the device.
    - `os`: `windows`, `mac`, `linux`, or `mac_or_linux`.

    Also give exactly one of these lists, with one to six values:

    - `processPaths`: Full paths of executables, up to 4,096 characters each. Prefer this list, with the path that `listDetections` gives in `exePath`. On macOS and Linux, paths are case-sensitive.
    - `processNames`: Names of processes, up to 255 characters each. On Windows, leave out `.exe`, for example `notepad`, or the action refuses the name. On macOS and Linux, names are case-sensitive and include the extension.
    - `processIds`: Process IDs, as numbers. The device might have given the ID to another process since the detection.

    Optional input: `comment` (up to 1,000 characters).

`listResponseActions`
:   List the response actions of one organization, such as ending a process, newest first. Required input: `organizationId`, the ID of a company. Optional inputs:

    - `actionId`: The `id` that `terminateProcess` returned.
    - `deviceId`: The ID of the device.
    - `state`: `created`, `initializing`, `sending`, `running`, `canceling`, or `finished`.
    - `result`: `succeeded`, `failed`, `timeout`, or `cancelled`.
    - `limit` (1 to 100, `10` by default) and `anchor`.

    A `state` of `finished` doesn't mean that the response action succeeded. To find out, read `result`. When **Advanced response** is off in the profile of the device, the result can be `failed`.

### Paging and limits [withsecure-elements-paging]

`listIncidents`, `listDetections`, `listIncidentUpdates`, `listDevices`, and `listResponseActions` return one page per call, with the results in `items`. When there is another page, the response also has `nextAnchor`. To read the next page, run the action again with the same filters and with `nextAnchor` as `anchor`.

If a response is too large for {{kib}}, use a lower `limit`.

WithSecure limits the number of requests from one IP address over five minutes: 10,000 in general, and 300 for incidents and detections. Above the limit, WithSecure responds with the status 429, and the action fails. The connector doesn't retry. In a workflow, add `on-failure` with a `retry` to the steps that read, as in the [workflow example](#withsecure-elements-workflow-example).

### Isolation [withsecure-elements-isolation]

Before you isolate a computer:

- Check its `name`, its `lastUser`, and its `importance` with `listDevices`.
- Compare its `company.id` with the `organizationId` of the incident. This matters when the API client belongs to a partner, because a search by `deviceId` ignores `organizationId`.

`isolateDevice` and `releaseDevice` only send a request. A response without an error means that WithSecure created the request, not that the computer is isolated or released. To confirm the result:

1. Run `listDeviceOperations`, and find the operation whose `id` is the `operationId` that the action returned. Its `operationName` is `isolateFromNetwork` or `releaseFromNetworkIsolation`. Repeat this step while its `status` is `pending` or `ongoing`. A `status` of `failed`, `internalError`, or `unknownError` means that the operation ended with an error. The computer might not be isolated or released.
2. Run `listDevices` with the `deviceId`. `protectionStatus` is `isolated` when the computer is isolated. Another value doesn't prove on its own that the computer is released, because `protectionStatus` shows only the most severe issue of the device.

An empty list in `listDeviceOperations` doesn't prove anything. WithSecure returns it for every device that isn't active. It also removes a pending operation after its `expirationTimestamp`.

After a timeout, run `listDeviceOperations` before you send the request again, because WithSecure might have created it.

## Workflow example [withsecure-elements-workflow-example]

This workflow starts from an incident. It finds the device of the first detection, isolates it, reads the result after two minutes, and adds it as a comment to the incident.

```yaml
name: Isolate the device of a WithSecure incident
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        incidentId:
          type: string
        organizationId:
          type: string
      required:
        - incidentId
steps:
  - name: read_incident
    type: withsecure_elements.listIncidents
    connector-id: <connector-id>
    with:
      incidentId: "{{ inputs.incidentId }}"
      organizationId: "${{ inputs.organizationId }}"
    on-failure:
      retry:
        max-attempts: 5
        delay: 1m
        condition: 'error.message : *status code 429*'

  - name: read_detections
    type: withsecure_elements.listDetections
    connector-id: <connector-id>
    with:
      incidentId: "{{ inputs.incidentId }}"
      organizationId: "{{ steps.read_incident.output.items[0].organizationId }}"
    on-failure:
      retry:
        max-attempts: 5
        delay: 1m
        condition: 'error.message : *status code 429*'

  - name: read_device
    type: withsecure_elements.listDevices
    connector-id: <connector-id>
    with:
      deviceId: "{{ steps.read_detections.output.items[0].deviceId }}"
    on-failure:
      retry:
        max-attempts: 5
        delay: 1m
        condition: 'error.message : *status code 429*'

  - name: can_isolate
    type: if
    condition: >-
      ${{ steps.read_device.output.items[0].company.id == steps.read_incident.output.items[0].organizationId
      and steps.read_device.output.items[0].type == "computer"
      and steps.read_device.output.items[0].protectionStatus != "isolated" }}
    steps:
      - name: isolate
        type: withsecure_elements.isolateDevice
        connector-id: <connector-id>
        with:
          deviceId: "{{ steps.read_device.output.items[0].id }}"
          message: "Your computer is isolated from the network during an investigation."

      - name: wait_for_device
        type: wait
        with:
          duration: 2m

      - name: read_operations
        type: withsecure_elements.listDeviceOperations
        connector-id: <connector-id>
        with:
          deviceId: "{{ steps.read_device.output.items[0].id }}"
        on-failure:
          retry:
            max-attempts: 5
            delay: 1m

      - name: read_protection
        type: withsecure_elements.listDevices
        connector-id: <connector-id>
        with:
          deviceId: "{{ steps.read_device.output.items[0].id }}"
        on-failure:
          retry:
            max-attempts: 5
            delay: 1m

      - name: comment_incident
        type: withsecure_elements.addIncidentComment
        connector-id: <connector-id>
        with:
          incidentId: "{{ inputs.incidentId }}"
          comment: >-
            Isolation of {{ steps.read_device.output.items[0].name }} requested by an Elastic workflow.
            Isolation requests of the device:
            {{ steps.read_operations.output.items | where: "operationName", "isolateFromNetwork" | map: "status" | join: ", " }}.
            Protection status: {{ steps.read_protection.output.items[0].protectionStatus }}.
    else:
      - name: log_no_isolation
        type: console
        with:
          message: >-
            No isolation requested.
            Organization of the incident: {{ steps.read_incident.output.items[0].organizationId }}.
            Device: {{ steps.read_device.output.items[0].name }},
            company: {{ steps.read_device.output.items[0].company.id }},
            type: {{ steps.read_device.output.items[0].type }},
            protection status: {{ steps.read_device.output.items[0].protectionStatus }}
```

The workflow doesn't isolate the device when it belongs to another organization than the incident, when it isn't a computer, when it's already isolated, or when `listDevices` returns no device. `log_no_isolation` shows which case it is. Without a device, its values are empty in the message. The workflow stops with an error if WithSecure finds no incident, or if the first detection names no device.

`organizationId` is optional. Give it when the API client belongs to a partner. The `read_incident` step writes it with `${{ }}`, unlike the other text inputs, to leave the input out when you don't give it.

When a step that reads fails, `on-failure` runs it again, up to five times. The delay is set to one minute, but {{kib}} can start the next attempt sooner. Before the isolation, only the status 429 is retried. Any other error, such as a wrong client secret or incident ID, stops the workflow at once. After the isolation, other errors are retried too, so that the incident still gets its comment. The `isolate` and `comment_incident` steps have no retry, because WithSecure might have taken the first request.

If the comment says `pending` or `ongoing`, or if the protection status isn't `isolated`, read the device again later. An incident can touch several devices, and this workflow isolates only the first one.
