# Exceptions for computed fields in ES|QL rules 


## Summary

An ES|QL rule applies exceptions today as a DSL filter attached to the `_query` request. The filter runs on the source documents before the rule's pipeline. That works for exceptions defined on source fields, but doesn't if we want to define them on a column that the query pipeline computes (a `STATS` output, an `EVAL` value, a renamed column), because the column does not exist when the filter runs. 

This proposal keeps the DSL filter for exceptions on source fields and adds a new type of exceptions that are applied to the output columns of an ES|QL query.

To achieve this, an exception item can state where it applies with the new optional property `applies_to`, whose only value is `rule_result_fields`. An item without it applies to the source documents, as today.
The ES|QL rule type executor first sends the rule query with `| LIMIT 0` appended at the end, which returns the output columns and their types. With this information, it compiles the exceptions that have `applies_to: rule_result_fields`, and that match those columns, with each value written for the type of its column, into one or more `| WHERE` stages that are appended at the end of the query, as many as the limits allow.

## How exceptions apply to ES|QL rules today

Exceptions live in **exception lists**: the list that belongs to a rule, or a **shared exception list** attached to many rules. A list contains **exception items**, which contain one or more **entries**. An entry is one condition: a field, an operator and a value. An item matches only when all of its entries match (AND). An alert is excluded when it matches any item of the list (OR).

Operators are **inclusive** (`is`, `is one of`, `matches` with a wildcard pattern, and `exists`) or **exclusive** (`is not`, `is not one of`, `does not match` and `does not exist`). An exclusive operator holds for a document that lacks the field, because the field does not have the value. For example, `host.name is not dc-01` excludes the alerts of every host except `dc-01`. It also excludes the documents without a `host.name`.

During the rule execution, the generic rule type wrapper (`create_security_rule_type_wrapper.ts`) calls `buildExceptionFilter`, which turns the items of the lists associated to the rule into one DSL `exceptionFilter`. This filter is passed to the ES|QL rule executor which includes it in the `filter` parameter of its `_query` request.

## Solution Design

Each exception item can have an `applies_to` property that decides where the item goes. It has one value:

- `rule_result_fields`. The item matches the fields of the rows that the rule query produces (for an ES|QL rule, its output columns). Only ES|QL rules apply it. Any other rule type shows a warning that names the items (see [A rule that is not an ES|QL rule](#a-rule-that-is-not-an-esql-rule)).

An item without the property applies to the source documents. It is part of the DSL filter and behaves as it does today. Existing items don't need a migration.


### API Changes

Below is an exception item with the new `applies_to` property, which is optional in the request and response schemas:

```json
{
  "list_id": "rule_default_list",
  "item_id": "5e6f7a8b",
  "name": "Known destinations",
  "description": "",
  "type": "simple",
  "namespace_type": "single",
  "os_types": [],
  "tags": [],
  "comments": [],
  "applies_to": "rule_result_fields",
  "entries": [
    { "field": "dest_count", "type": "match", "operator": "included", "value": "100" },
    { "field": "dest_ips", "type": "match_any", "operator": "included", "value": ["10.0.0.1", "10.0.0.2"] }
  ]
}
```

The lists API checks only the structure of an item when it is written: the entry types (`match`, `match_any`, `wildcard`, `exists`), the length of a wildcard value, no `os_types`, and a list of type `detection` or `rule_default`. It does not check values, operators or types, because the type of a column is unknown until the rule runs.

An update (`PUT`) can change the `applies_to` of an item: send `rule_result_fields`, or `null` to apply the item to the source document fields. The entries are validated for the new value.

An update without `applies_to` is refused when the item applies to `rule_result_fields`, because a client that does not know the property would drop it.

An import with `overwrite` replaces the stored item as it does today, with the resulting item being validated accordingly. An item in the file without `applies_to` turns an item on output columns into a source item.

### ES|QL rule execution

**The whole flow**

```mermaid
flowchart TD
    start(["Rule execution starts"]) --> split["The rule type wrapper splits the exception items<br/>by applies_to"]
    split -- "Items on source documents" --> dsl["Build the DSL filter from these items<br/>(today's behavior)"]
    split -- "Items on output columns<br/>(ES|QL rules only)" --> expired["1. Drop the expired items"]
    expired --> any{"Is any item left?"}
    any -- "No" --> run
    any -- "Yes" --> probe["2. Run the rule query followed by LIMIT 0<br/>to get the output columns"]
    probe -. "the request fails" .-> failProbe(["Rule fails: the output columns<br/>could not be read"])
    probe --> check["3. Check each item against the output columns<br/>(see the diagram below)"]
    check -. "a column type is not supported,<br/>an operator does not support the type,<br/>a value cannot be written, or an item has no entries" .-> failItem(["Rule fails before the query runs"])
    check --> compile["4. Write the items that apply as WHERE stages<br/>at the end of the query<br/>(at most 200 comparisons,<br/>in a query of at most 1,000,000 characters)"]
    compile -. "a limit is reached" .-> failLimit(["Rule fails: the message names the limit<br/>that the exception items reached"])
    compile --> log["5. Write one trace message with the applied items<br/>(field, operator and value of each entry)"]
    log --> warn["Warn the rule about the items that are skipped,<br/>left out or exclude every row"]
    dsl --> run["6. Run the query: the DSL filter in the request,<br/>the WHERE stages at the end of the query,<br/>then the page size (LIMIT) that the executor adds"]
    warn --> run
    run --> alerts(["Alerts"])
```

**Check of each item (step 3)**

```mermaid
flowchart TD
    start(["An item on output columns,<br/>and the output columns of the query"]) --> hasEntries{"Does the item have entries?"}
    hasEntries -- "No" --> failValue
    hasEntries -- "Yes" --> missing{"Is there an entry with an inclusive operator<br/>on a column that the query does not output?"}
    missing -- "Yes" --> never["The item can never match.<br/>Do not apply it<br/>and warn the rule"]
    missing -- "No" --> leave["Leave out the entries with an exclusive operator<br/>on columns that the query does not output<br/>and warn the rule"]
    leave --> empty{"Is any entry left?"}
    empty -- "No" --> excludeAll["The item matches every row:<br/>exclude every row (WHERE false)<br/>and warn the rule"]
    empty -- "Yes" --> value{"Is the type of each column supported,<br/>does it support the operator,<br/>and can each value be written for it?"}
    value -- "No" --> failValue(["Rule fails before the query runs:<br/>the message names the item and the reason"])
    value -- "Yes" --> endItems["Add the item to the items<br/>for the end of the query"]
```

### Steps
The steps below apply to items with `applies_to: rule_result_fields`.

**1. Drop the expired items.** We remove every item on output columns whose `expire_time` is before the start of the run.

**2. Run the rule query with `| LIMIT 0` to get the output columns and their types.** The request is sent with the filter of the real request which includes the time range, the rule filters, the data tiers and namespaces, the DSL filter built from the items on source documents, and the excluded documents. If the request fails, the rule fails.

**3. Check each item.** An item is applied whole or not at all. We check the entries of an item in this order. 

Note: A column that the query does not output is one that is not in the output columns or has the ES|QL type `null` (`EVAL x = NULL`).

1. **An entry with an inclusive operator on a column that the query does not output.** The entry can never match. We skip the entire item and warn the rule (see [Warnings](#warnings)).

2. **An entry with an exclusive operator on a column that the query does not output.** This entry is true for every row. We leave it out and warn the rule. If all the entries are of this kind, the item is written as `| WHERE false`: the rule runs, creates no alerts and shows a warning.

3. **An entry that cannot be written for its column.** We check the entries that are left after the previous steps against the type that the query outputs for each column. The rule fails before the query runs when the column is of a type that is not supported, when the type does not support the operator, or when a value cannot be cast to the type. An item without entries also fails (see [Value rules](#value-rules) and [Error handling](#error-handling)).

**4. Write the items as `WHERE` stages.** We compile each item to an expression, and join the expressions with `AND` in `| WHERE` stages at the end of the query (see [How the items become a WHERE stage](#how-the-items-become-a-where-stage)). The rule fails when a limit is reached (see [Limits](#limits)).

**5. Write the trace message.** We write one trace message with the exception items that are applied (see [Logging the applied items](#logging-the-applied-items)).

**6. Run the rule query.** The request carries the DSL filter (containing exceptions on source fields) and its query has the exceptions on computed columns in `WHERE` stages at the end, followed by the page size (`LIMIT`) that the executor adds.


### Logging the applied excepton items

For the items that are applied at the end of the query, the executor writes one message with `ruleExecutionLogger.trace`, once for each execution and before the request. It names the entries by value, because an item can change after the run. It reaches the event log only when the experimental feature `extendedRuleExecutionLoggingEnabled` is on and the minimum level in the advanced settings is Trace. Otherwise it is written only to the Kibana server log, when the logger of the plugin is set to `trace`, in the same manner that the final ESQL query is printed today.

```text
Exception items on rule result fields
- item_a (list_a): risk is "low" AND count is not one of [3, 5]
- item_b (list_a): host.name matches "web-*"
- item_c (list_b): excludes every row
```

- Each line is `<item_id> (<list_id>): <entries>`. An entry is the field, the operator as the exceptions UI names it and the value. The entries are joined with `AND`.
- Only applied items and applied entries are listed. The warnings and the error of the rule report the items and the entries that are not applied (see [Warnings](#warnings) and [Error handling](#error-handling)).

### How the items become a WHERE stage

We append the exception items that go at the end of the query as `| WHERE` stages. The rows that remain after the last stage, the ones that none of the items excludes, become the alert candidates.

An item compiles to an expression that joins its entries with `AND` and negates the result. The table shows the expression that follows `| WHERE` in each stage:

| Exception item | Expression of the stage |
|---|---|
| `risk is low` | `NOT (MV_CONTAINS(risk, "low"))` |
| `risk is low` AND `count exists` | `NOT ((MV_CONTAINS(risk, "low")) AND (count IS NOT NULL))` |
| `risk is not low` | `NOT ((NOT (MV_CONTAINS(risk, "low"))))` |
| `risk is not low` AND `count exists` | `NOT ((NOT (MV_CONTAINS(risk, "low"))) AND (count IS NOT NULL))` |

Each exception item becomes an expression that is true when a row matches the item. The stage negates each expression and chains the results with `AND`. Take these three exception items, on the `keyword` columns `c_tier`, `c_keyword` and `c_opt` and the `ip` column `c_ip`:

- `item a`: `c_tier is gold`
- `item b`: `c_keyword matches kw-z*` AND `c_opt exists`
- `item c`: `c_ip is one of 10.0.0.0/24, 10.0.1.0/24`

The stage that we append is the following (the compiler writes it on one line, and it is split here for reading):

```
| WHERE
  (NOT (MV_CONTAINS(c_tier, "gold")))                                              // item a
  AND (NOT (                                                                       // item b
    (MV_LIKE(c_keyword, "kw-z*"))
    AND (c_opt IS NOT NULL)
  ))
  AND (NOT (                                                                       // item c
    MV_IN_RANGE(c_ip, TO_IP("10.0.0.0"), TO_IP("10.0.0.255"))
    OR MV_IN_RANGE(c_ip, TO_IP("10.0.1.0"), TO_IP("10.0.1.255"))
  ))
```

The stage has 5 comparisons: one for `item a`, one for each entry of `item b`, and one for each CIDR value of `item c`. All the stages together are limited to 200 comparisons, and the final query to 1,000,000 characters (see [Limits](#limits) for the reasons).

#### Note on the computed WHERE and LIMIT stages defined by the rule author

The `| WHERE` stages with the exceptions on computed columns always go at the very end of the rule query, after any `LIMIT` that the rule author wrote and before our own `LIMIT`. We do not insert them before the last `LIMIT`, because a `LIMIT` can appear anywhere in a query and more than once. That placement would need rules of its own. The consequence is that an exception at the end of the query removes rows from the rows that the query already returned, and no further rows take their place.

#### Lists of values

An `is one of` entry needs at least one value. The compiler writes the values as one `MV_INTERSECTS` call, which is true when any element of the column is in the list. A multi-valued column matches when at least one of its values is in the list. The examples show the expression that the item column is one of ... adds to the stage.

A column whose values don't need conversion (`keyword`, `text`, `boolean`): the values go into the list as they are.

| Entry | Expression |
|---|---|
| `domain is one of good.com, bad.com` | `NOT (MV_INTERSECTS(domain, ["good.com", "bad.com"]))` |

A column whose values need a conversion (`integer`, `long`, `unsigned_long`, `ip`, `version`): the whole list is converted by one function (`TO_INTEGER`, `TO_LONG`, `TO_UNSIGNED_LONG`, `TO_IP` or `TO_VERSION`).

| Entry | Expression |
|---|---|
| `count is one of 42, 7` | `NOT (MV_INTERSECTS(count, TO_INTEGER(["42", "7"])))` |
| `src is one of 10.0.0.1, 10.0.0.2` | `NOT (MV_INTERSECTS(src, TO_IP(["10.0.0.1", "10.0.0.2"])))` |

A column whose values are compared as ranges (a CIDR value on an `ip` column, a day on a `date` column): each of these values is one `MV_IN_RANGE` comparison. The comparisons are joined with `OR`.

| Entry | Expression |
|---|---|
| `src is one of 10.0.0.0/24, 10.0.1.0/24` | `NOT (MV_IN_RANGE(src, TO_IP("10.0.0.0"), TO_IP("10.0.0.255")) OR MV_IN_RANGE(src, TO_IP("10.0.1.0"), TO_IP("10.0.1.255")))` |
| `seen is one of 2026-09-30, 2026-08-01` | `NOT (MV_IN_RANGE(seen, TO_DATETIME("2026-09-30T00:00:00.000Z"), TO_DATETIME("2026-09-30T23:59:59.999Z")) OR MV_IN_RANGE(seen, TO_DATETIME("2026-08-01T00:00:00.000Z"), TO_DATETIME("2026-08-01T23:59:59.999Z")))` |

A list that mixes both ways (addresses and CIDR values on an `ip` column): the plain addresses stay in one `MV_INTERSECTS` call, and each CIDR value is its own range.

| Entry | Expression |
|---|---|
| `src is one of 10.0.0.1, 10.0.0.0/30` | `NOT (MV_INTERSECTS(src, TO_IP(["10.0.0.1"])) OR MV_IN_RANGE(src, TO_IP("10.0.0.0"), TO_IP("10.0.0.3")))` |

### Cross-cluster search

A rule can search remote clusters which may not have the ES|QL functions that the exceptions use (`MV_CONTAINS`, `MV_INTERSECTS`, `MV_LIKE` and `MV_IN_RANGE`). For a non-aggregating rule, a cluster that lacks one of them rejects the query. Elasticsearch skips that cluster and returns partial results. The rule loses the alerts of that cluster. We read the failure of each cluster. The rule does not fail: it shows a warning (status "partial failure") that names the cluster, the functions that it lacks and the items that need them.

An aggregating rule does not have this problem because Its exception stages run after the aggregation. On the cluster that receives the query which will have them available to it. Take a rule on a remote cluster that does not have `MV_CONTAINS`, and an exception `host.name is web01`:

```
FROM logs-*,remote:logs-*
| STATS events = COUNT(*) BY host.name
| WHERE events > 100
| WHERE NOT (MV_CONTAINS(host.name, "web01"))
```

The remote cluster only returns its partial counts per `host.name`. The cluster that receives the query combines the counts, runs both `WHERE` stages and removes `web01`. The remote cluster is not skipped and the rule shows no warning.

## User interface

The add and edit exception flyouts let the user choose the `applies_to` of an item. Here are some UI components that change in this proposal:

### Create/Edit flyout

- **Applies to.** The Conditions section has an "Applies to" control with the choices "Source fields" and "Computed columns". It is offered everywhere except for Endpoint exceptions. The choice applies to the whole exception item. "Computed columns" is disabled with a tooltip when none of the rules that the item applies to is an ES|QL rule.
- **Entries.** An entry has a field, an operator (`is`, `is one of`, `matches`, `exists`, or the exclusive form) and a value ("is one of" takes several, "exists" takes none).
  - When adding an exception to the list of a single ES|QL rule, the field suggests the columns which are derived from running the rule query with `LIMIT 0`. The suggestions are a best effort and might not be there (e.g running the rule query fails). The user can always type any column name.
  - A column of a type that is not supported is listed with the note "(not supported)", however users can still select it.
- **Warnings on the field.** When the type of the column is known, the field warns about a column of a type that is not supported, an operator that the type does not support, or a value that cannot be written for the type (see [Value rules](#value-rules)). We still allow users to save these items anyway and then handle the errors that arise from them at runtime (see [Error handling](#error-handling)).
- **Closing alerts.** The "Close all alerts that match this exception" checkbox is also available for items on computed columns. See [Closing alerts](#closing-alerts).

### Exception lists
The card of an item on computed columns has a "Computed columns" badge with a tooltip that explains it.


### Closing alerts

When the user ticks "Close all alerts that match this exception" while creating or editing an item, the form sends a request to close the alerts that match the item. The request defines a runtime field against the `_source` of the alerts for each field of the item (as it works today for regular exceptions), because the alerts index does not map computed columns.

The type of each runtime field is a best effort. The form reads the columns of the saved query of the rule that opened it with the `| LIMIT 0` request. An `ip` column maps to `ip`. A `date` or `date_nanos` column maps to `date`. Any other type maps to `keyword`, which is compared as text.

With the checkbox ticked, an item on the default list of a rule closes the alerts of that rule. An item on a shared list closes the alerts of every ES|QL rule that references the list, with the types of the rule that opened the form. When the form has no columns (the request failed, or it was not opened from a single ES|QL rule, as on the shared lists page), every column maps to `keyword`.

An item whose entries all have an exclusive operator on columns (e.g `is not`) that the query does not output closes every open alert of the rule.

## Types supported at the end of the query

The operators `is`, `is one of`, `matches` and `exists` are supported at the end of the query, together with their exclusive forms (`is not`, `is not one of`, `does not match`, `does not exist`). An exception can be tested on 11 ES|QL column types: `keyword`, `text`, `integer`, `long`, `unsigned_long`, `double`, `boolean`, `ip`, `version`, `date` and `date_nanos`.

The table shows what the implementation generates for one item each. Each cell is the expression that the `| WHERE` stage holds. `col` stands for the column name.

| Column type | `is` | `is one of` | `matches` | `exists` |
|---|---|---|---|---|
| `keyword`, `text` | `NOT (MV_CONTAINS(col, "good.com"))` | `NOT (MV_INTERSECTS(col, ["good.com", "bad.com"]))` | `NOT (MV_LIKE(col, "good*"))` | `NOT (col IS NOT NULL)` |
| `integer` | `NOT (MV_CONTAINS(col, TO_INTEGER("42")))` | `NOT (MV_INTERSECTS(col, TO_INTEGER(["42", "7"])))` | not supported | `NOT (col IS NOT NULL)` |
| `long` | `NOT (MV_CONTAINS(col, TO_LONG("42")))` | `NOT (MV_INTERSECTS(col, TO_LONG(["42", "7"])))` | not supported | `NOT (col IS NOT NULL)` |
| `unsigned_long` | `NOT (MV_CONTAINS(col, TO_UNSIGNED_LONG("1000")))` | `NOT (MV_INTERSECTS(col, TO_UNSIGNED_LONG(["1000", "7"])))` | not supported | `NOT (col IS NOT NULL)` |
| `double` | not supported | not supported | not supported | `NOT (col IS NOT NULL)` |
| `boolean` | `NOT (MV_CONTAINS(col, true))` | `NOT (MV_INTERSECTS(col, [true, false]))` | not supported | `NOT (col IS NOT NULL)` |
| `ip` | `NOT (MV_CONTAINS(col, TO_IP("10.0.0.1")))` | `NOT (MV_INTERSECTS(col, TO_IP(["10.0.0.1", "10.0.0.2"])))` | not supported | `NOT (col IS NOT NULL)` |
| `version` | `NOT (MV_CONTAINS(col, TO_VERSION("1.2.3")))` | `NOT (MV_INTERSECTS(col, TO_VERSION(["1.2.3", "2.0.0"])))` | not supported | `NOT (col IS NOT NULL)` |
| `date` (day value) | `NOT (MV_IN_RANGE(col, TO_DATETIME("2026-09-30T00:00:00.000Z"), TO_DATETIME("2026-09-30T23:59:59.999Z")))` | `NOT (MV_IN_RANGE(col, TO_DATETIME("2026-09-30T00:00:00.000Z"), TO_DATETIME("2026-09-30T23:59:59.999Z")) OR MV_IN_RANGE(col, TO_DATETIME("2026-08-01T00:00:00.000Z"), TO_DATETIME("2026-08-01T23:59:59.999Z")))` | not supported | `NOT (col IS NOT NULL)` |
| `date_nanos` (day value) | `NOT (MV_IN_RANGE(col, TO_DATE_NANOS("2026-09-30T00:00:00.000Z"), TO_DATE_NANOS("2026-09-30T23:59:59.999999999Z")))` | the same range, one per value, joined with `OR` | not supported | `NOT (col IS NOT NULL)` |

### Value rules

At rule runtime, before the executor translates the exceptions to ES|QL, it checks that each value is valid for the type that the query outputs for its column. The rule fails when a value is not valid.

The table shows the accepted values for each supported type.

| Column type | Accepted values | The rule fails when the value is |
|---|---|---|
| `keyword`, `text` | Any string. Quotes, backslashes, `\n`, `\r` and `\t` are escaped automatically when the stage is written. | - |
| `integer`, `long`, `unsigned_long` | Integers within the range of the type. `42` is written `TO_LONG("42")`. | Not a plain integer that the type can hold: `many`, `0x10`, `42.5`, `1e3`, an empty value, `2147483648` on `integer`, `-1` on `unsigned_long` |
| `double` | Only `exists` is supported (see [Types not supported at the end of the query](#types-not-supported-at-the-end-of-the-query)). | Any value, with `is` or `is one of` |
| `boolean` | `true` or `false`, in lowercase, as the DSL filter accepts. | `TRUE`, `1`, `yes`, an empty value |
| `ip` | An address (IPv4 or IPv6), or a range in CIDR notation (`10.0.0.0/24`, `2001:db8::/32`). The address bits after the prefix are ignored, as in Elasticsearch. | Not an address and not a CIDR with a valid prefix: `bogus`, `10.0.0.256`, `10.0.0`, `010.0.0.1`, `10.0.0.0/33`, an empty value. Also a CIDR that the compiler does not write: `::/0`, IPv4-mapped IPv6 prefixes and an address with a zone (`fe80::1%eth0/64`) |
| `version` | A semantic version, for example `1.2.3` or `1.2.3-beta`, with at most 9 digits in each number. A number above 2147483647 fails the whole query in ES\|QL instead of casting to `null`, and the compiler stops at 9 digits. | A string that is not a semantic version, or a number of more than 9 digits |
| `date`, `date_nanos` | See [Date values](#date-values). | A format that the compiler does not write (see [Date values](#date-values)) |

The `matches` and `does not match` operators take a pattern and are only supported for `keyword` and `text` columns. The pattern keeps `*` and `?` as wildcards, keeps `\*`, `\?` and `\\` as literals, and drops other backslashes. A pattern that ends with a lone backslash is not valid, and neither is one longer than 1,000 characters.

### Date values

A date value covers the unit that it names, a day, an hour, a minute or a second. The stage writes that unit as a range.

| Value | Compiled as |
|---|---|
| Day, hour, minute or second (`2026-09-30`, `2026-09-30T14`, `2026-09-30T14:05`, `2026-09-30T14:05:09`; on `date_nanos` an hour or a minute without seconds fails the rule) | `MV_IN_RANGE(col, TO_DATETIME("first instant"), TO_DATETIME("last instant"))` covering the whole unit, in UTC. For `date_nanos` the last instant ends in `.999999999Z`. |
| A value with a time that ends in `Z` or in an offset (`2026-09-30T14:05:09Z`, `2026-09-30T16:05:09+02:00`, `+0200`, `+02`) | The offset is applied to the value first, and the unit is written in UTC: `2026-09-30T16:05:09+02:00` covers the second `14:05:09` UTC. |
| Year or month (`2026`, `2026-09`) | The first day only, which is what the DSL filter matches. |
| Value with a fraction (`2026-09-30T14:00:00.123Z`) | An exact instant: `MV_CONTAINS(col, TO_DATETIME("2026-09-30T14:00:00.123Z"))`, written in UTC when the value has an offset. Up to 3 fraction digits on `date`, up to 9 on `date_nanos`. |
| An offset that the DSL does not accept (outside `-18:00` to `+18:00`, minutes above 59, or an hour with one digit such as `+2:00`), an offset on a value with no time (`2026-09-30+02:00`), epoch milliseconds, a fraction with more digits than the type takes (above 3 on `date`, above 9 on `date_nanos`), other formats, years before 1000, impossible dates | The rule fails, because the compiler does not write the value. |
| A zone with no time (`2026-10-01Z`, `2026Z`), and on `date_nanos` an hour or a minute with no seconds (`2026-10-01T08`, `2026-10-01T08:00`) | The rule fails. The DSL filter also fails on these values for the default date format. |

### Text columns

A column has the type `text` only when the query passes a `text` source field through unchanged: `RENAME message AS msg`, `EVAL msg = message`, or a `STATS ... BY msg = message` key. Every ES|QL function that takes a `text` value returns a `keyword` (`COALESCE`, `CASE`, `CONCAT`, `TO_LOWER`, `SUBSTRING` and others).

A `text` column behaves as the exceptions documentation describes: `is` is an exact match, `matches` takes the wildcards `?` and `*` on `keyword`, `text` and `wildcard` fields, and rule exceptions are case-sensitive. It is compared like a `keyword` column, on the whole value and respecting case, with `MV_CONTAINS` for `is`, `MV_INTERSECTS` for `is one of` and `MV_LIKE` for `matches`. See [Appendix: Differences from the DSL filter](#appendix-differences-from-the-dsl-filter) for how the DSL filter compares a `text` source field.

### Types not supported at the end of the query


| Type | Why |
|---|---|
| `search_as_you_type`, `completion`, `join`, `binary`, `long_range`, `integer_range`, `float_range`, `ip_range`, `sparse_vector`, `rank_*`, `percolator` | They surface in ES\|QL as `unsupported`. No predicate can reference the column. |
| `geo_*`, `cartesian_*`, `dense_vector`, `double_range`, `date_range`, `flattened` root, histogram family, `aggregate_metric_double` | The column exists but accepts no value comparison. The `exists` operator could be supported on these in a later iteration. |
| `double` for `is` and `is one of` | Only `exists` is supported. ES\|QL reports `float` and `half_float` fields as `double` too, and it reads a `float` holding 0.1 as `0.10000000149011612`, which is not the `double` 0.1 that the stage compares it with. The stage cannot tell the two apart, and an equality can miss the value. |
| `nested` | ES\|QL does not support `nested` fields. |
| Object parents (`host` for `host.name`) | An object doesn't hold a real value. It is not a source field. A query cannot return it as a column. An exception on that name can only mean a column that the query creates with the same name. |

## Limits

The items that are applied at the end of the query are written as `WHERE` stages within these limits. When a limit is reached, the rule fails before the query runs, as a user error, and the message of the rule names the limit and the items to reduce: the top three items with the most comparisons, the item that makes the query too long, or the item that is too large for a stage.

| Limit | Value | Reason |
|---|---|---|
| Comparisons in all the stages | 200 | A comparison is one test on a column (see [How the items become a WHERE stage](#how-the-items-become-a-where-stage)). The clause limit of Elasticsearch counts our comparisons together with the `WHERE` expressions of the rule query (see [Clauses of the query](#clauses-of-the-query)). The comparisons stay under the depth limit of ES\|QL, which is 300 levels (see [Appendix: Why 200 comparisons stay under the depth limit](#appendix-why-200-comparisons-stay-under-the-depth-limit)). |
| Left parentheses in one stage | 500 | ES\|QL rejects a pipeline step with more than 500 left parentheses. |
| Length of the final query | 1,000,000 characters | ES\|QL rejects a statement of more than 1,000,000 characters (`ESQL statement is too large [N characters > 1000000]`). |

The message of the comparison limit looks like this:

```text
The rule did not run because its exceptions do not fit in the query: the exceptions on the columns of the query need 350 comparisons, and at most 200 are allowed (a comparison is one test on a column: an entry, or one CIDR value or date of an "is one of" entry). The exception items with the most comparisons are: the exception item "blocked ranges" (exception list "my-list", exception item "blocked-ranges") has 300, the exception item "scanners" (exception list "my-list", exception item "scanners") has 40, the exception item "vpn" (exception list "my-list", exception item "vpn") has 10. Remove values from those exception items, or remove the exception items that this rule does not need. Splitting an exception item into several exception items does not help, because all the exception items are counted together.
```

### Clauses of the query

Elasticsearch fails a query that has too many clauses (a clause is one test inside the search that Elasticsearch builds for the query). The limit depends on the node and at least 1,024.

Our limit of 200 comparisons translates to at most 400 clauses. We cannot reserve them, because the `WHERE` expressions of the rule query count against the same limit. A rule whose own conditions already use most of the clauses can fail once we append the exceptions, although it respects the 200 comparisons. The rule then fails with an error that quotes the Elasticsearch reason and explains that the rule query and the exceptions share the limit.

## Error handling

A rule that has exception items on output columns fails in four cases:

| Case | The message | User error |
|---|---|---|
| An item cannot be written for the columns that the query outputs: a column of a type that is not supported, an operator that the type does not support, or a value that cannot be written (see [Value rules](#value-rules)). Also an item without entries, or one that the API refuses and that was stored another way (a nested or `list` entry, `os_types`). | `Cannot apply the following exception items:`, then each item as `- "<name>" (Item ID: <item_id>, List ID: <list_id>):` with its conditions by value below it (`field operator "value"`, at most 10, then `And N more conditions.`). The condition that causes a problem has the problem after a colon, and a problem about the whole item (`os_types`, no conditions) is a sentence on its own line. At most 5 items, then `And N more exception items.` | Yes |
| The exceptions do not fit in the query: more than 200 comparisons, an item that is too large for a stage, or a query longer than 1,000,000 characters (see [Limits](#limits)) | Names the limit and the items with the most comparisons, or the item that reaches the limit | Yes |
| Elasticsearch rejects the final query with `too many nested clauses`, or for passing a limit of the ES\|QL parser (`esql.query.max_parentheses_count`, `esql.query.max_binary_operators_per_expression`), and exceptions were added at the end (see [Clauses of the query](#clauses-of-the-query)) | For the clause limit, explains that the `WHERE` expressions of the rule query and the exceptions on the output columns are counted together. For a parser limit, quotes the Elasticsearch reason and suggests setting the cluster setting to at least 1000, or removing comparisons. Without exceptions at the end, the error of Elasticsearch is shown as it is | Yes |
| The `LIMIT 0` request fails | `The rule did not run because the output columns of its query could not be read to apply its exceptions on them: <reason of the failed request>` | Only when the reason is a user error, such as a missing privilege |

### Warnings

Some cases do not fail the rule. It runs and shows a warning (status "partial failure"), with at most one message of each kind. A warning names each item as `- "<name>" (Item ID: <item_id>, List ID: <list_id>):` and shows its conditions by value below it, one for each line (`field operator "value"`). The condition that causes the warning has a note after a colon. A warning names at most 5 items, then a line `And N more exception items.`

| Warning | Text |
|---|---|
| An item with an inclusive entry on a column that the query does not output is skipped (step 3.1) | `The rule skipped these exception items. A condition on a column that the query does not output can never be true:` |
| Every entry of an item is an exclusive entry on such a column, and the item is written as `\| WHERE false` (step 3.2) | `The rule creates no alerts because these exception items exclude every row. Conditions such as "is not" on a column that the query does not output are true for every row:` |
| An exclusive entry on such a column is left out, and the rest of the item applies (step 3.2) | `The rule left out conditions of these exception items. Conditions such as "is not" on a column that the query does not output are true for every row. The rest of each item applies:` |
| The rule is not an ES\|QL rule, and does not apply its items on `rule_result_fields` | `The rule did not apply these exception items. They apply to computed columns, which only ES\|QL rules have:` |
| A remote cluster does not have a function that the exceptions call (see [Cross-cluster search](#cross-cluster-search)) | `The rule skipped the cluster "<cluster>". It does not support functions that Kibana needs for these exceptions on computed columns:`, then the items, with the note `needs <function>.` on each condition that needs one, and the line `Upgrade the cluster, or remove or change these exceptions.` |

## Out of scope

- **Value lists.** `list` entries are not supported at the end of the query. A later iteration stores each list in a lookup index and applies it with `LOOKUP JOIN`, which should cover computed columns as well.
- **Exception related workflows.** changes to the workflows that manage exceptions will come as a follow up of this work.
## Appendix: Differences from the DSL filter

- **Keyword fields with a normalizer.** The DSL filter applies the normalizer of the field to the value of the exception, while a computed column holds the already normalized value. With a lowercase normalizer, `k` stores `ABC` and "k is ABC" excludes it. After `STATS c = COUNT(*) BY x = k`, `x` holds `abc`: "x is ABC" excludes nothing and "x is abc" excludes it. After a `RENAME` or an `EVAL` alias, Elasticsearch can push the `WHERE` down to the field, which applies the normalizer, and the result then depends on the query. The executor cannot know which fields have a normalizer.
- **`MV_EXPAND` and other commands that make rows.** The DSL filter works on documents and the `WHERE` stages at the end of the query work on the rows that the query returns. A document has `t = ["x", "bad.com"]` and the query is `MV_EXPAND t`. The exception "t is bad.com" on the source field `t` stays in the DSL filter and excludes the whole document, and neither row alerts. The same exception on a computed column, for example `EVAL c = t` after the `MV_EXPAND`, excludes only the row with `bad.com`, and the row with `x` still creates an alert.
- **`text` fields.** A computed `text` column is compared on the whole value and respects case. The DSL filter does not do that on a `text` source field: it compares analyzed tokens. With them, `is` ignores the case and finds the value inside a longer one. `matches` compares each lowercase token with the pattern as written. The table shows the same exceptions on a `text` source field (in the DSL filter) and on a computed `text` column created with `EVAL m = message`, for documents that differ in case and in the position of the phrase. A shared exception can therefore exclude different documents on a source `text` field and on a computed `text` column. This proposal does not change the DSL behavior.

  | Exception | On the source field `message` | On the computed column `m` |
  |---|---|---|
  | `is` `good.com` | `Connection to good.com failed`, `Good.com`, `GOOD.COM` and `good.com` | `good.com` |
  | `is` `GOOD.COM` | `Connection to good.com failed`, `Good.com`, `GOOD.COM` and `good.com` | `GOOD.COM` |
  | `matches` `good*` | `Connection to good.com failed`, `GOOD morning`, `Good.com`, `GOOD.COM` and `good.com` | `good.com` |
  | `matches` `GOOD*` | none, because the pattern is not lowercased and the tokens are | `GOOD morning` and `GOOD.COM` |

## Appendix: Worked examples

A rule flags hosts reached by many distinct users:

```esql
FROM logs-*
| STATS user_count = COUNT_DISTINCT(user.name) BY host.name
| WHERE user_count > 50
| RENAME host.name AS target_host
```

**An exception on source documents: `user.name is vuln-scanner-svc`.** The item applies to source documents. It goes in the DSL filter and the query does not change. Because the scanner events are excluded before `COUNT_DISTINCT`, they do not inflate any distinct-user count.

**An exception on an output column: `target_host is dc-01`.** The item applies to the output columns. The query outputs `target_host` as a `keyword`. The query becomes:

```esql
FROM logs-*
| STATS user_count = COUNT_DISTINCT(user.name) BY host.name
| WHERE user_count > 50
| RENAME host.name AS target_host
| WHERE NOT (MV_CONTAINS(target_host, "dc-01"))
```

Only the alert row of `dc-01` is excluded.

**A name that the query redefines: `host.name is dc-01`.** With `EVAL host.name = TO_UPPER(host.name)` in the query, the name exists in the source documents and in the output, and the item says which one it means. An item on source documents compares the source value before the pipeline (`dc-01`). An item on output columns compares the column after the pipeline (`DC-01`).

**An exception on a field that exists nowhere: `winlog.event_id is 4624`.** `winlog.event_id` is neither in the source indices nor a column of the query output, as happens with a list shared by rules over other indices. As an item on source documents, it stays in the DSL filter and the query does not change. Elasticsearch decides what it matches, as it does today, and nothing is logged. As an item on output columns, the entry is on a column that the query does not output, and [Steps](#steps) describes how it is read.

**A value that cannot be written: `user_count is many`.** The query outputs `user_count` as a `long`. The value `many` is not an integer. The rule fails before the query runs. The message names the item, the value and the field.

## Appendix: Verification

These steps run the branch of [the pull request](https://github.com/elastic/kibana/pull/295143) on a local stack and check the behavior with a script that creates its own data.

1. **Check out the latest changes of the pull request.**

   ```bash
   gh pr checkout 295143
   node scripts/kbn bootstrap
   ```

2. **Run Elasticsearch.**

   ```bash
   node scripts/es snapshot --license trial
   ```

3. **Run Kibana** from the same checkout, in another terminal.

   ```bash
   node scripts/kibana --dev --no-base-path
   ```

4. **Run the try script** from the root of the checkout.

   ```bash
   KBN_URL=http://localhost:5601 node esql_exceptions_try.mjs
   ```

   The script signs in as `elastic` with the password `changeme` and reads Elasticsearch at `http://localhost:9200`. The variables `ES_USER`, `ES_PASS` and `ES_URL` change these.

The script asks which exceptions you want to try. For each one it asks where the field lives, the type, the operator, and whether to use a value that is not valid for the type. It also asks whether to add more items and exceptions. The place where the field lives also decides what the exception applies to.

There are two groups of kinds. `source`, `redefined` and `missing` are items on source documents, and they go to the DSL filter. `computed`, `output_redefined` and `output_missing` are items on output columns, and they go to the end of the query. The items of one exception must apply to the same thing. After the first item, the script offers only the kinds of the same group.

The script then creates the index, the exception list with its items, and an ES|QL rule. The index has one document for each exception, which only that exception excludes, and one document that no exception excludes. Then it runs the rule.

It prints what to look for. That is what each exception does (stays in the DSL filter, goes to the end of the query, is not applied with the reason, or fails the rule) and the documents that should alert. After the run it prints the alerts that were created, with "This matches what to expect" or "This DIFFERS from what to expect". It also compares the status of the rule, including the warning, with what it expects.

A new run deletes what the previous run created. The rule stays enabled afterwards. Delete it when you finish.

The script accepts the first letters of an answer when they are not ambiguous. The answers below use the names that it prints. When it asks about a value that is not valid for the type, answer `no` unless the scenario says otherwise. The six scenarios go from the simplest to the most complex.

| # | Scenario and answers | Look for |
|---|---|---|
| 1 | One exception on an output column: `computed`, `keyword`, `is`, then no more items and no more exceptions | The final query ends in a `WHERE` stage with `NOT (MV_CONTAINS(c1, "good.com"))`, and only `survivor` alerts |
| 2 | One exception with two entries on output columns: `computed`, `keyword`, `is`, another item, `computed`, `integer`, `is`, then no more items and no more exceptions | Both entries in one `NOT ((…) AND (…))` expression at the end of the query. Only `survivor` alerts, and `target-1` is excluded because both entries match it |
| 3 | A list of three exceptions: exception 1 is `source`, `keyword`, `is`. Exception 2 is `computed`, `ip`, `is_one_of`. Exception 3 is `output_missing`, `keyword`, `is`. Add another exception after the first two | Exception 1 stays in the DSL filter, exception 2 is applied at the end of the query, and exception 3 is not applied, with a warning (the query does not output its column). `survivor` and `target-3` alert |
| 4 | A value that is not valid for the type of the column: `computed`, `integer`, `is`, answer `yes` to the value that is not valid, then no more items and no more exceptions | The rule ends as failed with no alerts, and the status message names the item, the value and the field |
| 5 | An operator that the type does not support: `computed`, `double`, `is`, then no more items and no more exceptions | The rule ends as failed with no alerts, and the status message says that "is" is not supported on a double column. A `double` column supports only `exists` |
| 6 | An exception with nothing left to test: `output_missing`, `keyword`, `is_not`, then no more items and no more exceptions | The final query ends in a `WHERE` stage with `false`, no document alerts, and the rule ends as "partial failure" with a warning that the rule creates no alerts |

## Appendix: Why 200 comparisons stay under the depth limit

ES|QL rejects a statement with an expression nested deeper than 300 levels (`ES|QL statement exceeded the maximum expression depth allowed (300)`). In the worst case, a stage with 200 comparisons has at most 213 levels.

All the stages together have at most 200 comparisons. The example below is written as one stage with all the items, which is the deepest form. It has 603 left parentheses, above the limit of 500 for a stage, so the compiler splits it into more stages.

### The worst case

Take these exceptions, which use all the 200 comparisons:

- Exception 1 has two entries: `source.ip` is not one of a list of 100 CIDR ranges (`10.0.0.0/24`, `10.0.1.0/24`, ..., `10.0.99.0/24`), and `user.name` is `svc-backup`. It has 101 comparisons.
- Exceptions 2 to 100 are 99 exceptions with one entry each: `host.name` is `host-0`, `host.name` is `host-1`, and so on up to `host-98`. They have 99 comparisons.

### The stage that they become

Written as one stage, the compiler's output is a single line. It is split here, with comments, and the repeated parts are abbreviated:

```text
| WHERE
  (NOT (                                                                                   // exception 1
    (NOT (MV_IN_RANGE(source.ip, TO_IP("10.0.0.0"), TO_IP("10.0.0.255"))                          // entry 1, range 1
          OR MV_IN_RANGE(source.ip, TO_IP("10.0.1.0"), TO_IP("10.0.1.255"))                       // range 2
          OR ...                                                                            // ranges 3 to 99
          OR MV_IN_RANGE(source.ip, TO_IP("10.0.99.0"), TO_IP("10.0.99.255"))))                   // range 100
    AND (MV_CONTAINS(user.name, "svc-backup"))                                              // entry 2
  ))
  AND (NOT (MV_CONTAINS(host.name, "host-0")))                                              // exception 2
  AND (NOT (MV_CONTAINS(host.name, "host-1")))                                              // exception 3
  AND ...                                                                                   // exceptions 4 to 99
  AND (NOT (MV_CONTAINS(host.name, "host-98")))                                             // exception 100
```

Elasticsearch groups the `AND`s and the `OR`s from the left. The first exception and the first range are therefore the innermost pieces, below all the `AND`s and `OR`s of their level:

```text
WHERE (((e1 AND e2) AND e3) ... AND e100)             99 nested ANDs, with e1 inside all of them
  e1      = NOT ((entry 1) AND (entry 2))
  entry 1 = NOT (((r1 OR r2) OR r3) ... OR r100)      99 nested ORs, with r1 inside all of them
  r1      = MV_IN_RANGE(source.ip, TO_IP("10.0.0.0"), TO_IP("10.0.0.255"))
```

### Why no other stage is deeper

The path from the `WHERE` to the first range crosses 213 levels, which the table in [How Elasticsearch counts the depth](#how-elasticsearch-counts-the-depth) lists one by one. This is the number of comparisons (200) plus 13, and the following lines show where the 13 comes from. Let `exceptions` be the number of exceptions (100), `entries` the number of entries of the first one (2) and `ranges` the number of ranges of its first entry (100):

- The levels that depend on the stage are the `AND`s that join the exceptions (`exceptions - 1`), the `AND`s that join the entries (`entries - 1`) and the `OR`s that join the ranges (`ranges - 1`). Together they are `exceptions + entries + ranges - 3` levels.
- The other levels are fixed, which means that they are the same for any number of exceptions, entries and ranges: the eight rows of the kind "fixed" in the table of [How Elasticsearch counts the depth](#how-elasticsearch-counts-the-depth). They are the `WHERE`, the parentheses and the `NOT`s around the exception and around the entry, and the range test, and they sum to **14**.
- The comparisons are the `exceptions - 1` other exceptions, the `entries - 1` other entries of the first exception and the ranges (`ranges`), which is `comparisons = exceptions + entries + ranges - 2`.

The depth is therefore `(exceptions + entries + ranges - 3) + 14 = (comparisons - 1) + 14 = comparisons + 13`. The **13** is the 14 fixed levels minus 1, because the ranges are joined by only `ranges - 1` `OR`s, which makes the levels that depend on the stage one fewer than the comparisons. With the numbers of the worst case, `comparisons = 200` and the depth is 213.

A comparison adds one level wherever it goes: another exception adds an `AND` at the top, another entry adds an `AND` inside the exception, and another range adds an `OR` inside the entry.

If we wanted to make this stage deeper we would add a range to exception 1, but the budget of 200 is spent, therefore the comparison has to come from another place, for example from removing exception 100. That removes one `AND` at the top and the new `OR` replaces it, which still leaves the depth at 213. Moving a comparison from one place to another never changes the depth. Only the fixed levels can, and this form has the most of them.

### How Elasticsearch counts the depth

Elasticsearch checks the depth twice, against the same limit of 300 ([`MAX_EXPRESSION_DEPTH`](https://github.com/elastic/elasticsearch/blob/dff80b95fa15d152772be93804c9a134e8aab7dc/x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/parser/ExpressionBuilder.java#L129)). The first check reads the tokens before the parser runs and counts the open parentheses plus any run of consecutive `NOT`s ([`EsqlParser`](https://github.com/elastic/elasticsearch/blob/dff80b95fa15d152772be93804c9a134e8aab7dc/x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/parser/EsqlParser.java#L212-L227)). The worst case reaches 5 there. The second check is the one that binds. While the parser builds the expression, [`expression()`](https://github.com/elastic/elasticsearch/blob/dff80b95fa15d152772be93804c9a134e8aab7dc/x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/parser/ExpressionBuilder.java#L191-L205) adds one level each time it visits an expression nested inside another, and fails above 300. These are the levels that the pieces of our stage add:

| Construct | Levels |
|---|---|
| The expression of the `WHERE` itself | 1 |
| Each `AND` / `OR`, nested from the left (`a AND b AND c` is `((a AND b) AND c)`) | 1 |
| `NOT` | 1 |
| Parentheses (the parenthesized expression, then the expression inside it) | 2 |
| A column, a literal or a function call used as an operand or a function argument | 1 |
| `IS [NOT] NULL` | 2 |
| A conversion like `TO_IP("x")`, used as an argument | 1 |
| The function call itself | 0, only its deepest argument counts |

With these levels, we can follow the path from the `WHERE` to the first literal of the worst case, `"10.0.0.0"`. The example below keeps only the pieces that the path crosses and writes `...` for the rest, with 3 exceptions instead of 100. This is how the compiler writes the stage:

```text
| WHERE (NOT ((NOT (MV_IN_RANGE(source.ip, TO_IP("10.0.0.0"), ...) OR ...)) AND (...))) AND (...) AND (...)
```

Elasticsearch groups the `AND`s and the `OR`s from the left. The same stage is nested like this, with the grouping written as square brackets:

```text
| WHERE [[(NOT ((NOT (MV_IN_RANGE(source.ip, TO_IP("10.0.0.0"), ...) OR ...)) AND (...))) AND (...)] AND (...)]
```

The first exception is inside both `AND`s, although they are written after it. The same holds for the `AND` between the two entries and the `OR`s between the ranges: each one is written after its left operand and encloses it. In the worst case there are 99 bracket pairs around the first exception and 99 `OR`s around the first range. The path crosses these pieces, in the order of the nesting and not of the text:

| Piece that the path enters | Levels | Kind | Depth so far |
|---|---|---|---|
| The expression of the `WHERE` | 1 | fixed | 1 |
| The 99 `AND`s that join the 100 exceptions, nested from the left | 99 | `exceptions - 1` | 100 |
| The parentheses written around exception 1 | 2 | fixed | 102 |
| The `NOT` of exception 1 | 1 | fixed | 103 |
| The parentheses after that `NOT`, which hold the entries | 2 | fixed | 105 |
| The `AND` that joins the 2 entries | 1 | `entries - 1` | 106 |
| The parentheses written around entry 1 | 2 | fixed | 108 |
| The `NOT` of entry 1 (it is "is not one of") | 1 | fixed | 109 |
| The parentheses after that `NOT`, which hold the ranges | 2 | fixed | 111 |
| The 99 `OR`s that join the 100 ranges, nested from the left | 99 | `ranges - 1` | 210 |
| The range test: `MV_IN_RANGE` as an operand (1), `TO_IP` as an argument (1) and the literal (1) | 3 | fixed | **213** |

The parentheses that are written around exceptions 2 to 100 enclose only their own exception and sit beside exception 1. They are not on the path.

The eight rows of the kind "fixed" are the same for any number of exceptions, entries and ranges, and they sum to 1 + 2 + 1 + 2 + 2 + 1 + 2 + 3 = 14. The three other rows sum to `exceptions + entries + ranges - 3 = 199`. In general, the depth is `exceptions + entries + ranges + 11`, which is the number of comparisons plus 13. This is below the limit of 300 by 87 levels, for every stage of at most 200 comparisons.

### What we checked on Elasticsearch

The worst-case stage above, as the compiler writes it, ran on Elasticsearch 9.7 with the limit of left parentheses raised (603 left parentheses, 213 levels). To check the levels of the range test, we ran one item with a single entry of `R` ranges, `WHERE NOT (r1 OR ... OR rR)`, which has `R + 6` levels. It ran with 294 ranges and failed with 295 (`exceeded the maximum expression depth allowed (300)`), which confirms 3 levels for the range test. This run also had the limit of left parentheses raised, because each range has 3 left parentheses and 167 ranges are over 500.

A stage with more than 500 left parentheses cannot run on 9.7. We measured the other shapes earlier, on a cluster without that check and with a range test that was one level deeper (the compiler wrapped `MV_IN_RANGE` in `COALESCE` then). Every breakpoint matched its formula, with the constants one higher than the ones above.

The bound assumes that the compiler keeps writing these forms. A new predicate with more than 3 levels, or a new way of wrapping an entry, needs the constants to be measured again. Elasticsearch has also lowered this limit before (500, then 400, then 300), and a limit below about 214 would leave no room.
