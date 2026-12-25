# SLO design choices

Reference detail for routing a concern to an instrument, choosing a time window and budgeting method, and further worked
examples.

## Instrument selection

| Concern                                                                      | Instrument               | Why, and what it costs                                                                                                                                                      |
| ---------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A user-visible success or latency outcome you want to budget over weeks      | SLO + burn-rate rule     | Gives a spendable budget and history, and paces change velocity. Costs a transform, needs steady traffic, and is deliberately slow — even fast-burn uses a one-hour window. |
| A hard bound with a known safe value and an immediate operator action        | Threshold or custom rule | Fires within one schedule interval, no transform. But it has no budget and no memory, so it re-fires for as long as the condition holds.                                    |
| A signal with no fixed threshold, strong seasonality, or many entities       | Anomaly detection job    | Finds unknown-unknowns and adapts to seasonality. Needs weeks of history to be trustworthy and emits scores, not outcomes, so it is a poor pager.                           |
| Reachability of a user-facing endpoint from outside your own telemetry       | Synthetics monitor       | The only instrument that detects a total outage. Costs a check budget (see the synthetics section) and cannot explain an internal partial failure.                          |
| An internal job with no consumer contract, or a service still changing daily | None                     | An SLO with no owner and no stable baseline becomes permanently red and is then ignored, which is worse than no SLO.                                                        |

## SLI types

| SLI type                       | Use when                                                                            |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| `sli.kql.custom`               | Raw logs or documents where good and total are expressible as filters over events   |
| `sli.metric.custom`            | Pre-aggregated metric fields where good and total are equations over sums or counts |
| `sli.metric.timeslice`         | A metric compared against a threshold per slice, such as a p95 latency ceiling      |
| `sli.histogram.custom`         | Histogram fields, using a range for good and a value count for total                |
| `sli.apm.transactionDuration`  | APM transaction latency against a millisecond threshold                             |
| `sli.apm.transactionErrorRate` | APM transaction success rate                                                        |
| `sli.synthetics.availability`  | Synthetics monitor uptime for a user-facing endpoint                                |

## KQL indicator example

```json
{
  "type": "sli.kql.custom",
  "params": {
    "index": "traces-*.otel-*",
    "filter": "service.name : \"cart\" and kind : \"Server\"",
    "good": "http.response.status_code < 500",
    "total": "*",
    "timestampField": "@timestamp"
  }
}
```

## Synthetics checks and locations

A synthetics monitor probes an endpoint on a schedule from one or more locations and writes results to `synthetics-*`.
It is the instrument that answers "is it up from the outside", which telemetry emitted by the service itself can never
answer.

1. **Budget the checks before choosing a target.** Availability is measured in checks, not requests, so the check
   frequency sets the resolution of the SLI. A ten-minute frequency over 30 days is 4,320 checks; at a 99.99% target the
   entire error budget is under half a check, so one transient failure exhausts it. Require the budget to be worth at
   least ten checks — raise the frequency or lower the target until it is.

2. **Use at least three locations.** A single-location monitor cannot distinguish a down service from a bad network path
   out of one region. Three or more makes that call obvious and removes a whole class of false pages.

## Time window

`timeWindow.type` is `rolling` (`7d`, `30d`, `90d`) or `calendarAligned` (`1w`, `1M`). Rolling windows move
continuously, so budget recovers gradually and burn-rate alerting stays meaningful — this is the default for anything
operational. Calendar-aligned windows reset at the period boundary, which matches contractual or monthly-reporting
language but produces a budget cliff on the first of the month. Use rolling for paging, and add a calendar-aligned SLO
alongside it only when someone genuinely reports on calendar periods.

## Budgeting method

`occurrences` divides good events by total events across the whole window, so a high-traffic hour dominates and a quiet
overnight outage barely registers. `timeslices` chops the window into slices, marks each slice good or bad against
`objective.timesliceTarget`, and divides good slices by total slices, so every period counts equally. Choose
`timeslices` when low-traffic periods matter or when the indicator is a threshold on an aggregate rather than a
countable good/total. **`sli.metric.timeslice` requires `budgetingMethod: "timeslices"`** — the pairing is not optional,
and `objective.timesliceTarget` and `objective.timesliceWindow` become required.

## Additional examples

**"Alert us when p95 latency goes above 500 ms"** — this is a threshold on an aggregate, so it is `sli.metric.timeslice`
with a percentile metric, `comparator: "LT"`, `threshold: 500`, and — required by that indicator —
`budgetingMethod: "timeslices"` with `timesliceTarget` and `timesliceWindow` set. Confirm the duration field and its
unit in the mapping first; a threshold written in milliseconds against a microsecond field is off by a thousand.

**"Disk on the log nodes keeps filling up — can we SLO that?"** — no. Disk utilization is a capacity ceiling with a
known safe bound and an immediate operator action, so it is a threshold rule, not a reliability target. There is no
user-visible outcome to budget and no meaningful notion of spending 0.5% of disk-full.

**"Our request rate looks weird but there is no threshold we can name"** — no fixed bound means no SLO and no threshold
rule. Route it to an anomaly detection job, which learns the seasonal baseline, and note that it needs several weeks of
history before its scores are trustworthy.

**"Create an SLO per pod so we can see which pods are unreliable"** — refuse the grouping. `k8s.pod.name` churns on
every deploy, so each `groupBy` value creates an SLO instance that is orphaned within days while the transform carries
the cardinality forever. Recommend grouping on `k8s.namespace.name` or `service.name` instead, and point out that
per-pod reliability is a symptom to investigate, not a target to budget.

**"Why are we getting paged twice for every checkout incident?"** — list rules with `GET kbn:/api/alerting/rules/_find`
and look for a burn-rate rule and a raw threshold rule on the same signal. Keep the burn-rate rule as the pager, demote
the threshold to a ticket, and verify no slow-burn window is routed to the paging connector.
