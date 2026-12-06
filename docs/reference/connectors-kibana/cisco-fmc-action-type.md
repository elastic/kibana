---
navigation_title: "Cisco Secure Firewall Management Center"
type: reference
description: "Use the Cisco Secure Firewall Management Center connector to block addresses with network groups and access rules, review staged changes, and deploy them to managed firewalls."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Cisco Secure Firewall Management Center connector [cisco-fmc-action-type]

The Cisco Secure Firewall Management Center (FMC) connector calls the REST API of an on-premises FMC that you host yourself. It creates network objects, adds and removes members of network groups, creates access control rules, and deploys the staged changes to the firewalls that FMC manages. It also reads managed devices, access control policies and rules, security zones, network groups and objects, staged changes, and deployment tasks, so you can confirm a change. It signs in with the username and password of an FMC user.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data. The actions that change FMC aren't available to agents: run them as workflow steps or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{warning}
`deployToDevices` pushes every staged change in FMC to live firewalls, including changes other administrators made, and can interrupt traffic. The connector can do anything the roles of its FMC user allow. Use a dedicated FMC user with only the roles of the actions you need.
::::

## Prerequisites [cisco-fmc-prerequisites]

* An on-premises FMC with the REST API enabled (**System** → **Configuration** → **REST API Preferences**), reachable over https from {{kib}}. With {{serverless-full}}, the FMC must be reachable from the internet. The cloud-delivered FMC isn't supported.
* For blocking, a network group that an access control rule of the deployed policy already uses, or a policy to which you add a rule with `createAccessRule`. The connector doesn't check that a group is used by a rule.

## Create connectors in {{kib}} [define-cisco-fmc-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cisco-fmc-api-credentials]

1. In FMC, go to **System** → **Users** and create a user only for this connector. When the same user signs in again, FMC ends the earlier session, so don't share the user with the FMC web interface, other tools, or another connector. Each {{kib}} node signs in on its own, so with several {{kib}} nodes a write can fail with HTTP 401 when another node has just signed in. Run it again.
2. Give the user the roles of the actions you plan to use. [Required permissions](#cisco-fmc-permissions) lists them.
3. Copy the username and password into the connector.

### Connector configuration [cisco-fmc-connector-configuration]

Cisco Secure Firewall Management Center connectors have the following configuration properties:

FMC URL
:   The address of your FMC with `https` and no path, for example `https://fmc.example.com`. The connector adds the API path and ignores any path you add. A port, such as `:8443`, is kept. Only https is accepted.

Username
:   The FMC user the connector signs in as.

Password
:   The password of that user.

CA certificate (PEM)
:   Optional. The PEM certificate of the CA that signed the FMC certificate. FMC often uses a self-signed certificate, which fails the connection until you paste it here or turn off verification.

Verification mode
:   Optional. `full` checks the certificate and the host name, `certificate` checks only the certificate, and `none` turns off verification (not recommended). When you leave it empty, the {{kib}} TLS settings apply, which verify the certificate by default.

The connector signs in at `/api/fmc_platform/v1/auth/generatetoken` with HTTP Basic authentication and sends the access token FMC returns on every request. By default the actions use the domain of the sign-in, usually **Global**. On an FMC with several domains, pass `domainUUID` to an action to use another domain. Every action accepts `domainUUID`. When the FMC sign-in returns no domain, the actions fail until you pass it.

### Connector networking configuration [cisco-fmc-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. The FMC host must be in the {{kib}} allowed hosts list (`xpack.actions.allowedHosts`).

### Test connectors [cisco-fmc-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test signs in to FMC and reads its server version. It confirms the URL, the certificate settings, the credentials, and access to the REST API. If the test times out instead of failing with an error, check the username first: for an unknown user, FMC can keep the sign-in waiting past the {{kib}} request timeout instead of answering 401.

## Connector actions [cisco-fmc-connector-actions]

The connector has the following actions. Agents can't use `createNetworkObject`, `addToNetworkGroup`, `removeFromNetworkGroup`, `createAccessRule`, or `deployToDevices`, because they change the firewall configuration.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action of the connector, including the ones that change FMC. A workflow can also run them. To keep these actions from running, give the FMC user read-only roles.
::::

`listDevices`
:   Lists the devices FMC manages: `id` and `name`, and the model, software version, and policies with `expanded: true`.

`listDeployableDevices`
:   Lists the devices with staged changes that aren't deployed yet. With `expanded: true`, each item has `device` (`id` and `name`), `version`, `canBeDeployed`, and `isDeploying`. Pass the `version` unchanged to `deployToDevices`. An empty list means nothing is staged. `groupDependency: true` also lists devices whose changes depend on group policies.

`getPendingChanges`
:   Lists the staged changes of one device (`deviceId`): the changed entity (`entityName`, `entityType`, and `entityUUID`), the change (`ADD`, `UPDATE`, or `DELETE`), and who made it. The result also has the `deviceId`. FMC applies `filter` only with `expanded: true`.

`getDeploymentStatus`
:   Reads one FMC task by `taskId`, such as the task that `deployToDevices` returns: `id`, `taskType`, `status`, `message`, and `subTasks`, as FMC returns them. FMC documents no list of status values, so the connector returns the status text unchanged. Call it again after a wait until the status shows that the deployment ended.

`listAccessPolicies`
:   Lists access control policies: `id` and `name`, or the full policy with `expanded: true`. `name` returns only the policy with that exact name.

`getAccessRules`
:   Lists the access rules of one policy (`policyId`). With `expanded: true`, each rule has its action, enabled state, networks, and zones. The result also has the `policyId`.

`listSecurityZones`
:   Lists security zones: `id` and `name`, and `interfaceMode` with `expanded: true`. Use the IDs as `sourceZoneIds` or `destinationZoneIds` of `createAccessRule`.

`getNetworkGroup`
:   Reads one network group by `groupId`: `id`, `name`, `description`, `overridable`, the member `objects` (`id`, `type`, and `name`), and the `literals` (`type` and `value`). `description` and `overridable` are `null` when FMC doesn't return them.

`getNetworkObject`
:   Reads one network object by `objectType` (`host`, `network`, `range`, or `fqdn`) and `objectId`: `id`, `name`, `type`, `value`, and `dnsResolution` for an FQDN object.

`createNetworkObject`
:   Creates a network object and returns its `id`, `name`, `type`, and `value`. Not available to agents.

    * `objectType` is `host` (one IPv4 or IPv6 address), `network` (a CIDR), `range` (`start-end`, two addresses of the same family), or `fqdn` (a domain name with at least one dot, not an IP address). The connector rejects a `value` that doesn't match the `objectType`. FMC also rejects a `network` with an IPv4 `/32` (use `host`) and a `range` whose start isn't lower than its end.
    * `dnsResolution` (`IPV4_ONLY`, `IPV6_ONLY`, or `IPV4_AND_IPV6`) is accepted only for `fqdn`. The connector sends `IPV4_AND_IPV6` when you omit it.
    * `name` takes up to 64 characters and the optional `description` up to 1,024, the FMC limits. `overridable` is optional.
    * FMC names are unique per object type: a duplicate name fails with the FMC error, and nothing is created.

`addToNetworkGroup`
:   Adds one member to a network group: a network object (`objectId` with its `objectType`, one of `Host`, `Network`, `Range`, `FQDN`, or `NetworkGroup`) or a literal IPv4 or IPv6 address or CIDR (`literalValue`). Give exactly one of `objectId` or `literalValue`. `objectType` is required with `objectId` and not accepted with `literalValue`. It uses the FMC spelling (`Host`), unlike the lowercase `objectType` of `getNetworkObject` and `createNetworkObject`. A CIDR is added as a network, an address as a host. Other values, such as a range or a domain name, are rejected. Returns `id`, `name`, `objects`, `literals`, and `alreadyMember`. Not available to agents.

    FMC has no call that adds one member, so the connector reads the group and writes the whole group back. FMC offers no version check on this write, so a change that someone else makes between the read and the write can be lost. A read right after a write can still show the old members, so two quick changes to the same group can undo each other, and the second change still reports success. Change one group one step at a time: don't run `addToNetworkGroup` or `removeFromNetworkGroup` on the same group in parallel or back to back, for example in a loop. After a change, wait a few seconds and confirm it with `getNetworkGroup` before the next one. The action returns the members that FMC wrote. When the member is already in the group, nothing is written and `alreadyMember` is `true`. An address and the same address with `/32` (IPv4) or `/128` (IPv6) count as one literal, an IPv6 address matches in any spelling, and an object ID matches in any letter case.

`removeFromNetworkGroup`
:   Removes one member (exactly one of `objectId` or `literalValue`, without `objectType`) from a network group, the same way, so the note on quick changes to one group applies too: it reads the group and writes it back without the member. Returns `id`, `name`, `objects`, `literals`, and `removed`. The object itself isn't deleted. Not available to agents.

    When the member isn't in the group, nothing is written and `removed` is `false`. The action fails without writing when removing the member would leave the group empty.

`createAccessRule`
:   Creates an access rule in a policy (`policyId`), for example a `BLOCK` rule whose source or destination is a network group, and returns the rule `id`, `name`, `action`, and `metadata.ruleIndex`. Not available to agents.

    * `name` takes up to 50 characters, the FMC limit.
    * `action` is `ALLOW`, `TRUST`, `BLOCK`, `MONITOR`, `BLOCK_RESET`, `BLOCK_INTERACTIVE`, or `BLOCK_RESET_INTERACTIVE`.
    * `sourceNetworkIds` and `destinationNetworkIds` take network references, each with the object's `id` and its FMC `type` (`Host`, `Network`, `Range`, `FQDN`, or `NetworkGroup`), for example `{ "id": "005056B9-1A2B-0ed3-0000-004294967346", "type": "NetworkGroup" }` for a network group. FMC drops a reference without its type, so the type is required. A rule without source and destination networks matches all traffic, so a `BLOCK` rule without them blocks everything after you deploy it.
    * `sourceZoneIds` and `destinationZoneIds` take security zone IDs from `listSecurityZones`.
    * Optional `enabled`, `logBegin`, `logEnd`, and `sendEventsToFMC` are sent only when you set them. `logBegin` or `logEnd` need `sendEventsToFMC: true`, because FMC rejects logging without an event destination, and `sendEventsToFMC: true` needs `logBegin` or `logEnd`. FMC rejects `logEnd: true` with the action `BLOCK`.
    * Rule order matters: `section` (`mandatory` or `default`) and `insertBefore` or `insertAfter` (a rule index such as `metadata.ruleIndex`, where 1 is the first rule, not a rule ID; not both) place the rule. An index counts over the whole policy, and FMC ignores `section` when you give one. Put a block rule above the broader allow rules it overrides.

`deployToDevices`
:   Deploys all staged changes to the devices in `deviceIds` (1 to 50 per call, a limit of the connector) and returns the deployment request with the task ID in `metadata.task.id`. Follow the task with `getDeploymentStatus`. Not available to agents.

    * `version` must be the value that `listDeployableDevices` returned. FMC rejects a stale version: list the devices again and use the new value. The connector sends one `version` for all the devices, so deploy devices that show different `version` values in separate calls.
    * `forceDeploy` (deploy even when FMC sees no changes) and `ignoreWarning` (deploy even when FMC reports warnings) are `false` by default.
    * `deploymentNote` is saved with the deployment, up to 512 characters.

### Examples [cisco-fmc-examples]

The following examples show the input and the result of blocking steps on FMC 7.7. IDs are placeholders, and the results are shortened: `createNetworkObject` and `createAccessRule` return more fields, such as `metadata`.

`createNetworkObject` with `{ "objectType": "host", "name": "blocked-host", "value": "192.0.2.11" }` returns:

```json
{
  "id": "<host-id>",
  "name": "blocked-host",
  "type": "Host",
  "value": "192.0.2.11",
  "overridable": false
}
```

`addToNetworkGroup` with `{ "groupId": "<networkgroup-id>", "objectId": "<host-id>", "objectType": "Host" }` returns the members that FMC wrote:

```json
{
  "id": "<networkgroup-id>",
  "name": "soar-blocklist",
  "objects": [{ "id": "<host-id>", "type": "Host", "name": "blocked-host" }],
  "literals": [{ "type": "Host", "value": "192.0.2.250" }],
  "alreadyMember": false
}
```

`createAccessRule` with `{ "policyId": "<accesspolicy-id>", "name": "soar-block-blocklist", "action": "BLOCK", "enabled": false, "destinationNetworkIds": [{ "id": "<networkgroup-id>", "type": "NetworkGroup" }] }` returns:

```json
{
  "id": "<accessrule-id>",
  "name": "soar-block-blocklist",
  "action": "BLOCK",
  "enabled": false,
  "destinationNetworks": {
    "objects": [
      { "type": "NetworkGroup", "overridable": false, "name": "soar-blocklist", "id": "<networkgroup-id>" }
    ]
  },
  "metadata": { "ruleIndex": 20 }
}
```

### Behavior of the actions [cisco-fmc-action-behavior]

* **Staged changes.** `createNetworkObject`, `addToNetworkGroup`, `removeFromNetworkGroup`, and `createAccessRule` only stage a change in FMC. Nothing reaches a firewall until `deployToDevices` runs.
* **Pagination.** The list actions return one page per call with `items` and `paging` (`offset`, `limit`, `count`, and `pages`). The connector accepts a `limit` of 1 to 1,000. The FMC REST API documentation states that FMC returns 25 items per page when you omit `limit`, and up to 1,000 with it. To read the next page, call the action again with `offset` increased by `limit`. Without `expanded: true`, FMC returns only `id`, `name`, and `type` of each item. A large `limit` with `expanded: true` returns a large result, so use a small `limit`.
* **Identifiers.** `groupId`, `objectId`, `policyId`, `deviceId`, `taskId`, `domainUUID`, and the IDs in the lists are FMC IDs in the 8-4-4-4-12 hexadecimal form.
* **Sessions and errors.** The connector keeps the FMC session in memory only and refreshes it before the access token expires. A failed request fails the action with the HTTP status and the description that FMC returned, cut at 300 characters. The connector doesn't retry, except that a read that gets a 401, because FMC ended the session, is sent once more after a new sign-in. A write that gets a 401 is not repeated. The FMC REST API documentation states that FMC answers 429 when a client exceeds its request limits or another write to the same device is running: run the action again later.

## Required permissions [cisco-fmc-permissions]

The FMC user needs a role with the permissions in the following table.

| Action | Permissions |
| --- | --- |
| Connection test | REST API access |
| `listDevices` | Device Management (view) |
| `listDeployableDevices`, `getPendingChanges`, `getDeploymentStatus` | Deploy Configuration to Devices (view) |
| `deployToDevices` | Deploy Configuration to Devices, plus view rights on the policies and devices |
| `listAccessPolicies`, `getAccessRules` | Access Control Policy (view) |
| `createAccessRule` | Access Control Policy (modify) |
| `listSecurityZones`, `getNetworkGroup`, `getNetworkObject` | Object Manager (view) |
| `createNetworkObject` | Object Manager (modify) |
| `addToNetworkGroup`, `removeFromNetworkGroup` | Object Manager (modify), and view to read the group first |
