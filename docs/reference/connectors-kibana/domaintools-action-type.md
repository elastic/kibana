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

It also looks up the Domain Risk Score, the parsed WHOIS record, the WHOIS history, the hosting history, reverse WHOIS, and reverse IP of a domain. For brand protection, it reads the lookalike domains that Iris Detect monitors find, and it marks them as blocked, escalates them to Google Web Risk, or ignores them.

Works with the DomainTools cloud API at `https://api.domaintools.com`: DomainTools Iris API 1.0.2 and DomainTools Lookups and Monitors API 1.0.5.

You can use this connector in **Agent Builder** and **Workflows**.

::::{warning}
`irisDetectEscalateDomains` and `irisDetectBlocklistDomains` can't be undone through the API. They and `irisDetectIgnoreDomains` change the state of detected domains in DomainTools.
::::

::::{note}
These three actions aren't available to agents. This limit applies to agents only: workflows can still call these actions, and you can run them with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API. Anyone with the **Actions and Connectors** `Read` privilege in {{kib}} can run them that way. To keep these actions from running, set **Actions** to **Custom** in the [connector configuration](#domaintools-connector-configuration).
::::

## Prerequisites [domaintools-prerequisites]

Before you create a DomainTools connector:

- You need an Enterprise subscription, or an {{serverless-full}} project.
- You need a DomainTools account with an API key and the DomainTools products that the actions you plan to use need.

## Create connectors in {{kib}} [define-domaintools-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [domaintools-api-credentials]

The connector authenticates with your DomainTools API key in the `X-Api-Key` header, the method DomainTools recommends. The API username isn't needed: header authentication sends only the key. DomainTools doesn't accept query-string authentication or MD5 HMAC signing from January 14, 2027 (refer to [Deprecating query string authentication and MD5 signing](https://docs.domaintools.com/notices/api-authentication-enforcement/)).

What each action can read depends on the DomainTools products your account is provisioned for:

| Actions | DomainTools product |
| --- | --- |
| `irisInvestigate`, `irisPivot` | Iris Investigate API |
| `enrichDomain` | Iris Enrich API |
| `irisDetectListMonitors`, `irisDetectGetNewDomains`, `irisDetectGetBlocklistDomains` | Iris Detect |
| `irisDetectEscalateDomains`, `irisDetectBlocklistDomains`, `irisDetectIgnoreDomains` | Iris Detect, with the Escalate and Ignore permissions (read-only Iris Detect accounts can't use them) |
| `getDomainReputation` | Domain Risk Score |
| `lookupWhois` | Parsed WHOIS |
| `lookupWhoisHistory` | WHOIS History |
| `getHostingHistory` | Hosting History |
| `getReverseWhois` | Reverse WHOIS |
| `reverseIp` | Reverse IP (Host Domains) |
| `getAccountInformation` | Any API key |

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

### Test connectors [domaintools-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads your account information, which works with any API key and spends no product quota. A 401 or 403 error means the API key is missing, wrong, or was revoked.

## Connector actions [domaintools-connector-actions]

The DomainTools connector exposes the following actions.

### Iris Investigate and Iris Enrich [domaintools-iris-actions]

`irisInvestigate`
:   Returns the Iris Investigate profile of a `domain`, or of the domains that point to an `ip` or use an `email` address. For `ip` or `email`, it sends the same request as `irisPivot`, which finds related domains. Each profile in `response.results` has the risk score, registration, infrastructure, and tags.
    - Required: exactly one of `domain`, `ip` (IPv4), or `email`.
    - Optional: `parsedWhois` (`true` adds parsed WHOIS), `pageSize`, and `position`.

`irisPivot`
:   Finds related domains: the domains that share one attribute with `value`, for example a 40-character SHA-1 `ssl_hash`. `pivotType` is `ip`, `email`, `ssl_hash`, `nameserver_host`, `nameserver_domain`, `nameserver_ip`, `registrant_org`, `mailserver_host`, or `redirect_domain`, and with `ip` or `email` it sends the same request as `irisInvestigate`. Returns `response.results` and `response.total_count`, paged like `irisInvestigate`. Over 10,000 matches sets `response.limit_exceeded` to `true`: narrow the search.
    - Required: `pivotType` and `value`.
    - Optional: `pageSize` and `position`.

`enrichDomain`
:   Returns the Iris Enrich profiles of up to 100 `domains` in one request, in `response.results`. Domains that DomainTools has no profile for are listed in `response.missing_domains`. Iris Enrich is lighter than Iris Investigate and suits the enrichment of the domains of an alert.
    - Required: `domains`.
    - Optional: `parsedWhois: true`.

### Domain lookups [domaintools-lookup-actions]

`getDomainReputation`
:   Returns the Domain Risk Score of one `domain`: `response.risk_score` (0 to 100, the highest component score) and `response.components`, the component scores (`proximity`, `threat_profile`, `threat_profile_malware`, `threat_profile_phishing`, `threat_profile_spam`, and `zerolist`).
    - Required: `domain`.

`lookupWhois`
:   Returns the parsed WHOIS record of a domain or an IP address (`query`): `response.registrant`, `response.registration`, `response.name_servers`, and `response.parsed_whois`. When DomainTools can't parse the record, it returns the raw record in `response.whois.record` with `response.error.code` 206, and the action returns that as its result.
    - Required: `query`.

`lookupWhoisHistory`
:   Returns the WHOIS history of a `domain` in `response.history`, with `response.record_count`. `mode` is `list` (the default), `count`, or `check_existence`, and `sort` is `date_desc` (the default) or `date_asc`. Returns one page: `limit` is 1 to 100 (default 10), and `offset` skips records. Records returned count against the monthly WHOIS History allowance.
    - Required: `domain`.
    - Optional: `mode`, `sort`, `limit`, and `offset`.

`getHostingHistory`
:   Returns the IP address history (`response.ip_history`) and the name server history (`response.nameserver_history`) of a `domain`. DomainTools has deprecated the registrar history, so `response.registrar_history` comes back empty.
    - Required: `domain`.

`getReverseWhois`
:   Finds the domains whose WHOIS records contain the `terms`, such as a registrant email or organization. Join terms with `|` to require all of them, and leave terms out with `exclude`. `scope` is `current` (the default) or `historic`. `mode: purchase` (the default) returns `response.domains` and can use your Reverse WHOIS allowance, and `mode: quote` returns the counts (`response.domain_count`) and the price (`response.report_price`).
    - Required: `terms`.
    - Optional: `exclude`, `scope`, and `mode`.

`reverseIp`
:   Returns the domains hosted on an IPv4 address (`ip`), or on the IP addresses of a `domain`. `response.ip_addresses.domain_count` is the total number DomainTools knows, and `domain_names` lists at most `limit` names per address: `limit` is 1 to 10,000 (default 25). For a domain with several IP addresses, `response.ip_addresses` is a list.
    - Required: exactly one of `ip` or `domain`.
    - Optional: `limit`.

`getAccountInformation`
:   Returns your account (`response.account`) and your DomainTools products (`response.products`) with their monthly and per-minute limits, usage, and expiration date. It spends no product quota and has no inputs.

### Iris Detect [domaintools-iris-detect-actions]

`irisDetectListMonitors`
:   Lists the Iris Detect monitors of your account in `monitors` (`id`, `term`, `state`) with `total_count`. `limit` is 1 to 500 (default 25) and `offset` is 0 to 100,000. With `includeCounts: true`, each monitor also has its new, watched, changed, and escalated domain counts since `datetimeCountsSince`, which is then required, and `limit` is at most 100.
    - Optional: `limit`, `offset`, `includeCounts`, and `datetimeCountsSince`.

`irisDetectGetNewDomains`
:   Returns new lookalike domains of all monitors or one `monitorId` in `watchlist_domains` (`id`, `domain`, `state`, `risk_score`, `discovered_date`) with `total_count`. Filter with `discoveredSince` and `riskScoreRanges`, and add DNS and WHOIS data with `includeDomainData: true`. `limit` is 1 to 100 (default 25, at most 50 with `includeDomainData`), and `offset` is 0 to 100,000. Keep other inputs unchanged while paging.
    - Optional: all inputs, and `preview: true` gives 2 results outside the hourly limit.

`irisDetectGetBlocklistDomains`
:   Returns the watched domains with one escalation type, `blocked` (the default) or `google_safe` (escalated to Google Web Risk), in `watchlist_domains` (`id`, `domain`, `escalations`) with `total_count`. Returns one page: `limit` is 1 to 100 (default 25) and `offset` is 0 to 100,000.
    - Optional: `escalationType`, `monitorId`, `escalatedSince`, `limit`, `offset`, and `preview`. With `preview: true`, the action gets 2 results and the hourly limit doesn't apply, for testing.

`irisDetectEscalateDomains`
:   An escalation can't be undone through the API. Escalates up to 10 detected domains (`watchlistDomainIds`, the `id` values from `irisDetectGetNewDomains`) to Google Web Risk, which submits the domains to a third party. Escalating a new domain also moves it to Watched. Returns the DomainTools response as received.
    - Required: `watchlistDomainIds`.

`irisDetectBlocklistDomains`
:   A blocked mark can't be removed through the API. Marks up to 100 detected domains (`watchlistDomainIds`) as blocked, and moves them to Watched. It only marks the domains in DomainTools: to block traffic, use a firewall, DNS, or web security connector next. Returns the DomainTools response as received.
    - Required: `watchlistDomainIds`.

`irisDetectIgnoreDomains`
:   Dismisses up to 100 detected domains (`watchlistDomainIds`): they leave New, move to Ignored, and stop raising monitoring alerts. Returns `watchlist_domains` with the new state of each domain. To watch an ignored domain again, move it back to Watched in Iris Detect.
    - Required: `watchlistDomainIds`.

## Usage notes [domaintools-usage-notes]

* **Iris Detect limits.** DomainTools answers one query per hour on the new domain list and one on the watched domain list. Further pages (`offset`) and `preview: true` calls (2 results, meant for testing) don't count against that limit. Escalations, including blocked marks, allow 30 requests per minute.
* **Time filters.** `discoveredSince`, `escalatedSince`, and `datetimeCountsSince` take a UTC time without fractional seconds, such as `2026-12-01T00:00:00Z`, or a negative number of seconds before now, such as `-3600`. The [DomainTools Iris API specification](https://docs.domaintools.com/specs/iris.yml) limits the number of seconds to 432,000 (5 days).
* **Iris paging and quota.** `irisInvestigate` and `irisPivot` return one page. `pageSize` is 1 to 500 (default 10). When `response.has_more_results` is `true`, pass `response.position` as `position` for the next page. Every call counts against the Iris Investigate quota.
* **Errors.** A failed request fails the action with the HTTP status code that DomainTools returned. A 401 or 403 error can mean the API key is missing or wrong. A 403 error also means your account isn't provisioned for the product the action needs (refer to [Get API credentials](#domaintools-api-credentials)), or lacks the Iris Detect Escalate or Ignore permission.
* **Other error codes.** A 404 error means DomainTools has no data for the query, for example a domain that was never registered. A 422 error from an Iris Detect action names the input that isn't valid, such as an unknown domain ID. A 503 error means DomainTools is temporarily unavailable or got too many requests in a short time, which DomainTools documents as its rate limit error.
