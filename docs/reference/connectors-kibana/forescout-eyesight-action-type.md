---
navigation_title: "Forescout eyeSight"
type: reference
description: "Find Forescout eyeSight endpoints by IP address, MAC address, or policy, and read their properties, policies, and host fields."
applies_to:
  stack: preview 9.7+
  serverless: preview
---

# Forescout eyeSight connector [forescout-eyesight-action-type]

Use the Forescout eyeSight connector to look up the endpoints that Forescout eyeSight discovers and classifies on your network. You can list endpoints by policy, online state, or property value, read every property of one endpoint, and list the policies and host fields (properties) that Forescout defines. The connector reads data only and changes nothing in Forescout.

The connector works with an on-premises Forescout Enterprise Manager or standalone appliance that runs the Forescout Web API plugin. The connector doesn't support cloud or SaaS editions of Forescout. It was tested with Forescout CounterACT Appliance 9.1.2 (build 602). Other versions aren't tested.

You can use this connector in **Agent Builder** and **Workflows**. All four actions are available to agents.

## Create connectors in {{kib}} [define-forescout-eyesight-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [forescout-eyesight-api-credentials]

Prepare Forescout so that {{kib}} can reach it and sign in:

1. Make sure the Forescout Web API plugin (part of eyeExtend Connect) is installed and running on the Enterprise Manager or standalone appliance. Use the address of the Enterprise Manager, not of an appliance that the Enterprise Manager manages: Forescout documents a `503` answer to a login on a managed appliance.
2. In the Forescout Console, open the configuration of the Web API plugin (the menu path depends on your Forescout version). In **User Settings**, add a Web API user with a username and password.
3. In the same configuration, add the outbound IP address of the {{kib}} host to the **Client IPs** list.
4. Make sure the Enterprise Manager or appliance is reachable from the {{kib}} host over HTTPS (port 443, or the port of your Web API).
5. Check the certificate of the Enterprise Manager or appliance. It's often self-signed. In that case, paste the certificate of the authority that issued it in **CA certificate** when you create the connector.

### Connector configuration [forescout-eyesight-connector-configuration]

Forescout eyeSight connectors have the following configuration properties:

Forescout URL
:   The `https` address of the Forescout Enterprise Manager, or of a standalone appliance, that runs the Web API plugin, for example `https://forescout-em.example.com`. Include the port only when it isn't 443, and don't include a path.

Username
:   The username of the Web API user.

Password
:   The password of the Web API user.

CA certificate
:   Optional. For a Forescout certificate that is self-signed or issued by a private certificate authority, paste the certificate of that authority in PEM format.

Verification mode
:   How the connector verifies the Forescout TLS certificate. Certificate verification is on by default. If the Forescout certificate is self-signed, keep verification on and paste the **CA certificate**. With verification on and no CA certificate, the connector refuses the self-signed certificate with a certificate error. Setting the mode to `none` turns verification off and isn't recommended.

### Connector networking configuration [forescout-eyesight-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. The host of the Forescout URL must be in the {{kib}} allowed hosts list (`xpack.actions.allowedHosts`).

### Test connectors [forescout-eyesight-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test signs in to the Web API and reads the host fields. It confirms the URL, the Web API user, and the TLS settings, and reports how many host fields it read.

## Connector actions [forescout-eyesight-connector-actions]

The Forescout eyeSight connector exposes the following actions:

`listHosts`
:   Lists the endpoints that Forescout sees with their identifiers: `hostId`, `ip`, `ipv6`, and `mac`. Returns `hosts`, `total` (the number of hosts in Forescout's answer), `returned`, and `truncated`. Use `getHost` to read the properties of a host.

    * `online`: `true` returns only online hosts, `false` only offline hosts. Without it, hosts in any state are returned.
    * `matchRuleId`: one policy ID or rule ID from `listPolicies`. Only the hosts that match it are returned.
    * `hostFieldFilters`: up to 20 host-field filters as name and value pairs, for example `{"va_netfunc": "Windows"}`. Use the internal names that `listHostFields` returns in `name`, not the labels. An unknown name fails the action with a `500` error.
    * `limit`: the most hosts to return, 1 to 1,000 (default 100). Forescout returns all matching hosts in one answer, and the connector keeps the first `limit` of them. When `truncated` is `true`, narrow the filters.

`getHost`
:   Reads every property that Forescout holds for one endpoint, found by exactly one of `ip` (an IPv4 address), `mac` (a MAC address of 12 hex digits, plain as `listHosts` returns it or separated by colons, dashes, or dots, in any case), or `id` (the `hostId` from `listHosts`). Returns `found` and `host` with the host's `id`, `ip`, `mac`, and its properties in `fields`, keyed by host-field name, for example the operating system, compliance state, logged-on user, segment, and the properties of installed plugins.

    When Forescout answers `404`, the action returns `found: false`. For an unknown `ip` or `id`, Forescout can take about a minute to answer, so the action can fail with a timeout instead (see [Troubleshooting](#forescout-eyesight-troubleshooting)). An unknown `mac` fails the action with a `500` error. Forescout can report `ip` or `mac` as the text `undefined` for some endpoints: look those up by another identifier.

`listPolicies`
:   Lists all Forescout policies with their `policyId`, `name`, `description`, and rules. Each rule has a `ruleId` and `name`. Pass a policy or rule ID to `listHosts` as `matchRuleId` to list the hosts it matches. IDs that are too large for a JSON number in JavaScript are returned as strings with the exact digits.

`listHostFields`
:   Lists the host fields (properties) that Forescout defines, the core ones and those that installed plugins add, each with `name` (the internal name), `label` (the name in the Forescout Console), `description`, and `type`. Forescout can define more than a thousand host fields.

    * `search`: keeps only the fields whose name, label, description, or type contains the term, ignoring case.
    * `limit`: the most fields to return, 1 to 400 (default 200). Use `search` to narrow the list: Forescout can define more than a thousand host fields.
    * Returns `hostFields`, `total` (the number of host fields Forescout defines), `matched` (the number that match `search`), `returned`, and `truncated`. No match returns an empty list.

    The values in `name` are the filter names of `listHosts`, the keys of `fields` in `getHost`, and the property names that Forescout uses for hosts.

### Behavior of the actions [forescout-eyesight-action-behavior]

* **Pagination.** The Forescout Web API doesn't page these answers. `listHosts` and `listHostFields` keep the first `limit` items.
* **Errors.** A failed request fails the action with the HTTP status.

## Troubleshooting [forescout-eyesight-troubleshooting]

| Symptom | Cause and fix |
| --- | --- |
| The login is refused with `401` and `Authentication failed for user` | Check the username and password of the Web API user. |
| The login fails with `503` and `Service not available from this server` | Forescout documents this answer for a login on an appliance that the Enterprise Manager manages. Use the Enterprise Manager address. |
| A certificate error, such as `self-signed certificate` | The Forescout certificate is self-signed or issued by a private authority. See **Verification mode** in [Connector configuration](#forescout-eyesight-connector-configuration). |
| `getHost` with an `ip` or `id` fails with a timeout after about a minute | Forescout answers an unknown IP address or object ID only after about a minute, which is longer than the default {{kib}} response timeout of 60 seconds (`xpack.actions.responseTimeout`). The endpoint is most likely unknown to Forescout. Check it with `listHosts`, look it up by `mac`, or increase the response timeout. |
| `getHost` with a `mac` fails with `500` | Forescout knows no endpoint with this MAC address, or couldn't read it. Check the address with `listHosts`. |
| `listHosts` fails with `500` | A filter name isn't a host-field name. Get the names from `listHostFields`. |
