---
navigation_title: "Zscaler"
type: reference
description: "Block or allow URLs and IP addresses, edit custom URL categories, look up URL classifications, and read Sandbox reports in Zscaler Internet Access."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Zscaler connector [zscaler-action-type]

Use the Zscaler connector to contain web threats in Zscaler Internet Access (ZIA). You can add URLs, domains, and IP addresses to the ZIA denylist or allowlist, add URLs to or remove URLs from a custom URL category, and activate the staged changes.

To investigate, you can look up how ZIA classifies a URL, read the Cloud Sandbox report of a file, and read the denylist, the allowlist, the URL categories, and the activation status. The connector works with the ZIA cloud service through the Zscaler OneAPI, and signs in with an API client of Zscaler Authentication Service (ZIdentity).

Tested with Zscaler Internet Access API v1 (SaaS).

You can use this connector in **Agent Builder** and **Workflows**. Agents in Agent Builder can use only these actions that read data: `lookupUrlClassification`, `getSandboxReport`, `listUrlCategories`, `getUrlCategory`, and `getActivationStatus`. The actions that change the ZIA configuration, and `getDenylist` and `getAllowlist`, aren't available to agents: run them in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{note}
This limit applies to agents only. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including the actions that change data, if the API client's role has write access. A workflow can also run them, including a workflow that an agent starts.

To keep these actions from running, enable only the read actions on the connector. For a connector that only agents should use, also give the API client a read-only ZIA role.
::::

::::{important}
Every denylist, allowlist, and custom URL category change is saved but not applied to traffic until you run `activateChanges`, or until an administrator activates the changes in the ZIA Admin Portal. Activation applies the pending changes of every administrator of the organization, not only the changes this connector made.
::::

## Prerequisites [zscaler-prerequisites]

Before you create the connector, make sure that:

* Your ZIA organization uses Zscaler Authentication Service (ZIdentity) and OneAPI.
* You can sign in to the ZIA Admin Portal as an administrator who can create API roles, and to Zscaler Authentication Service as an administrator who can create API clients.
* For `getSandboxReport`, your organization has a Cloud Sandbox subscription.

## Create connectors in {{kib}} [define-zscaler-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [zscaler-api-credentials]

The connector signs in as a Zscaler Authentication Service API client with the OAuth 2.0 client credentials grant. A ZIA API role assigned to the client decides which actions work.

1. In the ZIA Admin Portal, go to **Administration** → **Role Management** and select the API role for the connector. Use an existing role or add one. Zscaler describes the permissions of a role in [Adding API roles](https://help.zscaler.com/zia/adding-api-roles).
2. In Zscaler Authentication Service, go to **Integration** → **API Resources** → **Zscaler APIs** → **ZIA**. Your ZIA roles are listed as resources. If a role you just added isn't listed, select **Sync Now**.
3. Go to **Integration** → **API Clients** and add an API client with a client secret.
4. On the client's **Resources** tab, open the **ZIA** list and select the role from step 1. A role change can take a few minutes to reach the API.
5. Copy the **Client ID** and the client secret into the connector. Zscaler shows the secret only once.
6. Note the vanity domain of your Zscaler Authentication Service sign-in address, for example `acme` in `https://acme.zslogin.net`. The token URL is `https://<vanity domain>.zslogin.net/oauth2/v1/token`, or `https://<vanity domain>.zsloginbeta.net/oauth2/v1/token` for the Beta cloud.

The connector adds no permission checks of its own: the ZIA API role is the control over what the connector can do.

### Permissions by action [zscaler-permissions]

The connector was tested with a ZIA API role that has read and write access to the ZIA policy features.

With the ZIA role named **Read-Only API Role**, the actions that read data work: `lookupUrlClassification`, `getSandboxReport`, `listUrlCategories`, `getUrlCategory`, `getDenylist`, `getAllowlist`, and `getActivationStatus`. The actions that change data fail with a 403 error (`RBA_LIMITED`). ZIA names the access that is missing in the error message:

* `blockUrl`, `unblockUrl`, `blockIp`, and `unblockIp`: Advanced Threat Protection.
* `allowUrl` and `removeAllowedUrl`: access on any one of Malware Protection and Advanced Threat Protection.
* `addUrlToCategory` and `removeUrlFromCategory`: Web Url Classification.

### Connector configuration [zscaler-connector-configuration]

Zscaler connectors have the following configuration properties:

Zscaler cloud
:   The Zscaler cloud of your organization. The default is `production`. The connector builds the API address from the cloud, as in the following table.

| Zscaler cloud | API address | Token URL domain |
| --- | --- | --- |
| `production` | `https://api.zsapi.net/zia/api/v1` (default) | `zslogin.net` |
| `beta` | `https://api.beta.zsapi.net/zia/api/v1` | `zsloginbeta.net` |

Token URL
:   The token endpoint of your Zscaler Authentication Service: `https://<vanity domain>.zslogin.net/oauth2/v1/token`, or `zsloginbeta.net` for the Beta cloud. Use the domain of the same cloud as **Zscaler cloud**. The connector accepts only these Zscaler token addresses, and it doesn't check that the domain matches **Zscaler cloud**.

Client ID
:   The client ID of the Zscaler Authentication Service API client.

Client secret
:   The client secret of the same API client. The connector sends the client ID and secret in the token request body and requests the audience `https://api.zscaler.com` that Zscaler documents for OneAPI. It requests no scope: the client's ZIA role decides what it can do.

### Connector networking configuration [zscaler-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add the hosts of the API address and of the token URL to it.

### Test connectors [zscaler-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test gets an access token and reads the ZIA activation status. It confirms the token URL, the client credentials, the Zscaler cloud, and that the API client has a ZIA role. When the token endpoint rejects the credentials, the reason is in the test result. A 403 error (`RBA_LIMITED`) means the API client's role lacks the access the action needs. A 401 error right after you assign a role usually clears within a few minutes.

## Connector actions [zscaler-connector-actions]

The Zscaler connector exposes the following actions:

`blockUrl`
:   Adds URLs or domains to the ZIA denylist, so ZIA blocks them once the change is activated. Returns `blacklistUrls`, the denylist after the change. Undo with `unblockUrl`.

`unblockUrl`
:   Removes URLs or domains from the ZIA denylist. Returns `blacklistUrls`, the denylist after the change.

`blockIp`
:   Adds IP addresses or domains to the ZIA denylist. ZIA keeps URLs, domains, and IP addresses in one denylist, and decides which IP address forms it accepts. Returns `blacklistUrls`. Undo with `unblockIp`.

`unblockIp`
:   Removes IP addresses or domains from the ZIA denylist. Returns `blacklistUrls`.

`allowUrl`
:   Adds URLs or domains to the ZIA allowlist. Returns `changed`, `added`, `alreadyAllowed`, and `whitelistUrls`, the allowlist after the change. Entries that are already on the allowlist are listed in `alreadyAllowed`. When all of them are, nothing is saved and `changed` is `false`. Undo with `removeAllowedUrl`.

    ZIA saves the allowlist as a whole, so the connector reads the allowlist and saves it back with your entries added. These two steps aren't atomic: an allowlist change that another administrator saves between them is lost. Run `getAllowlist` afterward to check the result.

`removeAllowedUrl`
:   Removes URLs or domains from the ZIA allowlist. Entries are compared as exact text. Returns `changed`, `removed`, `notFound`, and `whitelistUrls`. Entries that aren't on the allowlist are listed in `notFound`. When none of them is, nothing is saved and `changed` is `false`.

    Like `allowUrl`, the connector reads the allowlist and saves it back without your entries. An allowlist change that another administrator saves between these two steps is lost.

`getDenylist`
:   Returns the whole ZIA denylist (URLs, domains, and IP addresses) in `blacklistUrls`. Not available to agents, because the whole list can be larger than an agent can read. Workflows can still call it.

`getAllowlist`
:   Returns the whole ZIA allowlist in `whitelistUrls`, an empty list when the allowlist is empty. Like `getDenylist`, it isn't available to agents.

`lookupUrlClassification`
:   Looks up how ZIA classifies up to 100 URLs, domains, or IP addresses in one call, each at most 1,024 characters.

    Returns, for each URL, `url`, its predefined URL categories in `urlClassifications`, and the categories that carry a security alert, such as phishing or malware, in `urlClassificationsWithSecurityAlert`.

    Custom categories aren't returned. A URL that ZIA hasn't classified returns `MISCELLANEOUS_OR_UNKNOWN`.

`getSandboxReport`
:   Gets the Cloud Sandbox report of a file by its MD5 hash (`md5Hash`, 32 hexadecimal characters). `details` is `summary` (default: status, category, classification type such as `MALICIOUS` or `BENIGN`, score, and file properties) or `full`.

    A report exists only for a file that Cloud Sandbox analyzed. Every call counts against your organization's daily Sandbox report quota. Needs a Cloud Sandbox subscription.

`listUrlCategories`
:   Lists the ZIA URL categories with their custom URLs: `id`, `configuredName`, `urls`, and `customUrlsCount` of each. By default it lists only the custom categories. Set `customOnly` to `false` to list every category, which is a large list. Set `includeOnlyUrlKeywordCounts` to `true` to get the number of URLs and keywords of each category instead of the lists.

`getUrlCategory`
:   Gets one URL category by `categoryId`, a predefined category such as `OTHER_ADULT_MATERIAL` or a custom category such as `CUSTOM_01`, with its custom URLs. Returns `id`, `configuredName`, `urls`, and `customUrlsCount`.

`addUrlToCategory`
:   Adds URLs to a custom URL category. `categoryId` is the custom category ID, `CUSTOM_00` to `CUSTOM_256`, and `configuredName` is the category name, both from `listUrlCategories`. Only these URLs are added: the other URLs of the category stay. Returns the updated category. Undo with `removeUrlFromCategory`.

`removeUrlFromCategory`
:   Removes URLs from a custom URL category, with the same inputs as `addUrlToCategory`. Only these URLs are removed: the other URLs of the category stay. Returns the updated category.

`getActivationStatus`
:   Returns the activation status of the organization in `status`: `ACTIVE` (no pending changes), `PENDING` (saved changes aren't applied yet), or `INPROGRESS`. Use it before and after `activateChanges`.

`activateChanges`
:   Activates the saved ZIA configuration changes, so they apply to traffic, and returns `status`. Activation applies the pending changes of every administrator of the organization, including changes made outside this connector. Run `getActivationStatus` first to see whether changes are pending.

### Behavior of the actions [zscaler-action-behavior]

* **Activation.** The denylist, allowlist, and category actions save the change in ZIA but don't apply it. Run `activateChanges` after them, for example as the last step of a workflow, or activate in the ZIA Admin Portal.
* **Inputs.** URLs, domains, and IP addresses are sent as you enter them, each at most 1,024 characters, with up to 25,000 entries per call, and ZIA validates them. One entry that isn't valid makes ZIA reject the whole allowlist save.
* **Pagination.** None of the actions is paged: each list action returns the whole list in one call.
* **Errors.** A failed request fails the action with the HTTP status that ZIA returned. In the response of [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute), check `status`, `message`, and `service_message`: `status` is `error` when the action fails. ZIA's HTTP status is in `error_meta.statusCode` when ZIA answered.
* **Edit lock.** ZIA allows one administrator to save changes at a time. When another administrator is saving, ZIA refuses the change with a 409 error: run the action again after a few seconds.
* **Rate limits.** When ZIA refuses a request with a 429 error, wait the number of seconds that ZIA gives in its error before you run the action again.

## Usage notes [zscaler-usage-notes]

* Because activation applies every pending change of the organization, coordinate with the other ZIA administrators before a workflow runs `activateChanges` on a schedule.
* `lookupUrlClassification` returns only predefined categories. To check whether a URL is in a custom category, use `getUrlCategory` with the custom category ID.
