---
navigation_title: "CrowdSec CTI"
type: reference
description: "Use the CrowdSec CTI connector to check the reputation of IP addresses, search CrowdSec threat intelligence, and list the community blocklist."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# CrowdSec CTI connector [crowdsec-cti-action-type]

The CrowdSec CTI connector checks the reputation of IP addresses in CrowdSec cyber threat intelligence (CTI), searches it, and lists the community blocklist. It uses the [CTI API](https://crowdsecurity.github.io/cti-api/), a cloud service of CrowdSec.

You can use this connector in **Agent Builder** and **Workflows**.

This connector only reads data from the CrowdSec cloud. It doesn't connect to a CrowdSec Security Engine that you host yourself, and it can't block an address or show what your Security Engine blocks.

## Prerequisites [crowdsec-cti-prerequisites]

Before you create a connector:

* On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
* On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
* You need an account in the [CrowdSec Console](https://app.crowdsec.net/) and a CTI API key. With the free key of the Community plan, only `getIpReputation` works. For the other actions, refer to [Required permissions](#crowdsec-cti-required-permissions).

## Create connectors in {{kib}} [define-crowdsec-cti-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [crowdsec-cti-required-permissions]

A CTI API key can only read. The CrowdSec plan behind the key decides which actions work:

| CrowdSec plan | Actions |
| --- | --- |
| Any plan, including the free Community plan | `getIpReputation`, and the connector test |
| Paid plan | `getFireList` and `batchLookupIps` |
| Advanced CTI plan | `searchCti` |

To use `searchCti`, contact CrowdSec about an Advanced CTI plan. Access to Advanced Search in the CrowdSec Console doesn't mean that your API key can run this action. Refer to [CTI API Keys](https://docs.crowdsec.net/u/console/ip_reputation/api_keys/) in the CrowdSec documentation.

::::{important}
Each key has a monthly quota: 120 lookups for the free key of the Community plan, and 1,500 for the free key of the Premium plan. An agent, or a workflow that checks many addresses, can use up the quota quickly. For larger quotas, refer to [CTI API Keys](https://docs.crowdsec.net/u/console/ip_reputation/api_keys/) in the CrowdSec documentation.
::::

### Get API credentials [crowdsec-cti-api-credentials]

1. Sign in to the [CrowdSec Console](https://app.crowdsec.net/).
2. Go to **Settings** → **CTI API Keys**.
3. Select **New Key**, and then select a quota. A free key is always available.
4. Copy the key.

### Connector configuration [crowdsec-cti-connector-configuration]

CrowdSec CTI connectors have the following configuration property:

CrowdSec CTI API key
:   The key from **Settings** → **CTI API Keys** in the CrowdSec Console. The API key of a bouncer isn't a CTI API key.

### Connector networking configuration [crowdsec-cti-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add `cti.api.crowdsec.net` to it.

### Test connectors [crowdsec-cti-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test reads the plan of the key, to check that CrowdSec accepts the key. It doesn't check that the plan covers the actions you want to use.

## Connector actions [crowdsec-cti-connector-actions]

The connector has the following actions. They only read, and agents can use every action.

`getIpReputation`
:   Get what CrowdSec knows about one address. Required input: `ip`, an IPv4 or IPv6 address. CIDR ranges aren't accepted. Returns `found: true` with these fields:

    * `ip`, `as_name`, and `location`: The address, its network, and its country and city.
    * `reputation`: `malicious`, `suspicious`, `known`, `safe`, `benign`, or `unknown`, with its `confidence`.
    * `behaviors` and `attack_details`: The types of attack and the CrowdSec scenarios that the address was reported for.
    * `cves`: The vulnerabilities that the address was reported for.
    * `background_noise` and `background_noise_score`: How noisy the address is, as a level and as a score from 0 to 10. A high value points to untargeted, low-threat mass attacks.
    * `history`: When the address was reported for the first and the last time.
    * `scores`: [Scores](https://docs.crowdsec.net/u/cti_api/taxonomy/scores/) from 0 to 5 for the last day, week, and month, and overall. A high `trust` score means that the reports are reliable, not that the address is safe.
    * `classifications`: The categories of the address, and its `false_positives` tags.

    Returns `found: false` and `ip` when CrowdSec has no information on the address.

`searchCti`
:   Search the addresses that CrowdSec knows. Returns `items`, with all the fields that CrowdSec has on each address, and `nextPage`. Inputs:

    * `query` (required): A [Lucene query](https://docs.crowdsec.net/u/cti_api/search_queries/), up to 2,000 characters, for example `as_name:AMAZON-02` or `reputation:malicious AND location.country:FR`.
    * `since` (required): Only the addresses updated within this duration, in minutes, hours, or days, for example `30m`, `1h`, or `3d`. Dates aren't accepted.
    * `page` (optional): The page to read. Defaults to 1.
    * `limit` (optional): The maximum number of addresses per page, from 1 to 100. Defaults to 10.

`getFireList`
:   List the addresses of the CrowdSec community blocklist. Returns `items` and `nextPage`. Each item has `ip`, `state`, `expiration`, `reputation`, `confidence`, `background_noise_score`, and `behaviors`. All the inputs are optional:

    * `since`: Only the entries updated within this duration, in the same format as for `searchCti`.
    * `page`: The page to read. Defaults to 1.
    * `limit`: The maximum number of addresses per page, from 1 to 1,000. Defaults to 50.

`batchLookupIps`
:   Look up several addresses in one call. Required input: `ips`, a list of 1 to 50 IPv4 or IPv6 addresses. Returns `items`, with all the fields that CrowdSec has on each address, `total`, and `not_found`, the number of addresses that CrowdSec has no information on.

`nextPage` is the value of `page` to use in the next call. It's `null` on the last page.

## Workflow example [crowdsec-cti-workflow-example]

This workflow checks an address and reports whether CrowdSec knows it as malicious. An address with a false positive tag isn't reported as malicious.

```yaml
name: Check an IP address with CrowdSec
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        ip:
          type: string
      required:
        - ip
steps:
  - name: check_ip
    type: crowdsec_cti.getIpReputation
    connector-id: <connector-id>
    with:
      ip: "{{ inputs.ip }}"

  - name: is_malicious
    type: if
    condition: "${{ steps.check_ip.output.reputation == 'malicious' and steps.check_ip.output.classifications.false_positives == empty }}"
    steps:
      - name: report_malicious
        type: console
        with:
          message: "Malicious, last reported on {{ steps.check_ip.output.history.last_seen }}"
    else:
      - name: report_other
        type: console
        with:
          message: "Not treated as malicious. Reputation: {{ steps.check_ip.output.reputation | default: 'no information' }}, false positive tags: {{ steps.check_ip.output.classifications.false_positives | size }}"
```

When `page`, `limit`, or `ips` comes from a template, write it with `${{ }}`, which keeps a number or a list as it is. With `{{ }}`, it becomes text, and the action fails.

For a text input such as `ip`, `query`, or `since`, use `{{ }}`. If the template finds nothing, the text is empty and the action refuses it. `${{ }}` leaves an optional input out instead. `getFireList` then runs without the `since` filter and can return entries from the whole blocklist.

## Usage notes [crowdsec-cti-usage-notes]

* **Unknown addresses.** `found: false` means that CrowdSec has no information on the address. The reputation `unknown` means that CrowdSec doesn't know the address, or that its last report is more than three months old. Neither means that the address is safe.
* **False positives.** Don't treat an address as malicious when `classifications.false_positives` has a tag, for example the tag of a search engine crawler.
* **Blocking the addresses of the community blocklist.** Block only the items whose `state` is `validated`, and end each block at `expiration`, which is in UTC. The state `refused` means that CrowdSec removed the address from the list, for example because it was a false positive.
* **Large responses.** With more than about 500 addresses per page, a `getFireList` response can exceed 1 MB, and {{kib}} refuses larger responses by default. Lower `limit`, or raise the limit of the workflow step with `max-step-size`, for example `10mb`.

  {applies_to}`stack: preview 9.7` To raise the limit for every connector, set [`xpack.actions.maxResponseContentLength`](/reference/configuration-reference/alerting-settings.md#action-settings).

## Troubleshooting [crowdsec-cti-troubleshooting]

An action fails with status code 403
:   CrowdSec refused the key. Check that the key still exists in **Settings** → **CTI API Keys**. If only some actions fail, check that your plan covers them in [Required permissions](#crowdsec-cti-required-permissions).

An action fails with status code 429
:   The key reached its quota. Wait until the quota renews, or get a key with a larger quota.
