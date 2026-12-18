---
navigation_title: "Juniper SRX Firewall"
type: reference
description: "Use the Juniper SRX Firewall connector to block IP addresses and applications, suspend security policies, clear live sessions, and commit or roll back configuration on an SRX firewall."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Juniper SRX Firewall connector [juniper-srx-action-type]

The Juniper SRX Firewall connector connects {{kib}} to the REST service of a Juniper SRX firewall. Use it to contain a threat at the perimeter. You can add an address to the containment address set an existing deny policy references, add an application to a deny policy, suspend or restore a policy, clear the live sessions of an address, and then commit or roll back the change.

You can use this connector in **Agent Builder** and **Workflows**.

::::{note}
Two actions take effect across the whole device, so they aren't available to agents: `rollbackConfig` and `executeRpc`. You can still run them in workflows or with the [Run a connector](https://www.elastic.co/docs/api/doc/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way.
::::

Every change this connector makes is staged in the device's candidate configuration. A change takes effect only when `commitConfig` runs.

## Prerequisites [juniper-srx-prerequisites]

* An Enterprise subscription, or the equivalent {{ecloud}} offering.
* A Juniper SRX Series firewall that you administer, physical or virtual, running on your own premises or in your own cloud. Tested with Juniper SRX 23.2R2.21. There is no vendor-hosted edition of this product.
* The REST service turned on for HTTPS on the device, and the device reachable from {{kib}} on that port.
* A Junos login user for {{kib}}, and the security objects described in the next section.

## Create connectors in {{kib}} [define-juniper-srx-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**, or as needed when you're creating a rule, a workflow, or an agent.

### Get API credentials [juniper-srx-api-credentials]

1. Sign in to the SRX command line as an administrator.
2. Turn the REST service on for HTTPS. The service listens on port 3443 by default.
3. Create a Junos login user for {{kib}}. Give its login class the rights the actions need: enter configuration mode and commit, change the security hierarchy, roll back, clear sessions, and view operational data and the configuration. Do not give it the right to view secrets.
4. Create the security objects this connector edits but never creates:
    * a security address set that an existing deny security policy already references on its source side
    * optionally, a second address set that a deny policy references on its destination side
    * optionally, a deny security policy whose application match is a named application rather than `any`
5. Note the device address, the port, and the certificate the device presents.

Juniper publishes no permission table for the REST service. Treat the rights listed in step 3 as the expected set and confirm them against your own login class.

### Connector configuration [juniper-srx-connector-configuration]

Juniper SRX Firewall connectors have the following configuration properties:

| Property | Description |
| --- | --- |
| Name | The name of the connector. |
| SRX device address | The address of the device REST service with `https` and its port, for example `https://srx.example.com:3443`. Enter only the protocol, the host and the port, without a path. |
| Address book | The security address book that holds the containment address set. The shared book is named `global`. |
| Containment address set, source side | The address set an existing deny security policy references on its source side. Required. |
| Containment address set, destination side | The address set a deny security policy references on its destination side. Needed only for blocking or unblocking in the destination direction. |
| Deny security policy | The existing deny security policy that application blocking edits. |
| Source zone of the deny policy | The source zone of that policy. |
| Destination zone of the deny policy | The destination zone of that policy. |
| Clearing sessions for a broad prefix | Whether Clear sessions may cover a prefix broader than a `/24`, or a `/120` for IPv6. Defaults to refusing. |
| Username | A Junos login user on the device. |
| Password | The password of that user. |
| CA certificate | The PEM certificate of the authority that issued the certificate the device presents. Paste it with its line breaks intact. |
| Verification mode | How strictly to check the certificate the device presents. |

The connector talks HTTPS only. The device's plain HTTP port is not supported, because it carries the password in clear text.

SRX devices usually present a certificate no public authority issued. That certificate is often issued to a name or an address other than the one {{kib}} connects to, and host name checking then fails even though the certificate is trusted. Use a verification mode of `certificate` together with the CA certificate when that happens. Do not turn verification off.

### Connector networking configuration [juniper-srx-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. These settings apply to all your connectors.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the device host to it. That setting exists only in a self-managed {{stack}}.

{applies_to}`serverless: preview` The device REST service must be reachable from your {{ecloud}} project, and the project must trust the certificate the device presents.

### Test connectors [juniper-srx-connector-test]

You can test connectors as you're creating or editing the connector in {{kib}}. The test reads the software information of the device. It checks the address, the HTTPS port, the certificate settings and the device account.

## Connector actions [juniper-srx-connector-actions]

The connector never creates the address set, the address book or the deny security policy. Each action that changes the configuration reads the object first, so a missing one is reported as an error instead of being created silently. Those actions therefore need the right to view the configuration as well as the right to change it.

### Block and unblock an address [juniper-srx-block-address]

Both actions take a `direction` input. `source`, the default, uses the source-side address set. `destination` and `both` also need the destination-side address set in the connector configuration, and the call is refused when it isn't set. The connector does not change which side a policy matches on, so both address sets must already be referenced by a policy you created.

The device refuses to delete an address entry that an address set still uses, so `unblockIp` removes the entry itself only when no other address set still references it.

`blockIp`
:   Stage a block for an IP address or prefix by adding an address entry to the security address book and making it a member of the containment address set that an existing deny security policy references. Returns the derived address entry name, the address sets, and the statements staged. When the address is already a member, the outcome is `alreadyPresent` and nothing is staged.

`unblockIp`
:   Stage the removal of an IP address or prefix from the containment address set, with the same `direction` input as `blockIp`. Removes the set membership, and the address entry only when no other address set references it. Returns whether the entry was removed and which sets still reference it. When the address is not a member, the outcome is `alreadyAbsent` and nothing is staged.

### Block and unblock an application [juniper-srx-block-application]

Both actions return the policy and the applications it matches afterwards.

`blockApplication`
:   Stage a block for an application by adding it to the match of an existing deny security policy. Use `listApplications` to find the names the device accepts, including the `junos-` entries that ship with Junos OS. Refused when the policy already matches every application, because adding a named application there would change what the policy matches.

`unblockApplication`
:   Stage the removal of an application from the match of a deny security policy. Refused when the named application is the only one the policy matches, because a policy with no application match fails the commit of everything staged on the device.

### Suspend and restore a policy [juniper-srx-policy-state]

Suspending a policy changes what the firewall matches. Once the configuration is committed, traffic the policy used to match falls through to the next matching policy. Suspending a deny policy can therefore expose traffic that a lower permit policy then allows, and suspending a permit policy can cut traffic the same way. Decide deliberately which policy to suspend, and check what sits below it.

`disableSecurityPolicy` is available to agents, and two things bound what an agent can do with it. The change is only staged, so nothing the device enforces moves until `commitConfig` runs, and `enableSecurityPolicy` restores the policy unchanged at any time.

`disableSecurityPolicy`
:   Stage a security policy as inactive. The device keeps the policy and marks it inactive, so restoring it later brings it back unchanged. Policy name, source zone and destination zone are all required and are not read from the connector configuration.

`enableSecurityPolicy`
:   Stage a suspended security policy as active again. The policy returns exactly as it was. Policy name, source zone and destination zone are all required. Traffic matches it again once the configuration is committed.

### Commit and roll back [juniper-srx-commit]

`commitConfig` makes the whole candidate configuration the running configuration, including edits staged by any other user or session, not only the edits made through this connector. The device does not record who staged a candidate edit, so no check inside the connector can separate them.

The `commitConfig` result carries `preCommitDiff`, the difference between the candidate and the running configuration taken immediately before the commit, so you can see exactly what went live. The `comment` input is limited to 512 characters. That limit is this connector's own schema bound, not a device limit, because Juniper documents no limit for the commit note.

When `rollbackConfig` loads an earlier configuration and the commit then fails, the connector rolls the candidate back to index 0 and reports both outcomes.

`commitConfig`
:   Commit the candidate configuration of the device. `check` validates the candidate without committing it. `confirmed` commits but lets the device roll the commit back automatically unless you call `commitConfig` again, without `confirmed` and without `confirmTimeoutMinutes`, before the deadline. `commitConfig` refuses to commit when the candidate removes or suspends configuration outside the address book and the security policies this connector edits, because another session staged that change and the commit would publish it on the whole device, and the error names the places. Set `allowForeignChanges` to `true` to commit it anyway, only after you have read the difference with `check` and the removal is meant to go live.

`rollbackConfig`
:   Roll the device configuration back. Index 0 replaces the candidate configuration with the running configuration, which discards every uncommitted edit on the device, including edits staged by other users, and does not commit. An index from 1 to 49 loads that earlier committed configuration and then commits it, which reverts every change made since that commit, by anyone. Not available to agents.

### Read policies, applications and the device [juniper-srx-reads]

`listSecurityPolicies`
:   List the security policies on the device. Reads the configuration, so a suspended policy is still listed and carries an inactive flag. The `database` input chooses the candidate configuration, which includes staged edits and is the default, or the committed configuration, which is what the device enforces now. The zone and name inputs narrow the answer.

`listApplications`
:   List the applications and application sets the device knows. The entries that ship with Junos OS live in a hidden group and are returned only when inherited defaults are requested, which is the default. `nameContains` narrows the answer by name.

`getSystemInformation`
:   Read the host name, hardware model, operating system family and Junos OS release. Use it to confirm which device a run is talking to before anything is changed.

### Clear live sessions [juniper-srx-sessions]

For `clearSession`, `direction` `source`, the default, clears one side. `direction` `both` clears the source side and then the destination side as two separate steps that are not atomic, so one side can succeed while the other fails. A failure on the destination side after the source side succeeded is reported as an error naming both outcomes, and running the action again is safe.

`listActiveSessions`
:   List the live firewall sessions that match an address or prefix. At least one of `sourceIp` and `destinationIp` is required, because without a filter the device lists every session on the box and Juniper documents no paging or size limit for that answer. Returns the session identifier, the policy that admitted the session and both endpoints.

`clearSession`
:   Terminate the live sessions of an address or prefix. Takes effect immediately and cannot be undone, so matching connections are cut and clients have to reconnect. A prefix length of 0, such as `0.0.0.0/0` or `::/0`, is always refused, and no setting can allow it. A prefix broader than a `/24`, or a `/120` for IPv6, is refused unless **Clearing sessions for a broad prefix** is set to allow.

### Run a read-only device request [juniper-srx-execute-rpc]

The device has no read-only mode of its own and its REST service runs any request it is given, so the connector's own list of names is the only control. The connector builds the request itself from the chosen name and plain name-and-value parameters. The configuration read is offered only for a small set of allowed subtrees, because a configuration read can expose secrets.

For read-only use, create a second Juniper SRX Firewall connector whose device account may only view operational data and the configuration.

`executeRpc`
:   Run one read-only device request by name. Only the names on the connector's own list are accepted, and that list holds explicit names and never a name pattern. Raw request text is never accepted. Not available to agents, though workflows can still call it.

## Usage notes [juniper-srx-usage-notes]

A refused call is reported with the status and the message the device gave, and you decide whether to run it again.

A successful commit on a shared device can carry warnings about configuration somebody else made. The connector returns them in `warnings` and does not treat them as a failure.

The three list actions cut their answer at `limit` and set `truncated` when they did. Juniper documents no paging for these reads, so narrow the filter rather than raising the limit.
