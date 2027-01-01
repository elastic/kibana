---
navigation_title: "DomainTools"
type: reference
description: "Use the DomainTools connector to profile domains, IP addresses, and email addresses, look up risk scores and WHOIS records, and triage Iris Detect lookalike domains."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# DomainTools connector [domaintools-action-type]

Use the DomainTools connector to investigate domains and the infrastructure behind them. It profiles a domain, IP address, or email address with Iris Investigate, enriches up to 100 domains at a time with Iris Enrich, and pivots on shared attributes such as an IP address, a name server, or an SSL certificate.

You can also check a domain's risk score, WHOIS record, WHOIS history, and hosting history, find domains by registrant with reverse WHOIS, and list the domains on an IP address with reverse IP. For brand protection, you can review the lookalike domains (names that imitate your brand terms) that your Iris Detect monitors find, then mark them as blocked, escalate them to Google Web Risk, or ignore them.

You can use this connector in **Agent Builder** and **Workflows**. Agents can use the actions that read data, except `irisDetectGetNewDomains` and `irisDetectGetBlocklistDomains`. DomainTools allows one query per hour on these lists, so an agent call could use the query that a scheduled workflow needs. The actions that change data in DomainTools (`irisDetectEscalateDomains`, `irisDetectBlocklistDomains`, and `irisDetectIgnoreDomains`) aren't available to agents either. Run these actions in a workflow or with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

::::{warning}
You can't undo an escalation or a blocked mark through the DomainTools API. A {{kib}} user with the **Actions and Connectors: Read** privilege can run any action that is enabled on the connector, including these actions. A workflow can also run them, including a workflow that an agent starts.

To keep these actions from running, set **Actions** to **Custom** in the [connector configuration](#domaintools-connector-configuration), then select only the actions that you want to allow.
::::

## Prerequisites [domaintools-prerequisites]

To use the DomainTools connector, you need:

- On {{serverless-full}}, a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, an [Enterprise subscription](https://www.elastic.co/subscriptions).
- A DomainTools account with an API key, provisioned for the DomainTools products that your actions use. [Get API credentials](#domaintools-api-credentials) lists the product for each action.

## Create connectors in {{kib}} [define-domaintools-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [domaintools-api-credentials]

The connector sends your DomainTools API key in the `X-Api-Key` header, the method DomainTools recommends. You don't need your API username.

What each action can read depends on the DomainTools products your account is provisioned for:

| Actions | DomainTools product |
| --- | --- |
| `irisInvestigate`, `irisPivot` | Iris Investigate API |
| `enrichDomain` | Iris Enrich API |
| `irisDetectListMonitors`, `irisDetectGetNewDomains`, `irisDetectGetBlocklistDomains` | Iris Detect |
| `irisDetectEscalateDomains`, `irisDetectBlocklistDomains` | Iris Detect, with the Escalate permission |
| `irisDetectIgnoreDomains` | Iris Detect, with the Ignore permission |
| `getDomainReputation` | Domain Risk Score |
| `lookupWhois` | Parsed WHOIS |
| `lookupWhoisHistory` | WHOIS History |
| `getHostingHistory` | Hosting History |
| `getReverseWhois` | Reverse WHOIS |
| `reverseIp` | Reverse IP (Host Domains) |
| `getAccountInformation` | Any API key |

By default, Iris Detect accounts are read-only. To escalate, block, or ignore domains, ask your DomainTools account administrator for the Escalate or Ignore permission.

To get the API key:

1. Ask the API administrator of your DomainTools group for an API key. Keys are managed in the DomainTools research portal under **Account** → **API Admin**, as described in [Authentication](https://docs.domaintools.com/authentication/).
2. Copy the API key.
3. In {{kib}}, paste the key into the **API key** field when you create the connector.

### Connector configuration [domaintools-connector-configuration]

DomainTools connectors have the following configuration properties:

API key
:   Your DomainTools API key. The connector always calls `https://api.domaintools.com`. There's no URL to set.

Actions
:   The actions that the connector allows. **All** (the default) allows every action. To allow only some actions, select **Custom**, then select each action to allow.

### Connector networking configuration [domaintools-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add `api.domaintools.com` to it. {{serverless-full}} projects don't have this setting.

### Test connectors [domaintools-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads your account information. It works with any API key and spends no product quota. A 401 or 403 error means the API key is missing, wrong, or was revoked.

## Connector actions [domaintools-connector-actions]

The DomainTools connector exposes the following actions.

### Iris Investigate and Iris Enrich [domaintools-iris-actions]

`irisInvestigate`
:   Returns the Iris Investigate profile of a `domain`, or of the domains that point to an `ip` or use an `email` address. Each profile in `response.results` has the risk score, registration, infrastructure, and tags. To search by another attribute, such as an SSL certificate hash, use `irisPivot`.
    - Required: exactly one of `domain`, `ip` (IPv4), or `email`.
    - Optional: `parsedWhois` (`true` adds parsed WHOIS), `pageSize`, and `position`.

`irisPivot`
:   Finds the domains that share one attribute, such as an SSL certificate. Set `pivotType` to `ip`, `email`, `ssl_hash`, `nameserver_host`, `nameserver_domain`, `nameserver_ip`, `registrant_org`, `mailserver_host`, or `redirect_domain`, and set `value` to what you're searching for. For `ip` and `nameserver_ip`, use an IPv4 address. For `ssl_hash`, use a 40-character SHA-1 hash.

    Returns `response.results` and `response.total_count`, paged like `irisInvestigate`. When more than 10,000 domains match, DomainTools returns no results and sets `response.limit_exceeded` to `true`. Narrow the search.
    - Required: `pivotType` and `value`.
    - Optional: `pageSize` and `position`.

`enrichDomain`
:   Returns the Iris Enrich profiles of up to 100 `domains` in one request, in `response.results`. Domains that DomainTools has no profile for are listed in `response.missing_domains`. To enrich the domains of an alert, use this action. It's lighter than `irisInvestigate`, and its queries don't count against your Iris Investigate quota. Each result is a full profile, so fewer `domains` and no `parsedWhois` keep the response small.
    - Required: `domains`.
    - Optional: `parsedWhois: true`.

### Domain lookups [domaintools-lookup-actions]

`getDomainReputation`
:   Returns the Domain Risk Score of one `domain`. `response.risk_score` is a number from 0 to 100, the highest of the scores in `response.components`. A score of 0 means that DomainTools excludes the domain from scoring.

    The components you get depend on the domain. An excluded domain has only `zerolist`. Other domains have `proximity`, and can also have `threat_profile`, `threat_profile_malware`, `threat_profile_phishing`, and `threat_profile_spam`.
    - Required: `domain`.

`lookupWhois`
:   Returns the parsed WHOIS record of a domain or an IP address (`query`): `response.registrant`, `response.registration`, `response.name_servers`, and `response.parsed_whois`. When DomainTools can't parse the record, the action still succeeds. The result has the raw record in `response.whois.record`, and `response.error.code` is `206`.
    - Required: `query`.

`lookupWhoisHistory`
:   Returns the WHOIS history of a `domain` in `response.history`, with `response.record_count`. `mode` is `list` (the default), `count`, or `check_existence`, and `sort` is `date_desc` (the default) or `date_asc`. Each call returns one page: `limit` is 1 to 100 (default 10), and `offset` skips records.

    In `list` mode, the returned records count against your monthly WHOIS History allowance. The `count` and `check_existence` modes don't use it.
    - Required: `domain`.
    - Optional: `mode`, `sort`, `limit`, and `offset`.

`getHostingHistory`
:   Returns the IP address history (`response.ip_history`) and the name server history (`response.nameserver_history`) of a `domain`. `response.registrar_history` is always empty because DomainTools deprecated it.
    - Required: `domain`.

`getReverseWhois`
:   Finds the domains whose WHOIS records contain the `terms`, such as a registrant email or organization. To require several terms, separate them with `|`. To leave out records that contain other terms, use `exclude`. `scope` is `current` (the default) or `historic`.

    With `mode: quote` (the default), you get the counts (`response.domain_count`) and the price (`response.report_price`), so you can see how many domains match first. To get the domains in `response.domains`, use `mode: purchase`. That request can use your Reverse WHOIS allowance.
    - Required: `terms`.
    - Optional: `exclude`, `scope`, and `mode`.

`reverseIp`
:   Returns the domains hosted on an IPv4 address (`ip`), or on the IP addresses of a `domain`. `response.ip_addresses.domain_count` is the total number that DomainTools knows for an address, and `domain_names` lists at most `limit` of them. `limit` is 1 to 10,000 (default 25). For an address that hosts many domains, the list can be incomplete even with a high `limit`. Keep `limit` small when an agent reads the answer; large values are for workflows that process the list.

    For a domain with several IP addresses, `response.ip_addresses` is a list.
    - Required: exactly one of `ip` or `domain`.
    - Optional: `limit`.

### Iris Detect [domaintools-iris-detect-actions]

`irisDetectListMonitors`
:   Lists the Iris Detect monitors of your account in `monitors` (`id`, `term`, `state`) with `total_count`. Each monitor looks for lookalikes of one term. `limit` is 1 to 500 (default 25) and `offset` is 0 to 100,000.

    To add counts of new, watched, changed, and escalated domains to each monitor, set `includeCounts` to `true` and `datetimeCountsSince` to the start of the period. With counts, `limit` is at most 100.
    - Optional: `limit`, `offset`, `includeCounts`, and `datetimeCountsSince`.

`irisDetectGetNewDomains`
:   Returns new lookalike domains from all monitors, or from one monitor when you set `monitorId`. Each entry in `watchlist_domains` has `id`, `domain`, `state`, `risk_score`, and `discovered_date`, and `total_count` gives the number of matches. `limit` is 1 to 100 (default 25), or at most 50 with `includeDomainData`. `offset` is 0 to 100,000. Keep the other inputs unchanged while you page through results.
    - Optional: `monitorId`, `discoveredSince`, `riskScoreRanges` (`0-0`, `1-39`, `40-69`, `70-99`, or `100-100`), `includeDomainData` (`true` adds DNS and WHOIS data), `limit`, `offset`, and `preview` (`true` returns 2 results for testing).

`irisDetectGetBlocklistDomains`
:   Returns the watched domains with one escalation type, `blocked` (the default) or `google_safe` (escalated to Google Web Risk), in `watchlist_domains` (`id`, `domain`, `escalations`) with `total_count`. Returns one page: `limit` is 1 to 100 (default 25) and `offset` is 0 to 100,000.
    - Optional: `escalationType`, `monitorId`, `escalatedSince`, `limit`, `offset`, and `preview` (`true` returns 2 results for testing).

`irisDetectEscalateDomains`
:   Sends up to 10 detected domains to Google Web Risk. If Google agrees that a domain is malicious, browsers such as Chrome, Safari, and Firefox block it for their users. You can't undo an escalation through the API.

    `watchlistDomainIds` takes the `id` values from `irisDetectGetNewDomains`. Escalating a new domain also moves it to Watched. Returns the DomainTools response.
    - Required: `watchlistDomainIds`.

`irisDetectBlocklistDomains`
:   Marks up to 100 detected domains (`watchlistDomainIds`) as blocked, and moves them to Watched. It only marks the domains in DomainTools. To block traffic, use a firewall, DNS, or web security connector next. You can't remove a blocked mark through the API. Returns the DomainTools response.
    - Required: `watchlistDomainIds`.

`irisDetectIgnoreDomains`
:   Dismisses up to 100 detected domains (`watchlistDomainIds`). With `state: ignored` (the default), they leave New, move to Ignored, and stop raising monitoring alerts. To undo this, run the action again with `state: watched`, which moves the domains to Watched. Returns `watchlist_domains` with the new state of each domain.
    - Required: `watchlistDomainIds`.
    - Optional: `state`.

### Account [domaintools-account-actions]

`getAccountInformation`
:   Returns your account (`response.account`) and your DomainTools products (`response.products`) with their monthly and per-minute limits, usage, and expiration date. It spends no product quota and has no inputs.

## Usage notes [domaintools-usage-notes]

* **Iris Detect limits.** DomainTools allows one query per hour on the new domain list, and one per hour on the watched domain list. Further pages (`offset`) don't count against that limit. DomainTools accepts up to 30 escalation requests per minute, including blocked marks.

  Calls with `preview: true` return 2 results and don't count against the hourly limit. Use them only for testing. Sustained use breaks the DomainTools Terms of Service, and DomainTools can suspend your service.
* **Time filters.** `discoveredSince`, `escalatedSince`, and `datetimeCountsSince` take a UTC time without fractional seconds, such as `2026-12-01T00:00:00Z`, or a negative number of seconds before now, such as `-3600`. The [DomainTools Iris API specification](https://docs.domaintools.com/specs/iris.yml) limits the number of seconds to 432,000 (5 days).
* **Iris paging and quota.** `irisInvestigate` and `irisPivot` return one page. `pageSize` is 1 to 100 (default 10). When `response.has_more_results` is `true`, pass `response.position` as `position` for the next page. New queries and further pages count against the Iris Investigate quota. An identical query that you repeat within one hour doesn't.
* **Errors.** A failed request fails the action. The error names the action, the HTTP status code, and the error message that DomainTools returned. A 401 or 403 error can mean the API key is missing or wrong. A 403 error also means your account isn't provisioned for the product the action needs (refer to [Get API credentials](#domaintools-api-credentials)), or lacks the Iris Detect Escalate or Ignore permission.
* **Other error codes.** A 404 error means DomainTools has no data for the query, for example a domain that was never registered. A 422 error from an Iris Detect action names the input that isn't valid, such as an unknown domain ID. A 503 error means that DomainTools is temporarily unavailable, or that you sent too many requests in a short time.
