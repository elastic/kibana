---
navigation_title: "F5 BIG-IP"
type: reference
description: "Use the F5 BIG-IP connector to block IP addresses on AFM address lists, take LTM pool members offline, and add WAF IP exceptions on a BIG-IP device."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# F5 BIG-IP connector [f5-big-ip-action-type]

The F5 BIG-IP connector lets you work with a self-managed (on-premises) BIG-IP device through its iControl REST API. You can read and change Advanced Firewall Manager (AFM) address lists to block and unblock IP addresses, read the rules of AFM firewall policies, read Local Traffic Manager (LTM) pools and pool members, force a member offline or back online, and read and add IP address exceptions to Application Security Manager (ASM) web application firewall (WAF) security policies and apply those policies.

The connector signs in with the username and password of a BIG-IP user account. {{kib}} signs in once and shares that session across all the actions of the connector, so actions don't each open a session on BIG-IP, which limits the active sessions of a user. {{kib}} signs in again after 15 minutes, before the session expires on BIG-IP after 20 minutes. Actions that start at the same time before a session exists can each sign in once.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use the actions that read data, `blockIp`, `disablePoolMember`, and `enablePoolMember`. The actions marked **Not available to agents** below aren't offered to agents: run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, if the BIG-IP account has the role for it. A workflow can also run them, including a workflow that an agent starts.

To keep these actions from running, enable only the read actions on the connector. For a connector that only agents should use, also give it a BIG-IP account with the Guest role, which can run only the read actions. [Required permissions](#f5-big-ip-permissions) lists the role of each action.
::::

## Prerequisites [f5-big-ip-prerequisites]

BIG-IP is a product you host yourself, so the management interface of the device must be reachable over the network from {{kib}}.

* The address list and firewall actions need the AFM module, the pool actions need LTM, and the WAF actions need Advanced WAF or ASM. Each module must be provisioned on the device.
* `blockIp` adds an address to an existing address list. The block has an effect only when a deny (drop or reject) rule of an enforced firewall policy references that list. The connector doesn't create the policy or the rule. Use `listFirewallRules` to check the rule.

## Create connectors in {{kib}} [define-f5-big-ip-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [f5-big-ip-api-credentials]

1. In the BIG-IP Configuration utility, go to **System** → **Users** → **User List** and create a user for the connector.
2. Give the user the role that covers the actions you plan to use, on the partitions the connector works in. [Required permissions](#f5-big-ip-permissions) lists the role of each action.
3. Sign in once as the new user and change its password. BIG-IP expires the initial password of a user that an administrator creates, and the connector can't sign in until the password is changed.
4. Copy the username and password into the connector.

#### Required permissions [f5-big-ip-permissions]

Use a dedicated BIG-IP user for the connector, with only the role its actions need. The user needs a role on the partitions of the objects the connector reads or changes:

| Action | Role |
| --- | --- |
| Connection test, `getDeviceInfo`, `listAddressLists`, `getAddressList`, `listFirewallRules`, `listPools`, `listPoolMembers`, `getPoolMemberStatus`, `listAsmPolicies`, `listAsmIpExceptions` | Guest |
| `createAddressList`, `blockIp`, `unblockIp` | Firewall Manager, Resource Administrator, or Administrator |
| `disablePoolMember`, `enablePoolMember` | Operator, Resource Administrator, or Administrator |
| `addAsmIpException`, `applyAsmPolicy` | Web Application Security Administrator, Resource Administrator, or Administrator |

Every role in the table can also run the read actions. Resource Administrator covers every action of the connector.

### Connector configuration [f5-big-ip-connector-configuration]

F5 BIG-IP connectors have the following configuration properties:

BIG-IP management URL
:   The https address of the management interface of the device, for example `https://bigip.example.com` or `https://bigip.example.com:8443`. Don't include a path: the connector adds the API path. Only https is accepted. One connector manages one device.

Username
:   The BIG-IP user the connector signs in as.

Password
:   The password of that user.

CA certificate (PEM)
:   Optional. The PEM CA certificate that signed the certificate of the management interface. BIG-IP uses a self-signed certificate by default.

Verification mode
:   Optional. How the connector verifies the certificate of the management interface: `full` verifies the certificate and the hostname, `certificate` verifies the certificate only, and `none` turns off verification. When you leave it empty, the {{kib}} setting `xpack.actions.ssl.verificationMode` applies, which is `full` by default. For a self-signed certificate, upload its CA certificate in **CA certificate (PEM)** or set the mode to `none`.

### Connector networking configuration [f5-big-ip-connector-networking-configuration]

{applies_to}`stack: preview 9.7` Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. If you use the `xpack.actions.allowedHosts` setting, add the host of the management URL to it.

{applies_to}`serverless: preview` The management interface must be reachable from the internet. If its certificate isn't publicly trusted, upload its CA certificate in **CA certificate (PEM)**.

### Test connectors [f5-big-ip-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test signs in, or uses the session the connector already has, and reads the device list. A test of a connector that isn't saved yet signs in and ends its session. It confirms the URL, the certificate settings, the username and password, and that the password isn't expired. The result names the hostname and software version of the device.

## Connector actions [f5-big-ip-connector-actions]

The F5 BIG-IP connector exposes the following actions. `partition` is the administrative partition of an object and defaults to `Common`. Names are case-sensitive. For `getPoolMemberStatus`, `disablePoolMember`, and `enablePoolMember`, set `memberPartition` when the member's node is in another partition than the pool, for example a pool in `Tenant_A` with a node in `Common`. The member's `fullPath` in `listPoolMembers` shows that partition. `memberPartition` defaults to `partition`.

`listAddressLists`
:   Lists the AFM firewall address lists with their addresses. `select` limits the returned properties, for example `name,fullPath,addresses`. Returns `items`, `totalItems`, and `nextLink`.

`getAddressList`
:   Gets one address list by `name` and `partition`, with its `addresses`. Use it to check whether an IP address is on a block list. The result includes every address of the list, so a list with thousands of addresses can be cut off when an agent reads it.

`createAddressList`
:   **Not available to agents.** Creates an address list with a `name`, an optional `description`, and `addresses`: 1 to 1,000 IPv4 or IPv6 addresses or CIDRs, which the connector checks before it sends the request. BIG-IP refuses a name that already exists in the partition (409).

`blockIp`
:   Adds an IPv4 or IPv6 address or CIDR (`ip`) to an existing address list. A CIDR must be `/8` or longer for IPv4 and `/16` or longer for IPv6, so a block such as `0.0.0.0/0` is refused before anything is sent. `unblockIp` and `createAddressList` take any prefix. Returns `name`, `ip`, `addressCount` (the number of addresses on the list after the change), and a `hint` about the deny rule. When the address is already on the list, BIG-IP refuses it (409) and the action fails. Use `getAddressList` to read the addresses.

`unblockIp`
:   **Not available to agents.** Removes an IPv4 or IPv6 address or CIDR (`ip`) from an address list. Returns `name`, `ip`, and `addressCount` (the number of addresses left on the list). When the address isn't on the list, BIG-IP refuses it (404) and the action fails. BIG-IP refuses to remove the last entry of a list, and its message is returned.

`listFirewallRules`
:   Lists the rules of the AFM firewall policy `policy` with their `action`, `status`, and the `source` and `destination` address lists. Use it to confirm that a block list is referenced by a deny rule.

`getDeviceInfo`
:   Gets the hostname, software version and build, platform, edition, and failover state of the device. On a high-availability pair it returns one item per device of the trust group.

`listPools`
:   Lists the LTM pools with their load-balancing mode and monitor. Set `expandSubcollections` to `true` to include the members of each pool. The result is then much larger. On a device with many pools, set a smaller `top`, for example 25.

`listPoolMembers`
:   Lists the members of the pool `pool` with `address`, `session`, and `state`. Any `session` other than `user-disabled` means the member is enabled (`user-enabled` or `monitor-enabled`). `state` is `up`, `down`, `unchecked` (no monitor), or `user-down` (forced offline).

`getPoolMemberStatus`
:   Gets the member `member` of the pool `pool`. `member` is `node:port`, for example `web-01:80`. Returns `session` and `state`, which mean the same as in `listPoolMembers`.

`disablePoolMember`
:   Forces the member `member` of the pool `pool` offline (`state` `user-down`, `session` `user-disabled`) to isolate a server without deleting it. The member gets no new connections, persistent connections included, and active connections continue until they close. Forcing offline a member that is already offline succeeds. Returns `pool`, `name`, `fullPath`, `session`, and `state`. Undo with `enablePoolMember`.

`enablePoolMember`
:   Enables the member `member` of the pool `pool` again (`state` `user-up`, `session` `user-enabled`) so it receives traffic. Right after the change `session` is `user-enabled`. When a health monitor then reports the member up, `session` is `monitor-enabled`, and `state` shows the monitor result as described in `listPoolMembers`. Enabling a member that is already enabled succeeds.

`listAsmPolicies`
:   Lists the WAF security policies with `id`, `name`, `fullPath`, `active`, `enforcementMode`, `type`, and `virtualServers`. `filter` takes an OData filter, for example `name eq 'my_policy'`. The other WAF actions take the policy `id`, a hash such as `i8Y24ZdJGLrHvlZZTtTZYQ`, not the name.

`addAsmIpException`
:   **Not available to agents.** Adds an IP address exception to the WAF policy `policyId`: `ipAddress`, an optional `ipMask` (for example `255.255.255.255` for one host), an optional `description`, and `blockRequests`:

    * `never`: the policy never blocks requests from the address (allow list).
    * `always`: requests from the address are blocked only when the policy's **IP is blacklisted** violation is set to **Block**. Otherwise they are only flagged.
    * `policy-default` (default): the policy's normal handling.

    The change takes effect after the policy is applied with `applyAsmPolicy`. Returns the exception `id`, `ipAddress`, `ipMask`, `blockRequests`, and `description`. BIG-IP refuses an address that already has an exception in the policy (400).

`applyAsmPolicy`
:   **Not available to agents.** Applies the WAF policy `policyId` so its pending changes, such as an exception added with `addAsmIpException`, take effect. Starts BIG-IP's apply task, which runs on the device, and returns the task `id` and `status` without waiting.

`listAsmIpExceptions`
:   Lists the IP address exceptions of the WAF policy `policyId` with `ipAddress`, `ipMask`, and `blockRequests`.

### Behavior of the actions [f5-big-ip-action-behavior]

* **Pagination.** The list actions return one page of up to `top` items (1 to 1,000, 100 by default). The result has `totalItems`, the number of items across all pages, and BIG-IP's `nextLink` when it returns one. If `totalItems` is larger than the number of items you've read, set `skip` to the number you've read to get the next page. `listAddressLists`, `listFirewallRules`, `listPools`, `listPoolMembers`, `listAsmPolicies`, and `listAsmIpExceptions` are paged this way.
* **Errors.** A failed request fails the action with the HTTP status and, when BIG-IP returns one, its message, for example `01020036:3: The requested Pool (/Common/app-pool) was not found.` BIG-IP's HTTP status is in `error_meta.statusCode` in the response of [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute).

  When BIG-IP's message in a 401 error starts with `Authorization failed`, the BIG-IP user doesn't have the role for the action, or has no role on the partition. Running the action again doesn't help. Check [Required permissions](#f5-big-ip-permissions).

  Any other 401 means that BIG-IP refused the sign-in, or that it no longer accepts the session, for example because the session was deleted on BIG-IP. Run the action again, because the next run signs in again. If the error stays, check the username and password.
* **Object names.** The actions reach an object by its partition and name. Objects in a sub-folder below a partition, for example the folder of an AS3 application, aren't addressable.
* **Address ranges.** `ip` takes an address or a CIDR, not a range. `listAddressLists` and `getAddressList` can return a range entry such as `10.0.0.1-10.0.0.9`. Remove a range entry on BIG-IP.
* **Address matching.** BIG-IP compares IPv6 addresses in any letter case and zero padding, so `2001:DB8::30` matches a stored `2001:db8::30`. An address and the same address with `/32` or `/128` are different entries.
* **Concurrent changes.** `blockIp` and `unblockIp` add or remove only the given entry, so runs that change the same list at the same time don't overwrite each other.

### Examples [f5-big-ip-examples]

Each example shows the action parameters (`subActionParams` in [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute)). The examples of the actions that change data also show the `data` of the response.

Read the first page of pools with their members (`listPools`):

```json
{ "top": 25, "skip": 0, "expandSubcollections": true }
```

Block an IPv4 CIDR on an address list (`blockIp`). `ip` also takes an IPv4 address such as `198.51.100.30`, an IPv6 address such as `2001:db8::30`, or an IPv6 CIDR such as `2001:db8:30::/48`:

```json
{ "name": "blocklist", "ip": "203.0.113.64/26" }
```

```json
{
  "name": "blocklist",
  "ip": "203.0.113.64/26",
  "addressCount": 4,
  "hint": "Traffic is blocked only when a deny rule of an enforced firewall policy references this list; check it with listFirewallRules."
}
```

Force a pool member offline (`disablePoolMember`):

```json
{ "pool": "web-pool", "member": "web-01:80" }
```

```json
{
  "pool": "web-pool",
  "name": "web-01:80",
  "fullPath": "/Common/web-01:80",
  "session": "user-disabled",
  "state": "user-down"
}
```

Find a WAF policy ID by name (`listAsmPolicies`), then exempt an address from blocking (`addAsmIpException`) and start the apply task (`applyAsmPolicy`):

```json
{ "filter": "name eq 'my_policy'" }
```

```json
{ "policyId": "i8Y24ZdJGLrHvlZZTtTZYQ", "ipAddress": "198.51.100.42", "blockRequests": "never" }
```

```json
{
  "id": "DOFVcMTRjfU7pTqwAOAZ0A",
  "ipAddress": "198.51.100.42",
  "ipMask": "255.255.255.255",
  "blockRequests": "never",
  "description": ""
}
```

```json
{ "policyId": "i8Y24ZdJGLrHvlZZTtTZYQ" }
```

```json
{ "id": "KRPuQGvl9s5TWdzw7_H2CA", "status": "NEW" }
```
