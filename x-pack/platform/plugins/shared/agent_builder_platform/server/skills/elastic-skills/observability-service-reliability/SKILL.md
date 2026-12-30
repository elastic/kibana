---
name: observability-service-reliability
description: >
  Design and operate service reliability targets in Elastic Observability: choose an SLI type and a defensible target,
  pick a time window and budgeting method, create and maintain SLOs through the Kibana API, attach burn-rate alert
  rules, and decide when an SLO is the wrong instrument and a threshold rule, anomaly job, or synthetics monitor is
  right. Use when defining or reviewing SLOs and error budgets, tuning burn-rate alerting, reducing alert noise, or
  setting up availability monitoring for a user-facing endpoint.
compatibility: >
  Requires Kibana 8.x or 9.x with a matching Elasticsearch cluster (self-managed, Elastic Cloud Hosted, or Serverless)
  and the Observability solution enabled. The cluster must have nodes carrying both the `transform` and `ingest` roles,
  since every SLO is backed by a continuous transform. Needs the `elastic` CLI >= 0.2 with `stack kb` and `stack es`
  support. Synthetics SLIs additionally require the Synthetics app and at least one configured monitor location.
metadata:
  author: nightshift-sre-agent-team
  version: 0.5.0
  visibility: public
  universal: true
experimental: true
---

# Service Reliability

Design reliability targets that people will actually act on, then operate them. This skill covers the judgment before
the API call — which service-level indicator fits the data you have, what target is achievable rather than aspirational,
whether an SLO is even the right instrument — and then the mechanics of creating, alerting on, resetting, and retiring
SLOs through the Kibana API.

Reliability instruments are not interchangeable. An SLO measures a user-visible outcome against a spendable budget; a
threshold rule fires on a raw condition; an anomaly job finds deviations where no fixed threshold exists; a synthetics
monitor is the only one of the four that can see a service that has stopped emitting telemetry entirely. Choosing wrong
produces alerts that are technically correct and operationally useless. For diagnosing a service that is already
degraded, and for the incident workflow itself, use the **observability-sre-triage** skill; for general rule lifecycle
mechanics use the **kibana-alerting-rules** skill.

<!-- begin-partial: preamble -->

## Environment Configuration

This skill runs inside Agent Builder, bound to the Elastic deployment that serves the current conversation. Routing and
credentials are already handled: never ask the user for a URL, an API key, or any other credential, and do not shell out
to the `elastic` CLI.

This skill references operations in HTTP-shorthand form (e.g., `GET /`, `GET /_cat/indices`, `POST /_query`). Read the
[Agent Builder operations](references/ab-operations.md) reference when translating this skill's HTTP shorthand into tool
calls. Call the `execute_api` tool with the `target`, `api`, and `params` shown, replacing each `<placeholder>` with the
value the process calls for. Every parameter goes in the one flat `params` map, and Agent Builder routes each value into
the URL path, query string, or request body. Set any `spaceId` param to the Kibana space this conversation runs in,
because Agent Builder rejects calls to any other space.

Use the other built-in API tools when the table is not enough:

- `describe_api` returns every parameter an `api` accepts. Call it before adding parameters the table doesn't show, and
  after `execute_api` rejects a call.
- `describe_api_type` expands the shared types `describe_api` returns as stubs. Never guess a stubbed type's contents.
- `discover_apis`, when it is available, finds the `api` identifier for an operation the table doesn't list.

A row whose invocation cell starts with `Gap:` cannot run in Agent Builder. Tell the user it needs another runtime
rather than calling the HTTP API some other way.

Prefer parameters that narrow a response (a filter, a `size` or `per_page` limit, an explicit field selection) because
oversized results are truncated before you see them.

<!-- end-partial: preamble -->

### Analysis without cluster access

The CLI check above gates _querying the cluster_ — it does not gate analysis. When the user has already supplied the
evidence in their question (metric values, counts, status reasons, log lines, alert payloads, configuration), reason
from that evidence and deliver the conclusion.

When you genuinely do need data the user has not provided, still say what you would check and how — name the specific
query, index, and field that would settle the question — and then ask for CLI setup. An answer that names the check is
useful without a cluster; one that only asks for setup is not.

SLO and alerting operations run against Kibana and use the `kbn:` prefix (for example,
`POST kbn:/api/observability/slos`); data validation runs against Elasticsearch with a bare path (for example,
`POST /_query`).

Full request-body schemas for every SLI type live in [references/slo-api-schemas.md](references/slo-api-schemas.md), the
burn-rate rule schema in [references/burn-rate-rules.md](references/burn-rate-rules.md), and curated official
documentation in [references/documentation.md](references/documentation.md).

## Jobs to be done

- Translate a reliability concern into the right instrument: SLO, burn-rate rule, threshold rule, anomaly job, or
  synthetics monitor
- Choose an SLI type for a given service and data shape, and validate the underlying fields before committing
- Set a target, time window, and budgeting method that are defensible against measured history
- Decide whether to group an SLO, and refuse high-cardinality grouping
- Create, verify, update, reset, disable, and delete SLOs
- Attach burn-rate alert rules with fast-burn and slow-burn windows routed to different severities
- Keep the alerting surface signal-dense: remove duplicate coverage, snooze instead of disable, delete unactionable
  rules
- Monitor availability of user-facing endpoints with synthetics and feed that into an availability SLI

## Output discipline

Applies to every response produced under this skill.

- **Commit to the best-supported conclusion.** Recommend one SLI design and defend it. Do not enumerate every SLI type
  with equal weight and leave the choice to the user — that is not a recommendation, it is a menu.
- **State the target and window you chose, and why, once.** Do not restate the justification per bullet.
- **Do not invent field names.** Verify every field against the mapping before writing it into an indicator. If a field
  cannot be confirmed, say so and stop; a plausible-looking field name is worse than an admitted gap.
- **Do not speculate past the evidence.** If the measured history does not support a target, say what it does support.
- **Report absence as absence.** Zero events means the data is missing or the service is not emitting; it never means
  the service is healthy. An SLI ratio computed over zero total events is undefined, not 100%.
- **Do not pad.** No restating the question, no narrating which queries were run unless the result mattered.
- **End on the finding.** No trailing offers such as "want me to set this up?". Actionable follow-ups belong in a
  recommendations list, phrased as recommendations, not as questions.

## Process: route the reliability concern to an instrument

Do this before designing anything. Most bad SLOs are threshold rules wearing a costume.

1. **Name the user-visible symptom.** Ask what a user or downstream consumer would notice and complain about. If the
   answer is a resource number rather than an experience — disk at 90%, heap climbing, replica lag — the concern is a
   capacity ceiling, not a reliability target. Route it to a threshold rule.

2. **Check whether coverage already exists.** List SLOs with `GET kbn:/api/observability/slos`, alerting rules with
   `GET kbn:/api/alerting/rules/_find`, and anomaly jobs with `GET /_ml/anomaly_detectors`. Adding a second instrument
   on a signal that is already covered is the most common source of duplicate pages.

3. **Pick the instrument.** Route a user-visible outcome budgeted over weeks to an SLO plus burn-rate rule; a hard bound
   with a known safe value to a threshold rule; a signal with no fixed threshold to an anomaly job; external
   reachability to a synthetics monitor; and an internal job with no consumer contract to nothing. See
   [Instrument selection](references/slo-design-choices.md#instrument-selection) for the trade-offs of each.

4. **Do not skip the outage case.** An SLI built from a service's own logs or traces cannot see the service disappear:
   with zero events there is no `total`, so the ratio is undefined and the SLO neither burns nor recovers. Pair every
   request-based SLO on a user-facing service with either a synthetics availability monitor or a no-data threshold rule.
   This is the one place where two instruments on one signal is correct rather than duplicative.

## Process: design the SLO

1. **Locate the data and confirm the fields exist.** Resolve the index pattern with `GET /_resolve/index/<pattern>`,
   then confirm every field the indicator will reference with `GET /<index>/_mapping` or `GET /_field_caps`. Do not
   assume a status-code, duration, or outcome field exists because it is conventional — confirm it. A wrong field name
   produces an SLO that computes cleanly and means nothing;
   [How a missing field fails](references/sli-field-validation.md#how-a-missing-field-fails) shows exactly how.

   See [Field placements](references/sli-field-validation.md#field-placements-that-are-commonly-guessed-wrong) for
   fields that are commonly guessed wrong.

2. **Validate the SLI with ES|QL before creating anything.** Run the good/total ratio over recent history with
   `POST /_query` so you know the measured baseline. This query is exploratory and is written in ES|QL, not KQL:

   ```esql
   FROM traces-*.otel-*
   | WHERE service.name == "cart" AND kind == "Server" AND @timestamp >= NOW() - 30 day
   | STATS total = COUNT(*), good = COUNT(*) WHERE http.response.status_code < 500
   | EVAL achieved = good::DOUBLE / total
   ```

   **HTTP status lives on traces, not on logs, and only on HTTP server spans.** Check `http.response.status_code`
   coverage for the specific service; when it is 0, use `sli.apm.transactionErrorRate` or build the ratio on
   `event.outcome == "success"`. Also confirm traffic is thick enough for a ratio to be meaningful. See
   [SLI field validation](references/sli-field-validation.md) for the coverage, `event.outcome`, and traffic-density
   queries.

3. **Choose the SLI type from the data shape, not from preference.**

   See [SLI types](references/slo-design-choices.md#sli-types) for when each type fits.

   Prefer an APM or synthetics type when it fits: they encode the service, environment, and transaction dimensions for
   you and stay correct when the underlying index layout changes. Reach for `sli.kql.custom` when the outcome is only
   visible in raw events, and for `sli.metric.custom` when the service already emits its own counters.

4. **Set a target you can meet.** Take the measured baseline from step 2 and set the target at or just below it, then
   ratchet upward once the service earns it. A target above the measured baseline burns the entire budget on day one,
   the SLO stays red permanently, and the team stops looking at it. `objective.target` is a decimal between 0 and 1 —
   `0.995`, not `99.5`. Sanity-check the target against the budget it implies over 30 days:

   | Target | Error budget over 30 days |
   | ------ | ------------------------- |
   | 99%    | 7h 12m                    |
   | 99.5%  | 3h 36m                    |
   | 99.9%  | 43m 12s                   |
   | 99.95% | 21m 36s                   |
   | 99.99% | 4m 19s                    |

   If a single rolling deploy, a node restart, or one dependency blip costs more than the whole budget, the target is
   unachievable and should be rejected, not accepted with a caveat.

5. **Choose the time window.** Use `rolling` for paging; add a `calendarAligned` SLO only when someone reports on
   calendar periods. See [Time window](references/slo-design-choices.md#time-window).

6. **Choose the budgeting method.** **`sli.metric.timeslice` requires `budgetingMethod: "timeslices"`**. See
   [Budgeting method](references/slo-design-choices.md#budgeting-method).

7. **Decide grouping deliberately.** `groupBy` creates one independent SLO instance per unique value, each with its own
   transform buckets and its own alerts. Measure the cardinality before setting it:
   [Grouping cardinality and population](references/sli-field-validation.md#grouping-cardinality-and-population).

   Group on stable, bounded dimensions such as `service.name`, `service.environment`, or `k8s.namespace.name`. Refuse
   high-cardinality fields — `trace.id`, `url.full`, `user.id`, and churning identifiers like `k8s.pod.name` — and say
   why rather than creating the SLO and warning afterward. **Synthetics SLOs are auto-grouped by monitor and location;
   do not set `groupBy` manually.**

8. **Create and verify.** Build the body per [references/slo-api-schemas.md](references/slo-api-schemas.md) and
   `POST kbn:/api/observability/slos`. Then read it back with `GET kbn:/api/observability/slos/{id}` and confirm it is
   computing before reporting success — a created SLO whose transform has not started yet returns no summary data.

## KQL is an API contract here, not a style choice

ES|QL is the query language for Observability, and every exploratory query you run to validate an SLI — baselines,
cardinality checks, traffic distribution — must be ES|QL against `POST /_query`.

The exception is inside the SLO request body. The `good`, `total`, and `filter` fields of `sli.kql.custom` (and the
`filter` fields of the other indicator types, plus the `--kql-query` parameter on SLO search) are **KQL strings, because
the SLO API defines them that way**. There is no ES|QL form of those fields. Write KQL there, and only there.

See [KQL indicator example](references/slo-design-choices.md#kql-indicator-example).

Do not translate these fields to ES|QL — the API will reject or silently mis-parse them. Do not translate exploratory
queries to KQL either.

## Process: alert on the SLO without adding noise

Creating an SLO does not create any alerting. **Burn-rate rules are never auto-created by the SLO API** and must be set
up separately with `POST kbn:/api/alerting/rule/{id}`, rule type `slo.rules.burnRate`.

1. **Use multiple windows with different severities.** A burn rate of 1 means the budget is being spent exactly fast
   enough to exhaust at the end of the window. Fast-burn windows (roughly 14x over a one-hour long window with a
   five-minute short window) catch outages and are worth paging on. Slow-burn windows (roughly 1x-3x over 24 to 72
   hours) catch chronic degradation and belong in a ticket queue. Routing all windows to the same paging connector is
   the single fastest way to make the SLO ignored. Window values and action groups are in
   [references/burn-rate-rules.md](references/burn-rate-rules.md).

2. **Keep the short window.** It lets a resolved incident stop alerting on its own. See
   [Short windows](references/burn-rate-rules.md#short-windows).

3. **Remove duplicate coverage.** If a burn-rate rule and a raw threshold rule both watch the same signal, one incident
   produces two pages. Find the overlap with `GET kbn:/api/alerting/rules/_find` before adding anything. Keep the
   burn-rate rule as the pager and demote or delete the raw threshold — unless the threshold covers the no-data case the
   SLO structurally cannot see, which is a real gap and should stay.

4. **Snooze, do not disable.** For a bounded pause on one rule use `POST kbn:/api/alerting/rule/{id}/snooze_schedule`;
   for planned change affecting many rules use a maintenance window via `POST kbn:/api/maintenance_window`. Both expire
   on their own. Reserve `_disable` for rules that are wrong; see
   [Snooze versus disable](references/burn-rate-rules.md#snooze-versus-disable).

5. **Apply the actionability test.** A rule that fires correctly but has no action the responder can take is a defect,
   not a success. For each rule, name the first step the on-call would take. If the honest answer is "look at it later",
   it is not a page — move it to a slow-burn window or a ticket, or delete it.

## Process: monitor availability with synthetics

Manage monitors with `GET kbn:/api/synthetics/monitors` and `POST kbn:/api/synthetics/monitors`.

Read [Synthetics checks and locations](references/slo-design-choices.md#synthetics-checks-and-locations) before choosing
a frequency, target, or locations; it has the check-budget math behind steps 1 and 2.

1. **Budget the checks before choosing a target.** Require the error budget to be worth at least ten checks, and raise
   the frequency or lower the target until it is.

2. **Use at least three locations.** One location cannot tell a down service from a bad network path.

3. **Feed it into an SLI.** Create the SLO with `sli.synthetics.availability`, scoped by monitor ids, projects, or tags.
   Leave `groupBy` unset; the indicator already produces one instance per monitor and location.

## Process: operate and repair

- **Update carefully.** `PUT kbn:/api/observability/slos/{id}` **resets the underlying transform and recomputes
  history** from scratch. Changing the target or the indicator therefore discards the existing budget picture. Say so
  before doing it, and prefer creating a second SLO when the old history still matters.
- **Reset when stuck.** `POST kbn:/api/observability/slos/{id}/_reset` rebuilds the transform and rollup data. Use it
  when an SLO stops updating, after index mapping changes, or after an upgrade leaves a definition outdated —
  `GET kbn:/api/observability/slos/_definitions` reports which definitions are outdated. That public route exists on
  Elastic Cloud Serverless; stack versions through 9.6 serve it only under `/internal/` instead of `/api/`, so the
  operation returns a 404 there. Treat that 404 as "route unavailable on this version" and say so — never report it as
  "no outdated definitions".
- **Pause versus retire.** `POST kbn:/api/observability/slos/{id}/disable` stops computation but keeps the definition;
  `POST kbn:/api/observability/slos/{id}/enable` resumes it. `DELETE kbn:/api/observability/slos/{id}` is permanent —
  confirm with the user first.
- **Check the cluster shape.** Every SLO is backed by a continuous transform, so the cluster needs nodes carrying both
  the `transform` and `ingest` roles. If SLOs never leave "no data", check this before debugging the indicator.

## Examples

**"Set up an SLO for the checkout service"** — resolve `traces-*.otel-*` and confirm `service.name` and the outcome
field exist, measure the trailing 30-day success ratio with `POST /_query`, then recommend one design: if the measured
baseline is 99.6%, propose `sli.apm.transactionErrorRate` at `0.995` on a 30-day rolling window with `occurrences`
budgeting, and say that 99.9% is rejected because its 43-minute budget is smaller than the service's observed monthly
degradation. Create it, read it back, then create the burn-rate rule separately.

**"We want a 99.99% SLO on the payments API"** — measure first. If the trailing baseline is 99.7%, reject 99.99%
outright: it allows 4 minutes 19 seconds of budget over 30 days, less than a single rolling deploy. Recommend 99.5% now
with a ratchet plan, and state that the constraint is the deploy process rather than the target.

More worked examples are in [Additional examples](references/slo-design-choices.md#additional-examples).

## Guidelines

- Choose the instrument before designing the SLO; a capacity ceiling is a threshold rule and an unbounded signal is an
  anomaly job.
- Confirm every field against `GET /<index>/_mapping` or `GET /_field_caps` before writing it into an indicator. Never
  infer a field name from convention.
- Validate the SLI with ES|QL through `POST /_query` first; set the target from the measured baseline, not from
  ambition.
- `objective.target` is a decimal between 0 and 1 — `0.995` for 99.5%.
- Timeslice metric indicators require `budgetingMethod: "timeslices"`.
- The `good`, `total`, and `filter` fields of `sli.kql.custom` are KQL because the API defines them that way. Everything
  else you query is ES|QL.
- Updating an SLO resets the underlying transform and recomputes history — warn the user before doing it.
- The cluster needs nodes with both the `transform` and `ingest` roles.
- Use the reset operation when an SLO is stuck or after index mapping changes.
- Group-by SLOs create one instance per unique value — refuse high-cardinality fields rather than creating and warning.
- Synthetics SLOs are auto-grouped by monitor and location; do not set `groupBy` manually.
- Burn-rate alert rules are not created by the SLO API — set them up separately, with fast-burn and slow-burn windows
  routed to different severities.
- Prefer snoozing a rule or opening a maintenance window over disabling it.
- Confirm deletions before executing them.
