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
Six actions change the state of your network, so they are not available to agents: `applyAncPolicy`, `clearAncPolicy`, `terminateSession`, `reauthenticateEndpoint`, `updateEndpoint`, and `updateEndpointGroup`. Workflows can still call them, and you can run them with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way. For a connector that only agents use, give the ISE account the read-only **ERS Operator** group instead of an ERS administrator group.
::::

This connector acts on the ISE ERS (External RESTful Services) and Monitoring (MnT) APIs. It is separate from the Cisco ISE log-ingest integration, which only reads ISE data into {{es}}.

## Create connectors in {{kib}} [define-cisco-ise-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cisco-ise-api-credentials]

Create the account on your own ISE deployment.

1. Sign in to the ISE administration console.
2. In the ISE console, select **Administration → System → Settings → API Settings → API Service Settings** and turn on **ERS (Read/Write)**. ERS is off by default, and it returns to off after an ISE upgrade. Without it, every configuration action fails to connect.
3. In the ISE console, select **Administration → System → Admin Access → Administrators → Admin Users** and create or select an internal administrator account.
4. Give the account the rights both APIs need:
   * The configuration actions need membership of an **ERS administrator** group.
   * The session and change-of-authorization actions need an internal account that may use the Monitoring API.
5. Note the account name and password. The connector authenticates with HTTP basic authentication.

### Connector configuration [cisco-ise-connector-configuration]

Cisco ISE connectors have the following configuration properties:

ISE URL
:   The address of your ISE administration node, with `https`, for example `https://ise.example.com`. ISE is customer-hosted, so there is no vendor address and no region to choose. The connector reaches both APIs through this address on port 443 and adds the API paths itself, so do not include a path.

Username
:   The ISE administrator account from [Get API credentials](#cisco-ise-api-credentials).

Password
:   The password of that account.

CA certificate
:   Optional. The PEM-encoded certificate of the authority that issued the admin certificate of the ISE node. ISE deployments usually present a certificate that a public authority did not issue, so paste that authority certificate here.

Certificate verification mode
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
:   Apply an ANC policy to an endpoint, named by its MAC or IP address, to quarantine it or bounce its port. The policy must already exist on the node; list the policies with `listAncPolicies`. Returns the address and the policy that were sent. `alreadyApplied` is `true` when the endpoint already carried this policy, so a repeat call succeeds rather than failing. Read the result back with `listAncEndpoints` and `getAncEndpoint`.

`terminateSession`
:   Disconnect an endpoint's active session with a change-of-authorization request, optionally bouncing or shutting down the switch port. The policy service node, the network access device address, and the endpoint address are read from the session when they are not given. The action fails when ISE reports that the command did not run; otherwise it returns the values it was sent.

`reauthenticateEndpoint`
:   Re-authenticate an endpoint's active session with a change-of-authorization request, so a new access policy takes effect without disconnecting the device. The policy service node is read from the session when it is not given. The action fails when ISE reports that the command did not run; otherwise it returns the values it was sent.

### Release a device [cisco-ise-release-device]

`clearAncPolicy`
:   After the investigation clears the device, release an endpoint, named by its MAC or IP address, from quarantine. ISE removes whatever ANC policy the endpoint carries and does not check that `policyName` matches it. To release only a quarantine you applied, read the endpoint with `getAncEndpoint` first. Returns the address and the policy name that were sent, with `alreadyCleared` set to `true` when the endpoint carried no policy, so a repeat call succeeds. Read the result back with `listAncEndpoints`.

### Read what is quarantined [cisco-ise-read-quarantined]

`listAncEndpoints`
:   List the endpoints that carry an ANC policy, one page per call. Each record holds only an identifier and a link; pass the identifier to `getAncEndpoint` for the MAC address and the policy name. An empty list means nothing is quarantined.

`getAncEndpoint`
:   Get one quarantined endpoint record by its identifier, from `listAncEndpoints`. Returns the endpoint's MAC address and the ANC policy applied to it, which the list itself does not carry.

`listAncPolicies`
:   List the ANC policies defined on the node, one page per call, with the identifier, the name, and a link of each. Use it to pick the policy name that `applyAncPolicy` and `clearAncPolicy` take.

`getAncPolicy`
:   Get one ANC policy by name and see what it does: `QUARANTINE`, `PORTBOUNCE`, or `SHUTDOWN`. Use it before applying a policy to confirm its effect on the endpoint.

### Resolve a session [cisco-ise-resolve-session]

`getSessionByIp`
:   Look up the active network session behind an IP or MAC address: who authenticated, the device, the network access device it came through, and the policy service node that owns it. Returns `found: false`, not an error, when ISE has no session for the address.

`listActiveSessions`
:   List the sessions that are active on the monitoring node, up to `maxItems`. ISE sends the whole list in one answer and takes no page parameter, so raise `maxItems` only when you need every session. Returns the count ISE reported, the sessions, and whether the list was cut.

### Read and update endpoints [cisco-ise-read-update-endpoints]

`getEndpoint`
:   Get one registered endpoint by its identifier or by its MAC address, with its name, description, endpoint group, profile, and custom attributes. Give either `id` or `macAddress`; each is read directly, so no lookup call is needed.

`listEndpoints`
:   List the endpoints registered on the node, one page per call, optionally filtered on an attribute such as `mac` or `name`. Each record holds an identifier, a name, and a link; `getEndpoint` returns the full record.

`updateEndpoint`
:   Edit the description or the custom attributes of a registered endpoint, for example to mark a device as investigated. Only the fields given are sent; the rest of the record is left as it is. Define each custom attribute on the node first: ISE accepts an attribute it does not know without an error and does not store it, so read the result back with `getEndpoint`.

`updateEndpointGroup`
:   Move a registered endpoint into another endpoint group, which changes the access policy that applies to it. Set `staticGroupAssignment` to `true` to keep it there even when profiling would move it out. Read the result back with `getEndpoint`.

### Read the deployment [cisco-ise-read-deployment]

`listEndpointGroups`
:   List the endpoint groups defined on the node, one page per call, optionally filtered by name. Use it to find the group identifier that `updateEndpointGroup` takes.

`listNetworkDevices`
:   List the network access devices ISE knows about, such as switches and wireless controllers, one page per call, optionally filtered by name. Use it to put a session in context: which device an endpoint connected through.

`listIseNodes`
:   List the nodes of the ISE deployment. ISE answers with every node in one list and ignores `size` and `page`. Use it to find the policy service node name that `terminateSession` and `reauthenticateEndpoint` take.

## Filtering and paging [cisco-ise-filtering]

The list actions that read the configuration API take a page `size` between 1 and 100, which defaults to 20, and a page number that starts at 1. For `listEndpoints`, `listEndpointGroups`, and `listNetworkDevices`, ISE returns HTTP 400 for a page beyond the last one; `listAncEndpoints` returns an empty list instead. `listIseNodes` is the exception: ISE returns every node in one answer whatever the page. Filter with `filterField`, `filterOperator`, and `filterValue` together, for example `name`, `EQ`, and `Android`; the connector sends them to ISE as `name.EQ.Android`. The operators are `EQ`, `NEQ`, `CONTAINS`, `NCONTAINS`, `STARTSW`, `NSTARTSW`, `ENDSW`, `NENDSW`, `GT`, and `LT`.

`listActiveSessions` reads the Monitoring API, which returns the whole list in one answer and takes no page parameter. Use `maxItems` to cap what the action returns.
