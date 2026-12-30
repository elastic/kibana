---
navigation_title: "Palo Alto Next-Gen Firewall"
type: reference
description: "Use the Palo Alto Next-Gen Firewall connector to tag IPs and users, block IPs, URLs, and applications, manage rules, and commit or push changes on a firewall or Panorama."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Palo Alto Next-Gen Firewall connector [palo-alto-ngfw-action-type]

The Palo Alto Next-Gen Firewall connector calls the [PAN-OS XML API](https://docs.paloaltonetworks.com/ngfw/api/getting-started) (`/api/`) of a Panorama or a next-generation firewall you host yourself. It registers IP addresses and users to the tags behind dynamic groups, manages address objects, address groups, custom URL categories, external dynamic lists, and security rules, and commits the changes or pushes them to managed firewalls. It also reads the configuration, commit and push jobs, applications, traffic logs, URL categories, and policy matches, so you can confirm a change. It authenticates with a PAN-OS API key.

You can use this connector in **Agent Builder** and **Workflows**.

::::{warning}
This connector changes the configuration of firewalls that filter traffic for everyone behind them. It can do anything the administrator role of the API key allows. Use a dedicated administrator whose role grants only the XML API privileges of the actions you need.
::::

## Prerequisites [palo-alto-ngfw-prerequisites]

PAN-OS is an on-premises product, so the management interface of the Panorama or the firewall must be reachable over the network from {{kib}}.

The connector doesn't create the deny rules and dynamic groups that enforce a block. Before you block anything:

* For tag-based blocking, create a dynamic address group (or dynamic user group) whose filter matches the tag, and a deny rule that uses it.
* For `blockIp`, create a deny rule that uses the static block group. `blockIp` creates the group when it does not exist.
* For `blockUrl`, create a rule that denies the custom URL category. `blockUrl` creates the category when it does not exist.
* For `registerUserTag`, the user needs an existing User-ID mapping on the firewall.
* For `createAddress` with `tags`, the tag objects must exist in the location of the address object (device group or virtual system) or in shared.
* `refreshEdl`, `getEdlEntries`, and `securityPolicyMatch` work on the running configuration, so commit a new list or rule first.

## Create connectors in {{kib}} [define-palo-alto-ngfw-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [palo-alto-ngfw-api-credentials]

1. In PAN-OS, go to **Device** → **Admin Roles** (on Panorama, **Panorama** → **Admin Roles**) and create a role. On the **XML API** tab, enable only what your actions need:
   * **Configuration**: the address, address group, URL category, external dynamic list, and rule actions, `listApplications`, and the connector test.
   * **Commit**: `commit` and `pushToDeviceGroup`.
   * **Operational Requests**: `commitStatus`, `pushStatus`, `refreshEdl`, `getEdlEntries`, `getUrlCategory`, `securityPolicyMatch`, `listRegisteredIps`, and `listRegisteredUsers`.
   * **User-ID Agent**: `registerIpTag`, `unregisterIpTag`, `registerUserTag`, and `unregisterUserTag`.
   * **Log**: `queryTrafficLogs`.
2. Create an administrator with that role.
3. [Generate the API key](https://docs.paloaltonetworks.com/ngfw/api/api-authentication-and-security/generate-api-key) of that administrator with the `type=keygen` request of the XML API, and copy it.

### Connector configuration [palo-alto-ngfw-connector-configuration]

Palo Alto Next-Gen Firewall connectors have the following configuration properties:

Management URL
:   The address of your Panorama or firewall management interface, for example `https://panorama.example.com`. The address must use `https`. Leave out the `/api/` path, because the connector adds it.

Connection mode
:   **Panorama (device group)**: objects and rules are read and changed in the device group, and a change takes effect after `commit` and `pushToDeviceGroup`. **Firewall (virtual system)**: objects and rules are read and changed in the virtual system, and `commit` alone enforces a change. The default is **Panorama (device group)**.

Device group
:   Panorama mode only, and required there: the device group whose objects and rules the actions use, and that `pushToDeviceGroup` pushes.

Template
:   Panorama mode, optional: the template or template stack of the device group. When set, `pushToDeviceGroup` includes it unless `includeTemplate` is `false`.

Virtual system
:   Firewall mode only: the virtual system whose objects and rules the actions use. If you leave it out, the connector uses `vsys1`. The tag, registration list, external dynamic list, and policy match requests run in this virtual system, and `queryTrafficLogs` returns only its logs.

Managed firewall serial
:   Panorama mode, optional: the serial number of a managed firewall. Tag actions, `refreshEdl`, `getEdlEntries`, `getUrlCategory`, and `securityPolicyMatch` run on this firewall through Panorama. `getUrlCategory` and `securityPolicyMatch` need it on a Panorama connection.

API key
:   The API key of the administrator you created. Paste the key only.

CA certificate (PEM)
:   Optional. The PEM certificate of the CA that signed the management interface certificate. Firewalls and Panorama use a self-signed certificate by default, which fails the connection until you upload it here as a `.pem` or `.crt` file, or turn off verification.

Verification mode
:   Optional. `full` checks the certificate and the host name, `certificate` checks only the certificate, and `none` turns off verification (not recommended). Use `certificate` when the certificate doesn't name the management host. When you leave it empty, the {{kib}} TLS settings apply, which verify the certificate by default.

### Connector networking configuration [palo-alto-ngfw-connector-networking-configuration]

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the management host to it. For a management interface with a self-signed certificate, upload its CA certificate in the connector.

{applies_to}`serverless: preview` The management interface must be reachable from the internet. For a self-signed certificate, upload its CA certificate in the connector.

### Test connectors [palo-alto-ngfw-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test looks up the device group (Panorama) or the virtual system (firewall) of the connection by name, which checks the URL, the API key, and the settings.

## Connector actions [palo-alto-ngfw-connector-actions]

The connector has the following actions.

Agents in Agent Builder can use only the read actions. The actions that change the configuration, register or unregister tags, commit, or push (`registerIpTag`, `unregisterIpTag`, `registerUserTag`, `unregisterUserTag`, `createAddress`, `deleteAddress`, `createAddressGroup`, `editAddressGroup`, `deleteAddressGroup`, `blockIp`, `unblockIp`, `blockUrl`, `unblockUrl`, `commit`, `pushToDeviceGroup`, `createEdl`, `editEdl`, `refreshEdl`, `deleteEdl`, `createRule`, `editRule`, `deleteRule`, `moveRule`, and `blockApplication`) aren't available to agents. You can run them as workflow steps or with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API.

This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action of the connector. The XML API role of the administrator sets what the API key can do. The **Configuration** privilege covers both the reads and the changes of objects, groups, URL categories, external dynamic lists, and rules, and the connector test needs it.

Changes to objects, groups, URL categories, external dynamic lists, and rules go to the candidate configuration. They take effect after `commit` on a firewall, and after `commit` and `pushToDeviceGroup` on Panorama. Tag registrations take effect at once.

The address, address group, URL category, and external dynamic list actions use the device group (Panorama) or the virtual system (firewall) of the connection. Set `shared` to `true` to use the shared location instead. `refreshEdl` and `getEdlEntries` have no `shared` input.

### Tags

`registerIpTag`
:   Register one IP address to one or more tags, with an optional timeout in seconds, 0 to 2592000. A timeout of 0 or no timeout means that the registration never expires.

    Returns `outcome` `registered`, or `alreadyRegistered` when the address already has every tag and neither the existing nor the new registration expires. Tags the address already has don't stop the other tags of the call from being registered.

    When a tag already exists and neither registration expires, `status` is `error` and `message` names the tag. Check `outcome` instead of `status`.

`unregisterIpTag`
:   Unregister one IP address from one or more tags. Returns `outcome` `unregistered`. The device also answers success for a tag the address does not have, so `unregistered` does not prove that the tag was registered.

`registerUserTag`
:   Register a user to one or more tags, with an optional timeout. The user needs an existing User-ID mapping. Without one, the action fails with the device message, which names the user. Returns `outcome` `registered` or `alreadyRegistered`. As for `registerIpTag`, check `outcome` instead of `status`.

`unregisterUserTag`
:   Unregister a user from one or more tags. Returns `outcome` `unregistered`, or `notFound` when the device reports the registration missing. A user without a User-ID mapping fails with the device message.

`listRegisteredIps`
:   List IP-to-tag registrations, optionally only one tag, one IP address, or both. An IPv6 address matches however it is written.

`listRegisteredUsers`
:   List user-to-tag registrations, optionally only one user. PAN-OS returns only about the first 500 registered users. To check a user beyond them, set `user`.

### Addresses and address groups

`createAddress`
:   Create or update an address object of type `ip-netmask`, `ip-range`, `ip-wildcard`, or `fqdn`. The value is at most 255 characters.

`getAddress`
:   Read one address object. Returns `entry`, or no `entry` when the object does not exist.

`deleteAddress`
:   Delete an address object. Returns `outcome` `deleted` or `notFound`. Fails while a group or rule references the object.

`createAddressGroup`
:   Create a static address group with members, or a dynamic address group with a tag filter.

`editAddressGroup`
:   Add members to a static address group, or remove one member, in one call. Send `add` or `remove`, not both. Adding to a group that does not exist creates it as a static group, and adding to a dynamic group makes it a static group without its filter. Adding returns `added`; removing returns `outcome` `removed` or `notFound`.

`getAddressGroup`
:   Read one address group. Returns `entry`, or no `entry` when the group does not exist.

`listAddressGroups`
:   List the address groups of the device group or virtual system (or shared).

`deleteAddressGroup`
:   Delete an address group. Returns `outcome` `deleted` or `notFound`.

`blockIp`
:   Create an `ip-netmask` address object for an IP address or CIDR and add it to a static block group, in one request. Both changes are made together or not at all. A group that does not exist is created as a static group with this member. A dynamic group with that name becomes a static group with this member and loses its filter.

    Unless you give `objectName`, the object is named `blk-` followed by the address, with `/` replaced by `-` and `:` by `_`, for example `blk-192.0.2.0-24`. An IPv6 address is first written in its short, lowercase form. For example, `2001:DB8:0:0:0:0:0:1` and `2001:db8::1` both give `blk-2001_db8__1`. An existing address object with that name gets the new `ip-netmask` value. Its description and tags stay.

`unblockIp`
:   Remove the address object from the block group. Returns `outcome` `removed` or `notFound`. The address object stays: delete it with `deleteAddress`.

### URL categories

`blockUrl`
:   Add a URL or domain pattern (without a scheme, at most 255 characters) to a custom URL category of type URL List. The category is created when it does not exist, and an existing category is set to type URL List, which overwrites a Category Match category.

`unblockUrl`
:   Remove a URL or domain pattern, exactly as it was added, from a custom URL category. Returns `outcome` `deleted` or `notFound`.

`getCustomUrlCategory`
:   Read one custom URL category with its URL list.

`getUrlCategory`
:   Look up the URL category of a URL or domain on the firewall. Needs a URL Filtering license.

### External dynamic lists

`createEdl`
:   Create an external dynamic list of type `ip`, `domain`, or `url` with an `https` source URL (at most 255 characters), or of type `predefined-ip` with the name of a predefined IP list as the source URL (at most 31 characters, for example `panw-highrisk-ip-list`), and a refresh interval, `five-minute` or `hourly` (default).

`editEdl`
:   Replace the type and settings of an external dynamic list. Send the list type, the source URL, and every value to keep. Like `createEdl`, a name that does not exist creates the list.

`refreshEdl`
:   Re-import an external dynamic list from its source URL now. No commit is needed for the refresh, but the list must be in the running configuration. A list that is not there fails with a PAN-OS error. Returns the device `status`. A refresh of the same list while one is running fails with the device message.

`listEdls`
:   List the external dynamic lists of the device group or virtual system (or shared).

`getEdl`
:   Read one external dynamic list. Returns `entry`, or no `entry` when the list does not exist.

`deleteEdl`
:   Delete an external dynamic list. Returns `outcome` `deleted` or `notFound`.

`getEdlEntries`
:   Show the entries the firewall last downloaded for an external dynamic list. Returns the list `name`, the device counts `total-valid`, `total-ignored`, and `total-invalid`, and the valid entries in `entry`. The device can add rejected lines of the list in `invalid-members`.

### Security rules

On Panorama, the rule actions take `rulebase`: `pre` (the default) or `post` rulebase of the device group. A firewall connection ignores it and uses the rulebase of its virtual system.

`createRule`
:   Create a security rule. Match fields you don't set are `any`, and the service is `application-default`. Zones must exist on the device.

    A rule with the same name is replaced, so any field you don't set goes back to its default.

    A new rule is added at the bottom of the rulebase, and a rule with the same name is replaced where it is. To place a deny rule above the allow rules, run `moveRule` next.

`editRule`
:   Change one field of an existing rule. When the rule does not exist, the action fails and sends no change. A list field (`source`, `destination`, `application`, `service`, `category`, `from`, or `to`) is replaced by the values you send. `disabled` takes `yes` or `no`, `action` one rule action, and `description` one text.

`deleteRule`
:   Delete a rule. Returns `outcome` `deleted` or `notFound`.

`moveRule`
:   Move a rule to the top or bottom, or before or after another rule (`destinationRule`). A rule that is already in that position is reported with the device message.

`listRules`
:   List the rules of the rulebase in evaluation order.

`getRule`
:   Read one rule. Returns `entry`, or no `entry` when the rule does not exist.

`blockApplication`
:   Create a deny rule for one application on every port (service `any`). A new rule is added at the bottom of the rulebase; a rule with the same name is replaced where it is.

### Commit and push

`commit`
:   Commit the candidate configuration and return the `jobId`. Commits all pending changes, or with `admins` only the changes of those administrators. When there is nothing to commit, `jobId` is `null` and the device message is returned.

`commitStatus`
:   Read a commit job: `job.status` is `ACT` or `PEND` while it runs and `FIN` when it is done, and `job.result` is `OK` or `FAIL`.

`pushToDeviceGroup`
:   Panorama only: push the device group to its managed firewalls, optionally only some firewalls (`serials`) or validation only, and return the `jobId`. On a firewall connection, the action fails without sending a request.

`pushStatus`
:   Panorama only: read a push job, with the result of each firewall. On a firewall connection, the action fails without sending a request. Read a firewall job with `commitStatus`.

### Lookups

`securityPolicyMatch`
:   Test which security rules a flow (source, destination, protocol, and destination port) matches on the running configuration.

`listApplications`
:   Read one predefined application by name, or a part of the list: at most `limit` applications (1 to 200, default 10) starting at `offset`, with `truncated` when more follow. The list has thousands of entries, so pass `name` when you can. Member lists, such as `use-applications`, are returned as names only, without attributes such as `minver`.

`queryTrafficLogs`
:   Query traffic logs in two calls: the first starts a query and returns `jobId`, and a call with that `jobId` returns the job status and, when it is `FIN`, the log entries. `nlogs` is 1 to 50 (default 10), and `skip` gets the next batch. On a firewall connection, the connector limits the query to the virtual system of the connection, and it refuses a query with unbalanced parentheses, a parenthesis inside a quoted value, or an open quote.

## Usage notes [palo-alto-ngfw-usage-notes]

* **Long lists.** `listRules`, `listAddressGroups`, `listEdls`, `getEdlEntries`, `listRegisteredIps`, and `listRegisteredUsers` return at most `limit` entries (default 25) starting at `offset`, with `truncated` when more follow. The highest `limit` is 1000, or 499 for `listRegisteredIps` and `listRegisteredUsers`. To read the next entries, send `offset` plus `limit` as the new `offset`. For `listRegisteredUsers`, `truncated` counts only the users that PAN-OS returns. It can be `false` while more users are registered.
* **Asynchronous jobs.** `commit`, `pushToDeviceGroup`, and `queryTrafficLogs` return a job ID at once. Read `commitStatus`, `pushStatus`, or `queryTrafficLogs` with the `jobId` until the job is `FIN`. Commits wait in a queue on the device, so a commit can stay `PEND` for minutes.
* **Errors.** When PAN-OS refuses a request, the action fails with the action name, the PAN-OS error code when there is one, and the device message, for example `createAddress failed: PAN-OS code 12: ...`. When the device answers with an HTTP error, the message also has the HTTP status, for example `403` and `Invalid Credential` for a wrong API key. A successful HTTP answer that does not come from the PAN-OS XML API, such as a portal or proxy page, fails with a message that says so. The connector doesn't retry a failed request.
* **Repeating a change.** Some actions change nothing when you repeat them, and others replace what is there:
  * Blocking an address or URL that is already blocked changes nothing and returns the device status. Deleting or removing something that is not there changes nothing and returns `outcome` `notFound`. Unregistering a tag that is not registered also changes nothing, and `unregisterIpTag` still returns `unregistered`, because the device does not report it.
  * Registering a tag again changes nothing and returns `outcome` `alreadyRegistered` when neither the existing nor the new registration expires. With a timeout on either one, the device accepts it as a new registration.
  * `createRule` and `blockApplication` with an existing rule name replace that rule.
