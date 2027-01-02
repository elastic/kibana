---
navigation_title: "OPNsense"
type: reference
description: "Use the OPNsense connector to block IP addresses with the aliases of an OPNsense firewall, end their open connections, and read aliases, rules, and connections."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# OPNsense connector [opnsense-action-type]

The OPNsense connector blocks IP addresses on an OPNsense firewall. To block an address, the connector adds it to a firewall alias. An alias is a named list of addresses that your firewall rules use. To unblock the address, the connector removes it from the alias. The connector also ends the open connections of an address, and reads the aliases, the firewall rules, and the open connections. It uses the [OPNsense API](https://docs.opnsense.org/development/api.html).

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data.

To bring OPNsense logs into {{es}}, use the [pfSense integration](https://www.elastic.co/docs/reference/integrations/pfsense), which also supports OPNsense.

::::{warning}
This connector blocks traffic on your firewall, and blocking the wrong address can cut off legitimate users or services. OPNsense has no list of protected addresses for these actions. Compare the address with your own list first, as in the [workflow example](#opnsense-workflow-example).
::::

## Prerequisites [opnsense-prerequisites]

Before you create a connector:

* On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
* The firewall must run OPNsense 26.7.7 or later, or OPNsense Business Edition 26.10 or later. In earlier versions, an address that was blocked twice could stay in the alias after you removed it.
* {{kib}} must be able to reach the web interface of the firewall over the network.
* The firewall needs an alias, and a rule that blocks the addresses of this alias. Refer to [Prepare the firewall](#opnsense-prepare-firewall).

Each connector works with one firewall. To cover several firewalls, create one connector for each.

## Create connectors in {{kib}} [define-opnsense-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Prepare the firewall [opnsense-prepare-firewall]

The connector changes the content of an alias. It doesn't create the alias or the rule. Do these steps in the web interface of the firewall, or ask its administrator:

1. In **Firewall** → **Aliases**, add an alias of type **Host(s)** for this connector only, for example `elastic_blocklist`, and apply the change. Don't use an alias that a rule uses to allow traffic, because `blockIp` then gives the address access. Refer to [Types of alias](#opnsense-alias-types) for the other types.
2. In **Firewall** → **Rules**, add a rule. Set **Interface (rule)** to the interface that receives the traffic, such as **WAN**, **Action** to **Block**, **Version** to **any**, and **Source** to the alias, and keep **Quick** selected. By default, a new rule allows the traffic, and applies to IPv4 only.
3. Place this rule before the rules that allow the traffic, and apply the change. A new rule goes after the existing ones. To move it, select its box, and then select the arrow on the row of the rule that must come after it. OPNsense [reads the rules in order](https://docs.opnsense.org/manual/firewall.html): the automatic rules, the floating rules, the rules of interface groups, and then the rules of each interface. The first quick rule that matches the traffic applies.
4. To also block the connections that your network opens to these addresses, add a second rule with the alias as the **Destination**, on the interface of your internal network.
5. Check the destination NAT (port forward) rules of the services you want to protect. When their **Firewall rule** option is **Pass**, the traffic skips all the firewall rules.

Each address that you add to or remove from a **Host(s)** or **Network(s)** alias also creates a backup of the configuration. OPNsense keeps 100 backups by default and deletes the oldest ones. Frequent blocks can therefore remove the history of other changes. To keep more, raise **Backup Count** in **System** → **Configuration** → **Backups**.

If you have two firewalls in [high availability](https://docs.opnsense.org/manual/hacarp.html), OPNsense copies the configuration to the second one only on demand or with a scheduled task. Until then, the second firewall doesn't have the new address in its alias.

### Required permissions [opnsense-required-permissions]

The connector uses the API key of an OPNsense user. This user needs the privileges of the actions you plan to use:

| Privilege | Actions |
| --- | --- |
| **Diagnostics: PF Table IP addresses** | `listAliasAddresses`, `findAliasesByIp`, `blockIp`, `unblockIp`, and the connector test |
| **Firewall: Aliases** | `listAliases` |
| **Firewall: Rules** (**Firewall: Rules [new]** when OPNsense lists it) | `listFirewallRules` |
| **Diagnostics: Show States** | `listStates`, `killStatesByIp`, and `killStateById` |

OPNsense has no privilege for one alias only. A key that can block addresses can change the content of every alias.

The **Firewall: Rules** privilege also lets the key change rules through the OPNsense API, even though the connector only reads them. The **Firewall: Aliases** privilege also lets the key read the credentials that OPNsense stores in some aliases. If you don't need `listFirewallRules` or `listAliases`, leave out the matching privilege.

For a connector that only reads, enable only the read actions on the connector, and add the **System: Deny config write** privilege to the user. OPNsense then refuses to add or remove addresses. This privilege doesn't stop the key from ending connections.

### Get API credentials [opnsense-api-credentials]

1. In **System** → **Access** → **Users**, add a user for the connector, and select its [privileges](#opnsense-required-permissions).
2. In the list of users, select **Create and download API key for this user** on the row of this user.
3. Open the file that your browser downloads. It contains the `key` and the `secret`. OPNsense gives the secret only once. If you lose it, create another key.

### Connector configuration [opnsense-connector-configuration]

OPNsense connectors have the following configuration properties:

Firewall URL
:   The `https` address of the OPNsense web interface, for example `https://opnsense.example.com`. Add the port when it isn't 443, for example `https://opnsense.example.com:8443`. Leave out the path, because the connector adds it. Enter the final address, because {{kib}} doesn't send the API key when a redirect leads to another server.

API key
:   The value of `key` in the file that OPNsense gives you. The user of this key needs the [required privileges](#opnsense-required-permissions).

API secret
:   The value of `secret` in the same file.

CA certificate (PEM)
:   Optional. The certificate authority (CA) that signed the certificate of the web interface, as a `.pem` or `.crt` file. By default, OPNsense uses a self-signed certificate. In that case, upload the certificate itself. To get it, go to **System** → **Trust** → **Certificates**, select the download button on the row of the certificate, and set **File type** to **Certificate**. Never upload the private key. When OPNsense renews this certificate, upload the new one. Leave the field empty if {{kib}} already trusts the authority.

Verification mode
:   Optional. How {{kib}} verifies the certificate. `full` verifies the authority and the host name. `certificate` verifies the authority but not the host name. Use it when the URL contains an IP address or a name that isn't in the certificate. The default certificate contains only the host name of the firewall. `none` turns off verification and isn't recommended. When you leave the field empty, the {{kib}} TLS settings apply, which verify the certificate by default.

### Connector networking configuration [opnsense-connector-networking-configuration]

{applies_to}`serverless: preview` The firewall must be reachable from the internet.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the firewall host to it.

### Test connectors [opnsense-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads the names of the firewall tables to check the URL, the certificate, the API key, and the **Diagnostics: PF Table IP addresses** privilege. It doesn't check the other privileges.

## Connector actions [opnsense-connector-actions]

The connector has the following actions. You can run `blockIp`, `unblockIp`, `killStatesByIp`, and `killStateById` as workflow steps or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API, but agents can't use them.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the ones that change the firewall. A workflow can also run them, including a workflow that an agent starts.

A workflow published as an Agent Builder tool doesn't ask for confirmation by default. Before you give it to an agent, set its **Require user confirmation** option to **Always**. The option applies only in Agent Builder conversations. Clients of the Agent Builder MCP server can still run the workflow without confirmation.

To allow reads only, refer to [Required permissions](#opnsense-required-permissions).
::::

`listAliases`
:   List the firewall aliases. Optional inputs: `limit` (1 to 500, 50 by default) and `page`. Returns `total` and `aliases`, each with its `uuid`, `name`, `type`, `enabled`, `description`, `current_items` (the number of loaded addresses), and `last_updated`. The action has no search and never returns the credentials that OPNsense stores in some aliases.

`listAliasAddresses`
:   List the addresses that the firewall has loaded for one alias. Required input: `alias`, the name of the alias, up to 31 characters. Optional inputs: `search`, a part of an address with a dot or a colon, such as `192.0.2.`, `limit` (1 to 1,000, 100 by default), and `page`. Returns `alias`, `total`, and `addresses`. The list is also empty when the alias doesn't exist.

`findAliasesByIp`
:   Find the loaded aliases that contain one address, on its own or inside a network. Required input: `ip`, a single IPv4 or IPv6 address. Returns `ip` and `aliases`, a list of names that can include internal tables of OPNsense.

    The address is blocked only when a blocking rule uses one of these aliases. An empty list doesn't prove that the address is allowed, because a rule can also name an address or a network itself.

`blockIp`
:   **Not available to agents.** Add one address to an existing alias. Required inputs: `alias` and `ip`, a single IPv4 or IPv6 address. Ranges, prefixes, `0.0.0.0`, `255.255.255.255`, and `::` are refused. Returns `alias`, `ip`, and `status`.

    The status `done` means that OPNsense accepted the request, not that the traffic is blocked. The connections that are already open continue. The action fails when the alias doesn't exist.

`unblockIp`
:   **Not available to agents.** Remove one address from an alias. Takes the same inputs as `blockIp`. Returns `alias`, `ip`, and `status`. OPNsense returns `done` even when the address wasn't in the alias, or when the alias doesn't exist.

`listFirewallRules`
:   List the firewall rules in the order in which the firewall reads them, including the automatic ones. Optional inputs: `search`, `limit` (1 to 100, 20 by default), and `page`. Returns `total` and `rules`, with the names of the aliases but not their content, and without the `audit` field, which names administrators.

    `search` takes one or more words, such as an alias name or an interface, and keeps the rules that contain all of them. An IP address also finds the rules that use an alias containing it.

    The `pf_rules` field shows that the firewall has loaded a rule. It can take up to 5 minutes to appear. An automatic rule with an empty `action` allows the traffic.

`listStates`
:   List the open connections where one address is the source, the destination, the translated address, or the gateway. Required input: `ip`, a single IPv4 or IPv6 address. Optional inputs: `limit` (1 to 500, 50 by default) and `page`. Returns `total` and `states`. The `id` of a connection is the input of `killStateById`.

`killStatesByIp`
:   **Not available to agents.** End all the open connections where one IPv4 address is the source, the destination, the translated address, or the gateway. Required input: `ip`, a single IPv4 address. Returns `ip` and `dropped_states`, the number of connections that OPNsense found.

    OPNsense doesn't support IPv6 for this action. For an IPv6 address, use `listStates`, and then `killStateById` for each connection.

    Never enter an address of the firewall or of its gateway, because almost all the connections would end.

`killStateById`
:   **Not available to agents.** End one open connection, in IPv4 or IPv6. Required input: `stateId`, the `id` that `listStates` returns. Returns `stateId` and `result`, the text of the firewall: `killed 1 states` when the connection ended, or `killed 0 states` when no open connection has this `id`.

    When `result` is empty, OPNsense got no response from the command, and the connection can still be open. To check it, run `listStates` again.

`page` is the number of the page, from 1 (the default) to 10,000. To read all the results of a list action, increase `page` while `page` multiplied by `limit` is lower than `total`.

## Workflow example [opnsense-workflow-example]

This workflow blocks an address, unless it's in a list of protected addresses, and then ends its open connections. It works with IPv4 and IPv6 addresses.

```yaml
name: Block an IP address on OPNsense and end its connections
enabled: true
consts:
  alias: elastic_blocklist
  protected_addresses:
    - 192.0.2.1
    - 2001:db8::1
triggers:
  - type: manual
    inputs:
      properties:
        ip:
          type: string
      required:
        - ip
steps:
  - name: read_address
    type: opnsense.findAliasesByIp
    connector-id: <connector-id>
    with:
      ip: "{{ inputs.ip }}"

  - name: is_protected
    type: if
    condition: "consts.protected_addresses : {{ steps.read_address.output.ip }}"
    steps:
      - name: report_protected
        type: console
        with:
          message: "Not blocked, because the address is protected: {{ steps.read_address.output.ip }}"
    else:
      - name: block_address
        type: opnsense.blockIp
        connector-id: <connector-id>
        with:
          alias: "{{ consts.alias }}"
          ip: "{{ inputs.ip }}"

      - name: check_aliases
        type: opnsense.findAliasesByIp
        connector-id: <connector-id>
        with:
          ip: "{{ inputs.ip }}"

      - name: read_connections
        type: opnsense.listStates
        connector-id: <connector-id>
        with:
          ip: "{{ inputs.ip }}"
          limit: 500

      - name: end_connections
        type: foreach
        foreach: "${{ steps.read_connections.output.states }}"
        steps:
          - name: end_connection
            type: opnsense.killStateById
            connector-id: <connector-id>
            with:
              stateId: "{{ foreach.item.id }}"

      - name: report_block
        type: console
        with:
          message: >-
            Aliases that contain {{ inputs.ip }}:
            {{ steps.check_aliases.output.aliases | join: ", " }}.
            Open connections found: {{ steps.read_connections.output.total }}
```

Put the addresses of your firewall, its gateway, {{kib}}, and your own critical services in `protected_addresses`. Write the IPv6 addresses of this list in their short form and in lowercase. The input can have any form, because the workflow compares the address that `findAliasesByIp` returns.

The workflow ends up to 500 connections. For an IPv4 address, you can replace `read_connections` and `end_connections` with one `killStatesByIp` step, which has no such limit. If you do, also remove the `Open connections found` line from `report_block`, because it reads the output of `read_connections`.

When `limit` or `page` comes from a template, write it with `${{ }}` to keep it a number. With `{{ }}`, it becomes text, and the action fails with `expected number, received string`.

For a text input such as `ip`, `alias`, or `search`, use `{{ }}`. If the template finds nothing, the text is empty and the action refuses it. `${{ }}` leaves the input out instead. `listFirewallRules` and `listAliasAddresses` then run without `search` and return the unfiltered list.

## Usage notes [opnsense-usage-notes]

* A firewall rule applies to new connections only. After you block an address, end its open connections. Block the address first, because a connection can open again if no rule blocks the address.
* To check a block, run `findAliasesByIp`, and then `listFirewallRules` with the name of the alias. The rule must be enabled and loaded, and its action must be `block` or `reject`. Check that no earlier rule allows the traffic. Also check the interface, the direction, and the IP version of the rule, and whether its source or destination is inverted.
* After you unblock an address, run `findAliasesByIp` again. A network or another alias can still contain the address.
* The `ip` input accepts an IPv6 address in any form. The connector uses its short form in lowercase, such as `2001:db8::10`, as the firewall does. The `search` input of `listAliasAddresses` compares text. Enter the short form there.
* If someone entered an IPv6 address in another form in the alias, `unblockIp` removes it from the firewall, but it comes back at the next update of the alias. Remove it in the web interface of OPNsense instead.
* Enter an IPv4 address in its IPv4 form, such as `203.0.113.10`, and not as `::ffff:203.0.113.10`, which doesn't match IPv4 traffic.
* OPNsense returns every alias with its saved content, and {{kib}} refuses a response over 1 MB by default. If `listAliases` fails with `maxContentLength size of 1048576 exceeded`, use a lower `limit`. An alias with tens of thousands of saved addresses can exceed 1 MB on its own, whatever the `limit`. In a workflow, raise the limit of the step with `max-step-size`, for example `10mb`.

  {applies_to}`stack: preview 9.7` To raise the limit for every connector, set [`xpack.actions.maxResponseContentLength`](/reference/configuration-reference/alerting-settings.md#action-settings).

### Types of alias [opnsense-alias-types]

OPNsense accepts any alias in `blockIp`, even one that a rule uses to allow traffic. With such an alias, the address gets access instead of being blocked. Use an alias reserved for this connector.

The type of the alias decides how long a blocked address stays in it:

| Type | What happens to the address |
| --- | --- |
| **Host(s)** | OPNsense saves it in its configuration and keeps it after a restart. Recommended. |
| **Network(s)** | OPNsense saves it with a `/32` or `/128` prefix and keeps it after a restart. |
| **External (advanced)** | OPNsense keeps it in memory only and loses it at the next restart. Use this type for frequent blocks, because it creates no backup of the configuration. |
| Other types, such as **URL Table (IPs)** or **GeoIP** | Don't use them. OPNsense [doesn't support adding addresses to them](https://docs.opnsense.org/manual/aliases.html), and the next update of the list can remove the address. |

## Troubleshooting [opnsense-troubleshooting]

`Request failed with status code 401: Authentication Failed`
:   The API key or the API secret is wrong, or the key was deleted. If you no longer have the secret, create another key.

`Request failed with status code 403: Forbidden`
:   The user doesn't have the privilege of this action. Refer to [Required permissions](#opnsense-required-permissions). The connector test can succeed when another privilege is missing.

`denied for write access (user-config-readonly set)`
:   The user has the **System: Deny config write** privilege, which refuses `blockIp` and `unblockIp`. Remove it to change aliases.

`OPNsense refused the request: nonexistent alias`
:   No alias has this name. Check it with `listAliases`. Names are case-sensitive.

`OPNsense did not return an API response`
:   A web page responded instead of the API, such as the page of a sign-in portal or a proxy. Check the URL. The error also appears when the configured URL redirects to another server, because {{kib}} doesn't send the API key there. In this case, enter the final address.

The status is `done`, but the traffic isn't blocked
:   Check that **Enabled** is selected in the alias. Without it, the alias accepts the address, but no longer blocks it after a restart. Then run `findAliasesByIp`. If the alias isn't in the result, check its [type](#opnsense-alias-types). If the alias is in the result, check the rule, as described in [Usage notes](#opnsense-usage-notes), and look for connections that were already open with `listStates`.

The certificate is refused
:   Upload the certificate of the web interface, or of the authority that signed it, in **CA certificate (PEM)**. If the URL contains an IP address, set **Verification mode** to `certificate`.
