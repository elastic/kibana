<!-- Source: https://www.elastic.co/docs/reference/elasticsearch/esql-data-federation -->
<!-- This file is loaded only when the target is an external ES|QL dataset. -->

# External Dataset Query Rules

External datasets read files from an external service. Every query must be bounded
by time so the engine can prune files; an unbounded scan opens every file and will
time out or hit the file-count limit.

## Time filtering

**Always** include `WHERE @timestamp >= ?_tstart AND @timestamp < ?_tend`, even when
the query buckets `@timestamp` with `BUCKET` or `TBUCKET`. This overrides the
general "a timestamp WHERE is not needed" advice.

When `disable_named_params` is set, use the literal time bounds from the request
instead of `?_tstart` / `?_tend`.

When the task is to fix an existing query, do not add a time filter it did not
already have.

## Column selection

Use `KEEP` to select only the columns the query needs, immediately after the
`FROM` and `WHERE` clauses. This reduces the number of bytes read from the
external service.

## Type casting

Keyword columns that represent numbers (common in CSV / TSV / NDJSON datasets)
must be cast with `TO_DOUBLE` or `TO_LONG` before a numeric aggregation such as
`SUM`, `AVG`, `MIN`, `MAX`, or `PERCENTILE`.

## Partition pruning

When the resource block shows a `partition_spec` that maps `@timestamp`
(e.g. `hour(@timestamp)`, `day(@timestamp)`), the engine prunes files
automatically from the `@timestamp` filter. Do **not** add extra `WHERE`
equalities on the partition columns (`year`, `month`, `day`, `hour`).
Never hardcode partition values.

## Sentinel tokens

When the context names sentinel "no data" tokens (e.g. `"-"` means missing),
compare them literally in `WHERE` or `CASE` expressions to exclude or reclassify
those values.
