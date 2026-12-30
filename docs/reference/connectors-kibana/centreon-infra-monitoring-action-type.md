---
navigation_title: "Centreon Infra Monitoring"
type: reference
description: "Use the Centreon Infra Monitoring connector to find hosts and services in trouble, acknowledge problems, schedule downtimes, request checks, and submit check results."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Centreon Infra Monitoring connector [centreon-infra-monitoring-action-type]

The Centreon Infra Monitoring connector finds the hosts and services that Centreon monitors, with their status, history, and downtimes. A host is a device, such as a server or a printer. A service is something that Centreon checks on a host, such as its CPU usage. Centreon calls both of them resources. The connector also acknowledges problems, schedules and cancels downtimes, requests checks, adds comments, and submits check results. It uses the [REST API v2](https://docs.centreon.com/docs/api/rest-api-v2/) of Centreon.

On this page, Centreon means Centreon Infra Monitoring, whether you host it yourself or use Centreon Cloud, the version that the vendor hosts. The connector doesn't cover the other products of the vendor, such as Centreon Log Management and Centreon Experience Monitoring.

You can use this connector in **Agent Builder** and **Workflows**.

## Prerequisites [centreon-infra-monitoring-prerequisites]

Before you create a Centreon Infra Monitoring connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
- You need Centreon 24.10 or later.
- Centreon must be served over `https`.
- {{kib}} must be able to reach Centreon over the network.

{applies_to}`serverless: preview` Centreon must be reachable from the internet.

## Create connectors in {{kib}} [define-centreon-infra-monitoring-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [centreon-infra-monitoring-required-permissions]

The connector signs in with an API token, and has the rights of the Centreon contact that owns the token. A contact is a Centreon user.

On Centreon Cloud, the rights come from the [role of the user](https://docs.centreon.com/cloud/users/#user-roles). For example, removing an acknowledgment or submitting a result needs the **Editor** or **Administrator** role. A Centreon administrator also chooses which resources the user can see.

On a Centreon server that you host, an administrator has every right. Any other contact needs:

- **Reach API Realtime** set to **Yes** on the contact.
- An access group that the contact belongs to, in **Administration** → **ACL** → **Access groups**. An access group gives the same rights to all its contacts.
- A filter in **Administration** → **ACL** → **Resources Access**, linked to this group, with the hosts that the connector can read and change.
- For `getTimeline` and `listMonitoringServers`: **Read/Write** access to the **Monitoring** → **Resources Status** page, in **Administration** → **ACL** → **Menus Access**.

To make changes, the group also needs these rights, in **Administration** → **ACL** → **Actions Access**. Give only the rights of the actions you plan to use. `cancelDowntime` needs the right for services, even for a downtime on a host. The names of the rights are spelled as in Centreon:

| Action | On a host | On a service |
| --- | --- | --- |
| `acknowledge` | **Acknowledge a host** | **Acknowledge a service** |
| `removeAcknowledgement` | **Disaknowledge a host** | **Disacknowledge a service** |
| `scheduleDowntime` | **Schedule downtime for a host** | **Schedule downtime for a service** |
| `cancelDowntime` | **Schedule downtime for a service** | **Schedule downtime for a service** |
| `runCheck` | **Schedule the check for a host** | **Re-schedule the next check for a service** |
| `addComment` | **Add/Delete a comment for a host** | **Add/Delete a comment for a service** |
| `submitResult` | **Submit result for a host** | **Submit result for a service** |

Centreon applies a change of rights within about one minute. For more information, refer to [Access control lists](https://docs.centreon.com/docs/administration/access-control-lists/) in the Centreon documentation.

### Get API credentials [centreon-infra-monitoring-api-credentials]

These steps need a Centreon administrator.

1. In Centreon, go to **Configuration** → **Users** → **Contacts/Users** and create a contact for the connector. On the **Centreon Authentication** tab, set **Reach API Realtime** to **Yes**. If **Reach Centreon Front-end** is **Yes**, Centreon already sets this option and you can't change it.
2. Add the contact to an access group that has the [required permissions](#centreon-infra-monitoring-required-permissions).
3. Go to **Administration** → **Authentication tokens** and select **Add**.
4. Enter a name and select the **API** type. Set **Duration**, and then select the contact in **User**.
5. Select **Generate token** and copy the token. Centreon shows an API token only once.

On Centreon Cloud, add a user in Centreon Hub instead of creating a contact. Refer to [Users in Centreon Cloud](https://docs.centreon.com/cloud/users/). Then create the API token for this user.

### Connector configuration [centreon-infra-monitoring-connector-configuration]

Centreon Infra Monitoring connectors have the following configuration properties:

Centreon URL
:   The `https` address of Centreon, with its folder, for example `https://centreon.example.com/centreon`. On Centreon Cloud, include the instance name: `https://<organization>.<region>.centreon.cloud/<instance>`. Leave out `/api/latest`, because the connector adds the API path.

    Enter the final address. Behind a `301` or `302` redirect, the actions that send a `POST`, such as `acknowledge`, fail.

API token
:   The value of the API token. Its contact needs the [required permissions](#centreon-infra-monitoring-required-permissions).

CA certificate (PEM)
:   Optional. The certificate authority (CA) that signed the Centreon certificate, as a `.pem` or `.crt` file. Leave the field empty if {{kib}} already trusts the authority.

Verification mode
:   Optional. How {{kib}} verifies the Centreon certificate. `full` verifies the certificate and the host name. `certificate` verifies the certificate but not the host name. `none` turns off verification and isn't recommended. When you leave the field empty, the {{kib}} TLS settings apply, which verify the certificate and the host name by default.

### Connector networking configuration [centreon-infra-monitoring-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the Centreon host to it.

### Test connectors [centreon-infra-monitoring-connector-test]

You can test a connector when you create or edit it in {{kib}}. The test reads one resource. It checks the URL, the certificate, the token, and the **Reach API Realtime** option.

The test doesn't check the access to the **Resources Status** page or the rights to make changes. It also succeeds when the contact can't see any host.

If the test fails, refer to [Troubleshooting](#centreon-infra-monitoring-troubleshooting).

## Connector actions [centreon-infra-monitoring-connector-actions]

Most actions take a host or a service, with these inputs:

- `hostId`: The ID of the host, from `host_id` in `listResources`.
- `serviceId`: The ID of the service, from `service_id` in `listResources`, or `null` for the host itself. This input is always required.

### Read actions [centreon-infra-monitoring-read-actions]

`listResources`
:   Lists hosts and services with their status, the most recent change first. A resource must match every filter you send. When a filter takes a list, one matching value is enough. Names and addresses can have up to 255 characters. Optional inputs:

    - `hostName`: The exact name of a host. Returns the host and its services.
    - `hostNameContains`: A part of a host name. Returns the hosts and their services.
    - `hostAddress`: The address of a host exactly as entered in Centreon, either an IP address or a DNS name. Returns the host and its services.
    - `serviceName`: The exact name of a service.
    - `types`: A list of values from `host` and `service`. By default, the action returns both.
    - `states`: A list of values from `unhandled_problems`, `resources_problems`, `acknowledged`, `in_downtime`, and `in_flapping` (the status changes too often). For `unhandled_problems` and `resources_problems`, refer to [Find what needs attention](#centreon-infra-monitoring-problems).
    - `statuses`: A list of statuses. For a host, use `UP`, `DOWN`, or `UNREACHABLE`. For a service, use `OK`, `WARNING`, `CRITICAL`, or `UNKNOWN`. `PENDING` applies to both.
    - `hostGroupNames`: Up to 20 exact names of host groups, from `listHostGroups`. An unknown name gives an empty list, without an error.
    - `limit` and `page`: The page to return. Refer to [Paging](#centreon-infra-monitoring-paging).

    Returns `result` and `meta`. Each item of `result` has fields such as `host_id`, `service_id`, `name`, `status`, `information` (the output of the check), `is_acknowledged`, and `is_in_downtime`.

`getResource`
:   Gets one host or service. Required inputs: `hostId` and `serviceId`. Returns its status, output, performance data, and groups, with `acknowledged`, `acknowledgement`, `downtimes`, and `last_check`. `active_checks` tells whether Centreon runs checks on the resource. `passive_checks` tells whether the resource accepts results from other tools.

    The action leaves out the command line of the check, which can hold a password. A date in 1970 means that there is no date.

`getTimeline`
:   Lists the history of one host or service, newest first: status changes, notifications, downtimes, acknowledgments, and comments. Required inputs: `hostId` and `serviceId`. Optional inputs: `type`, `limit`, and `page`. Returns `result` and `meta`.

    To keep one type of entry, set `type` to `event` (a status change), `notification`, `downtime`, `acknowledgement`, or `comment`.

`listDowntimes`
:   Lists planned and running downtimes, the highest ID first. Finished and canceled downtimes aren't in the list. Optional inputs: `hostId`, `limit`, and `page`. Returns `result` and `meta`.

    With `hostId`, the action returns the downtimes of one host and of its services. For a downtime of the host itself, `service_id` is `0`. `cancelDowntime` needs the `id` of the downtime.

`listHostGroups`
:   Lists host groups. Optional inputs: `limit`, `page`, and `nameContains`, a part of the name up to 255 characters. Returns `result` and `meta`. Each item of `result` has the `id` and `name` of a group.

`listMonitoringServers`
:   Lists the monitoring servers, which are the Centreon servers that run the checks. Optional inputs: `limit` and `page`. Returns `result` and `meta`. Each item of `result` has the `name`, `address`, and `version` of a server, `is_running` (whether its monitoring engine is running), and `last_alive` in Unix seconds.

    When `is_running` is `false`, `listResources` no longer returns the hosts of this server, and a change can be lost without an error.

### Change actions [centreon-infra-monitoring-change-actions]

Agents in Agent Builder can use all the change actions except `submitResult`. When an agent calls one of them directly, Agent Builder doesn't ask for a confirmation first.

To keep agents from using these actions, set **Actions** to **Custom** on the connector they use. By default, **Custom** selects only the read actions. The selection also applies to workflows and the Run a connector API. If your workflows need more actions, create a second connector for them and don't assign it to your agents. Refer to [Limit a connector's actions](docs-content://explore-analyze/ai-features/agent-builder/connectors.md#limit-a-connectors-actions).

Each of these actions returns `accepted: true`. This response means that Centreon received the command, not that the change is made. To confirm a change, wait about 20 seconds, and then check the result as described for each action. Don't send the change a second time, because Centreon can apply it late.

`acknowledge`
:   Acknowledges the problem of a host or a service, which stops its notifications. A new acknowledgment replaces the earlier one. Required inputs:

    - `hostId` and `serviceId`.
    - `comment`: The reason, up to 255 characters.

    Optional inputs:

    - `sticky`: With `true`, the default, the acknowledgment stays until recovery. With `false`, it ends as soon as the status changes, for example from `WARNING` to `CRITICAL`.
    - `notifyContacts`: Set it to `true` to send a notification to the contacts of the resource.
    - `withServices`: Set it to `true` to also acknowledge the services of the host. Use it only when `serviceId` is `null`.

    Centreon ignores the acknowledgment of a host that is `UP` or a service that is `OK`. With `withServices`, services in trouble are acknowledged even when the host is `UP`. After about 20 seconds, check `acknowledged` with `getResource`.

`removeAcknowledgement`
:   Removes the acknowledgment of a host or a service, and its notifications start again. Required inputs: `hostId` and `serviceId`. When you remove the acknowledgment of a host, the acknowledgments of its services stay in place.

    Before you run it, check with `getResource` that the acknowledgment is there. After about 20 seconds, check that `acknowledged` is `false`.

`scheduleDowntime`
:   Schedules a downtime on a host or a service, which stops its notifications between two dates. Required inputs:

    - `hostId` and `serviceId`.
    - `startTime` and `endTime`: Dates in ISO 8601 format with a time zone and without milliseconds, for example `2027-01-15T22:00:00Z`. `endTime` must be in the future, because Centreon ignores a downtime that is already over.
    - `comment`: The reason, up to 4,000 characters. Centreon cuts it at the first semicolon.

    Optional input: `withServices`. Set it to `true` to also schedule a downtime on each service of the host. Use it only when `serviceId` is `null`.

    The response has no downtime ID. After about 20 seconds, find the downtime by its comment and dates with `listDowntimes`.

    Each call adds a downtime. In a workflow, don't add a retry to the step that runs this action.

`cancelDowntime`
:   Cancels a planned or running downtime. Required input: `downtimeId`, the `id` of the downtime in `listDowntimes`. The downtimes of a host and of its services are separate. Cancel each one by its own ID. After about 20 seconds, check with `listDowntimes` that the downtime is gone.

`runCheck`
:   Asks Centreon to run the regular check of a host or a service now. Required inputs: `hostId` and `serviceId`.

    Centreon ignores the request when `active_checks` is `false` in `getResource`. The check runs only during the check period, which is when Centreon is configured to check the resource. After about 20 seconds, read `last_check` with `getResource`. If it hasn't changed, the check hasn't finished yet, or Centreon ignored the request.

`addComment`
:   Adds a comment to a host or a service. Everyone who can see the resource in Centreon can read the comment. Required inputs: `hostId`, `serviceId`, and `comment`, up to 4,000 characters.

    If the ID doesn't exist, or if the contact can't see the resource, Centreon drops the comment without an error. After about 20 seconds, look for the comment with `getTimeline`.

    Each call adds a comment. In a workflow, don't add a retry to the step that runs this action.

`submitResult` _(Not exposed to agents)_
:   Sets the status and the output of a host or a service that accepts results from other tools, until its next result. For example, it can show an Elastic alert in Centreon. Required inputs:

    - `hostId` and `serviceId`.
    - `status`: `UP` or `DOWN` for a host. `OK`, `WARNING`, `CRITICAL`, or `UNKNOWN` for a service.
    - `output`: The text to show with the status, on one line, up to 4,000 characters. Centreon replaces semicolons with colons. It doesn't keep a backslash followed by the letter `n` as written, for example in the Windows path `C:\new`.

    Optional input: `performanceData`. Enter metrics in the Nagios format, on one line, up to 2,000 characters. For example, `failed=14;5;10` is a metric named `failed` with the value 14, a warning threshold of 5, and a critical threshold of 10.

    Centreon ignores the result when `passive_checks` is `false` in `getResource`. After about 20 seconds, check the status with `getResource`.

    Leave a few seconds between two results for the same resource, because Centreon can apply them in the wrong order. In a workflow, don't add a retry to the step that runs this action.

    Agents can't use this action, but a {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector. A workflow can also run it, including a workflow that an agent starts.

### Find what needs attention [centreon-infra-monitoring-problems]

To list the problems that nobody handles yet, run `listResources` with `states` set to `unhandled_problems`. It leaves out resources that are acknowledged, in downtime, or not confirmed yet. Centreon can need several checks to confirm a problem.

To also see a host that went down a moment ago, use `resources_problems`. It returns every resource whose status isn't `UP`, `OK`, or `PENDING`.

An empty list doesn't prove that everything works. It can also mean that a monitoring server is stopped, that a name doesn't exist, or that the contact can't see the hosts. To check the monitoring servers, run `listMonitoringServers`.

### Paging [centreon-infra-monitoring-paging]

`listResources`, `getTimeline`, `listDowntimes`, `listHostGroups`, and `listMonitoringServers` return one page per call. `page` starts at `1`, which is the default. `limit` is the number of items per page, from 1 to 100, and defaults to `20`. To read all the results, increase `page` by 1 while `page` multiplied by `limit` is lower than `meta.total`.

In `listResources`, `meta.total` can stop at 1,000. `meta.is_approximate` is then `true`. In this case, increase `page` until `result` is empty.

{{kib}} refuses a response over 1 MB by default. If a page of results is too large, use a lower `limit`. In a workflow, you can also raise the limit of the step with `max-step-size`, for example `10mb`.

{applies_to}`stack: preview 9.7` To raise the limit for every connector, set [`xpack.actions.maxResponseContentLength`](/reference/configuration-reference/alerting-settings.md#action-settings).

## Workflow example [centreon-infra-monitoring-workflow-example]

This workflow schedules a downtime of four hours on a host and its services, for example before you isolate the host. Then it reads the downtimes of the host and logs their comments. Centreon has the new downtime if one of these comments contains the execution ID of the workflow.

```yaml
name: Schedule a Centreon downtime for a host before isolating it
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        hostName:
          type: string
      required: [hostName]
steps:
  - name: find_host
    type: centreon_infra_monitoring.listResources
    connector-id: <connector-id>
    with:
      hostName: "{{ inputs.hostName }}"
      types: [host]

  - name: is_monitored
    type: if
    condition: "steps.find_host.output.meta.total : 1"
    steps:
      - name: schedule_downtime
        type: centreon_infra_monitoring.scheduleDowntime
        connector-id: <connector-id>
        with:
          hostId: "${{ steps.find_host.output.result[0].host_id }}"
          serviceId: null
          startTime: "{{ now | date_to_xmlschema }}"
          endTime: "{{ now | date: '%s' | plus: 14400 | date_to_xmlschema }}"
          comment: "Isolated by the security team, workflow {{ execution.id }}"
          withServices: true

      - name: wait_for_centreon
        type: wait
        with:
          duration: 30s

      - name: read_downtimes
        type: centreon_infra_monitoring.listDowntimes
        connector-id: <connector-id>
        with:
          hostId: "${{ steps.find_host.output.result[0].host_id }}"
          limit: 100

      - name: log_result
        type: console
        with:
          message: "The downtime is in Centreon only if workflow {{ execution.id }} is in this list of comments for {{ inputs.hostName }}: {{ steps.read_downtimes.output.result | map: 'comment' | uniq | join: ', ' }}"
    else:
      - name: log_no_downtime
        type: console
        with:
          message: "No downtime was scheduled. Centreon did not return exactly one host named {{ inputs.hostName }}. An empty list can also mean that the monitoring engine is stopped."
```

When an ID, `limit`, `page`, a `true` or `false` value, or a list comes from a template, write it with `${{ }}` to keep its type. With `{{ }}`, it becomes text, and the action fails with a message such as `expected number, received string`.

For a text input such as `hostName`, use `{{ }}`. If the template finds nothing, the action gets an empty value and refuses it. With `${{ }}`, the input is left out instead. `listResources` then runs without that filter and can return hosts that you didn't ask for.

In the results of `listResources`, `service_id` is `null` for a host. When you pass this value to `serviceId` with `${{ }}`, it stays `null`, and the action applies to the host. When the template finds nothing, the action fails instead of changing the host.

## Usage notes [centreon-infra-monitoring-usage-notes]

- **Emojis:** The connector removes characters above U+FFFF, which include most emojis, from comments, outputs, and performance data, because Centreon doesn't store them. The action refuses an input that contains nothing else.
- **Quotes:** Centreon removes double quotes from comments.
- **Wildcards:** In `hostNameContains` and `nameContains`, `%` stands for any text and `_` for any character.
- **Several hosts:** Each change action takes one host or one service. In a workflow, use a `foreach` step to change several.
- **Text from other people and tools:** An agent reads check outputs and comments that others wrote, and this text can contain instructions meant to steer the agent. To limit what the agent can change, refer to [Change actions](#centreon-infra-monitoring-change-actions).

## Troubleshooting [centreon-infra-monitoring-troubleshooting]

HTTP 401 with `Invalid credentials.`
:   Check that the token is complete, that it's turned on, and that it hasn't expired.

HTTP 401 without a message from Centreon
:   The contact lacks the right for this action. Refer to [Required permissions](#centreon-infra-monitoring-required-permissions). To cancel a downtime, even on a host, the contact needs **Schedule downtime for a service**.

HTTP 403
:   Set **Reach API Realtime** to **Yes** for the contact, and check that the contact belongs to an access group. If only `getTimeline` or `listMonitoringServers` fails, give the group **Read/Write** access to the **Resources Status** page. If the Centreon URL redirects to another server, enter the final address, because {{kib}} doesn't send the token there.

HTTP 404 without a message from Centreon
:   For `cancelDowntime`, check `downtimeId` with `listDowntimes`, and check that the contact can see the host. For any other action, check that the Centreon URL includes the folder, for example `/centreon`.

HTTP 405
:   Check that the Centreon URL doesn't redirect, and enter the final address. Behind a `301` or `302` redirect, a change is sent as a read, and Centreon refuses it.

`Host not found` or `Service not found`, sometimes with an ID, such as `Host 12 not found`
:   Check the IDs. If they are right, check that the monitoring server is running and that the **Resources Access** filter contains the host.

HTTP 500 with `No acknowledgement found` or `already cancelled`
:   Usually, there is nothing left to remove or to cancel. Read the resource with `getResource`, or the downtimes with `listDowntimes`. If you acknowledged the problem a few seconds ago, wait 20 seconds and run `removeAcknowledgement` again.

`Centreon did not return an API response`, or `Centreon did not confirm the command`
:   Check that the Centreon URL includes the folder, for example `/centreon`, and that it isn't the address of a portal or a proxy. If only the actions that make changes fail, check that the URL doesn't redirect, and enter the final address.

`listResources` returns an empty list
:   Refer to [Find what needs attention](#centreon-infra-monitoring-problems).

An action succeeds but nothing changes in Centreon
:   Wait 20 seconds and read the resource again. Then check the conditions of the action in [Change actions](#centreon-infra-monitoring-change-actions), and check with `listMonitoringServers` that the monitoring server is running.
