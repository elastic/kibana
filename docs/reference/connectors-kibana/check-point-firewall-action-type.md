---
navigation_title: "Check Point Firewall"
type: reference
description: "Use the Check Point Firewall connector to block IP addresses and subnets, manage network groups, access rules, and threat indicators, and publish and install policy on a Check Point Security Management Server."
applies_to:
  stack: preview 9.7+
  serverless: preview
---

# Check Point Firewall connector [check-point-firewall-action-type]

The Check Point Firewall connector calls the Management API of a Security Management Server or Multi-Domain Server that you host yourself (on-premises). It blocks and unblocks IP addresses and subnets through a block group, changes group membership, creates network objects, and deletes hosts. It adds, changes, and deletes access rules, and adds and deletes threat indicators. It publishes or discards the session and installs policy on gateways. It also reads network groups, hosts, networks, access rules, threat indicators, gateways, and the status of tasks, and verifies a policy package, so you can confirm a change. It authenticates with the API key of a Check Point administrator.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use only the actions that read data. The actions that change data on the management server aren't offered to agents: run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{warning}
This connector changes the objects, access rules, and policy of firewalls that filter traffic for everyone behind them. `installPolicy` affects live traffic. The connector can do anything the permission profile of its administrator allows. Use a dedicated administrator whose permission profile allows only the actions you need. Run the actions that change data against a test domain or policy package first.
::::

## Prerequisites [check-point-firewall-prerequisites]

* The Management API of the Security Management Server or Multi-Domain Server must be reachable over `https` from {{kib}}. With {{serverless-full}}, the management server must be reachable from the internet.
* The connector doesn't create the block group or the drop rule that blocking relies on. Before you use `blockIp`, create a network group and a drop rule that uses it. Without them, `blockIp` has no effect.

## Create connectors in {{kib}} [define-check-point-firewall-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [check-point-firewall-api-credentials]

1. In SmartConsole, go to **Manage & Settings** → **Permissions & Administrators** → **Administrators** and create an administrator.
2. Set **Authentication Method** to **API Key**, generate the key, and copy it.
3. Assign a permission profile that allows the actions you plan to use. [Required permissions](#check-point-firewall-permissions) lists what each action needs.
4. Publish the change in SmartConsole.
5. In the Management API settings, set **Accept API calls from** to an option that includes the address of {{kib}}: **All IP addresses that can be used for GUI clients** or **All IP addresses**. With **Management server only**, the server refuses the connector.

### Connector configuration [check-point-firewall-connector-configuration]

Check Point Firewall connectors have the following configuration properties:

Management server URL
:   The address of your Security Management Server or Multi-Domain Server with `https`, for example `https://management.example.com`. Add a port, such as `:4434`, only when the API doesn't listen on 443. Don't include a path: the connector adds the API path. Only `https` addresses are accepted.

Domain
:   Multi-Domain Server only: the name or UID of the domain to log in to. Leave it empty for a Security Management Server.

API version
:   Optional. The Management API version to call, for example `1.9.1`. Leave it empty to use the newest version the server supports. A server that doesn't support the version you set refuses every call with `err_unknown_api_version`. In that case, clear **API version** or set a version the server supports.

API key
:   The API key of the administrator.

CA certificate
:   Optional. The certificate of the authority that signed the management server's certificate, in PEM format. Upload it when the server uses its own certificate authority.

Verification mode
:   How the connector verifies the server certificate: `full` (default), `certificate`, or `none`. Use `none` only in a lab.

### Connector networking configuration [check-point-firewall-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. The host of the management server must be in the {{kib}} allowed hosts list (`xpack.actions.allowedHosts`).

### Test connectors [check-point-firewall-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reports the API version of the server. It confirms the URL, the certificate settings, the API key, and the domain. A reply without a session ID, such as a login page, fails the test.

## Connector actions [check-point-firewall-connector-actions]

The connector has the following actions. Agents can use `showGroup`, `showHost`, `showNetwork`, `showAccessRulebase`, `listThreatIndicators`, `verifyPolicy`, `showTask`, and `listGateways`. The other actions change data and run only in a workflow or with the Run a connector API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change data, if the API administrator's permission profile allows them. A workflow can also run them, including a workflow that an agent starts. To keep these actions from running, enable only the read actions on the connector, and for a connector that only agents should use, give the administrator a read-only permission profile.
::::

`blockIp` _(Not exposed to agents)_
:   Blocks an IPv4 or IPv6 address, or a CIDR subnet such as `192.0.2.0/24`, by adding it to a block group that a drop rule already uses. For an address, the connector creates a new host object. For a subnet, it creates a new network object with the subnet and mask length as given. The object is created as a member of `groupName` in the same request. Returns `object` and `group`, the block group as listed in the object's groups (`null` when the reply doesn't list it).

    The object name is `hostName`, or `block_` plus the address with every character other than letters, digits, `.`, `-`, and `_` replaced by `_` (for example `block_192.0.2.0_24`).

    When an object with the same name already exists, the action fails with the server's error and changes nothing. A repeated `blockIp` of the same address fails too. `blockIp` never changes the groups of an existing object. To block an existing host, add it to the block group with `updateGroupMembers`.

`unblockIp` _(Not exposed to agents)_
:   Removes the object of an address or subnet from the block group. Give the same `hostName` as in `blockIp`, or leave it out to use the default name. The object itself is kept: delete a host with `deleteHost`. Returns the group with its members.

`updateGroupMembers` _(Not exposed to agents)_
:   Adds the objects in `addMembers` to a network group and removes those in `removeMembers` (names or UIDs of existing objects, up to 1,000 each). Give at least one member, and use either `addMembers` or `removeMembers`: the server accepts one change of members per call, so add and remove in two calls. Returns the group with its members.

`addNetwork` _(Not exposed to agents)_
:   Creates a network object from `name`, `subnet`, and exactly one of `maskLength` (0 to 128) or `subnetMask`. With `setIfExists` set to `true`, an existing object with the same name is updated instead of failing. Returns the object. To remove a network object before it's published, use `discardSession`.

`deleteHost` _(Not exposed to agents)_
:   Deletes a host object by exactly one of `name` or `uid`. Returns `message`. Deleting a host that doesn't exist fails with the server's error.

`showGroup`
:   Reads one network group by exactly one of `name` or `uid`, with its members. `detailsLevel` is `uid`, `standard` (default), or `full`.

`showHost`
:   Reads one host object by exactly one of `name` or `uid`, with its addresses.

`showNetwork`
:   Reads one network object by exactly one of `name` or `uid`, with its subnet and mask.

`addAccessRule` _(Not exposed to agents)_
:   Creates an access rule on `layer` (for example `Network`) at `position`: `top`, `bottom`, or a rule number. Optional: `source`, `destination`, and `service` (names or UIDs, default Any), `action`, `enabled`, `trackType` (for example `Log`), and `comments`. `action` is `Accept`, `Drop` (default), `Ask`, `Inform`, `Reject`, `User Auth`, `Client Auth`, or `Apply Layer`. Returns the rule. A second call creates a second rule.

`setAccessRule` _(Not exposed to agents)_
:   Changes an access rule found by `layer` and `name`: `enabled`, `action`, `newName`, or `comments`. Give at least one of them. Returns the rule.

`deleteAccessRule` _(Not exposed to agents)_
:   Deletes an access rule found by `layer` and `name`. Returns `message`.

`showAccessRulebase`
:   Lists the rules of an access layer, nested under their sections. Optional: `package`, `filter` (for example a rule name), `limit` (1 to 500, default 50), `offset` (default 0), and `detailsLevel`. Returns one page with `from`, `to`, `total`, `rulebase`, and `objects-dictionary`.

`addThreatIndicator` _(Not exposed to agents)_
:   Creates a threat indicator with one observable so Anti-Bot and Anti-Virus act on it. `observableType` is the observable key: `ip-address`, `domain`, `url`, `md5`, `sha1`, `sha256`, or `mail-to`. `ip` is not a valid key. `observableValue` is the IOC value.

    Optional: `action`, `confidence`, `severity`, `product`, and `comments`. `action` is `Inactive`, `Ask`, `Prevent` (default), or `Detect`. `confidence` and `severity` are `low`, `medium`, `high` (default), or `critical`. `product` is `AV` (default) or `AB`. The connector sends these values as given. It always sends `confidence`, `severity`, and `product`, because without them the server accepts the request but the task fails and creates no indicator.

    The server creates the indicator in the background. The action returns `task-id`, and the task can still end `failed` even though the action succeeded. A workflow must poll `showTask` until the task `succeeded`, then check with `listThreatIndicators`.

`deleteThreatIndicator` _(Not exposed to agents)_
:   Deletes a threat indicator by `name`. Returns `message`.

`listThreatIndicators`
:   Lists threat indicators. Optional: `filter` (for example an indicator name), `limit`, `offset`, and `detailsLevel`. Returns one page with `from`, `to`, `total`, and `indicators`.

`publishSession` _(Not exposed to agents)_
:   Publishes the staged changes of the session so every administrator sees them. Required before `installPolicy`. `uid` publishes another session. Returns `task-id`: poll `showTask` until the task succeeds. A published change is undone only by another change.

`discardSession` _(Not exposed to agents)_
:   Discards every unpublished change of the session. It can't be undone. Returns `message` and `number-of-discarded-changes` (0 when nothing was staged). `uid` discards another session, which drops the edits of that administrator.

`installPolicy` _(Not exposed to agents)_
:   Installs `policyPackage` on the gateways in `targets` (names or UIDs, see `listGateways`). This is the step that changes what the gateways enforce. Optional: `access`, `threatPrevention`, `installOnAllClusterMembersOrFail`, and `prepareOnly`. Returns `task-id`: poll `showTask`.

`verifyPolicy`
:   Verifies the access policy of `policyPackage` before an install. It changes nothing. Returns `task-id`: poll `showTask` for the result.

`showTask`
:   Reads an asynchronous task by `taskId`. Returns `tasks` with `status` (`in progress`, `succeeded`, `succeeded with warnings`, `partially succeeded`, or `failed`), `progress-percentage`, and, with `detailsLevel` `full`, `task-details`.

`listGateways`
:   Lists the gateways and servers of the domain, sorted by name. Optional: `limit`, `offset`, and `detailsLevel`. Returns one page with `from`, `to`, `total`, and `objects`. Use the names as `installPolicy` targets.

### Behavior of the actions [check-point-firewall-action-behavior]

* **Sessions.** Changes stay staged in the administrator's session until `publishSession` makes them visible, and `installPolicy` puts them on the gateways. `discardSession` drops staged changes. All runs that use one connector share the administrator's session, so a `publishSession` or `discardSession` from one run also acts on changes staged by another. Run the workflows that publish or discard one at a time, or give each workflow its own connector with its own API administrator. The server allows 100 sessions at the same time.
* **Pagination.** `showAccessRulebase`, `listThreatIndicators`, and `listGateways` return one page per call, with `from`, `to`, and `total`. `limit` accepts 1 to 500 (default 50), and `offset` starts at 0. To read the next page, call the action again with `offset` increased by `limit`.
* **Login rate limit.** Check Point allows 3 logins per minute for each administrator and domain. Every action logs in, so a fourth action within a minute fails with `err_too_many_requests`. Space the calls.
* **Errors.** A failed request fails the action with the HTTP status and the error code and message that Check Point returned. The connector sends each request once and doesn't retry it.
* **Connection.** The connector accepts only `https` addresses. Set **Verification mode** to choose how it verifies the server certificate.

## Required permissions [check-point-firewall-permissions]

The administrator's permission profile needs the following permissions in the domain the connector logs in to.

| Action | Permissions |
| --- | --- |
| Connection test, `showGroup`, `showHost`, `showNetwork`, `showAccessRulebase`, `listThreatIndicators`, `listGateways`, `showTask`, `verifyPolicy` | Read-only access |
| `blockIp`, `unblockIp`, `updateGroupMembers`, `addNetwork`, `deleteHost` | Edit network objects |
| `addAccessRule`, `setAccessRule`, `deleteAccessRule`, `addThreatIndicator`, `deleteThreatIndicator` | Edit the access policy and threat prevention policy |
| `publishSession` | Publish |
| `discardSession` | Access to the domain |
| `installPolicy` | Install policy |
