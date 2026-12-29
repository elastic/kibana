---
navigation_title: "ONYPHE"
type: reference
description: "Use the ONYPHE connector to search internet scan data, summarize an IP address, domain, or hostname, and check threat lists and network ownership."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# ONYPHE connector [onyphe-action-type]

The ONYPHE connector reads the data that ONYPHE collects about the internet, such as open ports, banners, certificates, domain names, and threat lists. Use it to investigate an IP address, a domain, or a hostname, or to monitor your own exposed addresses.

You can use this connector in **Agent Builder** and **Workflows**.

This connector only reads data that ONYPHE already collected. It doesn't start a scan.

## Prerequisites [onyphe-prerequisites]

Before you create an ONYPHE connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder and Workflows. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions).
- You need an ONYPHE license with API access, and its API key.

## Create connectors in {{kib}} [define-onyphe-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Required permissions [onyphe-required-permissions]

The ONYPHE license of the account decides which categories, fields, functions, and APIs the key can use. A category is a type of data that ONYPHE collects, such as `ctiscan` for scans of services. A function is an option that you add to a query, such as `-since` to change the time window. To see the categories, functions, and APIs of the license, run `getAccount`.

The Catfish View, Sealion View, and Shark View plans include the `ctiscan` and `ctiurl` categories, but not the attack surface management categories, such as `vulnscan` and `riskscan`. With one of these plans, use `search` to read `ctiscan` and `ctiurl` documents, because `getSummary` never returns them.

To compare the plans, refer to the [cyber threat intelligence plans](https://www.onyphe.com/cti-pricing.html) and the [attack surface management plans](https://www.onyphe.com/asm-pricing.html) of ONYPHE.

::::{important}
Some ONYPHE licenses include a limited number of credits. With such a license, each call uses credits, and so does the connector test. An agent, or a workflow that checks many addresses, can use up the credits quickly.
::::

### Get API credentials [onyphe-api-credentials]

1. Sign in to [ONYPHE](https://search.onyphe.io/signin).
2. Copy the API key of your account. To find out what the key can do, refer to [Required permissions](#onyphe-required-permissions).

### Connector configuration [onyphe-connector-configuration]

ONYPHE connectors have the following configuration property:

API key
:   The API key of your ONYPHE account.

### Connector networking configuration [onyphe-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings.

{applies_to}`stack: preview 9.7` If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add `www.onyphe.io` to it.

### Test connectors [onyphe-connector-test]

You can test a connector when you create or edit it in {{kib}}. The test reads the ONYPHE license of the key, to check that ONYPHE accepts the key. It doesn't check that the license covers the actions and the categories you want to use.

## Connector actions [onyphe-connector-actions]

The connector has the following actions. They only read data, and agents can use every action.

`search`
:   Searches the scan data with a query. Inputs:

    - `query` (required): A query in the ONYPHE Query Language (OQL), up to 2,000 characters, for example `category:ctiscan ip.dest:192.0.2.10`. Refer to [Write a query](#onyphe-query).
    - `page` (optional): The page to read. Defaults to 1.
    - `size` (optional): The number of results per page, from 1 to 10,000. Defaults to 10.

    Returns `results`, `count` (the number of results on this page), `total` (the number of results that match the query), `page`, and `maxPage` (the last page, when ONYPHE gives it).

    To read all the results, increase `page` by 1, with the same `query` and `size`, while `page` multiplied by `size` is lower than `total`. ONYPHE gives at most 10,000 results per query, and the action refuses a `page` multiplied by `size` above this number. To read more, split the query into narrower ones.

    To count the results without reading them, set `size` to `1` and read `total`.

`getSummary`
:   Gets what ONYPHE saw in the last 30 days about one asset, without a query. Required inputs:

    - `type`: `ip`, `domain`, or `hostname`.
    - `value`: The IPv4 or IPv6 address, the domain (for example `example.com`), or the hostname (for example `www.example.com`).

    Returns `results`, `count` (the number of results returned), and `total` (the number of results that match the asset). The results are the latest 10 or 100 documents of each category, depending on the ONYPHE license. The `@category` field of each document gives its category.

    To read `ctiscan` or `ctiurl` documents, use `search`. `getSummary` never returns them.

`getBestMatch`
:   Gets the best match for one IP address in one category. Required inputs:

    - `category`: `threatlist` (whether a threat list had the address in the last 48 hours), `geoloc` (the location of the address), `inetnum`, or `whois`. Both `inetnum` and `whois` give the registration of the network.
    - `ip`: An IPv4 or IPv6 address. CIDR ranges aren't accepted.

    Returns `count` and `results`, with one document at most. For `geoloc`, `inetnum`, and `whois`, the best match is the smallest network that contains the address.

`getAccount`
:   Gets what the ONYPHE license allows. It has no inputs. Returns `view` (the plan), `enddate` (when the license ends), `credits` (the credits left), `history` (how far back the license can search), `oqlversion` (the version of the query language), `categories`, `functions`, and `apis`. It never returns the API key.

    When `credits` is `0`, the license can be unlimited or have no credit left. ONYPHE can still refuse a function that is in `functions`.

### Write a query [onyphe-query]

Start a query with its category. The following categories contain scan data:

- `ctiscan`: Scanned services. One result contains the network, certificate, DNS, and HTTP details of a service.
- `ctiurl`: Scanned URLs.
- `datascan`: Responses of scanned services.
- `vulnscan`: Results of vulnerability checks, whether the service is vulnerable or not.
- `riskscan`: Services with a known risk, such as an exposed database.

The category decides the names of the fields:

| Meaning | `ctiscan` and `ctiurl` | `datascan`, `vulnscan`, and `riskscan` |
| --- | --- | --- |
| IP address | `ip.dest` | `ip` |
| Port | `tcp.dest` | `port` |
| Protocol | `app.protocol` | `protocol` |
| Domain | `dns.domain` (from the DNS) or `cert.domain` (from the certificate) | `domain` |
| Raw response | `app.data.text`, up to about 1 MB | `data`, up to 16 KB |

If a query uses a field name from the wrong column, it can return 0 results without an error.

Write each term as `field:value`, and separate the terms with spaces. ONYPHE returns only the results that match every term. You can also use:

- **Quotes:** Put a value that contains a space, a colon, a parenthesis, or a bracket in double quotes, for example `category:ctiscan ip.organization:"Example Company"`. For an IPv6 address, write `category:ctiscan ip.dest:"2001:db8::1"`.
- **Not:** Put `!` before a term, for example `category:ctiscan dns.domain:example.com !tcp.dest:443`.
- **Or:** Put `?` before each alternative, and put the alternatives between parentheses, for example `category:ctiscan ( ?dns.domain:example.com ?cert.domain:example.com )`. Leave a space inside each parenthesis.
- **Functions:** Add a function, for example `-since:7d` to change the time window, or `-fields:ip.dest,tcp.dest` to return only some `ctiscan` fields.

Without a time function, such as `-since`, a search covers the last 30 days, or less if the license has a shorter history.

The ONYPHE license decides whether you can use `?`, parentheses, and functions. Parentheses need version 2 of OQL. To see the version that your license includes, run `getAccount` and check `oqlversion`. With an earlier version, leave out the parentheses and keep `?` before each alternative. For all the functions, refer to [ONYPHE Query Language](https://search.onyphe.io/docs/onyphe-query-language) in the ONYPHE documentation. For all the fields, refer to its [ctiscan](https://search.onyphe.io/docs/data-models/ctiscan) and [datascan](https://search.onyphe.io/docs/data-models/datascan-vulnscan-riskscan) data models.

## Workflow example [onyphe-workflow-example]

This workflow lists the latest scans of an IPv4 address, 10 at most. ONYPHE returns the most recent scans first. The `search_scans` step sets `max-step-size`, because scans can be large. The workflow needs an ONYPHE license that includes the `ctiscan` category. To use `datascan`, `vulnscan`, or `riskscan` instead, change the category and the `ip.dest` field in `search_scans`, and the `tcp.dest` and `app.protocol` fields in `report_scan`. For the names to use, refer to [Write a query](#onyphe-query).

```yaml
name: List the latest scans of an IP address with ONYPHE
enabled: true
triggers:
  - type: manual
    inputs:
      properties:
        ip:
          type: string
          minLength: 1
      required:
        - ip
steps:
  - name: search_scans
    type: onyphe.search
    connector-id: <connector-id>
    max-step-size: 10mb
    with:
      query: "category:ctiscan ip.dest:{{ inputs.ip }}"

  - name: has_scans
    type: if
    condition: "steps.search_scans.output.total > 0"
    steps:
      - name: each_scan
        type: foreach
        foreach: "${{ steps.search_scans.output.results }}"
        steps:
          - name: report_scan
            type: console
            with:
              message: "Port {{ foreach.item.tcp.dest }}, {{ foreach.item.app.protocol }}, seen on {{ foreach.item.seen_date }}"
    else:
      - name: report_no_scan
        type: console
        with:
          message: "ONYPHE returned no recent scan. This doesn't prove that the address is safe."
```

When `page` or `size` comes from a template, write it with `${{ }}` to keep it a number. With `{{ }}`, it becomes text, and the action fails with `expected number, received string`.

Use `{{ }}` for a text input such as `query`, `value`, or `ip`. If the template finds nothing, the action gets an empty value and refuses it. When the template is only one part of `query`, the action still sends the rest of the query. In the example, an empty `ip` would send `category:ctiscan ip.dest:` without an address. For this reason, the workflow requires an `ip`.

## Usage notes [onyphe-usage-notes]

- **Empty results:** An empty result never proves that an address is safe. It can also mean that ONYPHE didn't scan the address, that the scan is outside the time window, that the query uses the field names of another category, or that the license doesn't include the category. To see the categories of the license, run `getAccount`.
- **Threat lists:** Read the `threatlist` and `tag` fields before you block an address. An entry is the claim of one list, not a verdict. Some lists only name Tor nodes, and an entry can have the `benign` tag.
- **Text from third parties:** Other people write the banners, web pages, and network registrations that ONYPHE collects, and this text can contain instructions meant to steer an agent. Treat this text as untrusted data in a workflow or an agent.
- **Summaries:** `getSummary` can return far fewer documents than `total`. To read the older ones, use `search`.
- **Scans:** One result is one scan at a given date, not the current state of a machine. The same IP address and port can appear several times.
- **Slow queries:** A search with a wildcard or a regular expression can time out. A timeout doesn't mean that nothing matches. Narrow the query, and then run it again.
- **Large responses:** {{kib}} refuses a response over 1 MB by default, and one `ctiscan` result can be about 1 MB. For `search`, use a lower `size`, or return fewer fields with the `-fields` function if your license includes it. `getSummary` has no input to make its response smaller. Use `search` instead. In a workflow, you can also raise the limit of the step with `max-step-size`, for example `10mb`.

  {applies_to}`stack: preview 9.7` To raise the limit for every connector, set [`xpack.actions.maxResponseContentLength`](/reference/configuration-reference/alerting-settings.md#action-settings).
- **Request rate:** ONYPHE accepts about one request per second. In a workflow loop, add a `wait` step between two calls.

## Troubleshooting [onyphe-troubleshooting]

An action fails with status code 400, and the message is about credits or an unknown API key
:   Check that the API key in the connector is the key of your ONYPHE account. If the key is correct, your account has no credit left.

An action fails with status code 400, and the message contains `access denied`
:   The message says what ONYPHE refused:

    - `API access denied`: The license doesn't include the API of this action.
    - `index not allowed`, with the name of a category: The license doesn't include this category.
    - `filter not allowed`, with the name of a field: The field doesn't exist, or the license doesn't include it. If the name starts with `OR`, `AND`, or `NOT`, the query uses a word that isn't part of the language. For the operators to use, refer to [Write a query](#onyphe-query).

    To see the categories and the APIs of the license, run `getAccount`.

`search` fails with status code 400, and the message contains `unknown function`
:   Check the spelling of the function. If the spelling is correct, ONYPHE refuses this function for your license. Remove it from the query.

`search` fails with status code 400, and the message contains `syntax error`
:   Check how the query is written. Each term needs the form `field:value`, and a value that contains a space needs double quotes. Each opening parenthesis needs a closing one. Leave a space inside each parenthesis. Refer to [Write a query](#onyphe-query).

An action fails with status code 429
:   ONYPHE received too many requests. Wait before you run the action again.

An action fails with `maxContentLength size of 1048576 exceeded`, or a workflow step fails with `connector response exceeded the current Actions HTTP response limit`
:   The response is too large. Refer to **Large responses** in [Usage notes](#onyphe-usage-notes).

An action fails with `ONYPHE did not confirm that the request succeeded`
:   If the message says that the response does not have the expected format, check whether a proxy or a portal responded in place of ONYPHE. Any other text after the colon is the reason that ONYPHE gives.
