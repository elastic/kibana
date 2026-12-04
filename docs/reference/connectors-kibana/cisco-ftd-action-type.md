---
navigation_title: "Cisco FTD"
type: reference
description: "Use the Cisco FTD connector to block IP addresses and manage access rules, network objects, network groups, and deployments on a Cisco FTD device managed by Device Manager."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Cisco FTD connector [cisco-ftd-action-type]

The Cisco FTD connector lets you block IP addresses and manage access rules, network objects, network groups, and deployments on a Cisco Secure Firewall Threat Defense (FTD) device that is managed locally by Firewall Device Manager. It uses the Device Manager REST API (version 6) of the device. It works with physical and virtual FTD devices that you run yourself (on premises or in your own cloud account). It doesn't work with devices managed by Firewall Management Center.

You can use this connector in **Agent Builder** and **Workflows**.

Every change the connector makes is staged in the device's pending configuration. It's enforced only after a deployment runs, for example, with the `deploy` action. Agents can't run `deploy`, so a person or a workflow has to deploy the changes an agent stages.

## Prerequisites [cisco-ftd-prerequisites]

Before you create a Cisco FTD connector:

- You need an Elastic Enterprise subscription (or an Elastic serverless project).
- The device must be managed locally by Firewall Device Manager.
- {{kib}} must reach the device management interface over HTTPS.
- You need a Device Manager account with API access. Cisco documents the `admin` user account for the REST API.

## Create connectors in {{kib}} [define-cisco-ftd-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cisco-ftd-api-credentials]

1. Note the device management address, the username, and the password.
2. Optional: export the device certificate (or the certificate authority (CA) certificate that signed it) in Privacy-Enhanced Mail (PEM) format for the **CA certificate (PEM)** field.

### Connector configuration [cisco-ftd-connector-configuration]

Cisco FTD connectors have the following configuration properties:

Device address
:   The `https` address of the device management interface: host name or IP address, with a port when it isn't 443 (for example, `https://ftd.example.com`). Don't include a path. The connector adds the API path itself.

Username
:   The Device Manager account the connector signs in with.

Password
:   The password of that account.

CA certificate (PEM)
:   Optional. The certificate {{kib}} trusts for the device, in PEM format. Device Manager uses a self-signed certificate by default: paste that certificate here.

Verification mode
:   How {{kib}} verifies the device certificate: `full` (default) checks the certificate and the host name, `certificate` checks only the certificate, and `none` turns verification off. Use `certificate` when you reach the device by an address that isn't in its certificate, for example, its IP address.

### Connector networking configuration [cisco-ftd-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the host of the device management interface.

### Test connectors [cisco-ftd-connector-test]

You can test a connector when you create or edit it in {{kib}}. The test signs in to the device and reads one access policy. It checks the address, the certificate settings, and the credentials.

## Connector actions [cisco-ftd-connector-actions]

Agents in Agent Builder can use the read actions, `blockIp`, `createNetworkObject`, and `createNetworkGroup`. The other actions aren't available to agents. You can run them from Workflows and with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change the device configuration. A workflow can also run them, including a workflow that an agent starts.

To keep these actions from running, enable only the read actions on the connector.
::::

### Read actions [cisco-ftd-read-actions]

`listAccessPolicies`
:   Lists the access policies of the device (Device Manager normally has one). Returns `items` and `paging`. Use an `id` as `parentId` for the access rule actions. Optional inputs: `offset`, `limit`, and `filter`.

`listAccessRules`
:   Lists the rules of one access policy in policy order. Required input: `parentId`. Optional inputs: `offset`, `limit`, `filter` (for example, `name:block-198.51.100.7`), and `includeHitCounts`.

`listNetworkObjects`
:   Lists network objects (hosts, networks, ranges, and fully qualified domain names (FQDNs)). Optional inputs: `offset`, `limit`, and `filter`, for example, `name:block-198.51.100.7` or `subType:HOST`.

`listNetworkGroups`
:   Lists network groups and their member references. Optional inputs: `offset`, `limit`, and `filter`, for example, `name:blocked-hosts`.

`listInterfaces`
:   Lists the device interfaces. `type` selects the list: `physical` (default), `subinterface` (the virtual LAN (VLAN) subinterfaces of the physical interface given in `parentInterfaceId`), or `bridgegroup`. Optional inputs: `offset`, `limit`, and `filter`. EtherChannel, VLAN, and virtual tunnel interfaces aren't listed.

`getDeploymentStatus`
:   Gets one deployment job by the ID that `deploy` returned. Required input: `deploymentId`. The `state` is returned as the device reports it: `QUEUED` or `DEPLOYING` means the job is still running, and `DEPLOYED`, `DEPLOY_FAILED`, or `DEPLOY_TIMEOUT` means it has finished.

### Change actions [cisco-ftd-change-actions]

`blockIp`
:   Blocks one IPv4 or IPv6 address. Creates a `HOST` network object and a `DENY` access rule that uses it as source (or destination, with `direction`) at the top of the access policy.

    Required input: `ip`. Optional inputs: `parentId` (default: the first access policy), `direction` (`source` by default), and `ruleName` (default `block-<ip>`, used for the object and the rule).

    The device refuses `:` in names, so an IPv6 address is written with `-`, for example, `block-2001-db8--7`. When the object and the rule already exist, nothing is created and `alreadyBlocked` is `true`. The action fails before it creates anything when a `DENY` rule of that name doesn't block the address in the requested direction. The action fails before it creates anything when `parentId` doesn't exist.

    The rule sits above every other rule, so don't block the addresses of key services, such as management or Security Information and Event Management (SIEM) systems.

`unblockIp`
:   Reverses `blockIp`. Deletes the `DENY` rule named `ruleName` (default: the `blockIp` default name) and then the network object of that name. Required input: `ip`. Optional inputs: `parentId` and `ruleName`. `notFound` lists what the action didn't find. The action fails before it deletes anything when `parentId` doesn't exist. The action also fails before it deletes anything when the object of that name holds another address, or when the rule doesn't use that object. Not available to agents.

`createAccessRule`
:   Creates a `PERMIT`, `TRUST`, or `DENY` access rule from network object or group references. Required inputs: `parentId`, `name` (up to 128 characters), `ruleAction`, and `sourceNetworks` or `destinationNetworks` (up to 50 references each). Optional inputs: `eventLogAction` and `at`. With `at` set to `0`, the rule goes first. Without `at`, the rule goes last. Not available to agents.

`deleteAccessRule`
:   Deletes an access rule. Required inputs: `parentId` and `ruleId`. The action fails when the ID doesn't exist. Not available to agents.

`createNetworkObject`
:   Creates a network object. Required inputs: `name` (up to 128 characters), `subType` (`HOST`, `NETWORK`, `RANGE`, or `FQDN`), and `value` (up to 255 characters). Optional inputs: `description` (up to 200 characters) and, for `FQDN` only, `dnsResolution`. The device refuses a name it already has.

`deleteNetworkObject`
:   Deletes a network object by ID. Required input: `objectId`. The device refuses to delete an object that a rule or group still uses. The action fails when the ID doesn't exist. Not available to agents.

`createNetworkGroup`
:   Creates a network group. Required inputs: `name` (up to 128 characters) and `objectIds` (1 to 100 network object IDs). The device refuses an empty group. Optional input: `description` (up to 200 characters). The device refuses a name it already has.

`deleteNetworkGroup`
:   Deletes a network group by ID. Its member objects are kept. Required input: `groupId`. The device refuses to delete a group that a rule still uses. The action fails when the ID doesn't exist. Not available to agents.

`addToNetworkGroup`
:   Adds a network object to a network group without editing any rule. Required inputs: `groupId` and `objectId`. Optional input: `objectName`, the name of the object, sent in the member reference. When the object is already a member, nothing is sent and `unchanged` is `true`. Not available to agents.

`removeFromNetworkGroup`
:   Removes a network object from a network group without editing any rule. Required inputs: `groupId` and `objectId`. When the object isn't a member, nothing is sent and `unchanged` is `true`. The device refuses to remove the last member because a group can't be empty. Not available to agents.

`deploy`
:   Deploys all pending changes on the device, including changes made by other administrators, and returns the deployment job (`id` and `state`) without waiting for the deployment to finish. Use `getDeploymentStatus` to follow it. Not available to agents.

The change actions return `deployRequired: true` when they stage a change.

### Paging [cisco-ftd-paging]

The list actions return one page per call: the device's `items` and its `paging` object. `offset` starts at `0` and `limit` accepts 1 to 1,000 (the device default is 10). To read the next page, add `limit` to `offset`. A page with fewer items than `limit` is the last page. A full page can also be the last one: check `paging`.

A `filter` has the form `{key}{operator}{value}`, with clauses joined by `;`, up to 256 characters. The operators are `:` (equals, not case-sensitive), `!` (not equals), and `~` (contains). Full-text search is `fts~{text}` and can't be combined with other keys. The device answers an unknown key with HTTP 400.
