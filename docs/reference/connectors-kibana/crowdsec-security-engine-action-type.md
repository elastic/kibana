---
navigation_title: "CrowdSec Security Engine"
type: reference
description: "Use the CrowdSec Security Engine connector to block IP addresses for a limited time, lift blocks, and look up blocks, alerts, and allowlists."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# CrowdSec Security Engine connector [crowdsec-security-engine-action-type]

The CrowdSec Security Engine connector blocks IP addresses and ranges for a limited time in a CrowdSec Security Engine that you host yourself. It also checks whether an address is blocked or allowlisted, searches alerts, and lifts blocks. It uses the [Local API](https://docs.crowdsec.net/docs/next/local_api/intro/) of the Security Engine.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use the actions that read data. The actions marked _(Not exposed to agents)_ change what CrowdSec blocks.

To bring CrowdSec alerts into {{es}}, use the [CrowdSec integration](https://www.elastic.co/docs/reference/integrations/crowdsec).

::::{warning}
A [bouncer](https://docs.crowdsec.net/u/bouncers/intro/) is the component that stops the traffic for a block. A block applies to every bouncer connected to the Security Engine, and blocking the wrong address can cut off legitimate users or services. CrowdSec doesn't check its allowlists when a block comes from this connector. Run `checkAllowlist` before `blockIp`, as in the [workflow example](#crowdsec-security-engine-workflow-example).
::::

## Prerequisites [crowdsec-security-engine-prerequisites]

Before you create a connector:

* On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
* The Security Engine must run CrowdSec 1.8.2 or later.
* {{kib}} must be able to reach the Local API over the network, at an `https` address. By default, the Local API listens over HTTP on `127.0.0.1` only. To change this, refer to [Set up the Local API and a machine account](#crowdsec-security-engine-api-credentials).
* At least one [bouncer](https://docs.crowdsec.net/u/bouncers/intro/) must be connected to the Security Engine. CrowdSec records the blocks, and the bouncers stop the traffic.
* The clocks of {{kib}} and of the CrowdSec server must be synchronized. The connector sends the start time of each block. If the {{kib}} clock is late, a block can end too early.

Each connector works with one Security Engine. To cover several, create one connector for each.

## Create connectors in {{kib}} [define-crowdsec-security-engine-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [crowdsec-security-engine-required-permissions]

The connector signs in with a CrowdSec machine account, which has a machine ID and a password. A bouncer API key doesn't work.

CrowdSec has no roles for machine accounts. Any validated account can read and send alerts, and add or remove blocks. Create an account for this connector only. You can then delete it without affecting anything else.

### Set up the Local API and a machine account [crowdsec-security-engine-api-credentials]

Do these steps on the CrowdSec server. If you don't manage it, ask its administrator for the address, the machine ID, the password, and the certificate authority (CA) certificate.

1. Open the Local API to the network over HTTPS, in one of these ways:
    * In the [CrowdSec configuration](https://docs.crowdsec.net/docs/next/configuration/crowdsec_configuration/), set `api.server.listen_uri` to an address that {{kib}} can reach, and set the certificate and its key in `api.server.tls`. The Local API then accepts only HTTPS. Change its address to `https` in the other CrowdSec components that use it. Restart CrowdSec to apply the change.
    * Put an HTTPS reverse proxy in front of the Local API.
2. In your firewall, allow only {{kib}} and your CrowdSec components to connect to the Local API.
3. Create the machine account:

    ```sh
    cscli machines add kibana --auto -f -
    ```

    The command prints the machine ID and a generated password. Keep `-f -`, which prints the credentials instead of writing them to the credentials file of the server. Don't use `--force`, which replaces an existing account.
4. Run `cscli machines list` to check that the account is validated.

### Connector configuration [crowdsec-security-engine-connector-configuration]

CrowdSec Security Engine connectors have the following configuration properties:

CrowdSec Local API URL
:   The `https` address of the Local API, for example `https://crowdsec.example.com:8080`. Leave out the path, because the connector replaces any path with its own. If you use a reverse proxy, serve the Local API at the root of the host name.

Machine ID
:   The ID of the machine account.

Password
:   The password of the machine account.

CA certificate (PEM)
:   Optional. The certificate of the authority that signed the server certificate, in PEM format. Upload it when the certificate comes from a private authority.

Verification mode
:   Optional. How {{kib}} verifies the server certificate. `full` verifies the authority and the host name. `certificate` verifies the authority but not the host name. Use it when the host name or IP address of the URL isn't in the certificate. `none` turns off verification and isn't recommended. When you leave the field empty, the {{kib}} TLS settings apply, which verify the certificate by default.

### Connector networking configuration [crowdsec-security-engine-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`serverless: preview` The Local API must be reachable from the internet.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the host of the Local API to it.

### Test connectors [crowdsec-security-engine-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test signs in and reads the allowlists, to check the URL, the certificate, and the machine account. It doesn't check that a bouncer is connected, or that the CrowdSec version is recent enough. To see the version, run `cscli version` on the CrowdSec server. With a version before 1.6.6, the test fails with a 404 error.

## Connector actions [crowdsec-security-engine-connector-actions]

The connector has the following actions. You can run `blockIp` and `unblockIp` as workflow steps or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API, but agents can't use them.

::::{note}
The _(Not exposed to agents)_ limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including `blockIp` and `unblockIp`. A workflow can also run them, including a workflow that an agent starts.

A workflow published as an Agent Builder tool doesn't ask for confirmation by default. Before you give it to an agent, set its **Require user confirmation** option to **Always**. The option applies only in Agent Builder conversations. Clients of the Agent Builder MCP server can still run the workflow without confirmation.

To allow reads only, enable only the read actions on the connector.
::::

`getIpBlockStatus`
:   Check whether an address or a range has an active decision, which is how CrowdSec records a block. Required input: `ip`, an IPv4 or IPv6 address or CIDR range. Returns `ip` and `alerts`, the alerts behind the active decisions, newest first and at most 20.

    An empty list means that no active decision covers the address, or the whole range. For a range, an address or a smaller range blocked inside it doesn't show.

    In each alert, `source.scope` shows where the decision comes from: `Ip`, `Range` for a wider block, or a list such as `crowdsecurity/community-blocklist`.

    The alerts come without their events and decisions. To read the type of the decision and the time left, use `getAlert`, except for the alert of a list. A decision can also be something other than a ban, such as `captcha`.

`searchAlerts`
:   Search alerts, newest first, with their decisions but without their events. The alerts of the community blocklist and of subscribed lists are left out. Returns `alerts`. There is no paging. To go further back, set `until`. All the inputs are optional:

    * `source`: The exact address or CIDR range that caused the alert.
    * `scenario`: The exact name of the scenario, for example `crowdsecurity/ssh-bf`.
    * `since`: Only the alerts that started within this duration, in minutes, hours, or days, for example `30m`, `24h`, or `7d`. Dates aren't accepted.
    * `until`: Only the alerts that started more than this duration ago, in the same format.
    * `activeOnly`: Set to `true` to keep only the alerts with an active decision.
    * `limit`: The maximum number of alerts, from 1 to 100. Defaults to 20.

`getAlert`
:   Get one alert with its events and decisions. Required input: `alertId`, the `id` of an alert. The `duration` of each decision is the time left, `0s` or negative when the decision is over. Don't use `getAlert` for the alert of a list, such as the community blocklist, because the response is too large.

`checkAllowlist`
:   Check whether an address or a range is in a CrowdSec allowlist. Required input: `ip`, an IPv4 or IPv6 address or CIDR range. Returns `ip`, `allowlisted`, and, when `allowlisted` is `true`, `reason`. For a range, `allowlisted` is also `true` when the range contains an allowlisted address.

`blockIp` _(Not exposed to agents)_
:   Block an address or a range for a limited time. Returns `ip`, `alertId`, and `durationSeconds`. All the inputs are required:

    * `ip`: An IPv4 or IPv6 address or CIDR range. A range must be `/8` or longer for IPv4 and `/16` or longer for IPv6. The action refuses `0.0.0.0`, `255.255.255.255`, and `::`.
    * `durationSeconds`: A whole number from 60 (one minute) to 31,536,000 (one year).
    * `reason`: 1 to 255 characters, shown in CrowdSec as the scenario and the message.

`unblockIp` _(Not exposed to agents)_
:   End every active decision on one address or one range, including the decisions made by CrowdSec itself. Required input: `ip`, an IPv4 or IPv6 address, or a CIDR range written exactly as it was blocked. Returns `ip` and `removedCount`, the number of decisions that ended.

    A wider range that contains the address stays blocked. For a range, the addresses and smaller ranges blocked on their own inside it stay blocked.

## Workflow example [crowdsec-security-engine-workflow-example]

This workflow blocks an address for four hours, or for the duration you enter, unless the address is in a CrowdSec allowlist. It then reads the block back.

```yaml
name: Block an IP address with CrowdSec
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        ip:
          type: string
        durationSeconds:
          type: integer
          default: 14400
      required:
        - ip
steps:
  - name: check_allowlist
    type: crowdsec_security_engine.checkAllowlist
    connector-id: <connector-id>
    with:
      ip: "{{ inputs.ip }}"

  - name: can_block
    type: if
    condition: "${{ steps.check_allowlist.output.allowlisted == false }}"
    steps:
      - name: block
        type: crowdsec_security_engine.blockIp
        connector-id: <connector-id>
        with:
          ip: "{{ inputs.ip }}"
          durationSeconds: "${{ inputs.durationSeconds }}"
          reason: "Blocked by a Kibana workflow"

      - name: read_block
        type: crowdsec_security_engine.getAlert
        connector-id: <connector-id>
        with:
          alertId: "${{ steps.block.output.alertId }}"

      - name: report_block
        type: console
        with:
          message: "Blocked for {{ steps.read_block.output.decisions[0].duration }}"
    else:
      - name: report_allowlisted
        type: console
        with:
          message: "Not blocked, in an allowlist: {{ steps.check_allowlist.output.reason }}"
```

If the allowlist check fails, the workflow stops before it blocks anything.

When `durationSeconds` comes from a template, write it with `${{ }}`, as in this example, to keep it a number. With `{{ }}`, it becomes text, and the action fails with `expected number, received string`.

For an address, use `{{ }}`. If the template finds nothing, the text is empty and the action refuses it. `${{ }}` leaves an optional input out instead. `searchAlerts` then runs without that filter and can return the alerts of other addresses.

## Usage notes [crowdsec-security-engine-usage-notes]

* **Repeated blocks.** A second block of the same address is added next to the first one, and the longest one wins. After an error or a timeout, run `getIpBlockStatus` before you block the address again.
* **Lifted blocks.** `removedCount` is the number of decisions that `unblockIp` ended. When it's `0`, a wider range can still cover the address, and `getIpBlockStatus` shows it. The alert of a list can still show in `getIpBlockStatus` after `unblockIp`, because it stays as long as any address of the list is active.
* **Addresses from a list.** If you lift the block of an address that comes from the community blocklist or a subscribed list, the next update of the list might block it again. To keep an address from being blocked, add it to an [allowlist](https://docs.crowdsec.net/docs/next/local_api/centralized_allowlists/) in CrowdSec.
* **IPv4 addresses.** Enter an IPv4 address or range in its IPv4 form, such as `192.0.2.10` or `198.51.100.0/24`, and not as `::ffff:192.0.2.10` or `::ffff:198.51.100.0/120`. Otherwise, the block might not stop IPv4 traffic, and CrowdSec reads such a range as a single address.
* **Sharing with CrowdSec.** CrowdSec records the blocks of this connector as manual decisions, which it doesn't share by default. Enrolling your Security Engine in the CrowdSec Console with `cscli console enroll` turns this sharing on, unless you add `--disable manual`. CrowdSec then receives the address and the `reason` of each block. To see the setting, run `cscli console status` on the CrowdSec server. To stop sharing, run `cscli console disable manual`, then reload CrowdSec.
* **Engine slots in the CrowdSec Console.** The Console counts the machine account of this connector as a log processor. If the account exists before you enroll the Security Engine, the enrollment can need one more engine slot.
* **Restart of CrowdSec.** {{kib}} reuses its sign-in token for up to 55 minutes. By default, a restart of CrowdSec cancels the token. The first action after the restart then fails with a 401 error, and the next one signs in again. To get through a restart in a workflow, add `on-failure` with a `retry` to the first step that uses the connector.
* **Deleted accounts.** After you delete the machine account, a token that {{kib}} already has stays valid until it expires, at most one hour after the sign-in.
* **Large responses.** Alerts with many events can make a response exceed 1 MB, and {{kib}} refuses larger responses by default. In a workflow, raise the limit of the step with `max-step-size`, for example `10mb`. For `searchAlerts`, you can also lower `limit`.

  {applies_to}`stack: preview 9.7` To raise the limit for every connector, set [`xpack.actions.maxResponseContentLength`](/reference/configuration-reference/alerting-settings.md#action-settings).

## Troubleshooting [crowdsec-security-engine-troubleshooting]

`CrowdSec did not return an API response`
:   Something other than CrowdSec answered, such as the sign-in page of a portal or the error page of a proxy. Check that the CrowdSec Local API URL is the address of the Local API, and that the proxy in front of it forwards the requests.

`incorrect Username or Password`, but the credentials are correct
:   CrowdSec also gives this response when the `User-Agent` header doesn't have the format that it expects. If a proxy between {{kib}} and CrowdSec changes this header, configure the proxy to leave it as is.

`checkAllowlist` works for an address but fails for a range
:   The connector sends the `/` of the range as `%2F` in the path. Configure the proxy in front of the Local API to pass `%2F` without decoding it.
