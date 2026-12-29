---
navigation_title: "ESET PROTECT"
type: reference
description: "Use the ESET PROTECT connector to find devices, read incidents and their indicators, isolate or scan devices, and block file hashes in ESET PROTECT."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# ESET PROTECT connector [eset-protect-action-type]

The ESET PROTECT connector finds the devices that ESET PROTECT manages, and reads incidents with their files, processes, and hashes. It also isolates or scans devices, follows these tasks, and blocks or unblocks a file by its hash. It uses ESET Connect, the public API of ESET PROTECT.

You can use this connector in **Agent Builder** and **Workflows**. Some actions aren't exposed to agents. You can use them in workflows or run them with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

To bring ESET PROTECT detections, device tasks, and events into {{es}}, use the [ESET PROTECT integration](https://www.elastic.co/docs/reference/integrations/eset_protect).

::::{warning}
This connector can cut devices off from the network and stop programs from running on a whole group of devices. Before you isolate a device, refer to [Isolation](#eset-protect-isolation). Before you block a hash, refer to [Blocked hashes](#eset-protect-hash-actions).
::::

## Prerequisites [eset-protect-prerequisites]

Before you create an ESET PROTECT connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
- You need the cloud version of ESET PROTECT. The connector can't reach an ESET PROTECT On-Prem server.
- To read incidents, you need an ESET PROTECT offer with endpoint or extended detection and response (EDR or XDR).

## Create connectors in {{kib}} [define-eset-protect-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [eset-protect-required-permissions]

The connector signs in with an API user. The permission sets of this user in ESET PROTECT decide what the connector can do:

| ESET PROTECT permission | Actions |
| --- | --- |
| **Groups & Computers**: Read | `searchDevices`, `getDevice`, `listDeviceGroups`, and the connector test |
| **Client Tasks**: Read | `listTaskRuns` |
| **Client Tasks**: Write, and **Groups & Computers**: Use on the devices | `isolateDevices`, `endDeviceIsolation`, `scanDevices` |
| **Incident Management**: Read | `listIncidents`, `getIncident`, `listIncidentIndicators` |

ESET doesn't document which permission `blockHash`, `listBlockedHashes`, and `unblockHash` need. If they fail with the status 403, ask ESET support. ESET Inspect has a **Block Modules** permission for the same purpose.

Use a dedicated user that can only do what your actions need. For the meaning of each permission, refer to the [list of permissions](https://help.eset.com/protect_cloud/en-US/admin_ar_permissions_list.html) in the ESET documentation.

### Get API credentials [eset-protect-api-credentials]

Only the Superuser of your ESET PROTECT Hub account can create an API user, and the Superuser can't be one. If you don't manage the account, ask the Superuser to create the user, set its access and permissions, and turn on **Integrations**. You can then accept the invitation and sign in with this user.

1. In ESET PROTECT Hub, go to **Users** and add a user for the connector.
2. Set the access of the user to ESET PROTECT. For custom permissions, assign permission sets to the user in ESET PROTECT, with the [required permissions](#eset-protect-required-permissions).
3. Under **Permissions**, turn on **Integrations**.
4. Select **Next**, and then **Create**.
5. Accept the invitation that the user receives by email, and set a password.
6. Sign in to ESET PROTECT Hub with this user at least once.

If you still have an ESET Business Account or ESET MSP Administrator 2 account, you can create the user there, under **User management**. For all the details, refer to [Create the API user account](https://help.eset.com/eset_connect/en-US/create_api_user_account.html) in the ESET documentation.

After you create the user, ESET sets up a service in the background. Until it's ready, the actions can return no data.

### Connector configuration [eset-protect-connector-configuration]

ESET PROTECT connectors have the following configuration properties:

Region
:   The region of your ESET PROTECT server. The address of the ESET PROTECT Web Console shows it. The default is `eu`.

Token URL
:   The address where the connector signs in, for the same region. The connector accepts only the addresses in the following table. When the token URL and the region don't match, every action fails before it calls the ESET API.

Username
:   The email address of the API user.

Password
:   The password of the API user.

| Region | Location | Token URL |
| --- | --- | --- |
| `eu` | Europe | `https://eu.business-account.iam.eset.systems/oauth/token` |
| `de` | Germany | `https://de.business-account.iam.eset.systems/oauth/token` |
| `us` | United States | `https://us.business-account.iam.eset.systems/oauth/token` |
| `jpn` | Japan | `https://jpn.business-account.iam.eset.systems/oauth/token` |
| `ca` | Canada | `https://ca.business-account.iam.eset.systems/oauth/token` |

### Connector networking configuration [eset-protect-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add these hosts to it. For another region, replace `eu`:

- `eu.business-account.iam.eset.systems`
- `eu.device-management.eset.systems`
- `eu.automation.eset.systems`
- `eu.application-control.eset.systems`
- `eu.incident-management.eset.systems`

### Test connectors [eset-protect-connector-test]

You can test a connector when you create or edit it in {{kib}}. The test reads one device to check the region, the API user, and the permission to read devices. It doesn't check the permissions to isolate or scan devices, to block hashes, or to read incidents.

If the test fails before it reads the device, look at the message:

- `OAuth password token request failed`: ESET refused the API user. Check the username, the password, and the region. Also check that the user accepted the invitation, signed in to ESET PROTECT Hub once, and doesn't need a second factor to sign in, because the connector can't give one.
- `OAuth token endpoint returned a non-JSON response body`: ESET might need more time to respond. Run the test again.

## Connector actions [eset-protect-connector-actions]

Each action sends one request to ESET. Unless its description says otherwise, an action returns the ESET response unchanged. The following rules apply to all actions:

- The inputs whose name ends with `Uuid` or `Uuids` take UUIDs, not names.
- When a number, a `true` or `false` value, or a list comes from another workflow step, write it with `${{ }}`. With `{{ }}`, it becomes text, and the action fails.
- When a `${{ }}` expression finds nothing, the input is left out, and a search runs without that filter. An optional list input of the workflow is different: when nobody fills it, {{kib}} passes an empty list, and the action refuses it.
- For a text input, use `{{ }}`. When the expression finds nothing, the text is empty, and the action refuses it. Only `description` can be empty.
- For `responseId`, always use `{{ }}`. With `${{ }}`, an expression that finds nothing leaves `responseId` out, and the action sends a new request.
- Dates are in ISO 8601 format with a time zone, for example `2026-01-31T09:00:00Z`.

Every action also accepts `responseId`. Use it only to read a result that was pending. Refer to [Pending responses](#eset-protect-pending).

### Actions that agents can use [eset-protect-agent-actions]

Agents in Agent Builder can use every action that reads, and `scanDevices`, which starts work on a device. Agent Builder doesn't ask for a confirmation before an agent runs them.

To keep agents from using `scanDevices`, set **Actions** to **Custom** on the connector they use. By default, **Custom** selects only the read actions. The selection also applies to workflows and the Run a connector API. If your workflows need more actions, create a second connector for them and don't assign it to your agents. Refer to [Limit a connector's actions](docs-content://explore-analyze/ai-features/agent-builder/connectors.md#limit-a-connectors-actions).

The actions marked _(Not exposed to agents)_ isolate devices, end an isolation, or block or unblock a hash. Agents can't use them, but a {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector. A workflow can also run them, including a workflow that an agent starts.

A workflow published as an Agent Builder tool doesn't ask for confirmation by default. Before you give it to an agent, set its **Require user confirmation** option to **Always**. The option applies only in Agent Builder conversations. Clients of the Agent Builder MCP server can still run the workflow without confirmation.

### Devices [eset-protect-device-actions]

`searchDevices`
:   Search devices by name, host name, IP address, or status. Without a filter, it lists every device. Returns the results in `devices`, without the `deviceToken` that ESET sends for each device. Optional inputs:

    - `displayNames`: Names of devices, as ESET PROTECT shows them.
    - `systemHostnames`: Host names that the operating systems report.
    - `primaryLocalIpAddresses`: IPv4 or IPv6 addresses.
    - `functionalityStatus`: `DEVICE_FUNCTIONALITY_STATUS_OK`, `DEVICE_FUNCTIONALITY_STATUS_ATTENTION_RECOMMENDED`, or `DEVICE_FUNCTIONALITY_STATUS_ATTENTION_REQUIRED`.
    - `pageSize` and `pageToken`.

    `displayNames`, `systemHostnames`, and `primaryLocalIpAddresses` are lists of 1 to 50 values, up to 255 characters each. ESET compares whole values, without wildcards.

    When nothing matches, `devices` can be empty or missing.

`getDevice`
:   Get one device: its name, operating system, group, IP addresses, last synchronization (`lastSyncTime`), number of problems, security products from ESET or other vendors, and hardware. Returns `device`, without its `deviceToken`. Required input: `deviceUuid`, the `uuid` of the device in `searchDevices`. In the detections that the [ESET PROTECT integration](https://www.elastic.co/docs/reference/integrations/eset_protect) collects, it is `host.id`.

    The response doesn't say whether the device is isolated.

`listDeviceGroups`
:   List the device groups, with their `uuid`, their `displayName`, and the `parentGroupUuid` of the group above. Returns the results in `deviceGroups`. Optional inputs: `pageSize`, `pageToken`.

### Tasks [eset-protect-task-actions]

`isolateDevices`, `endDeviceIsolation`, and `scanDevices` create a task in ESET PROTECT and return it in `task`. They fail if the response holds no `task.uuid`. Keep it to follow the task with `listTaskRuns`: a task that exists isn't a task that is done. These actions take the following inputs:

- `deviceUuids`: A list of 1 to 100 devices.
- `expireTime`: After this time, a device that hasn't received the task no longer runs it. Use a time in the future.
- `description`: A text of up to 1,000 characters, empty by default. ESET PROTECT adds a task template for each different text. Use the same text each time.

`isolateDevices` _(Not exposed to agents)_
:   Create a task that isolates devices from the network, until you run `endDeviceIsolation`. Required inputs: `deviceUuids`, `expireTime`. Optional input: `description`. Refer to [Isolation](#eset-protect-isolation).

`endDeviceIsolation` _(Not exposed to agents)_
:   Create a task that ends the isolation of devices. Required input: `deviceUuids`. Optional inputs: `expireTime`, `description`. Without `expireTime`, the task waits until the device connects to ESET PROTECT.

`scanDevices`
:   Create a task that scans the whole computer with the `InDepth` profile, the most complete one. Required input: `deviceUuids`. Optional inputs: `expireTime`, `description`.

    The scan takes a long time. It doesn't clean, delete, or quarantine infected files. To clean them, run a scan from the ESET PROTECT Web Console.

`listTaskRuns`
:   List the runs of one task, in `taskRuns`. Required input: `taskUuid`. Optional inputs: `deviceUuid`, `listOnlyLastRuns` (`true` to get only the latest run of each device), `pageSize`, `pageToken`. A device has several runs if the task ran again. The `status` of a run says what happened:

    - `TASK_RUN_STATUS_QUEUED`: The device hasn't started the task, for example because it's offline.
    - `TASK_RUN_STATUS_RUNNING`: The task is running.
    - `TASK_RUN_STATUS_FINISHED`: The task succeeded.
    - `TASK_RUN_STATUS_FAILED`: The task failed.
    - `TASK_RUN_STATUS_SUPPRESSED`: A policy of ESET stopped the task before it ran.

    An empty or missing list doesn't mean that the task is done.

    For a scan, `result` gives the number of files that were scanned, infected, and cleaned.

### Blocked hashes [eset-protect-hash-actions]

ESET warns that blocking a Windows system file, such as `svchost.exe`, can crash the operating system. Check the file before you block its hash, and prefer one device to a group. The group **All** holds every device.

`blockHash` _(Not exposed to agents)_
:   Block an executable file by its hash on one device or one group. The action only blocks the file: it doesn't delete it. Required inputs: `hash`, a SHA-1 or SHA-256 hash, and exactly one of `deviceUuid` or `deviceGroupUuid`, the `uuid` of a group in `listDeviceGroups`. Returns the blocked file in `executable`, with its `blockingScopes`. Keep `executable.uuid` to unblock the file.

    The action fails if the response doesn't hold `executable.uuid`.

    If the hash was already blocked, ESET returns the existing item. Check that `blockingScopes` holds the device or group you asked for.

`listBlockedHashes`
:   List the blocked files, in `executables`, with their `uuid`, `hash`, and `blockingScopes`. Optional inputs: `pageSize`, `pageToken`.

    To find a hash, read every page, because ESET has no filter on the hash. When nothing is blocked, `executables` can be empty or missing.

`unblockHash` _(Not exposed to agents)_
:   Unblock a file, so that it can run again. Required input: `executableUuid`, the `executable.uuid` that `blockHash` returned, or a `uuid` in `listBlockedHashes`.

    This action takes no device or group. Expect the file to run again on every device and group in its `blockingScopes`, even if you blocked it on only one of them. Read the `blockingScopes` in `listBlockedHashes` first.

    ESET returns an empty object, which doesn't prove the result. To check it, read every page of `listBlockedHashes` and look for the hash.

### Incidents [eset-protect-incident-actions]

`listIncidents`
:   List incidents, in `incidents`. Optional inputs:

    - `filter`: An expression of up to 100 characters.
    - `orderBy`: Fields to sort by, separated by commas, up to 100 characters. Add `desc` for a descending order, for example `create_time desc`.
    - `pageSize` and `pageToken`.

    Examples of `filter`:

    - `incident.create_time >= timestamp("2024-10-01T12:41:39+00:00")`
    - `incident.status == INCIDENT_STATUS_OPEN`
    - `displayName.contains("abc")`

    For `status` and `severity`, use only `==` or `in`. The statuses are `INCIDENT_STATUS_OPEN`, `INCIDENT_STATUS_IN_PROGRESS`, `INCIDENT_STATUS_WAITING_FOR_INPUT`, and `INCIDENT_STATUS_CLOSED`. The severities are `INCIDENT_SEVERITY_LEVEL_LOW`, `INCIDENT_SEVERITY_LEVEL_MEDIUM`, and `INCIDENT_SEVERITY_LEVEL_HIGH`. For the other fields and operators, refer to [List incidents](https://help.eset.com/eset_connect/en-US/incident_management_v3_incidents_get.html) in the ESET documentation.

    Some examples there, such as a range between two dates, are longer than 100 characters, and the action refuses them. Filter on one date instead, and sort the results with `orderBy`.

    The list can leave out the affected devices and the indicators of an incident. To find the devices, read `affectedAssets` with `getIncident`.

    When nothing matches, `incidents` can be empty or missing.

`getIncident`
:   Get one incident, in `incident`, with its `status`, its `severity`, and its `affectedAssets`. Each asset holds only a `deviceUuid` or an `identityUuid`. To read the name of the device, use `getDevice`. Required input: `incidentUuid`, the `uuid` of the incident in `listIncidents`.

`listIncidentIndicators`
:   List the files, processes, and hashes of one incident, in `indicators`, with the field names of the Elastic Common Schema (ECS). Required input: `incidentUuid`. Optional inputs: `pageSize`, `pageToken`.

    The hash for `blockHash` is in `file.hash` or, for a process, in `process.hash`, as `sha1` or `sha256`. It can be missing. Take the device from `affectedAssets` in the result of `getIncident`.

    URLs and command lines can contain passwords, because the action returns them as ESET recorded them.

### Paging and limits [eset-protect-paging]

`searchDevices`, `listDeviceGroups`, `listTaskRuns`, `listBlockedHashes`, `listIncidents`, and `listIncidentIndicators` return one page per call, with 20 items by default. To change the size of the page, set `pageSize`, from 1 to 1,000. When there is another page, the response has a `nextPageToken` that isn't empty. To read the next page, run the action again with the same filters and with `nextPageToken` as `pageToken`.

If a response is too large for {{kib}}, use a lower `pageSize`.

ESET accepts 10 requests per second. Above the limit, it responds with the status 429, and the action fails. The connector doesn't retry. In a workflow, add `on-failure` with a `retry` to the steps that read, as in the [workflow example](#eset-protect-workflow-example). Don't add it to the steps that change something, because each new request can create another task.

### Isolation [eset-protect-isolation]

An isolated device keeps only the connections that ESET needs, such as those of the ESET Management Agent, and those needed to get an IP address and to sign in to a domain. Everything else is cut off, except the connections that an ESET policy excludes from the isolation. ESET advises using isolation only in an emergency. It works on:

- Windows, with the endpoint and server security products of ESET.
- macOS, with ESET Endpoint Security for macOS version 8 or later.
- Linux, with ESET Endpoint Antivirus for Linux or ESET Server Security for Linux version 12 or later.

Before you isolate a device, check its name, its operating system, and its `lastSyncTime` with `getDevice`.

`isolateDevices` creates a task, and the device isolates itself when it receives this task. An offline device isn't isolated until it connects again. `expireTime` limits this wait. A device that hasn't received the task by then isn't isolated. Enter a time close to now, for example in a few hours. Otherwise, a device that comes back later can be cut off long after the incident is closed.

`expireTime` doesn't end an isolation. A device that is isolated stays isolated until you run `endDeviceIsolation`.

To confirm an isolation, run `listTaskRuns` with `task.uuid` until the `status` of each device is `TASK_RUN_STATUS_FINISHED`. Keep `task.uuid`, because no action reads the isolation state of a device.

To end the isolation, run `endDeviceIsolation`, and follow its task in the same way. If you set `expireTime`, a device that comes back later stays isolated.

### Pending responses [eset-protect-pending]

When ESET needs more than 30 seconds, an action doesn't return a result but this response:

```json
{ "pending": true, "responseId": "11111111-2222-3333-4444-555555555555" }
```

ESET keeps working on the request. To read its result, run the same action again with the same inputs and with this `responseId`. The response is the result, or a pending response again.

- Do it within 10 minutes. After that, or once you have read the result, ESET responds with the status 404.
- If the result isn't ready after 120 seconds, ESET responds with the status 504 and asks you to repeat the request. After an action that changes something, first look for the task or the blocked file in ESET PROTECT, because the change might have been made.
- For `isolateDevices`, `endDeviceIsolation`, and `scanDevices`, keep the same `expireTime` and always send `responseId`. Without `responseId`, ESET can create a second task.

## Workflow example [eset-protect-workflow-example]

This workflow isolates a device, reads the result after two minutes, and blocks the hash of a file on this device. It works out `expireTime` once, four hours from now, so that both requests send the same value when the first one is pending.

```yaml
name: Isolate a device and block a file with ESET PROTECT
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        deviceUuid:
          type: string
        hash:
          type: string
      required:
        - deviceUuid
        - hash
steps:
  - name: set_expire_time
    type: data.set
    with:
      expireTime: "{{ now | date: '%s' | plus: 14400 | date_to_xmlschema }}"

  - name: isolate
    type: eset_protect.isolateDevices
    connector-id: <connector-id>
    with:
      deviceUuids:
        - "{{ inputs.deviceUuid }}"
      expireTime: "{{ variables.expireTime }}"

  - name: is_pending
    type: if
    condition: "${{ steps.isolate.output.pending == true }}"
    steps:
      - name: wait_for_eset
        type: wait
        with:
          duration: 1m

      - name: read_isolation
        type: eset_protect.isolateDevices
        connector-id: <connector-id>
        with:
          deviceUuids:
            - "{{ inputs.deviceUuid }}"
          expireTime: "{{ variables.expireTime }}"
          responseId: "{{ steps.isolate.output.responseId }}"

  - name: wait_for_device
    type: wait
    with:
      duration: 2m

  - name: read_runs
    type: eset_protect.listTaskRuns
    connector-id: <connector-id>
    with:
      taskUuid: "{{ steps.read_isolation.output.task.uuid | default: steps.isolate.output.task.uuid }}"
      deviceUuid: "{{ inputs.deviceUuid }}"
      listOnlyLastRuns: true
    on-failure:
      retry:
        max-attempts: 5
        delay: 1m
        condition: 'error.message : (*status code 429* or *status code 504*)'

  - name: block
    type: eset_protect.blockHash
    connector-id: <connector-id>
    with:
      hash: "{{ inputs.hash }}"
      deviceUuid: "{{ inputs.deviceUuid }}"

  - name: log_result
    type: console
    with:
      message: >-
        Isolation: {{ steps.read_runs.output.taskRuns[0].status | default: 'unknown' }},
        task {{ steps.read_isolation.output.task.uuid | default: steps.isolate.output.task.uuid }}.
        Blocked file: {{ steps.block.output.executable.uuid | default: 'pending' }},
        blocked on {{ steps.block.output.executable.blockingScopes | json | default: 'pending' }}.
```

`log_result` shows the result:

- If the isolation is `TASK_RUN_STATUS_FINISHED`, the device is isolated.
- If it's `TASK_RUN_STATUS_QUEUED` or `TASK_RUN_STATUS_RUNNING`, run `listTaskRuns` again later with the UUID of the task. Don't run the whole workflow again, because it would create another task.
- If it's `unknown`, ESET gave no run for the device yet, or the response was pending.
- If the blocked file is `pending`, ESET hadn't responded yet. Run `blockHash` again with the same inputs to get the blocked file.
- Check that the device is in the list after `blocked on`. If the hash was already blocked somewhere else, ESET might return only the earlier scopes.

If the isolation is still pending after one minute, `read_runs` fails because it has no task UUID. Look for the task in ESET PROTECT before you run the workflow again.

The workflow checks `hash` only at the `block` step, after the isolation. If `hash` isn't a SHA-1 or SHA-256 hash, the device is isolated, and then the workflow fails.
