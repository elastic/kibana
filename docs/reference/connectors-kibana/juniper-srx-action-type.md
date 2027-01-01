---
navigation_title: "Juniper SRX Firewall"
type: reference
description: "Use the Juniper SRX Firewall connector to block IP addresses and applications, suspend security policies, clear live sessions, and commit or roll back configuration on an SRX firewall."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Juniper SRX Firewall connector [juniper-srx-action-type]

The Juniper SRX Firewall connector connects {{kib}} to the REST service of a Juniper SRX firewall. Use it to contain a threat at the perimeter. You can add an address to the containment address set that an existing deny policy references, add an application to a deny policy, suspend or restore a policy, clear the live sessions of an address, and then commit or roll back the change.

You can use this connector in **Agent Builder** and **Workflows**.

::::{note}
Agents can only call `blockIp` and the read actions (`listSecurityPolicies`, `listApplications`, `listActiveSessions`, `getSystemInformation`). They can't call `unblockIp`, `blockApplication`, `unblockApplication`, `disableSecurityPolicy`, `enableSecurityPolicy`, `commitConfig`, `rollbackConfig`, `clearSession`, or `executeRpc`. You can still run them in workflows or with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way.
::::

Every change this connector makes is staged in the device's candidate configuration. A change takes effect only when `commitConfig` runs. To put what an agent stages into effect, run `commitConfig` in a workflow or with the API.

## Prerequisites [juniper-srx-prerequisites]

* An Enterprise subscription, or the equivalent {{ecloud}} offering.
* A Juniper SRX Series firewall that you administer, physical or virtual, running on your own premises or in your own cloud. Tested with Juniper SRX 23.2R2.21.
* A standalone device. Chassis clusters aren't supported: their operational replies are wrapped per node, so the session and system information actions can read nothing.
* The device reachable from {{kib}} on the HTTPS port of its REST service.

## Create connectors in {{kib}} [define-juniper-srx-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**, or as needed when you're creating a rule, a workflow, or an agent.

### Get API credentials [juniper-srx-api-credentials]

1. Sign in to the SRX command line as an administrator.
2. Turn the REST service on for HTTPS. The service listens on port 3443 by default.
3. Create a Junos login user for {{kib}}. Give its login class the rights the actions need: enter configuration mode and commit, change the security hierarchy, roll back, clear sessions, and view operational data and the configuration. Do not give it the right to view secrets.
4. Create the security objects this connector edits. The connector doesn't create them for you:
    * a security address set that an existing deny security policy already references on its source side
    * optionally, a second address set that a deny policy references on its destination side
    * optionally, a deny security policy whose application match is a named application rather than `any`
5. Note the device address, the port, and the certificate the device presents.

Confirm the rights in step 3 against your own login class. Juniper doesn't publish a permission table for the REST service.

### Connector configuration [juniper-srx-connector-configuration]

Juniper SRX Firewall connectors have the following configuration properties:

| Property | Description |
| --- | --- |
| Name | The name of the connector. |
| SRX device address | The address of the device REST service with `https` and its port, for example `https://srx.example.com:3443`. Enter only the protocol, the host and the port, without a path. |
| Address book | The security address book that holds the containment address set. Defaults to the shared book, `global`. If your zones have their own book, enter its name. |
| Containment address set, source side | The address set an existing deny security policy references on its source side. Required. |
| Containment address set, destination side | The address set a deny security policy references on its destination side. Needed only for blocking or unblocking in the destination direction. |
| Deny security policy | The existing deny security policy that application blocking edits. Each application action can also name its own policy and zones. |
| Source zone of the deny policy | The source zone of that policy. |
| Destination zone of the deny policy | The destination zone of that policy. |
| Clearing sessions for a broad prefix | Whether `clearSession` can cover a prefix broader than a `/24`, or a `/120` for IPv6. Defaults to refusing. |
| Username | A Junos login user on the device. |
| Password | The password of that user. |
| CA certificate (PEM) | The PEM certificate of the authority that issued the certificate the device presents. Paste it with its line breaks intact. |
| Verification mode | How strictly to check the certificate the device presents. |

The connector talks HTTPS only. The device's plain HTTP port is not supported, because it carries the password in clear text.

If host name checking fails even though the certificate is trusted, set **Verification mode** to `certificate` and add the CA certificate. This can happen because SRX devices usually present a certificate that no public authority issued, often to a name or an address other than the one {{kib}} connects to. Don't turn verification off.

### Connector networking configuration [juniper-srx-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. These settings apply to all your connectors.

{applies_to}`serverless: preview` The device REST service must be reachable from your {{ecloud}} project, and the project must trust the certificate the device presents.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the device host to it.

### Test connectors [juniper-srx-connector-test]

You can test connectors as you're creating or editing the connector in {{kib}}. The test reads the software information of the device. It checks the address, the HTTPS port, the certificate settings and the device account.

## Connector actions [juniper-srx-connector-actions]

Each action sends one request to the device. The actions that change the configuration don't read it first: they send the change, and the device's own errors and warnings come back in the result. A `delete` of something that isn't there returns the warning `statement not found`. To check the device state before or after a change, chain a read action in a workflow.

### Block and unblock an address [juniper-srx-block-address]

Both actions take a `direction` input. `source`, the default, uses the source-side address set. `destination` uses the destination-side address set in the connector configuration, and `both` uses the two in the same request. The call is refused when a set it needs isn't set. Both address sets must already be referenced by a deny policy you created. The device creates an address set that doesn't exist, and such a set blocks nothing.

`blockIp`
:   Stage a block for an IP address or prefix by adding an address entry to the security address book and making it a member of the containment address set that an existing deny security policy references. The entry name is derived from the address, for example `192_0_2_250_32`, and an existing entry with that name gets the blocked prefix, so don't give other entries such names. Returns the derived address entry name, the address sets, the statements staged, and any warnings from the device.

`unblockIp`
:   Stage the removal of an IP address or prefix from the containment address set, with the same `direction` input as `blockIp`. Removes the set membership and leaves the address entry on the device, because a policy or a NAT rule can reference that entry. When the address isn't a member, the device returns the warning `statement not found`. Not available to agents.

### Block and unblock an application [juniper-srx-block-application]

Both actions return the policy, the statement staged, and any warnings from the device.

`blockApplication`
:   Stage a block for an application by adding it to the match of an existing deny security policy. Use `listApplications` to find the names the device accepts, including the `junos-` entries that ship with Junos OS. An application the device doesn't know fails the next commit. Name a deny policy: adding an application to a permit policy widens what it permits. The action doesn't check that the policy exists. A wrong policy name or zone pair stages a new policy that has only an application match. The device accepts it without a warning, and the next commit fails with `Missing mandatory statement` errors. Use `listSecurityPolicies` to check the name and zones first. To remove a partial policy, run `rollbackConfig`, which discards every staged change, or delete the policy on the device. Not available to agents.

`unblockApplication`
:   Stage the removal of an application from the match of a deny security policy. Don't remove the only application a policy matches: a policy with no application match fails the next commit. Not available to agents.

### Suspend and restore a policy [juniper-srx-policy-state]

Suspending a policy changes what the firewall matches. Once the configuration is committed, traffic the policy used to match falls through to the next matching policy. Suspending a deny policy can therefore expose traffic that a lower permit policy then allows, and suspending a permit policy can cut traffic the same way. Decide deliberately which policy to suspend, and check what sits below it.

Neither action is available to agents. The change is only staged until `commitConfig` runs, and `enableSecurityPolicy` restores the policy unchanged at any time.

`disableSecurityPolicy`
:   Stage a security policy as inactive. The device keeps the policy and marks it inactive. Policy name, source zone and destination zone are all required and are not read from the connector configuration. Not available to agents.

`enableSecurityPolicy`
:   Stage a suspended security policy as active again. The policy returns exactly as it was. Policy name, source zone and destination zone are all required. Traffic matches it again once the configuration is committed. Not available to agents.

### Commit and roll back [juniper-srx-commit]

`commitConfig` makes the whole candidate configuration the running configuration, including edits staged by any other user or session, not only the edits made through this connector. The device does not record who staged a candidate edit, and the connector doesn't show the whole difference a commit would publish. `executeRpc` (`get-configuration` with `compare`) shows the difference only for its allowed subtrees, so staged changes elsewhere, for example under `system`, don't appear. `commitConfig` with `check` validates the candidate and returns no difference. To review everything before committing, check the candidate on the device. The `comment` input is limited to 512 characters.

`rollbackConfig` only loads a configuration into the candidate and never commits. To put a rolled-back configuration in force, run `commitConfig` after it in the same workflow.

`commitConfig`
:   Commit the candidate configuration of the device. Not available to agents. `check` validates the candidate without committing it. `confirmed` commits and lets the device roll the commit back automatically. To keep the commit, call `commitConfig` again before the deadline, without `confirmed` and without `confirmTimeoutMinutes`. Returns whether the device committed or passed the check, the new revision, and any warnings.

`rollbackConfig`
:   Load an earlier configuration into the candidate configuration. Not available to agents.

    Index 0 loads the running configuration. This discards every uncommitted edit on the device, including edits staged by other users.

    An index from 1 to 49 loads that earlier committed configuration. Committing it afterwards reverts every change made since that commit, by anyone.

### Read policies, applications and the device [juniper-srx-reads]

`listSecurityPolicies`
:   List the zone-pair security policies on the device, including suspended ones, which carry an inactive flag, and policies supplied through configuration groups (`apply-groups`). The `database` input chooses between the candidate configuration (the default, which includes staged edits) and the committed configuration (what the device enforces now). The zone and name inputs narrow the answer.

    Global policies, which the device keeps under `security policies global`, aren't read. The actions in this connector all identify a policy by its zone pair.

`listApplications`
:   List the applications and application sets the device knows, including the `junos-` entries that ship with Junos OS. Set `includePredefined` to `false` to leave those entries out. `nameContains` narrows the answer by name. Each application comes with its protocol and ports, including those defined in its terms, which is where most of the `junos-` entries keep them.

`listActiveSessions`
:   List the live firewall sessions that match an address or prefix. At least one of `sourceIp` and `destinationIp` is required, and a prefix length of 0 is refused, because the device would otherwise list every session on the box. Returns the session identifier, the policy that admitted the session and both endpoints.

`getSystemInformation`
:   Read the host name, hardware model, operating system family and Junos OS release. Use it to confirm which device a run is talking to before anything is changed.

### Clear live sessions [juniper-srx-sessions]

`clearSession` matches the address on one side of a session: `source`, the default, or `destination`. To clear both sides, call it once per direction, for example as two steps in a workflow.

`clearSession`
:   Terminate the live sessions of an address or prefix. Returns the number of sessions the device cleared. Not available to agents. Takes effect immediately and can't be undone. Matching connections are cut, and clients have to reconnect. A prefix length of 0, such as `0.0.0.0/0` or `::/0`, is always refused, and no setting can allow it. A prefix broader than a `/24`, or a `/120` for IPv6, is refused unless **Clearing sessions for a broad prefix** is set to allow.

### Run a read-only device request [juniper-srx-execute-rpc]

The device has no read-only mode of its own, and its REST service runs any request it is given. The connector's own list of request names is the only control. The configuration read is offered only for a small set of allowed subtrees, because a configuration read can expose secrets.

For read-only use, create a second Juniper SRX Firewall connector whose device account can only view operational data and the configuration.

`executeRpc`
:   Run one read-only device request by name. Only the names on the connector's own list are accepted, and that list holds explicit names and never a name pattern. Raw request text is never accepted. Not available to agents, though workflows can still call it.

## Usage notes [juniper-srx-usage-notes]

A request the device refuses is reported with the device's own message. The device answers most refusals with HTTP 200, so the error carries no HTTP status of its own. Transport failures keep theirs, for example 401 for a wrong password. You decide whether to run the action again.

A successful commit on a shared device can carry warnings about configuration somebody else made. The connector returns them in `warnings` and does not treat them as a failure.

The list actions return at most 50 items by default, or up to 1,000 if you set `limit`. They set `truncated` when they cut the answer. Juniper documents no paging for these reads, so narrow the filter before you raise the limit.
