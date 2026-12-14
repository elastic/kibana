---
navigation_title: "URLVoid"
applies_to:
  stack: preview 9.3
  serverless: preview
---

# URLVoid connector [urlvoid-action-type]

The URLVoid connector communicates with the [APIVoid v2 API](https://docs.apivoid.com/), which now provides URLVoid's API, to check domain and URL reputation using multi-engine scanning.

You can use this connector in **Agent Builder** and **Workflows**.

## Create connectors in {{kib}} [define-urlvoid-ui]

You can create connectors in **{{stack-manage-app}} > {{connectors-ui}}**. For example:

### Connector configuration [urlvoid-connector-configuration]

URLVoid connectors have the following configuration properties:

API Key
:   The APIVoid v2 API key for authentication. Keys for URLVoid's legacy API don't work; refer to [Get API credentials](#urlvoid-api-credentials).

## Test connectors [urlvoid-action-configuration]

You can test connectors as you're creating or editing the connector in {{kib}}.

The URLVoid connector has the following actions:

Scan Domain
:   Scan a domain name against blocklist engines. Returns its risk score, detection count, number of engines checked, and the engines that flagged it.  
    - **Domain** (required): The domain name to scan.  

Check URL
:   Check a full URL for reputation and safety. Returns its risk score, the blocklist detections of its domain, and where it redirects.  
    - **URL** (required): The URL to check.  

Get Domain Info
:   Retrieve registration details about a domain, including registrar, owner, creation date, age, and nameservers.  
    - **Domain** (required): The domain name.  

Scan Domain Stats
:   Get the API credits remaining and when they next reset.

## Connector networking configuration [urlvoid-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking configurations, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

## Get API credentials [urlvoid-api-credentials]

To use the URLVoid connector, you need an APIVoid v2 API key. Connectors created with a key for URLVoid's legacy API need a new key.

1. Sign in to the [APIVoid dashboard](https://dash.apivoid.com/), or sign up.
2. Choose an API plan that suits your needs.
3. Create an API key in the dashboard.
4. Copy the API key to configure the connector.
