---
navigation_title: "Stormshield Management Center (SMC)"
type: reference
description: "Use the Stormshield Management Center (SMC) connector to block addresses with object groups and filter rules, deploy the configuration to SNS firewalls, and read firewalls, objects, rules, and deployments."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Stormshield Management Center (SMC) connector [stormshield-smc-action-type]

The Stormshield Management Center (SMC) connector blocks addresses on the Stormshield Network Security (SNS) firewalls that an SMC server manages. It creates host objects, adds and removes the members of object groups, creates and deletes filter rules, and deploys the configuration to the firewalls you select. It also reads the firewalls, their folders, the network objects, the filter rules, and the state of the last deployment. It uses the [SMC public API](https://documentation.stormshield.eu/SMC/v3/en/Content/API_doc/index.htm).

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data.

::::{warning}
`deployConfiguration` changes live firewalls and can interrupt traffic. It sends every pending change for the firewalls you select, including the changes of other SMC administrators.
::::

## Prerequisites [stormshield-smc-prerequisites]

Before you create a connector:

* On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
* The server must run SMC 3.9 or later.
* The public API must be enabled on the server. It's off by default. To enable it, refer to [Get API credentials](#stormshield-smc-api-credentials).
* {{kib}} must be able to reach the public API of the server over the network.
* To block addresses, you need an object group that a blocking filter rule uses on the firewalls, above the rules that allow the traffic. Ask your SMC administrator to create the group and the rule. You can also create the rule with `createFilterRule`, but the connector doesn't create groups.

## Create connectors in {{kib}} [define-stormshield-smc-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [stormshield-smc-required-permissions]

In the **Usage** field of the API key, select the option that covers the actions you plan to use.

| Usage | Actions |
| --- | --- |
| **Read** | `listFirewalls`, `getFirewall`, `listObjects`, `listFolders`, `listFilterRules`, `getDeploymentStatus`, and the connector test |
| **Write** | All actions and the connector test |

Only a general administrator, who has write access to all the folders of SMC, can create a **Write** key. A folder administrator, whose write access is limited to some folders, can create **Read** keys only.

### Get API credentials [stormshield-smc-api-credentials]

Do these steps in the SMC web administration interface. If you don't manage SMC, ask its administrator for the key, for the address and port of the public API, and for the certificate of the server.

1. Sign in as the super administrator. In **Maintenance** → **SMC server**, open the **Public API** tab and [enable the public API](https://documentation.stormshield.eu/SMC/v3/en/Content/SMC_Administration_Guide/enabling_API.htm).
2. While you're still signed in as the super administrator, give another administrator the right to create keys, because the super administrator can't create them. On the **Administrators** tab, open the profile of this administrator and select **API keys creation/revocation** in **Access privileges**. For a **Write** key, use a general administrator.
3. Sign in as that administrator. In **Maintenance** → **SMC server**, open the **API keys** tab and select **Add a key**. Enter a name and an expiry date, and select an option in the [**Usage**](#stormshield-smc-required-permissions) field.
4. Copy the key as soon as SMC shows it, store it in a safe place, and select **Apply**. SMC doesn't show the key again.

The key stops working on its expiry date. The actions then fail until you enter a valid key in the connector.

### Connector configuration [stormshield-smc-connector-configuration]

Stormshield Management Center (SMC) connectors have the following configuration properties:

SMC URL
:   The `https` address of the SMC server, for example `https://smc.example.com`. Add the port of the public API when it isn't 443, for example `https://smc.example.com:8443`. Leave out the API path, because the connector adds it.

API key
:   The key from [Get API credentials](#stormshield-smc-api-credentials). Paste it without a `Bearer` prefix.

SMC CA certificate (PEM)
:   Optional. The certificate authority (CA) that signed the SMC certificate, as a `.pem` or `.crt` file. By default, the SMC certificate is self-signed. In that case, upload the certificate itself. Leave the field empty if {{kib}} already trusts the authority.

Verification mode
:   Optional. How {{kib}} verifies the SMC certificate. `full` verifies the authority and the host name. `certificate` verifies the authority but not the host name. Use it when the URL contains an IP address or a name that isn't in the certificate. `none` turns off verification and isn't recommended. When you leave the field empty, the {{kib}} TLS settings apply, which verify the certificate by default.

### Connector networking configuration [stormshield-smc-connector-networking-configuration]

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the SMC host to it.

{applies_to}`serverless: preview` The SMC server must be reachable from the internet.

### Test connectors [stormshield-smc-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads the list of folders to check the URL, the certificate, and the API key. It doesn't check the **Write** usage needed to change the configuration and deploy.

## Connector actions [stormshield-smc-connector-actions]

The connector has the following actions. You can run `createHost`, `addGroupMembers`, `removeGroupMembers`, `createFilterRule`, `deleteFilterRule`, and `deployConfiguration` as workflow steps or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API, but agents can't use them.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the ones that change SMC. A workflow can also run them, including a workflow that an agent starts.

A workflow published as an Agent Builder tool doesn't ask for confirmation by default. Before you give such a tool to an agent, set its **Require user confirmation** option to **Always**. The option applies only in Agent Builder conversations. Clients of the Agent Builder MCP server can still run the workflow without confirmation.

To allow reads only, enable only the read actions on the connector, and give it an API key with the **Read** usage.
::::

`listFirewalls`
:   List the firewalls that SMC manages. Optional inputs: `status` (`Operational`, `Provisioned` for a firewall that has never connected, `Disconnected`, `Critical`, or `Non-Critical`), `limit`, and `offset`. Returns `uuid`, `name`, `status`, `ipAddress`, `version`, `model`, `serial`, `ha`, `confRevision`, `lastActivity`, and `comment` for each firewall.

`getFirewall`
:   Get the supervision information of one firewall, such as its status, health indicators, license, and high availability details. It doesn't include the filter rules, which `listFilterRules` returns. Required input: `name`.

`listObjects`
:   List the network objects of one type. Required input: `objectType` (`hosts`, `networks`, `ranges`, `fqdns`, or `groups`). Optional inputs: `search`, `limit`, and `offset`. `search` keeps the objects whose name, comment, address, or UUID contains the text. Write an address the way SMC stores it. The search doesn't find the networks and ranges that contain an address, and doesn't search the members of a group. Groups have their members in `elements`.

`createHost`
:   Create a host object for one address. Required inputs: `name`, up to 255 characters, and `address`, a single IPv4 or IPv6 address. Stormshield doesn't allow spaces or any of ``! " # , = @ [ \ | ] /`` in the name. Optional input: `comment`, up to 255 characters. Leave out `"`, `<`, `>`, and tabs, which Stormshield doesn't allow in comments. Returns the object that SMC created. The object blocks nothing until it's in a group that a rule uses, and the configuration is deployed.

`addGroupMembers`
:   Add objects to an object group. Required inputs: `group`, the name or UUID of the group, and `members`, the names of 1 to 1,000 existing objects. A domain name (FQDN) object can't be in a group. The other members of the group don't change. Returns the group with all its members.

`removeGroupMembers`
:   Remove objects from an object group. Takes the same inputs as `addGroupMembers`. The other members of the group don't change, and the objects aren't deleted. Returns the group with its remaining members.

`listFolders`
:   List the folders that organize the firewalls. Optional inputs: `limit` and `offset`. Returns `uuid`, `name`, `parentFolder`, and `firewalls` for each folder. The root folder has no `parentFolder`.

`listFilterRules`
:   List the filter rules of one folder or one firewall, in order. Required inputs: `ownerType` (`folder` or `firewall`) and `owner`, its name or UUID. Optional inputs: `object`, `limit`, and `offset`. `object` keeps the rules that have this object, such as a block group, in their source or destination. Enter its full name or its UUID. Returns the settings of each rule, with `index`, its place in the whole list, and `priority` for the rules of a folder. The rules that a firewall inherits from its folders aren't in its own list. Refer to [Order of the filter rules](#stormshield-smc-rule-order).

`createFilterRule`
:   Create a filter rule in a folder or on one firewall. The rule applies to every port and protocol. Required inputs: `ownerType`, `owner`, `name`, `action`, and at least one of `sources` and `destinations`. Returns the rule that SMC created.

    * `action`: `block` drops the traffic without telling the sender, `reset` also tells the sender, and `pass` allows the traffic.
    * `sources` and `destinations`: Lists of 1 to 100 existing objects, each with only its `uuid` and `name`, from `listObjects`. Compare the full name, because `search` can return several objects. When you leave one of them out, the rule applies to any source or any destination.
    * `position`: Optional. `first`, `last`, or the UUID of an existing rule, which then moves down. For a folder, also enter the `priority` of this existing rule. The default is `last`.
    * `priority`: Optional, for a folder only. `high` or `low`. The default is `high`.
    * `enabled`: Optional. Set it to `false` to create the rule without using it.
    * `logLevel`: Optional. `log` writes the traffic that matches the rule to the filter logs. `minor` and `major` raise an alarm of this level.
    * `comment`: Optional, up to 1,000 characters. Leave out `"`, `<`, and `>`, which Stormshield doesn't allow in the comment of a rule.

`deleteFilterRule`
:   Delete a filter rule. Required input: `uuid`, from `listFilterRules` or `createFilterRule`. SMC also deletes a NAT rule or a separator if you enter its UUID.

`deployConfiguration`
:   Deploy the configuration to firewalls. Required input: `firewalls`, the names or UUIDs of 1 to 500 firewalls. Optional input: `comment`, up to 1,000 characters, saved in the deployment history. Returns the `revision` of the deployment. The deployment continues after the action ends. To check its result, run `getDeploymentStatus`.

`getDeploymentStatus`
:   Get the state of the ongoing deployment, or of the last one. Returns `user`, `deploymentStartTime`, `comment`, `summary` (the number of firewalls in each state), and `firewalls`. The `state` of each firewall is `ongoing`, `success`, `error`, `warning`, `postponed`, or `reboot_required`, with the `error` or `warning` message. The list can also contain firewalls that are still `postponed` or `reboot_required` after an earlier deployment.

`listFirewalls`, `listObjects`, `listFolders`, and `listFilterRules` return one page per call, with `total`, `truncated`, and `items`. `limit` accepts 1 to 100 and is 25 by default. When `truncated` is `true`, call the action again with `offset` increased by `limit`.

### Order of the filter rules [stormshield-smc-rule-order]

A firewall uses the first rule that matches the traffic. It reads the rules in this order:

1. Its implicit rules, which allow access to its own services, such as the SSL VPN and the web administration. `listFilterRules` doesn't return them.
2. The high priority rules of its folders, from the root folder down to its own folder.
3. Its own rules, with those of the SMC rule sets assigned to it. Because `listFilterRules` might leave out the rules of a rule set, check them in the filter rules of the firewall in the SMC interface.
4. The low priority rules of its folders, from its own folder up to the root folder.
5. The local policy of the firewall, which SMC doesn't manage and `listFilterRules` doesn't return.

The rule actions `decrypt` and `deleg` are exceptions to the first match. After a `decrypt` rule, the firewall goes on to the next rule. After a `deleg` rule, it skips the other SMC rules and goes to the local policy.

To block addresses on all the firewalls below a folder, create the rule in this folder with `priority` set to `high` and `position` set to `first`. The high priority rules of the folders above it still come first. Check that none of them allows the traffic. A filter rule doesn't block the traffic that an implicit rule allows. To block it, an administrator has to turn off the implicit rule on the firewall and replace it with explicit rules.

To find out whether a rule uses a block group, run `listFilterRules` with the group in `object`, for the firewall and for each of its folders. The rule can also use a larger group that contains this one. When `fromSrcOperator` or `toDestOperator` is `!`, the rule applies to every address except the objects on that side.

## Workflow example [stormshield-smc-workflow-example]

This workflow adds an address to a block group, deploys the configuration to one firewall, and shows the result after one minute.

```yaml
name: Stormshield SMC documentation example
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        address:
          type: string
        group:
          type: string
        firewall:
          type: string
      required:
        - address
        - group
        - firewall
steps:
  - name: create_host
    type: stormshield_smc.createHost
    connector-id: <connector-id>
    with:
      name: "blocked-{{ inputs.address }}"
      address: "{{ inputs.address }}"
      comment: "Created by an Elastic workflow"
    on-failure:
      continue: true

  - name: add_to_group
    type: stormshield_smc.addGroupMembers
    connector-id: <connector-id>
    with:
      group: "{{ inputs.group }}"
      members:
        - "blocked-{{ inputs.address }}"

  - name: deploy
    type: stormshield_smc.deployConfiguration
    connector-id: <connector-id>
    with:
      firewalls:
        - "{{ inputs.firewall }}"
      comment: "Elastic workflow {{ execution.id }}"

  - name: wait_for_deployment
    type: wait
    with:
      duration: 1m

  - name: read_deployment
    type: stormshield_smc.getDeploymentStatus
    connector-id: <connector-id>
    with: {}

  - name: log_deployment
    type: console
    with:
      message: >-
        Deployment "{{ steps.read_deployment.output.comment }}":
        {{ steps.read_deployment.output.firewalls | json }}
```

When `create_host` fails, the workflow continues, so that it can use an object named `blocked-<address>` that already exists. The workflow doesn't check the address of that object. To verify it, run `listObjects`. If no object has this name, the workflow stops at `add_to_group` and deploys nothing.

If `comment` is the one that this workflow sent and the `state` of a firewall is `success`, SMC has deployed the configuration to that firewall. The firewall blocks the address only if a blocking rule uses the group and no rule above it allows the traffic. If the state is still `ongoing`, run `getDeploymentStatus` again later. A different comment means that another deployment started in the meantime.

To lift the block, run `removeGroupMembers` with the same group and object, and then `deployConfiguration`.

## Usage notes [stormshield-smc-usage-notes]

* A change to a group or a rule stays pending until the next deployment, which another SMC administrator can start before your workflow does. If a change needs approval, get it before you make the change, not only before you deploy it. To cancel an addition before it's deployed, run `removeGroupMembers` or `deleteFilterRule`.
* A blocking rule can also stop the traffic between SMC, {{kib}}, and the firewalls. Check its sources and destinations before you deploy it.
* The firewall compares the addresses of a rule before address translation (NAT). To block traffic from the internet to a published server, use an object with its public address as the destination.
* `createFilterRule` creates a new rule each time it runs. To avoid duplicates, look for the rule with `listFilterRules` first.
* A change to a group also applies to the NAT rules and VPN topologies that use the group.
* SMC can confirm a change without returning the changed object. The action output is then `{}`.
* SMC runs one deployment or SNS CLI script at a time. If another one is running, `deployConfiguration` fails. Run the action again later.
* A disconnected firewall has the state `postponed`, and gets the configuration when it connects again. Until then, it doesn't block the address.
* A firewall with the state `reboot_required` needs a restart to finish the deployment. The connector doesn't restart firewalls.
* Enter an IPv4 address in its IPv4 form, such as `203.0.113.10`, and not as `::ffff:203.0.113.10`.
* SMC returns each complete list in one response, even when you set `limit`, and {{kib}} refuses a response over 1 MB by default. On a server with several hundred firewalls or rules, or several thousand objects, the list actions can fail with `maxContentLength size of 1048576 exceeded`. In a workflow, raise the limit of the step with `max-step-size`, for example `10mb`.

  {applies_to}`stack: preview 9.7` To raise the limit for every connector, set [`xpack.actions.maxResponseContentLength`](/reference/configuration-reference/alerting-settings.md#action-settings).
