---
navigation_title: "HarfangLab EDR"
type: reference
description: "Use the HarfangLab EDR connector to find and isolate endpoints, triage alerts and threats, search telemetry, run jobs on endpoints, and create indicators in HarfangLab EDR."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# HarfangLab EDR connector [harfanglab-action-type]

The HarfangLab EDR connector finds and isolates endpoints, triages alerts and threats, and searches the telemetry of an endpoint. It also runs jobs on endpoints, such as listing the running processes, and creates indicators of compromise (IOCs). Each connector works with one HarfangLab manager.

You can use this connector in **Agent Builder** and **Workflows**. Some actions aren't exposed to agents. You can use them in workflows or run them with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

To bring HarfangLab alerts and telemetry into {{es}}, use the [HarfangLab EDR integration](https://www.elastic.co/docs/reference/integrations/harfanglab).

::::{warning}
This connector can cut endpoints off from the network. An isolated endpoint only talks to the HarfangLab manager. Before you isolate an endpoint or a group, refer to [Isolation](#harfanglab-isolation).
::::

## Prerequisites [harfanglab-prerequisites]

Before you create a HarfangLab EDR connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
- The HarfangLab manager must be served over `https`.
- {{kib}} must be able to reach the manager over the network.

## Create connectors in {{kib}} [define-harfanglab-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [harfanglab-required-permissions]

The token has the permissions of the HarfangLab user it belongs to. Use a dedicated user that can only do what your actions need:

| What the user must be able to do | Actions |
| --- | --- |
| Read endpoints | `searchEndpoints`, `getEndpoint`, and the connector test |
| Isolate endpoints and lift their isolation | `isolateEndpoint`, `deisolateEndpoint`, `isolateGroup`, `deisolateGroup` |
| Read alerts and threats | `listAlerts`, `listThreats` |
| Update alerts and threats | `updateThreatStatus`, `addThreatComment` |
| Read telemetry | `searchTelemetry` |
| Start jobs on endpoints and read their results | `listProcesses`, `searchForIndicator`, `downloadFile`, `getJob`, `getJobResults` |
| Read IOC sources and add indicators | `listIocSources`, `createIoc` |

To find out which HarfangLab permissions to select, ask your HarfangLab administrator.

### Get API credentials [harfanglab-api-credentials]

If you don't manage users in HarfangLab, ask your HarfangLab administrator to create the user and give you its API token.

1. In HarfangLab, create a user for the connector, with the [required permissions](#harfanglab-required-permissions).
2. Create an API token for this user in the manager.
3. Copy the token. When you create the connector in {{kib}}, paste it in **API token**.

### Connector configuration [harfanglab-connector-configuration]

HarfangLab EDR connectors have the following configuration properties:

Manager URL
:   The `https` address of the HarfangLab manager, for example `https://edr.example.com`. Add the port when it isn't 443, for example `https://edr.example.com:8443`. Leave out the path, because the connector adds it.

API token
:   The API token of the HarfangLab user. Paste the token only, without the `Token` prefix.

CA certificate (PEM)
:   Optional. The certificate authority (CA) that signed the manager certificate, as a `.pem` or `.crt` file. Leave the field empty if {{kib}} already trusts the authority.

Verification mode
:   Optional. How {{kib}} verifies the manager certificate. `full` verifies the certificate and the host name. `certificate` verifies the certificate but not the host name: use it when the manager URL doesn't match the name in the certificate. `none` turns off verification and isn't recommended. When you leave the field empty, the {{kib}} TLS settings apply, which verify the certificate and the host name by default.

### Connector networking configuration [harfanglab-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the manager host to it.

{applies_to}`serverless: preview` The manager must be reachable from the internet.

### Test connectors [harfanglab-connector-test]

You can test a connector when you create or edit it in {{kib}}. The test reads one endpoint to check the URL, the certificate, the API token, and the permission to read endpoints. It doesn't check the other permissions.

## Connector actions [harfanglab-connector-actions]

Unless its description says otherwise, an action returns the answer of HarfangLab unchanged. The following rules apply to all actions:

- In endpoint, group, job, and IOC source IDs, the connector accepts only letters, digits, hyphens, and underscores, up to 64 characters.
- A threat ID, in `threatId` or in the `threatIds` list, is a whole number: the `id` of a threat in `listThreats`.
- When a number, a `true` or `false` value, or a list comes from another workflow step, write it with `${{ }}`. With `{{ }}`, it becomes text, and the action fails.
- When a `${{ }}` expression finds nothing, the input is left out, and a search runs without that filter. Check first that the step found something, for example that its `count` is above `0`.
- When a `{{ }}` expression finds nothing, it puts empty text in its place. The connector refuses an input that is empty or blank, except the `description` of `createIoc`.
- Dates are in ISO 8601 format with a time zone, for example `2026-01-31T09:00:00Z`.
- When an input takes a list of statuses, severities, or alert types, a row matches if it has any one of them.

For the `limit` and `offset` inputs, refer to [Paging](#harfanglab-paging).

### Actions that agents can use [harfanglab-agent-actions]

Agents in Agent Builder can use every read action. They can also use these actions, which change something in HarfangLab or start work on an endpoint: `updateThreatStatus`, `addThreatComment`, `listProcesses`, and `searchForIndicator`. Agent Builder doesn't ask for a confirmation before an agent runs them.

To keep agents from using them, set **Actions** to **Custom** on the connector they use. **Custom** starts with only the read actions selected. The selection also applies to workflows. If your workflows need more actions, create a second connector for them.

The actions marked _(Not exposed to agents)_ isolate an endpoint or a whole group, lift an isolation, copy a file from an endpoint, or add an indicator. Agents can't use them, but a {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector. A workflow can also run them, including a workflow that an agent starts.

Before you give an agent a workflow published as an Agent Builder tool, set the tool's **Require user confirmation** option to **Always**, because these tools don't ask for confirmation by default. The option applies only in Agent Builder conversations: clients of the Agent Builder MCP server can still run the workflow without confirmation.

### Endpoints [harfanglab-endpoint-actions]

`searchEndpoints`
:   Search endpoints by host name, IP address, or threat. Without a filter, it lists every endpoint. Optional inputs: `hostname` (up to 255 characters), `ipAddress` (IPv4 or IPv6), `threatId`, `limit`, `offset`. Returns a page of endpoints, each with its `id`, `hostname`, `domainname`, IP addresses (`ipaddress`, `external_ipaddress`), operating system (`ostype`, `osproducttype`, `osversion`), agent version (`version`), `status`, `firstseen`, `lastseen`, and `isolation_state`.

`getEndpoint`
:   Get the full record of one endpoint, with its `isolation_state`, its `policy`, and its `groups`. Required input: `agentId`, the `id` of the endpoint in `searchEndpoints`.

`isolateEndpoint` _(Not exposed to agents)_
:   Ask HarfangLab to isolate one endpoint from the network. Required input: `agentId`. Returns the answer of HarfangLab and `nextStep`, a reminder of how to [confirm the isolation](#harfanglab-isolation).

`deisolateEndpoint` _(Not exposed to agents)_
:   Ask HarfangLab to lift the isolation of one endpoint. Required input: `agentId`. Returns the answer of HarfangLab and `nextStep`.

`isolateGroup` _(Not exposed to agents)_
:   Ask HarfangLab to isolate every endpoint of a group from the network. Required input: `groupId`, the `id` of one of the `groups` in the result of `getEndpoint`. Returns the answer of HarfangLab and `nextStep`.

`deisolateGroup` _(Not exposed to agents)_
:   Ask HarfangLab to lift the isolation of every endpoint of a group. Required input: `groupId`. Returns the answer of HarfangLab and `nextStep`.

### Alerts and threats [harfanglab-detection-actions]

To find the endpoints of a threat, use `searchEndpoints` with its `threatId`. To find the alerts of an endpoint, set `from` and `to`, read every page of `listAlerts`, and keep the alerts whose `agent.agentid` is the ID of the endpoint. `listAlerts` and `listThreats` have no filter by endpoint.

`listAlerts`
:   List alerts, newest first. Without a filter, it lists every alert. Returns a page of alerts. In each alert, `agent.agentid` is the ID of the endpoint. Optional inputs:

    - `statuses`: `new`, `probable_false_positive`, `false_positive`, `investigating`, or `closed`.
    - `severities`: `low`, `medium`, `high`, or `critical`.
    - `types`: up to 20 alert types, for example `sigma`, `yara`, `ransom`, or `ioc`.
    - `from` and `to`: the earliest and latest time of the alert.
    - `threatId`: the threat that the alerts belong to.
    - `limit` and `offset`.

`listThreats`
:   List threats, most recently created first. Without a filter, it lists every threat. Returns a page of threats. Optional inputs:

    - `statuses`: `new`, `investigating`, `false_positive`, or `closed`.
    - `severities`: the same values as in `listAlerts`.
    - `createdAfter` and `updatedAfter`: the earliest time the threat was created or updated.
    - `limit` and `offset`.

`updateThreatStatus`
:   Set the status of one or more threats. The new status replaces the previous one of each threat. Required inputs: `threatIds` (1 to 1,000) and `status`, one of the `statuses` of `listThreats`. Optional input: `updateAlerts` (default `false`). With `updateAlerts` set to `true`, the new status also overwrites the status of every alert of these threats. The connector can't restore the previous alert statuses, because no action sets the status of a single alert.

`addThreatComment`
:   Add a comment to one threat. Required inputs: `threatId` and `comment` (up to 5,000 characters). In a workflow, don't add a retry to the step that runs this action. After a timeout or an error, look at the threat in HarfangLab before you send the comment again, because it might already be there.

### Telemetry and jobs [harfanglab-investigation-actions]

`searchTelemetry` reads activity that HarfangLab already recorded. `listProcesses`, `searchForIndicator`, and `downloadFile` start a job on the endpoint itself, which must run Windows or Linux. They return only the `jobId` and the `kind` of the job. To follow the job and get its results, refer to [Jobs](#harfanglab-jobs).

`searchTelemetry`
:   Search the recorded activity of one endpoint, newest first. Returns a page of events. An empty result doesn't prove that nothing happened, because the policy of the endpoint can turn telemetry off. If a row names another endpoint in `agent.agentid` or `agent.hostname`, HarfangLab didn't apply the filter: don't use the result. Required inputs:

    - `agentId`: the ID of the endpoint.
    - `kind`: `processes`, `network`, `dns`, `event_logs`, `windows_authentications`, `linux_authentications`, or `macos_authentications`.

    Optional inputs: `from` and `to` (the earliest and latest time of the event), `limit`, `offset`.

`listProcesses`
:   Start a job that lists the running processes. Required input: `agentId`. Optional inputs, both `false` by default: `includeConnections` also collects the network connections, and `includeSignatures` also checks the signatures of the executables.

`searchForIndicator`
:   Start a job that scans the endpoint for indicators. Required inputs: `agentId` and `indicators`, a list of indicators. Send at most one indicator of each type per call, and run the action again for the others. Each indicator has a `value` (up to 2,048 characters) and a `type`:

    - `filename`: the exact name of a file.
    - `filepath`: the exact path of a file.
    - `regex`: a regular expression on the file path. Use it to find part of a path.
    - `hash`: the whole MD5, SHA-1, or SHA-256 hash of a file.
    - `registry`: a regular expression on a registry key or value.

`downloadFile` _(Not exposed to agents)_
:   Start a job that copies one file from the endpoint to the HarfangLab manager. The connector doesn't return the content of the file. Required inputs: `agentId` and `path`, the full path of the file on the endpoint (up to 4,096 characters).

`getJob`
:   Get the state of a job. Required inputs: `jobId` and `kind`, as returned by the action that started the job.

`getJobResults`
:   Get the results of a job. Returns a page of results. Required inputs: `jobId` and `kind`, as in `getJob`. Optional inputs: `limit`, `offset`.

### Indicators [harfanglab-indicator-actions]

`listIocSources`
:   List the sources that hold IOCs, with the `id` of each. Returns a page of sources. Optional inputs: `search` (text to look for, up to 255 characters), `limit`, `offset`.

`createIoc` _(Not exposed to agents)_
:   Add one indicator to a source and enable it. The action fails if the source already has the indicator. The HarfangLab configuration also controls which endpoints use the source and whether they block a match. Check those settings in HarfangLab. Required inputs:

    - `sourceId`: the `id` of the source in `listIocSources`.
    - `type`: `hash` (a whole MD5, SHA-1, or SHA-256 hash), `ip_both` (an IPv4 or IPv6 address, as source or destination), `domain_name`, or `url`.
    - `value`: up to 2,048 characters.

    Optional inputs:

    - `detect`: ask for an alert on a match. Defaults to `true`.
    - `block`: ask to block a match. Defaults to `false`.
    - `quarantine`: ask to quarantine a match. Defaults to `false`.
    - `description`: up to 1,000 characters.

### Paging [harfanglab-paging]

`searchEndpoints`, `listAlerts`, `listThreats`, `searchTelemetry`, `getJobResults`, and `listIocSources` return one page per call. `limit` is the number of rows per page, from 1 to 100, and defaults to `20`. `offset` is the number of rows to skip, up to 1,000,000, and defaults to `0`.

The result has the rows in `results` and the total number of matching rows in `count`. To read the next page, add `limit` to `offset`. Continue until `next` is `null`.

If a response is too large for {{kib}}, use a lower `limit`.

### Isolation [harfanglab-isolation]

Before you isolate an endpoint, check its host name and its IP address, because a search can return several endpoints.

An isolation action only sends a request. An answer without an error doesn't mean that the endpoint is isolated or released. The state changes when the endpoint next contacts the manager. To confirm it, read `isolation_state` with `getEndpoint`: it's `true` when the endpoint is isolated. Read it after a timeout or an error too, because HarfangLab might have taken the request.

The answer of `isolateEndpoint` tells you what HarfangLab did with the request:

- `requested` lists the endpoint when the manager took the request.
- `policy_not_allowed` lists the endpoint when its policy forbids isolation. The endpoint isn't isolated.

The endpoint can also be in neither list. In every case, only `isolation_state` tells you whether it's isolated.

Before you run `isolateGroup` or `deisolateGroup`, check in HarfangLab which endpoints the group holds, because the connector can't list them. After the action, check there which ones are isolated or released.

### Jobs [harfanglab-jobs]

An action that starts a job returns before the job is done. To get the results:

1. Run `getJob` with the `jobId` and the `kind` that the action returned. Repeat until the job succeeds or fails.
2. When the job succeeds, run `getJobResults` with the same values.

`getJob` returns counters. Where to find them depends on the `kind` of the job:

| Action that starts the job | `kind` | Counters | Number of tasks |
| --- | --- | --- | --- |
| `listProcesses` | `processes` | `status.done`, `status.error`, `status.canceled` | `status.total` |
| `downloadFile` | `file` | `status.done`, `status.error`, `status.canceled` | `status.total` |
| `searchForIndicator` | `indicator` | `done`, `error`, `canceled` | `instance` |

To find out the state of the job, compare the counters with the number of tasks:

- The job succeeded when `error` and `canceled` are `0`, and `done` is above `0` and equals the number of tasks.
- The job failed, at least in part, when `error` or `canceled` is above `0`.
- In any other case, the job hasn't finished, or it reached no endpoint.

A job might never end. Stop polling after about 10 minutes, and read `status` and `lastseen` with `getEndpoint` to check whether the endpoint is still in contact with the manager.

An empty list in `getJobResults` means that nothing was found only when the job succeeded. Results can still arrive for a few seconds after the job ends. If the list is empty, read it again.

For a `file` job, `download_status` is `0` when the file was copied to the manager. Any other value means that the copy failed.

## Workflow example [harfanglab-workflow-example]

Find an endpoint by its host name, isolate it, then read its isolation state.

```yaml
name: HarfangLab EDR documentation example
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        hostname:
          type: string
      required:
        - hostname
steps:
  - name: find_endpoint
    type: harfanglab.searchEndpoints
    connector-id: <connector-id>
    with:
      hostname: "{{ inputs.hostname }}"

  - name: can_isolate
    type: if
    condition: >-
      ${{ steps.find_endpoint.output.count == 1
      and steps.find_endpoint.output.results[0].hostname == inputs.hostname
      and steps.find_endpoint.output.results[0].isolation_state != true }}
    steps:
      - name: isolate
        type: harfanglab.isolateEndpoint
        connector-id: <connector-id>
        with:
          agentId: "{{ steps.find_endpoint.output.results[0].id }}"

      - name: wait_for_contact
        type: wait
        with:
          duration: 2m

      - name: read_state
        type: harfanglab.getEndpoint
        connector-id: <connector-id>
        with:
          agentId: "{{ steps.find_endpoint.output.results[0].id }}"

      - name: log_state
        type: console
        with:
          message: >-
            isolation_state: {{ steps.read_state.output.isolation_state }},
            policy_not_allowed: {{ steps.isolate.output.policy_not_allowed | json }}
    else:
      - name: log_no_isolation
        type: console
        with:
          message: >-
            No isolation requested.
            Endpoints found: {{ steps.find_endpoint.output.count }}.
            First one: {{ steps.find_endpoint.output.results[0].hostname | default: 'none' }},
            isolation_state: {{ steps.find_endpoint.output.results[0].isolation_state }}
```

The workflow doesn't request an isolation in these cases, and `log_no_isolation` shows what the search returned:

- The search returns no endpoint, or several.
- The endpoint has another host name. The comparison is case-sensitive. Enter the host name as HarfangLab shows it.
- The endpoint is already isolated, for example when you run the workflow a second time.

Otherwise, `log_state` shows the result after two minutes. If `isolation_state` is `false` and `policy_not_allowed` doesn't list the endpoint, read the state again later with `getEndpoint`. Don't run the workflow again before the state changes, because it would send a second request.
