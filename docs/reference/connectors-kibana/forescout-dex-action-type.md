---
navigation_title: "Forescout DEX"
type: reference
description: "Update Forescout host properties and add or remove values in Forescout lists through the Forescout Data Exchange (DEX) web service."
applies_to:
  stack: preview 9.7+
  serverless: preview
---

# Forescout DEX connector [forescout-dex-action-type]

Use the Forescout DEX connector to write to Forescout through the Data Exchange (DEX) web service. You can set host property values on an endpoint that Forescout manages, and add values to or remove values from Forescout lists. Forescout policies that read these properties and lists then act on the endpoint, for example to block, quarantine, or release it. To read endpoint data, use the Forescout eyeSight connector.

The connector works with an on-premises Forescout Enterprise Manager or standalone appliance that runs the Forescout DEX plugin. The connector doesn't support cloud or SaaS editions of Forescout. It was tested with Forescout CounterACT Appliance 9.1.2 (build 602).

You can use this connector in **Agent Builder** and **Workflows**. None of its actions is offered to agents, because each one changes how Forescout enforces policy on your network: run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, and a workflow can run them too, including a workflow that an agent starts. To keep these actions from running, enable only the actions you need on the connector, and use a DEX account that is associated with only the host properties and lists that the connector must write.
::::

## Prerequisites [forescout-dex-prerequisites]

Before you create the connector, make sure that:

* You have an on-premises Forescout Enterprise Manager or standalone appliance.
* The eyeExtend Connect module is licensed and the Data Exchange (DEX) plugin is running on it.
* The Authentication module with the User Directory plugin is installed.
* The host properties and lists that the connector writes already exist in Forescout. The connector never creates a property, a list, or an endpoint.
* The Enterprise Manager or appliance is reachable from the {{kib}} host over HTTPS (port 443, or the port in your Forescout URL).

## Create connectors in {{kib}} [define-forescout-dex-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [forescout-dex-api-credentials]

Prepare Forescout so that {{kib}} can reach the DEX web service and sign in:

1. In the Forescout Console, go to **Tools** → **Options** → **Data Exchange (DEX)** → **CounterACT Web Service** → **Accounts**. Add an account with a user name and password, or note an existing account. Note the values in the **User Name** and **Name** columns of the account. You need both to sign in, because DEX uses the account name to find the account.
2. Go to **Tools** → **Options** → **Data Exchange (DEX)** → **Properties**. Make sure that every host property you want to set exists and is associated with the account.

   If a property isn't associated with the account, Forescout refuses the update and `updateHostFields` fails with the Forescout error code.
3. Go to **Tools** → **Options** → **Data Exchange (DEX)** → **CounterACT Web Service** → **Security Settings**. Add the IP address that {{kib}} connects from to the allowlist, then select **Apply**.

   Forescout accepts requests only from allowlisted addresses. On a self-managed deployment, add the outbound IP address of the {{kib}} host. On {{ech}} deployments on AWS or Azure, you can use the [egress static IPs](https://www.elastic.co/docs/deploy-manage/security/elastic-cloud-static-ips). Serverless projects and {{ech}} deployments on GCP have no fixed address to add, so the connector can't sign in from them unless Forescout accepts a wider range of addresses that includes {{kib}}.
4. On Forescout 8.5.1 and later, turn on the **Others** permission for the web service.

   Without it, Forescout refuses every request with `FSAPI_AUTHENTICATION_FAILED`, even with the right password.

### Connector configuration [forescout-dex-connector-configuration]

Forescout DEX connectors have the following configuration properties:

Forescout URL
:   The `https` address of the Forescout Enterprise Manager, or of a standalone appliance, that runs the DEX plugin, for example `https://forescout.example.com`. Include the port only when it isn't 443, and don't include a path.

Username
:   The DEX web service login, in the form `user name@account name`. In **Tools** → **Options** → **Data Exchange (DEX)** → **CounterACT Web Service** → **Accounts**, enter the value of the **User Name** column, then `@`, then the value of the **Name** column of the same account, for example `dex-user@soc-account`. DEX needs the account name to find the account, so a user name alone is refused.

Password
:   The password of the DEX web service account.

CA certificate (PEM)
:   Optional. For a Forescout certificate that is self-signed or issued by a private certificate authority, upload the certificate of that authority as a `.pem` or `.crt` file in PEM format.

Verification mode
:   How the connector verifies the Forescout TLS certificate. Certificate verification is on by default. If the Forescout certificate is self-signed, keep verification on and upload the **CA certificate (PEM)**. With verification on and no CA certificate, the connector refuses the self-signed certificate with a certificate error. Setting the mode to `none` turns verification off and isn't recommended.

### Connector networking configuration [forescout-dex-connector-networking-configuration]

On self-managed and {{ech}} deployments, use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations. The host of the **Forescout URL** must be in the {{kib}} allowed hosts list (`xpack.actions.allowedHosts`).

### Test connectors [forescout-dex-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test sends a list request that names no list, so nothing changes in Forescout. It confirms the URL, the DEX account, and the TLS settings.

## Connector actions [forescout-dex-connector-actions]

The Forescout DEX connector exposes the following actions.

`updateHostFields`
:   Sets host property values on one endpoint that Forescout already manages. A single-value property gets the new value. A list or composite property that isn't set to aggregate new values loses its earlier values. One that aggregates keeps them and adds the new ones.

    * `hostKeyType`: how the endpoint is identified, `ip` (default) or `mac`.
    * `hostKey` with `hostKeyType` `ip`: the IPv4 address of the endpoint, for example `10.0.0.5`. DEX doesn't support IPv6 addresses.
    * `hostKey` with `hostKeyType` `mac`: the MAC address of the endpoint, for example `00:50:56:a1:b2:c3`. You can also use the form that the Forescout eyeSight connector returns, `005056a1b2c3`, or dashes or dots as separators, in upper or lower case. The connector sends the address to Forescout in lower case with colons.
    * `properties`: up to 50 host properties, each with `name` (the DEX property name) and `values` (1 to 100 values, or one value for a single-value property).
    * `compositeProperties`: up to 20 composite (table) properties, each with `name` and up to 50 `rows`. Each row has up to 50 `fields`, each with `name` and `value`.

    Pass at least one entry in `properties` or `compositeProperties`. Returns `code` and `message`, the status that Forescout reports, `hostKeyType`, `hostKey`, and the names of the properties that were sent in `propertyNames` and `compositePropertyNames`.

`addHostsToList`
:   Adds values, such as IP addresses, MAC addresses, or user names, to existing Forescout lists. Every value is added to every named list.

    * `lists`: 1 to 20 list names, as defined in **Tools** → **Options** → **Lists**.
    * `values`: 1 to 500 values.

    Returns `code` and `message`, the status that Forescout reports, `lists`, and `valueCount`, the number of values sent to each list.

`removeHostsFromList`
:   Removes values from existing Forescout lists, for example to take an endpoint off a blocklist. Every value is removed from every named list. The action needs at least one value, so it never clears a whole list.

    * `lists`: 1 to 20 list names.
    * `values`: 1 to 500 values.

    Returns `code` and `message`, the status that Forescout reports, `lists`, and `valueCount`, the number of values sent for removal from each list.

## Troubleshooting [forescout-dex-troubleshooting]

| Symptom | Cause and fix |
| --- | --- |
| The action fails with `FSAPI_AUTHENTICATION_FAILED` | Forescout refused the sign-in. Check the **Username** (the account's **User Name**, then `@`, then its **Name**), the **Password**, check that the {{kib}} address is on the DEX web service IP allowlist, and on Forescout 8.5.1 and later check the **Others** permission. Forescout locks the account after the number of password failures set in **Security Settings**, so fix the credentials before you try again. |
| A certificate error, such as `self-signed certificate` | The Forescout certificate is self-signed or issued by a private authority. Upload the certificate of that authority in **CA certificate (PEM)**. |
| The action fails with another Forescout code | Forescout refused the request. The message names the reason, for example a property or list that doesn't exist or isn't associated with the account, or an endpoint that Forescout doesn't manage. Create or associate the property or list in Forescout, or check the endpoint address. |
| The action fails with `Forescout returned a response the connector does not recognize` | Forescout sent an answer that isn't a DEX status, for example a login page or an error page from a proxy. Check that the **Forescout URL** points at the Enterprise Manager or appliance that runs the DEX plugin, then check in the Forescout Console whether the change was made before you run the action again. |
