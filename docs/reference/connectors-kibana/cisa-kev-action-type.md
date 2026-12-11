---
navigation_title: "CISA KEV"
type: reference
description: "Check CVEs against the CISA Known Exploited Vulnerabilities catalog and list catalog entries by vendor, product, or date added."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# CISA KEV connector [cisa-kev-action-type]

Use this connector to find out whether a vulnerability is known to be exploited. The connector reads the [Known Exploited Vulnerabilities (KEV) catalog](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) that the US Cybersecurity and Infrastructure Security Agency (CISA) publishes. You can check one Common Vulnerabilities and Exposures (CVE) ID, list the catalog entries of a vendor or product, list the entries that CISA added in a date range, or get the whole catalog.

You can use this connector in **Agent Builder** and **Workflows**. Agents in Agent Builder can use `checkCve`, `queryByVendorProduct`, and `queryByDateAdded`. `getCatalog` isn't available to agents because its result is too large for an agent to use. Workflows can still call it, and you can run it with the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.

## Prerequisites [cisa-kev-prerequisites]

{{kib}} must be able to reach `www.cisa.gov` over HTTPS.

This connector reads the public CISA feed, which has one edition and needs no account. Tested with KEV catalog version 2026.12.10.

## Create connectors in {{kib}} [define-cisa-kev-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [cisa-kev-api-credentials]

The KEV catalog is public. You don't need a CISA account, an API key, or any other credential.

### Connector configuration [cisa-kev-connector-configuration]

CISA KEV connectors have no configuration properties other than the connector name. The connector always reads the catalog from `https://www.cisa.gov`.

### Connector networking configuration [cisa-kev-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.

On a self-managed deployment that limits outbound traffic, allow HTTPS to `www.cisa.gov`.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add `www.cisa.gov` to it. These settings aren't available on {{serverless-short}}.

### Test connectors [cisa-kev-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test confirms that {{kib}} can reach `www.cisa.gov` and read the catalog.

## Connector actions [cisa-kev-connector-actions]

The CISA KEV connector exposes the following actions:

`checkCve`
:   Checks whether one CVE is in the catalog. `cveId` is the CVE ID, for example `CVE-2021-44228`, and ignores case and surrounding spaces.

    The action returns `inCatalog` (`true` when the CVE is listed) and `entry` (the catalog entry, or `null`). A CVE that isn't listed is a normal result, not an error.

`queryByVendorProduct`
:   Lists the catalog entries of a vendor or product. `vendor` and `product` each match any part of the name and are case-insensitive, for example `Microsoft` or `Exchange Server`. Specify at least one of them. When you specify both, an entry must match both.

    The action returns up to `limit` entries in `entries` (default 25, maximum 30), newest first. `count` is the total number of matches. `truncated` is `true` when more matches follow the returned page.

    `offset` is the number of matches to skip (default 0, maximum 10000). To get the next page, raise `offset` by `limit`. For example, use `limit` 30 and `offset` 30 for the second page. An `offset` at or past `count` returns no entries.

`queryByDateAdded`
:   Lists the catalog entries that CISA added from `startDate` to `endDate` (`YYYY-MM-DD`), both dates included. `endDate` defaults to the current date in UTC. The action returns an error when `startDate` is after `endDate`.

    The action returns the matching entries in `entries`, newest first, with `limit`, `offset`, `count`, and `truncated` as in `queryByVendorProduct`.

`getCatalog`
:   Returns the whole catalog: `catalogVersion`, `dateReleased`, `count`, and every entry in `vulnerabilities`. The catalog is about 1.9 MB and grows over time.

Each catalog entry has the fields that CISA publishes: `cveID`, `vendorProject`, `product`, `vulnerabilityName`, `dateAdded`, `shortDescription`, `requiredAction`, `dueDate`, `knownRansomwareCampaignUse`, `forensicTriage`, `notes`, and `cwes`. Every action also returns `catalogVersion` and `dateReleased`, the version of the catalog that the result is based on.

## Usage notes [cisa-kev-usage-notes]

* Every action downloads the whole current catalog (about 1.9 MB), so every result is based on the latest version that CISA published.
* An action fails when the request fails or the response isn't the KEV catalog.
* CISA publishes the catalog under the [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) license.
