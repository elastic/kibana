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

The connector works with an on-premises Forescout Enterprise Manager or standalone appliance that runs the Forescout Web API plugin. The connector doesn't support cloud or SaaS editions of Forescout. It was tested with Forescout CounterACT Appliance 9.1.2 (build 602).

You can use this connector in **Agent Builder** and **Workflows**. All four actions are available to agents.

## Prerequisites [forescout-eyesight-prerequisites]

Before you create the connector, make sure that:

* You have an on-premises Forescout Enterprise Manager or standalone appliance.
* The Forescout Web API plugin (part of eyeExtend Connect) is installed and running on it.
* The Enterprise Manager or appliance is reachable from the {{kib}} host over HTTPS (port 443, or the port of your Web API).

## Create connectors in {{kib}} [define-forescout-eyesight-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [forescout-eyesight-api-credentials]

Prepare Forescout so that {{kib}} can reach it and sign in:

1. Connect to the Enterprise Manager, not to an appliance that it manages. A managed appliance refuses the login with a `503` error.
2. In the Forescout Console, go to **Tools** → **Options** → **Web API**. In **User Settings**, add a Web API user with a username and password.
3. On the **Client IPs** tab, add the outbound IP address of the {{kib}} host. Forescout refuses the login from an address that isn't in this list: the request fails with a `401` error and no message. On {{ech}} deployments on AWS or Azure, you can use the [egress static IPs](https://www.elastic.co/docs/deploy-manage/security/elastic-cloud-static-ips). Serverless projects and {{ech}} deployments on GCP don't have egress static IPs, so there's no fixed address to add. The connector can't sign in from them unless Forescout accepts a wider range of addresses that includes {{kib}}.
4. Check the certificate of the Enterprise Manager or appliance. It's often self-signed. In that case, upload the certificate of the authority that issued it as a `.pem` or `.crt` file in **CA certificate (PEM)** when you create the connector.

### Connector configuration [forescout-eyesight-connector-configuration]

Forescout eyeSight connectors have the following configuration properties:

Forescout URL
:   The `https` address of the Forescout Enterprise Manager, or of a standalone appliance, that runs the Web API plugin, for example `https://forescout-em.example.com`. Include the port only when it isn't 443, and don't include a path.

Username
:   The username of the Web API user.

Password
:   The password of the Web API user.

CA certificate (PEM)
:   Optional. For a Forescout certificate that is self-signed or issued by a private certificate authority, upload the certificate of that authority as a PEM file (`.pem` or `.crt`).

Verification mode
:   How the connector verifies the Forescout TLS certificate. Certificate verification is on by default. If the Forescout certificate is self-signed, keep verification on and upload the **CA certificate (PEM)** file. With verification on and no CA certificate, the connector refuses the self-signed certificate with a certificate error. Setting the mode to `none` turns verification off and isn't recommended.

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
:   Reads every property that Forescout holds for one endpoint. Pass exactly one of these identifiers:

    * `ip`: an IPv4 address.
    * `mac`: a MAC address of 12 hex digits, in any case. Pass it plain, as `listHosts` returns it, or separated by colons, dashes, or dots.
    * `id`: the `hostId` from `listHosts`.

    Returns `found`, and `host` with the host's `id`, `ip`, `mac`, and its properties in `fields`, keyed by host-field name. The properties include the operating system, compliance state, logged-on user, segment, and the properties of installed plugins.

    `found: false` means that Forescout has no endpoint with that `ip` or `id`. Forescout can take about a minute to give that answer, so with the default {{kib}} response timeout, the lookup usually fails with a timeout first (see [Troubleshooting](#forescout-eyesight-troubleshooting)). An unknown `mac` doesn't return `found: false`. The action fails with a `500` error instead.

    Forescout can report `ip` or `mac` as the text `undefined` for some endpoints. Look up those endpoints by another identifier.

`listPolicies`
:   Lists all Forescout policies with their `policyId`, `name`, `description`, and rules. Each rule has a `ruleId` and `name`. Pass a policy or rule ID to `listHosts` as `matchRuleId` to list the hosts it matches. Very large IDs are returned as strings, so they keep their exact digits.

`listHostFields`
:   Lists the host fields (properties) that Forescout defines, including the ones that installed plugins add. Each field has `name` (the internal name), `label` (the name in the Forescout Console), `description`, and `type`. Forescout can define more than a thousand host fields.

    * `search`: keeps only the fields whose name, label, description, or type contains the term, ignoring case.
    * `limit`: the most fields to return, 1 to 400 (default 200). To narrow the list, use `search`.
    * Returns `hostFields`, `total` (the number of host fields Forescout defines), `matched` (the number that match `search`), `returned`, and `truncated`. No match returns an empty list.

    The values in `name` are the filter names of `listHosts`, the keys of `fields` in `getHost`, and the property names that Forescout uses for hosts.

## Troubleshooting [forescout-eyesight-troubleshooting]

| Symptom | Cause and fix |
| --- | --- |
| The login is refused with `401` and `Authentication failed for user` | Check the username and password of the Web API user. |
| The login is refused with `401` and no message | Forescout refuses the login from an address that isn't in the **Client IPs** list. Add the outbound IP address of the {{kib}} host. See [Get API credentials](#forescout-eyesight-api-credentials). |
| The login fails with `503` and `Service not available from this server` | Forescout documents this answer for a login on an appliance that the Enterprise Manager manages. Use the Enterprise Manager address. |
| A certificate error, such as `self-signed certificate` | The Forescout certificate is self-signed or issued by a private authority. See **Verification mode** in [Connector configuration](#forescout-eyesight-connector-configuration). |
| `getHost` with an `ip` or `id` fails with a timeout after about a minute | Forescout can take about a minute to answer for an unknown IP address or object ID, which can exceed the default {{kib}} response timeout of 60 seconds. The endpoint is most likely unknown to Forescout. Check it with `listHosts`, or look it up by `mac`. On self-managed and {{ech}} deployments, you can also increase `xpack.actions.responseTimeout`. |
| `getHost` with a `mac` fails with `500` | Forescout knows no endpoint with this MAC address, or couldn't read it. Check the address with `listHosts`. |
| `listHosts` fails with `500` | A filter name isn't a host-field name. Get the names from `listHostFields`. |
