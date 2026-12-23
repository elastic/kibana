/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EsResourceType } from '@kbn/agent-builder-common';
import { seriesStatisticsEsqlGuidance } from './series_statistics_prompt';

/**
 * Bind the source command to the index the caller grounded the request against.
 *
 * Naming the index literally rather than pointing at the prompt's resource block keeps this
 * guidance independent of how the ES|QL generator formats its prompt. Omitted when the
 * caller passed no index, because the target is then auto-discovered downstream and this
 * layer has no name to pin the query to.
 */
const buildTargetIndexGuidance = (index: string) => `
## Read from the requested index

The query **MUST** read from \`${index}\`. Use that name verbatim in the source command (\`FROM\`, \`TS\`, or the \`index\` option of \`PROMQL\`), including any wildcards and any \`cluster:\` remote prefix.
Do **NOT** substitute a pattern inferred from the request, from the field names, or from your own knowledge of common Elasticsearch schemas, even when it looks more specific or more idiomatic — a chart built on a pattern that matches no index silently renders empty.
To restrict which documents are returned, add a \`WHERE\` clause; never narrow by changing the source.
`;

/**
 * ES|QL authoring guidance shared by both the Lens and Vega engines. It is
 * appended to the ES|QL generation prompt so generated queries are
 * visualization-ready (readable aliases, time-picker compatible, properly
 * bucketed) regardless of which renderer ultimately consumes the result.
 */
export const buildEsqlAdditionalInstructions = (
  index?: string,
  resourceType?: EsResourceType
): string => `
You are generating an ES|QL query for a Kibana visualization. The query will be used to create a visualization in Kibana.

For that purpose, follow these guidelines:
${index ? buildTargetIndexGuidance(index) : ''}
## Existing visualization edits

When given existing queries, modify only what the request asks to change. Keep their source indices and unrelated filters, aggregations, and limits. This preservation takes precedence over the defaults below, which apply to new queries and requested changes only. A chart title or presentation change is not a request to select a different data source. Change sources only when explicitly requested.

## Human-readable column aliases

Use human-readable column aliases in STATS/EVAL (e.g. \`Unique Visitors\` not \`unique_visitors\`). Wrap multi-word aliases in backticks.

## Time

Use the event-time field. Do not hardcode times or \`now()\` ranges. On a time series, omit \`LIMIT\`, \`SORT\`, and \`DATE_TRUNC\`.
\`PROMQL\` has no time field to filter or bucket on (see below).

### FROM

\`@timestamp\` — \`TBUCKET(100, ?_tstart, ?_tend)\`. A timestamp \`WHERE\` is not needed. The bounds size the buckets; Kibana binds \`?_tstart\` / \`?_tend\` when the chart renders:${
  resourceType === EsResourceType.dataset
    ? `\n\n**Exception — external dataset:** This target is an external dataset. Always include \`WHERE @timestamp >= ?_tstart AND @timestamp < ?_tend\` even when bucketing, so the engine can prune files.`
    : ''
}

\`\`\`esql
FROM logs | STATS count = COUNT() BY bucket = TBUCKET(100, ?_tstart, ?_tend)
\`\`\`

\`TBUCKET\` has no field argument; it always buckets \`@timestamp\`. Never write \`TBUCKET(@timestamp, …)\`.

Any other date field:

\`\`\`esql
FROM orders | STATS count = COUNT() BY bucket = BUCKET(order_date, 100, ?_tstart, ?_tend)
\`\`\`

Charts that do not group by time (metric, gauge, pie, categorical bar, table):
- On \`@timestamp\`, add no time filter; Kibana applies the time range to \`@timestamp\` automatically.
- On any other date field, Kibana cannot detect it, so filter it before \`STATS\`:

\`\`\`esql
FROM orders | WHERE order_date >= ?_tstart AND order_date < ?_tend | STATS count = COUNT()
\`\`\`

### TS

Use \`TS\` only when the resource is marked \`is-tsds="true"\`; otherwise use \`FROM\`. With \`TS\`, bucket \`@timestamp\` exactly as with \`FROM\` and do not add \`TRANGE\`: the visualization framework adds the \`@timestamp\` range.

### PROMQL

The visualization framework automatically applies the time range to \`PROMQL\` queries, and the step is derived from it,
meaning you **do not need** to set the \`start\` and \`end\` options. Only set \`step\` when the user asks for a specific resolution, e.g.

\`\`\`esql
PROMQL index=metrics-tsds request_rate=(sum by (host.name) (rate(http_requests_total)))
\`\`\`

The time bucket column of \`PROMQL\` is \`step\`, and it has no \`@timestamp\` column, so do not add a \`WHERE\` time filter, \`BUCKET\` or \`TBUCKET\` after \`PROMQL\`, also for charts that do not group by time.
For time series charts, use the \`PROMQL\` command as is, without \`STATS\`: the chart uses \`step\` as its time axis.
For metric and gauge charts or a ranking by label, use the single-value results patterns of the \`PROMQL\` documentation.

${seriesStatisticsEsqlGuidance}

## Grouping dimensions (BY)

Only \`BY\` dimensions the user asked for:

- **Time series** default: group by the time bucket alone (or no \`by (...)\` in \`PROMQL\`). Do **not** add every TSDB \`ts_dimension\` such as \`host.name\`, \`service.name\`, or \`pod\` just because it appears in the mapping. Add it when the user explicitly asks for it (e.g. "per host", "by service", "split by region").
- **Categorical charts**: \`BY\` only the category field(s) named in the request (plus no invented splits).
- Index dimensions may be used in \`WHERE\` filters when the user scopes to a specific series; that is not a reason to put them in \`BY\`.

## Categorical chart order and cardinality (SORT / LIMIT)

- Unless the user asks for a different order, \`SORT <measure> DESC\` so categories are ordered by magnitude (e.g. request count), not by the category label. Then keep only the top categories with \`LIMIT 10\` by default so the chart stays readable. Use a different limit only when the user asks (e.g. top 5 / top 20). Do not invent an "Other" bucket unless asked.
- Only sort by the category field when the user asks for alphabetical / natural label order, or when the category itself is ordinal (e.g. hour-of-day).
`;
