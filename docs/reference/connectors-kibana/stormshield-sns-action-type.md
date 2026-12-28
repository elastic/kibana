---
navigation_title: "Stormshield Network Security (SNS)"
type: reference
description: "Use the Stormshield Network Security (SNS) connector to ban IP addresses for a limited time, check and list current bans, and lift them on a Stormshield SNS firewall."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Stormshield Network Security (SNS) connector [stormshield-sns-action-type]

The Stormshield Network Security (SNS) connector bans IP addresses for a limited time on a Stormshield SNS firewall. It also checks whether an address is banned, lists the current bans, and lifts a ban. It uses the [SNS REST API](https://documentation.stormshield.eu/SNS/v5/en/Content/API_doc/index.html) of the firewall.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read the ban list.

::::{warning}
This connector blocks traffic on your firewall, and banning the wrong address can cut off legitimate users or services. The firewall refuses to ban the addresses in its ban exclusion list. Before you use this connector, ask the administrator of the firewall to add to that list the addresses that must never be banned.
::::

## Prerequisites [stormshield-sns-prerequisites]

Before you create a connector:

* On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
* The firewall must run SNS 5.0 or later. You can manage it on its own or with Stormshield Management Center (SMC).
* The REST API must be enabled on the firewall. It's off by default. To enable it, refer to [Get API credentials](#stormshield-sns-api-credentials).
* {{kib}} must be able to reach the REST API of the firewall over the network.

Each connector works with one firewall. To cover several firewalls, create one connector for each.

## Create connectors in {{kib}} [define-stormshield-sns-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [stormshield-sns-required-permissions]

The API key needs the **Blacklist management** privilege, at the level that covers the actions you plan to use.

| Privilege | Actions |
| --- | --- |
| **Blacklist management**, read-only | `listBannedIps`, `getIpBanStatus`, and the connector test |
| **Blacklist management**, read/write | All actions and the connector test |

### Get API credentials [stormshield-sns-api-credentials]

Do these steps in the web administration interface of the firewall. If you don't manage the firewall, ask its administrator for the key, for the address and port of the REST API, and for the certificate authority (CA) certificate.

If SMC manages the firewall, Stormshield [advises against changing the firewall configuration directly](https://documentation.stormshield.eu/SNS/v5/en/Content/User_Configuration_Manual_SNS_v5/Synapse/Stormshield_Management_Center.htm), because SMC can overwrite the change. Ask your SMC administrator how to enable the REST API.

SMC can also detect the REST API you enable as a change made directly on the firewall. The firewall status then switches to **Critical** with the **Local modification** health indicator. SMC [shows the change and offers to restore the earlier configuration](https://documentation.stormshield.eu/SMC/v3/en/Content/SMC_Administration_Guide/Detecting_local_config_modification.htm). Restoring it would undo that change.

1. Sign in with the `admin` account, the only account that can enable the REST API. In the **REST API** module, open the [General configuration](https://documentation.stormshield.eu/SNS/v5/en/Content/User_Configuration_Manual_SNS_v5/REST_API/REST_API_general_configuration_tab.htm) tab and enable the REST API.
2. Use another administrator account to own the key, because `admin` can't create keys. The account needs the **API keys** permission and every right that you give to the key. Only `admin` can give these permissions, in **Configuration** → **System** → **Administrators**.
3. Sign in with that account. On the [API keys](https://documentation.stormshield.eu/SNS/v5/en/Content/User_Configuration_Manual_SNS_v5/REST_API/REST_API_API_keys_tab.htm) tab, select **Create**, and then set the lifetime and the [privilege](#stormshield-sns-required-permissions) of the key.
4. Select **Apply** and copy the complete key, in `identifier:secret` format. The firewall shows the secret only once.

The key expires at the end of its lifetime. The actions then fail until you enter a valid key in the connector. To extend the lifetime, sign in to the firewall with the account that created the key, and select **Regenerate** on the **API keys** tab before the expiry date. No other account can do it, not even `admin`.

### Connector configuration [stormshield-sns-connector-configuration]

Stormshield Network Security (SNS) connectors have the following configuration properties:

Firewall URL
:   The `https` address of the firewall, for example `https://firewall.example.com`. Add the port when it isn't 443, for example `https://firewall.example.com:8443`. Leave out the API path, because the connector adds it.

API key
:   The complete API key, in `identifier:secret` format. Paste it without a `Bearer` prefix.

Firewall CA certificate (PEM)
:   Optional. The certificate authority (CA) that signed the firewall certificate, as a `.pem` or `.crt` file. By default, this is `SNS-WebServer-default-authority`, which is specific to each firewall. To get the file, select the authority in the **Certificates and PKI** module of the firewall and [download its certificate](https://documentation.stormshield.eu/SNS/v5/en/Content/User_Configuration_Manual_SNS_v5/Certificates_and_PKI/Downloading_Certificate.htm) in PEM format. Leave the field empty if {{kib}} already trusts the authority.

Verification mode
:   Optional. How {{kib}} verifies the firewall certificate. `full` verifies the authority and the host name. `certificate` verifies the authority but not the host name. Use it when the URL contains an IP address or a name that isn't in the certificate. The default certificate can contain the serial number of the firewall instead of its host name. `none` turns off verification and isn't recommended. When you leave the field empty, the {{kib}} TLS settings apply, which verify the certificate by default.

### Connector networking configuration [stormshield-sns-connector-networking-configuration]

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the firewall host to it.

{applies_to}`serverless: preview` The firewall must be reachable from the internet.

### Test connectors [stormshield-sns-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads the ban list to check the URL, the certificate, the API key, and the read privilege. It doesn't check the write privilege needed to ban or unban.

## Connector actions [stormshield-sns-connector-actions]

The connector has the following actions. You can run `banIp` and `unbanIp` as workflow steps or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API, but agents can't use them.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the ones that change the ban list. A workflow can also run them, including a workflow that an agent starts.

A workflow published as an Agent Builder tool doesn't ask for confirmation by default. Before you give it to an agent, set its **Require user confirmation** option to **Always**. The option applies only in Agent Builder conversations. Clients of the Agent Builder MCP server can still run the workflow without confirmation.

To allow reads only, enable only the read actions on the connector, and give it an API key with the read-only privilege.
::::

`listBannedIps`
:   List every entry of the ban list. Returns `dynamic`, the temporary bans with their `address`, `durationSeconds`, and `end` date, and `static`, the permanent bans with their `address`. `durationSeconds` is the total length of the ban, not the time left. To know when a ban ends, use `end`. The `address` of an entry is a single address or a range, such as `203.0.113.20-203.0.113.30`.

`getIpBanStatus`
:   Check whether one IP address is banned. Required input: `address`, a single IPv4 or IPv6 address. Returns `address`, `banned`, and the matching entries in `dynamic` and `static`. `banned` is `true` when the address has its own entry or is inside a banned range. A ban limited to one destination also gives `true`, because the firewall doesn't report the destination of an entry.

`banIp`
:   Ban one IP address for a limited time. Required inputs: `address`, a single IPv4 or IPv6 address, and `durationSeconds`, a whole number from 1 to 31,536,000 (one year). Returns `address`, `durationSeconds`, and `banned`.

    If the address already has a temporary ban, the new duration replaces the time remaining. If the new duration is shorter than the time remaining, the ban ends sooner.

    The firewall refuses the ban when its ban list is full. It also refuses to ban an address that is permanently banned, in the ban exclusion list, or used by one of the firewall's interfaces.

`unbanIp`
:   Remove one temporary ban. Required input: `address`, a single address or a range, as `listBannedIps` returns it. Returns `address` and `deleteAccepted`, which means that the firewall accepted the request, even when the entry isn't in the list. To confirm that the address is free, refer to [Usage notes](#stormshield-sns-usage-notes). This action can't remove a ban limited to one destination.

## Workflow example [stormshield-sns-workflow-example]

This workflow bans an address for one hour, or for the duration you enter. It first checks whether the address is already banned, because a second ban would replace the time remaining.

```yaml
name: Stormshield SNS documentation example
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        address:
          type: string
        durationSeconds:
          type: integer
          default: 3600
      required:
        - address
steps:
  - name: check_ban
    type: stormshield_sns.getIpBanStatus
    connector-id: <connector-id>
    with:
      address: "{{ inputs.address }}"

  - name: is_not_banned
    type: if
    condition: "${{ steps.check_ban.output.banned == false }}"
    steps:
      - name: ban_address
        type: stormshield_sns.banIp
        connector-id: <connector-id>
        with:
          address: "{{ inputs.address }}"
          durationSeconds: "${{ inputs.durationSeconds }}"

      - name: check_new_ban
        type: stormshield_sns.getIpBanStatus
        connector-id: <connector-id>
        with:
          address: "{{ inputs.address }}"

      - name: log_new_ban
        type: console
        with:
          message: "New ban: {{ steps.check_new_ban.output | json }}"
    else:
      - name: log_current_ban
        type: console
        with:
          message: "Already banned: {{ steps.check_ban.output | json }}"
```

When an entry already covers the address, the workflow changes nothing, and `log_current_ban` shows the entry. A temporary entry can end sooner than the ban you wanted. Check its `end` date. An entry can also apply to one destination only, which the output doesn't show. If the first check fails, the workflow stops before it bans anything.

When `durationSeconds` comes from a template, write it with `${{ }}`, as in this example, to keep it a number. With `{{ }}`, it becomes text, and the action fails with `expected number, received string`.

## Usage notes [stormshield-sns-usage-notes]

* After you remove a ban, a banned range can still cover the address. To check, run `getIpBanStatus` for an address, or `listBannedIps` for a range. If a temporary range still covers the address, remove the whole range with `unbanIp`. You can remove a permanent entry only on the firewall.
* The ban list is short. The example in the Stormshield documentation shows a limit of 64 entries. Ban only the addresses that matter for an incident, and don't load a list of indicators.
* Every ban made with this connector has an end date. To block an address permanently, create a filter rule on the firewall, or in SMC if SMC manages the firewall.
* Enter an IPv4 address in its IPv4 form, such as `203.0.113.10`, and not as `::ffff:203.0.113.10`.
