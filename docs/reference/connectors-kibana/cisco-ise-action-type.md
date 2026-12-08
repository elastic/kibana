---
navigation_title: "Cisco ISE"
type: reference
description: "Use the Cisco ISE connector to quarantine endpoints with ANC policies, disconnect or re-authenticate sessions, and read endpoints and network devices."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Cisco ISE connector [cisco-ise-action-type]

The Cisco ISE connector connects {{kib}} to Cisco Identity Services Engine (ISE). Use it to contain a device on the network: apply or clear an Adaptive Network Control (ANC) policy, disconnect or re-authenticate an active session, and resolve the endpoint and session behind an alert so containment targets the right device.

You can use this connector in **Agent Builder** and **Workflows**.

::::{note}
Six actions change the state of your network, so they aren't available to agents: `applyAncPolicy`, `clearAncPolicy`, `terminateSession`, `reauthenticateEndpoint`, `updateEndpoint`, and `updateEndpointGroup`. You can still run them in workflows or with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way.
::::

This connector acts on ISE through its ERS (External RESTful Services) and Monitoring (MnT) APIs. To bring ISE logs into {{es}}, use the [Cisco ISE integration](https://www.elastic.co/docs/reference/integrations/cisco_ise) instead.

## Create connectors in {{kib}} [define-cisco-ise-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cisco-ise-api-credentials]

Create the account on your own ISE deployment.

1. Sign in to the ISE administration console.
2. In the ISE console, select **Administration** → **System** → **Settings** → **API Settings** → **API Service Settings** and turn on **ERS (Read/Write)**. ERS is off by default, and it returns to off after an ISE upgrade. Without it, every configuration action fails to connect.
3. In the ISE console, select **Administration** → **System** → **Admin Access** → **Administrators** → **Admin Users** and create or select an internal administrator account.
4. Give the account the rights both APIs need:
   * The configuration actions need membership in the **ERS Admin** group. If only agents use the connector, the read-only **ERS Operator** group is enough.
   * The session and change-of-authorization actions need membership in the **MnT Admin** group.
5. Note the account name and password. The connector authenticates with HTTP basic authentication.

### Connector configuration [cisco-ise-connector-configuration]

Cisco ISE connectors have the following configuration properties:

ISE URL
:   The address of your ISE administration node, including `https://`, for example `https://ise.example.com`. Don't include a path. The connector reaches both APIs through this address on port 443.

Username
:   The ISE administrator account from [Get API credentials](#cisco-ise-api-credentials).

Password
:   The password of that account.

CA certificate (PEM)
:   Optional. The PEM-encoded certificate of the authority that issued the admin certificate of the ISE node. Most ISE nodes use a certificate from a private authority. In that case, upload that authority's certificate as a `.pem` or `.crt` file.

Verification mode
:   How strictly to check the ISE certificate. Use `full` when the ISE URL is the host name on the certificate. Use `certificate` when you reach the node by IP address or by another name, because the host name then does not match the certificate. `none` turns certificate checking off.

### Connector networking configuration [cisco-ise-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

The ISE node must be reachable from {{kib}}, because ISE is an on-premises management interface.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the host of your ISE administration node.

### Test connectors [cisco-ise-connector-test]

You can test connectors when you create or edit the connector in {{kib}}.

## Connector actions [cisco-ise-connector-actions]

The Cisco ISE connector exposes the following actions:

### Contain a device [cisco-ise-contain-device]

`applyAncPolicy`
:   Apply an ANC policy to an endpoint, named by its MAC or IP address, to quarantine it or bounce its port. To apply it by IP address, the endpoint needs an active session. The policy must already exist on the node. To find its name, use `listAncPolicies`. Returns the address and the policy that were sent. If the endpoint already carries this policy, `alreadyApplied` is `true` and the call still succeeds. To check the result, use `listAncEndpoints` and `getAncEndpoint`.

`terminateSession`
:   Disconnect an endpoint's active session with a change-of-authorization request. Set `portOption` to `1` to also bounce the switch port, or to `2` to shut it down. A port that's shut down stays down until someone re-enables it on the switch. The policy service node, the network access device address, and the endpoint address come from the session when you don't give them. The action fails when ISE reports that the command didn't run. Otherwise, it returns the values it was sent.

`reauthenticateEndpoint`
:   Re-authenticate an endpoint's active session with a change-of-authorization request, so a new access policy takes effect without disconnecting the device. The policy service node comes from the session when you don't give it. The action fails when ISE reports that the command didn't run. Otherwise, it returns the values it was sent.

### Release a device [cisco-ise-release-device]

`clearAncPolicy`
:   Release an endpoint, named by its MAC or IP address, from quarantine. ISE removes whatever ANC policy the endpoint carries and doesn't check that `policyName` matches it. To release only a quarantine you applied, read the endpoint with `getAncEndpoint` first. Returns the address and the policy name that were sent. If the endpoint carried no policy, `alreadyCleared` is `true` and the call still succeeds. To check the result, use `listAncEndpoints`.

### Read what is quarantined [cisco-ise-read-quarantined]

`listAncEndpoints`
:   List the endpoints that carry an ANC policy, one page per call. Each record holds only an identifier and a link. To get the MAC address and the policy name, pass the identifier to `getAncEndpoint`. An empty list means nothing is quarantined.

`getAncEndpoint`
:   Get one quarantined endpoint record by its identifier, from `listAncEndpoints`. Returns the endpoint's MAC address and the ANC policy applied to it, which the list itself does not carry.

`listAncPolicies`
:   List the ANC policies defined on the node, one page per call, with the identifier, the name, and a link of each. Use it to pick the policy name that `applyAncPolicy` and `clearAncPolicy` take.

`getAncPolicy`
:   Get one ANC policy by name and see what it does: `QUARANTINE`, `PORTBOUNCE`, or `SHUTDOWN`. Use it before applying a policy to confirm its effect on the endpoint.

### Resolve a session [cisco-ise-resolve-session]

`getSession`
:   Look up the active network session behind an IP or MAC address: who authenticated, the device, the network access device it came through, and the policy service node that owns it. Returns `found: false`, not an error, when ISE has no session for the address.

`listActiveSessions`
:   List the sessions that are active on the monitoring node, up to `maxItems`. ISE sends the whole list in one answer and takes no page parameter, so raise `maxItems` only when you need every session. Returns the count ISE reported, the sessions, and whether the list was cut.

### Read and update endpoints [cisco-ise-read-update-endpoints]

`getEndpoint`
:   Get one registered endpoint by its identifier or by its MAC address, with its name, description, endpoint group, profile, and custom attributes. Give either `id` or `macAddress`. Each is read directly, so no lookup call is needed.

`listEndpoints`
:   List the endpoints registered on the node, one page per call, optionally filtered on an attribute such as `mac` or `name`. Each record holds an identifier, a name, and a link. To get the full record, use `getEndpoint`.

`updateEndpoint`
:   Edit the description or the custom attributes of a registered endpoint, for example to mark a device as investigated. Only the fields you give change, and the rest of the record stays as it is. Define each custom attribute on the node first. ISE drops an attribute it doesn't know without returning an error, so check the result with `getEndpoint`.

`updateEndpointGroup`
:   Move a registered endpoint into another endpoint group, which changes the access policy that applies to it. Set `staticGroupAssignment` to `true` to keep it there even when profiling would move it out. Read the result back with `getEndpoint`.

### Read the deployment [cisco-ise-read-deployment]

`listEndpointGroups`
:   List the endpoint groups defined on the node, one page per call, optionally filtered by name. Use it to find the group identifier that `updateEndpointGroup` takes.

`listNetworkDevices`
:   List the network access devices ISE knows about, such as switches and wireless controllers, one page per call, optionally filtered by name. Use it to put a session in context: which device an endpoint connected through.

`listIseNodes`
:   List the nodes of the ISE deployment. ISE answers with every node in one list. Use it to find the policy service node name that `terminateSession` and `reauthenticateEndpoint` take.

## Filtering and paging [cisco-ise-filtering]

`listAncEndpoints`, `listAncPolicies`, `listEndpoints`, `listEndpointGroups`, and `listNetworkDevices` return one page per call:

* `size` sets the page size, from 1 to 100. It defaults to 20.
* `page` sets the page number, starting at 1. For a page beyond the last one, `listEndpoints`, `listEndpointGroups`, and `listNetworkDevices` return HTTP 400, and `listAncEndpoints` returns an empty list.

To filter `listEndpoints`, `listEndpointGroups`, or `listNetworkDevices`, set `filterField`, `filterOperator`, and `filterValue` together, for example `name`, `EQ`, and `Android`. The operators are `EQ`, `NEQ`, `CONTAINS`, `NCONTAINS`, `STARTSW`, `NSTARTSW`, `ENDSW`, `NENDSW`, `GT`, and `LT`.

`listIseNodes` and `listActiveSessions` return everything in one answer and take no page inputs. To cap the number of sessions that `listActiveSessions` returns, set `maxItems`, from 1 to 1,000. It defaults to 100.
