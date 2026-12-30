# SLI field validation

Detailed checks to run before writing any field into an SLO indicator. Every query here is exploratory ES|QL run through
`POST /_query`. Step numbers refer to [Process: design the SLO](../SKILL.md#process-design-the-slo).

## Field placements that are commonly guessed wrong

OTel-native data lives in `traces-*.otel-*`, `metrics-*.otel-*`, and `logs-*.otel-*`, with `service.name` populated on
all three; APM aggregate metrics live in `metrics-service_summary.1m.otel-*`, `metrics-service_transaction.1m.otel-*`,
`metrics-transaction.1m.otel-*`, and `metrics-service_destination.1m.otel-*`.

Two field placements are worth knowing because they are commonly guessed wrong: `http.response.status_code` is on
`traces-*.otel-*` and not on `logs-*.otel-*`, and `transaction.duration.us` is on `traces-*.otel-*` and not on the
`metrics-*.1m.otel-*` rollups, which carry `transaction.duration.histogram` and `transaction.duration.summary` instead.
Confirm both against the deployment in front of you rather than trusting this list.

## Baseline result

Against an OTel demo cluster, the step 2 validation query returns `total: 1393887`, `good: 1393887`, `achieved: 1.0`.
That is the measured input to step 4, not a target to copy — a clean 30 days argues for a target below 100%, not at it.

## HTTP status coverage versus `event.outcome`

**HTTP status lives on traces, not on logs.** `http.response.status_code` is populated on `traces-*.otel-*`. OTel log
records do not carry an HTTP status, so the field does not exist in `logs-*.otel-*` at all, and its coverage on traces
is per-service: only spans emitted by an HTTP server carry it. Filtering `kind == "Server"` keeps the service's own
inbound requests and drops the client spans that report the status of calls it made to others. Confirm coverage for the
specific service before building an indicator on it:

```esql
FROM traces-*.otel-*
| WHERE service.name == "cart" AND kind == "Server" AND @timestamp >= NOW() - 24 hour
| STATS spans = COUNT(*), with_status = COUNT(http.response.status_code)
```

On the same cluster `cart` returns `spans: 46420, with_status: 46420`, while `checkout` — a gRPC service — returns
`spans: 4887, with_status: 0`. When `with_status` is 0 there is no HTTP status to budget. Use
`sli.apm.transactionErrorRate`, or build the ratio on `event.outcome`, which is populated on every OTel span regardless
of protocol:

```esql
FROM traces-*.otel-*
| WHERE service.name == "checkout" AND kind == "Server" AND @timestamp >= NOW() - 30 day
| STATS total = COUNT(*), good = COUNT(*) WHERE event.outcome == "success"
| EVAL achieved = good::DOUBLE / total
```

That returns `total: 147009`, `good: 146996`, `achieved: 0.9999`. Write `good` in the positive form (`== "success"`),
not as a negation of `"failure"` — a null outcome must not count as good.

This split is not specific to Serverless or to one demo application. The same measurement across every service on a
Stack 9.4.4 cluster, over `traces-*.otel-*` with `kind == "Server"`:

| Service         | Server spans | `http.response.status_code` coverage | `event.outcome` coverage |
| --------------- | ------------ | ------------------------------------ | ------------------------ |
| catalog         | 49,271       | 0%                                   | 100%                     |
| gateway         | 37,773       | 100%                                 | 100%                     |
| orders          | 37,754       | 100%                                 | 100%                     |
| payments        | 34,710       | 100%                                 | 100%                     |
| recommendations | 34,692       | 0%                                   | 100%                     |
| shipping        | 34,531       | 100%                                 | 100%                     |

Two of six services have no HTTP status at all while every one of the six has `event.outcome` on every span. An
availability SLO built on `http.response.status_code < 500` for `catalog` would compute `good: 0` against `total: 49271`
— an achieved SLI of 0%, a fully consumed error budget, and a burn-rate rule that pages continuously against a healthy
service. Nothing in the API response or the SLO UI flags this; the numerator is simply always zero. Run the coverage
check above for the specific service every time, and prefer `event.outcome` when you are writing one indicator to cover
several services.

Never substitute a plausible-looking status field for a missing one — see
[How a missing field fails](#how-a-missing-field-fails) below for what that costs.

## Traffic density

Also check that traffic is thick enough for a ratio to be meaningful. If the thinnest buckets carry only a handful of
events, a single failure swings the SLI by whole percentage points and the SLO will be noise:

```esql
FROM traces-*.otel-*
| WHERE service.name == "cart" AND kind == "Server" AND @timestamp >= NOW() - 7 day
| STATS events = COUNT(*) BY bucket = BUCKET(@timestamp, 1 hour)
| SORT events ASC
| LIMIT 10
```

Bound this one explicitly. Without a `@timestamp` predicate it buckets the entire retention of the trace data streams,
which is cheap on a demo cluster and expensive on a customer's.

## Grouping cardinality and population

If per-entity visibility is genuinely needed on a wide dimension, filter to the entities that matter instead of grouping
across all of them.

```esql
FROM traces-*.otel-*
| WHERE @timestamp >= NOW() - 24 hour
| STATS instances = COUNT_DISTINCT(service.name)
```

Keep the `@timestamp` bound. A cardinality aggregation with no time predicate runs over the whole retention of the trace
data streams; a recent window answers the same question at a fraction of the cost.

Cardinality is not the only check — the dimension also has to be **populated**. `groupBy` on a field that is mapped but
null produces one degenerate instance covering everything, which looks like a working grouped SLO and is not. Confirm
with `COUNT(<field>)` alongside `COUNT(*)` before setting it.

## How a missing field fails

The reason step 1 insists on confirming the field is that the two dialects fail in opposite ways, and the dangerous one
is the dialect that ends up in the SLO.

The exploratory ES|QL query fails loudly. Pointing the step 2 query at `logs-*.otel-*`, where
`http.response.status_code` does not exist, returns HTTP 400:

```text
line 3:49: Unknown column [http.response.status_code]
```

**The KQL in the indicator body does not fail at all.** KQL compiles a numeric comparison on an unmapped field to a
range query that matches nothing, and the SLO API accepts the definition without complaint. Over the same one-hour
window on a cluster holding 101,920,257 documents in `logs-*.otel-*`, the `good` clause matched **0** documents while
`total: "*"` matched **93,847**. The SLO computes cleanly, reports an SLI of 0% against its target, and burns the entire
error budget on the first transform run. Attach the burn-rate rule from
[Process: alert on the SLO without adding noise](../SKILL.md#process-alert-on-the-slo-without-adding-noise) and the
fast-burn window pages continuously on an indicator that measures nothing.

Do not try to sanity-check the field with a Lucene `query_string` instead. The same predicate as Lucene returns 3,250
matches on that cluster — not because the field exists, but because Lucene tokenizes the expression and full-text
matches the fragments against the default fields. A non-zero count from Lucene is not evidence that a field is mapped.

Confirm with `GET /_field_caps` or `GET /<index>/_mapping`, which answer the question directly, and with a
`COUNT(<field>)` in ES|QL, which additionally tells you whether a mapped field is actually populated.
