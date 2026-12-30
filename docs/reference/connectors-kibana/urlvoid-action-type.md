---
navigation_title: "URLVoid"
applies_to:
  stack: preview 9.3
  serverless: preview
---

# URLVoid connector [urlvoid-action-type]

The URLVoid connector checks domain and URL reputation using multi-engine scanning.

You can use this connector in **Agent Builder** and **Workflows**.

## Create connectors in {{kib}} [define-urlvoid-ui]

You can create connectors in **{{stack-manage-app}} > {{connectors-ui}}**. For example:

### Connector configuration [urlvoid-connector-configuration]

URLVoid connectors have the following configuration properties:

API Key
:   The API key for authentication. The kind of key you need depends on your version:

    - {applies_to}`serverless: preview` {applies_to}`stack: preview 9.7+` An APIVoid v2 API key
    - {applies_to}`stack: preview 9.3-9.6` A URLVoid API key

## Test connectors [urlvoid-action-configuration]

You can test connectors as you're creating or editing the connector in {{kib}}.

The URLVoid connector has the following actions:

Scan Domain
:   Scan a domain name against blocklist engines. Returns its reputation, the number of detections, and the engines that flagged it.  
    - **Domain** (required): The domain name to scan.  

Check URL
:   Check a full URL for reputation and safety. Returns its reputation and the blocklist detections of its domain.  
    - **URL** (required): The URL to check.  

Get Domain Info
:   Retrieve detailed information about a domain including registrar and creation date.  
    - **Domain** (required): The domain name.  

Scan Domain Stats
:   Check how much of your API quota remains.

## Connector networking configuration [urlvoid-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking configurations, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, which {{serverless-full}} projects don't have, the host to add depends on your version:

- {applies_to}`stack: preview 9.7+` Add `api.apivoid.com`.
- {applies_to}`stack: preview 9.3-9.6` Add `api.urlvoid.com`.

## Get API credentials [urlvoid-api-credentials]

To use the URLVoid connector, you need an API key.

::::{applies-switch}
:::{applies-item} { serverless: preview, stack: preview 9.7+ }

The connector calls the [APIVoid v2 API](https://docs.apivoid.com/), so you need an APIVoid v2 API key. If you created the connector with a URLVoid API key, replace it with the new key.

1. Sign in to the [APIVoid dashboard](https://dash.apivoid.com/), or sign up.
2. Choose an API plan that suits your needs.
3. Create an API key in the dashboard.
4. Copy the API key to configure the connector.

:::
:::{applies-item} stack: preview 9.3-9.6

1. Go to [URLVoid](https://www.urlvoid.com/).
2. Sign up for an API account.
3. Choose an API plan that suits your needs.
4. After purchase, you'll receive your API key via email.
5. Copy the API key to configure the connector.

:::
::::
