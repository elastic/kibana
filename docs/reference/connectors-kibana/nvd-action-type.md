---
navigation_title: "National Vulnerability Database (NVD)"
type: reference
description: "Use the National Vulnerability Database (NVD) connector to look up CVE records, search CVEs by product, severity, or date, read CVE change history, and search product names (CPE)."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# National Vulnerability Database (NVD) connector [nvd-action-type]

The National Vulnerability Database (NVD) connector looks up vulnerability data in the NVD, the public catalog of Common Vulnerabilities and Exposures (CVE) records that the US National Institute of Standards and Technology (NIST) maintains. The NVD is one public service, so the connector has no host or edition to select.

Use it to enrich an alert or case with the CVE description, Common Vulnerability Scoring System (CVSS) scores, Common Weakness Enumeration (CWE) weaknesses, affected products, and whether the CVE is in the Known Exploited Vulnerabilities (KEV) catalog of the US Cybersecurity and Infrastructure Security Agency (CISA).

You can use this connector in **Agent Builder** and **Workflows**.

## Prerequisites [nvd-prerequisites]

Before you create an NVD connector:

- You need an Elastic subscription with Enterprise or higher (or an Elastic serverless project).
- {{kib}} must reach `services.nvd.nist.gov` over HTTPS. If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add `services.nvd.nist.gov` to it.
- An NVD API key is optional. NVD applies a lower request limit to requests without a key.

## Create connectors in {{kib}} [define-nvd-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [nvd-api-credentials]

To request a free NVD API key:

1. Open the [NVD API key request page](https://nvd.nist.gov/developers/request-an-api-key).
2. Enter your organization name and email address, accept the terms of use, and submit the form.
3. Open the activation link that NVD sends by email and copy the API key.

### Connector configuration [nvd-connector-configuration]

NVD connectors have the following configuration properties:

Authentication
:   Select **NVD API key (raises the NVD request limit)**, the recommended option, then enter the key in the **API key** field. Select **No API key (lower NVD request limit)** to use the connector without a key.

### Connector networking configuration [nvd-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

### Test connectors [nvd-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test looks up CVE-2021-44228 to check that {{kib}} reaches NVD and, when you use an API key, that NVD accepts it.

## Connector actions [nvd-connector-actions]

The NVD connector exposes the following actions:

`getCve`
:   Gets the NVD record of one CVE ID, for example `CVE-2021-44228`. The action trims the ID and converts it to uppercase before it sends it, so `cve-2021-44228` also works. The record has the description, CVSS metrics when NVD has scored the CVE, CWE weaknesses, affected product configurations, references, analysis status (`vulnStatus`), published and last-modified dates, and the KEV fields when the CVE is in the KEV catalog. An ID that NVD doesn't know returns an empty list.

`searchCves`
:   Searches CVE records by keyword, by product with a full Common Platform Enumeration (CPE) name (`cpeName`) or a partial one (`virtualMatchString`), by CVSS v3 or v4 severity, by KEV membership (`hasKev`), or by a published or last-modified date window. The severity filters `cvssV3Severity` and `cvssV4Severity` take the values NVD documents: `LOW`, `MEDIUM`, `HIGH`, or `CRITICAL`. NVD includes rejected CVEs by default. Set `noRejected` to `true` to leave out CVEs with the `Rejected` status. Returns one page of results with `totalResults`, `startIndex`, `resultsPerPage`, and `vulnerabilities`.

`getCveHistory`
:   Gets the change events NVD recorded for one CVE ID (trimmed and converted to uppercase, like in `getCve`), for a change date window, or both. Each event has its type (`eventName`), date, and the old and new values of what changed. To keep only one type of event, set `eventName` to one of the event names NVD documents: `CVE Received`, `Initial Analysis`, `Reanalysis`, `CVE Modified`, `Modified Analysis`, `CVE Translated`, `Vendor Comment`, `CVE Source Update`, `CPE Deprecation Remap`, `CWE Remap`, `Reference Tag Update`, `CVE Rejected`, `CVE Unrejected`, `CVE CISA KEV Update`, `Data Remediation`, or `CVE Status Change`. Returns one page of results.

`searchProducts`
:   Searches the NVD product dictionary of CPE names by keyword or by a partial CPE string, for example `cpe:2.3:a:apache:log4j`. Returns one page of products, each with its `cpeName`, titles, references, and whether NVD deprecated it. Pass a returned `cpeName` to `searchCves` to find the CVEs that affect that product.

## Usage notes [nvd-usage-notes]

* **Search results come one page at a time.** Pass `startIndex` and `resultsPerPage` to read the next page. Keep going while `startIndex` plus `resultsPerPage` is below `totalResults`. When you don't set `resultsPerPage`, the action asks NVD for 3 CVEs for `searchCves`, 20 change events for `getCveHistory`, and 50 products for `searchProducts`. NVD allows at most 2,000 CVEs, 5,000 change events, and 10,000 products per page.
* **Large pages can exceed the response size limit.** {{kib}} limits the size of a connector response (`xpack.actions.maxResponseContentLength`, 1 MB by default). A single CVE record can be tens of kilobytes, so a page of 100 or more CVEs can exceed it. A page at the NVD maximum of any of the three search actions is far above the default limit. The action then fails with an error that says the response is too large. Request a smaller page, or raise the setting.
* **Date windows span at most 120 days.** `searchCves` and `getCveHistory` take date-time values in ISO 8601 format, for example `2024-01-01T00:00:00.000Z`, in pairs: `pubStartDate` with `pubEndDate`, `lastModStartDate` with `lastModEndDate`, and `changeStartDate` with `changeEndDate`. NVD rejects a window over 120 days, and the error carries the reason NVD gives. To cover a longer period, split it into several calls.
* **Some filters need another filter.** `keywordExactMatch` works only with `keywordSearch`, and `isVulnerable` works only with `cpeName`. NVD rejects a lone date of a pair.
* **A new CVE can have no scores yet.** NVD scores a CVE after it analyzes it. Until then the record has no CVSS metrics.
* **NVD limits the request rate.** NVD allows 5 requests in a rolling 30-second window without an API key and 50 with one. If you hit the limit, the action fails with HTTP 429 and no reason, so wait about 30 seconds or use an API key. When NVD rejects a request, the action fails with the HTTP status and the reason NVD gives. Use an API key and space out large batches of calls.
