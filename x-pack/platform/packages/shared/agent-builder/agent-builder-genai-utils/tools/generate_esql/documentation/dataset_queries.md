<!-- Source: https://www.elastic.co/docs/reference/elasticsearch/esql-data-federation -->
<!-- This file is loaded only when the target is an external ES|QL dataset. -->

# External Dataset Query Rules

External datasets read files from an external service. Unbounded scans can open
every file and time out or hit the file-count limit. The rules below help keep
queries efficient.

## Time filtering

**Exception — fixing an existing query:** When the task is to fix, correct, or
debug a query the user provided, do not add a `WHERE @timestamp` filter the
original query did not already have — unless the caller's context shows the
query timed out or hit a file-count limit, in which case the missing time
filter is the actual problem. This exception takes priority over the rules
below.

For new queries: when the resource block lists a **date** field (e.g.
`@timestamp [date]`), always include a `WHERE` range on that field, even when
the query buckets it with `BUCKET` or `TBUCKET`. This overrides the general
"a timestamp WHERE is not needed" advice — the engine uses the filter to
narrow file discovery.

When the resource block shows **no date field**, do not add a time filter.
Use `KEEP` and `LIMIT` to control read scope instead.

## Column selection

Use `KEEP` to select only the columns the query needs, immediately after the
`FROM` and `WHERE` clauses. This reduces the number of bytes read from the
external service.

## Type casting

Keyword columns that represent numbers (common in CSV / TSV / NDJSON datasets)
must be cast with `TO_DOUBLE` or `TO_LONG` before a numeric aggregation such as
`SUM`, `AVG`, `MIN`, `MAX`, or `PERCENTILE`.

## Partition pruning

When the resource block shows a `partition_spec` that maps the date field
(e.g. `hour(@timestamp)`, `day(@timestamp)`), the engine prunes files
automatically from the date filter. Do **not** add extra `WHERE`
equalities on the partition columns (`year`, `month`, `day`, `hour`).
Never hardcode partition values.

When no `partition_spec` is present, the date filter alone does not prune
files. If the resource path contains Hive-style `key=*` segments, adding
`WHERE` equalities on those keys narrows file discovery.

## Sentinel tokens

When the context names sentinel "no data" tokens (e.g. `"-"` means missing),
compare them literally in `WHERE` or `CASE` expressions to exclude or reclassify
those values.
