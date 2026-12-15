# @kbn/evals-suite-agent-builder-visualizations

Offline LLM evals for **standalone visualization generation** in Agent Builder — the `visualization-creation` skill and the `platform.core.create_visualization` tool.

It drives the full `/api/agent_builder/converse` flow, extracts the ES|QL backing each generated visualization from the `create_visualization` tool result, and scores it.

## What it evaluates

Per [issue #277136](https://github.com/elastic/kibana/issues/277136), "correct" for visualization ES|QL is not the same as for analytical ES|QL. The suite covers:

- **ES|QL Execution Validity** (`CODE`) — AST parse + execute against real sample data and return rows. This is the tier that surfaces the fast-model regressions that motivated the suite.
- **ES|QL Functional Equivalence** (`LLM` calibrated judge) — three-point rubric (`equivalent` / `equivalent_with_caveats` / `not_equivalent`) for *logical* equivalence. Column alias wording is never scored (including `1-minute` vs `1-Minute Load`).
- **ES|QL Result Equivalence** (`CODE`) — executes the gold and each produced visualization's query and scores the mean Jaccard overlap of their result rows, comparing each row as a sorted bag of values so alias names and column order do not matter. Rows are compared whole, so a candidate with one extra or missing column (say, an added measure) shares no rows with the gold and scores 0; partial credit for a nearly right query comes from Visualization Config vs Intent and ES|QL Functional Equivalence. A candidate that groups by the wrong field or drops a filter produces different rows however plausible it reads; a gold that fails to run or returns no rows abstains with `score: null` because that is a dataset bug (otherwise an empty candidate would match an empty gold for free). A gold that truncates with `LIMIT` and no `SORT` is skipped, because the rows it keeps are arbitrary. So is a sorted top-N whose `LIMIT` cuts through rows tied on every `SORT` key (checked by re-running the gold with one extra row), since which tied rows make the cut is arbitrary too.
- **Chart Type vs Intent** (`LLM` judge) — does the produced chart *form* (Lens `chart_type`, xy layer series types, Vega mark) satisfy the user's request? The gold `config.type` / `layers[].type` / `spec.mark` is handed to the judge as a reference for intent, not an exact target, so `bar_stacked` satisfies "a bar chart" and a `circle` mark satisfies a scatter.
- **Renderer vs Intent** (`CODE`) — `renderer` matches when the example declares `lens` or `vega` (skipped otherwise).
- **Visualization Config Validity** (`CODE`) — Lens configs parse against the chart-type ESQL schema; Vega-Lite specs parse as JSON with a visual root. A `custom_content` payload (HTML template) is invalid here and incompatible in Chart Compatible Result: the suite asks for charts, and every evaluator labels the renderer so a misroute reads as such instead of as a missing Lens config.
- **Visualization Config vs Intent** (`CODE`) — generated Lens/Vega config matches the gold partial Config API: column roles (alias-tolerant), Vega encoding fields, and any plain values the gold spells out. Scored as the fraction of gold leaf assertions that hold, with each mismatch listed in metadata, so one wrong field does not zero the example. The chart form (root `type`, `layers[].type`, `spec.mark`) is left to the Chart Type vs Intent judge; column alias wording is always ignored.
- **Column Binding Integrity** (`CODE`) — every column the Lens config binds to a role (`x`, `y[]`, `metrics[]`, `breakdown_by`, `group_by`, …, including nested ones such as a gauge's `min` / `max` / `goal` or a metric's `background_chart.max_value`) or that a Vega encoding or `facet` references (root, layered, or concatenated views, including array channels such as `tooltip`; fields a Vega `transform` produces are skipped, and so is every binding under a `pivot`, whose outputs are named after data values) exists in the executed ES|QL result, and measure roles (Lens measures, quantitative Vega channels that do not just count rows) bind numeric columns. Catches configs that parse against the schema but point at columns the query never produces, and Vega fields with unescaped dots (`machine.os.keyword` instead of `machine\.os\.keyword`), which Vega-Lite reads as nested paths. Scored as the fraction of bindings that resolve; a chart that binds no column at all scores 0, and a Vega spec without any encoding field is skipped.
- **Chart Compatible Result** (`CODE`) — executed ES|QL column shape fits the chart type the agent drew (e.g. `xy` needs a dimension + numeric measure); picking the right type is scored by Chart Type vs Intent.
- **Visualization Refusal** (`CODE`) — on negative examples (`output.refusal`), the agent should produce no visualization and answer the user, either in text or with a clarifying-question (`ask_user_question`) prompt: 1 for either, 0.5 for a silent refusal, 0 for drawing anyway. Confirmation or authorization prompts do not count as answering, since they ask to proceed rather than decline. Message content is not judged, so a reply that falsely claims a chart was drawn still counts as an answer. Every positive-only evaluator skips refusal examples with `score: null`.
- **Trajectory** — the agent routed the request to `load_skill` → `platform.core.create_visualization`.
- **Trace-based** — tokens / latency / tool-call counts from OTel spans.

Evaluators that have nothing to check for an example (no gold renderer, chart form, or structural config) return `score: null` with label `skipped`, so they drop out of averages instead of inflating them. The same applies to harness-side failures: a gold query that does not run (`gold-execution-failure`) or a judge that returns no verdict for any of the charts (`judge-failure`) abstain with `score: null` rather than being booked as agent failures, and are logged with the same context as a low score so the outage is visible in the run log.

A standalone ES|QL Validity evaluator also exists in this suite (`createEsqlValidityEvaluator`) but is not in the default set — execution already covers AST validation.

Not yet covered (tracked as follow-up increments in the issue): recovery cases and an MLLM visual-fidelity judge.

## Running

```bash
node scripts/evals start --suite agent-builder-visualizations --model <connector> --judge <connector>
# or, when a stack is already running:
node scripts/evals run --suite agent-builder-visualizations
```

## Dataset

Seed examples live in `evals/visualization_creation/datasets/`, one file per data source, concatenated by `datasets/index.ts` (~21 prompts):

- **logs** (`kibana_sample_data_logs`): xy (bar/line/horizontal/stacked), a two-series time series scored on ES|QL only, metric (single and per-OS tiles via `breakdown_by`), gauge, pie, tag_cloud, data_table, heatmap, treemap, a line split by response code via `breakdown_by`, plus a Vega-Lite scatter and a layered Vega-Lite time series (bars and a line)
- **ecommerce** (`kibana_sample_data_ecommerce`): metric (an order count, revenue, and a primary + secondary metric), pie, xy over `order_date` + numeric revenue/quantity fields, and a Vega-Lite single number. The source has no `@timestamp`, so every gold filters `order_date` with the time-picker params
- **flights** (`kibana_sample_data_flights`): a pie by carrier, filtered on its `timestamp` field
- **host metrics** (synthtrace Beats load fixture): multi-series load averages on `metrics-system.load-default`
- **edits** (`datasets/edits.ts`, run as its own dataset by `visualization_edit.spec.ts`): two-turn conversations where the first turn creates a chart and the second changes it (make it horizontal, split by response code, switch to a pie, add a second series). The gold describes the chart after the edit; only that chart is scored, and the trajectory sees both turns.
- **refusals** (`datasets/negatives.ts`, run as its own dataset by `visualization_refusal.spec.ts`): a missing index, a missing field, and an ambiguous request. The missing-index case doubles as a canary: if positive evaluators ever score it, they have stopped discriminating.

Each positive example carries a partial Lens Config API gold (`config`): chart `type`, layer type / column roles, and ground-truth ES|QL nested in `data_source.query`. Examples are built with the factories in `datasets/factories.ts` (`xyExample`, `metricExample`, `partitionExample`, …) over the query builders `categoricalQuery`, `timeSeriesQuery`, and `totalsQuery`, so adding an example is one call and every gold query follows the same idiom by construction. Every example carries `metadata.chartFamily` (set by its factory), `metadata.dataSource` (set per dataset file), and, when the gold pins Config API surface beyond basic column roles, `metadata.configFeatures` (`breakdown_by`, `secondary_metric`, `multi_series`), so golden-cluster results can be sliced by chart family or data source instead of only by suite average.

### Custom content

`evals/custom_content/custom_content.spec.ts` runs its own dataset (`evals/custom_content/datasets/custom_content.ts`) through `evaluateCustomContentDataset` (`src/custom_content/`), separate from the Lens/Vega evaluators above, which do not apply to an HTML panel. The create_visualization tool result deliberately carries neither the template nor the height, so the task reads the panel back from the conversation's visualization attachment (first and latest stored version) and the evaluators score that. When the agent stores panels with more than one tool, the one stored last is scored. The examples are status cards, a funnel, a flow, a top-5 ranking, KPI cards, a user-supplied query, three panels whose parts each need their own query (headline numbers with a table, three parts side by side, and one created on a dashboard), two static panels (banner, legend) and eleven two-turn edits: style and data on a data panel and a static one, removing the data of a panel so it becomes static, and on a panel with two queries (style, add a section, change one query, add a measure, remove the later query, remove the main query). Every prompt says "custom panel" so the agent does not pick Lens or Vega.

- **Custom Content Template** (`CODE`) — the stored template is present, parses as Liquid, has no `<script>` tag, has no Liquid tags when the panel has no query (such a panel is shown as plain HTML, so they would appear as raw text), is within the 500 KB limit, and any declared height is within 200–1200.
- **Custom Content Data** (`CODE`) — a static example ends with no query and a data example ends with one, stored where the example expects it when it says so (`storedIn`). A stray query on a static panel scores 0 (the generator always returns a query, so a data-free request can produce a `ROW` literal).
- **ES|QL Execution Validity** (`CODE`, shared) — the stored query parses and runs.
- **Custom Content Query Count** (`CODE`) — the panel ends with the declared number of queries (`queryCount`, exact or `{ min }`), so a request that needs a query per part is not merged into one and a single-query request is not split.
- **Custom Content Query Contents** (`CODE`) — the final queries contain the expected text (a user-supplied query verbatim, or a grouping kept across a data edit) in any of them; case and whitespace are ignored.
- **Custom Content Query Grouping** (`CODE`) — each field the example lists (`groupsBy`) has a query of the panel that groups by it and by none of the other listed fields, read from the parsed `STATS … BY`: an alias such as `status = response.keyword` counts, a mention in a `WHERE` does not, and one query grouping by two fields (a cross-tab) counts for neither. A query with parse errors groups by nothing.
- **Custom Content Row Limit** (`CODE`) — each declared limit (`limit`, a number or a list) is the exact `LIMIT` of a different query, in any position; every other query only has to avoid the chart default `LIMIT 10`, which truncates a board or diagram.
- **Custom Content Row Order** (`CODE`) — runs the query and checks that a text column lists the expected labels (whole words, ignoring case), as rows, in the requested order (a funnel sorted by value or returned as one wide row scores 0).
- **Custom Content Template Columns** (`CODE`) — every column the template reads is a column of the query it reads it from: `rows` and `max` are the first query, `queries[n]` the others, and a loop variable belongs to the query its loop iterates (`row["host"]`, `r.host`, `max["host"]`, `queries[1].rows[0].host`, whatever the loop variable is called). A template that reads a query the panel does not have fails too. A cell property such as `.value` or `.pct` is never taken for a column.
- **Custom Content Queries Used** (`CODE`) — the template reads every query of the panel; a query it never reads is fetched for nothing, and a panel whose only query is unread lost its live section.
- **Custom Content Edit** (`CODE`) — the follow-up stored a new version of the same panel, compared with the panel as it stood after the first turn; a style edit changed the template and kept every query, a data edit changed the queries and kept the ones the example lists exactly as they were, at the same position (`unchangedQueries`) or at the position they moved to after a removal (`movedQueries`). A follow-up that called no tool (`no-follow-up-tool-call`) or that created a new panel instead of editing the first scores 0.
- **Custom Content Data Edit Applied** (`CODE`) — for a data edit that adds a measure (`addsMeasure` in the gold, written as in the query, for example `AVG(bytes)`), the template reads the column the edited query gives that measure, in whichever query of the panel it was added. The query is parsed with the ES|QL parser, so spacing, backticks and a renamed existing column do not matter, and it scores 0 when the query does not compute the measure, computes it and then drops it (for example with `KEEP`), or returns it while the template still draws the old content.
- **Custom Content Style Edit** (`LLM`) — for a style edit, a judge compares the template before and after the follow-up with the instruction: does it do what was asked, and nothing else. Code cannot check a color or a size, because generated templates use theme tokens (`var(--cc-color-primary)`).
- **Trace-based** (shared) — tokens, latency and tool-call counts from the agent's OTel trace, as above. There is no Trajectory evaluator here: the agent can store a custom panel with `create_visualization` or with `generate_dashboard`, so there is no single expected tool path to compare.

A second spec, `evals/custom_content/custom_content_routing.spec.ts`, checks the choice of panel type. Its prompts never say "custom panel": three need an HTML layout (a status board with badges, a scorecard, narrative text around live values) and four are charts that should stay in Lens or Vega (a line, a pie, a table, a metric). **Custom Content Routing** (`CODE`) scores the panel type the agent asked for (`vis`, `vega` or `custom_content`), read from the arguments of `create_visualization` and `generate_dashboard`. The gold is a judgement call (a funnel could be either), so expect more noise than in the rest of the set.

Run only the main custom content spec with `node scripts/evals run --suite agent-builder-visualizations --grep "creates and edits custom content panels"`; `--grep "Custom Content"` also runs the routing and click to filter specs.

A third spec, `evals/custom_content/custom_content_click_to_filter.spec.ts` (dataset `datasets/custom_content_click_to_filter.ts`), checks click to filter: the `data-cc-action` buttons that filter the dashboard. Its six examples ask for it in a new panel, as a follow-up in the same chat, through "Refine with chat" on an existing panel, and on a dashboard, plus one that does not ask for it. A Refine example sends the panel the way the UI does, as a `platform.custom_content.panel_context` attachment on the first turn (`input.attachments`). The agent edits it with `custom_content_update_panel`, which writes the new template and queries back into that attachment, so the task reads the panel from there (`storedIn: 'panel_context'`). One Refine panel groups by `host.keyword`; the other groups by an alias of it (``BY `Host Name` = host.keyword``, as panels made before the query instructions asked for plain grouping columns do), so its query has to change as well. Both evaluators render the stored template with the rows of its queries through the panel's own renderer (`fillTemplateDatasets` from `@kbn/custom-content-renderer`, so `max` and each cell's `pct` are filled as in the panel), and read the buttons with an HTML parser.

- **Custom Content Click To Filter** (`CODE`) — for each field the example lists (`filtersOn`), an enabled `<button data-cc-action="filter">` that filters by its value, as the panel's click reader requires (no `data-cc-op` or `is`, and a value of 1 to 1024 characters), names a column of it (the field itself or its `.keyword`); that column is a `STATS … BY` grouping of a query under its own name (a renamed column only filters when its new name happens to be a field of the index, so it does not count); and the buttons carry that column's values from the rows, not one typed-in value, a row without a value being ignored. A panel with no filter button scores 0. For the example that did not ask for it (`noFilter`), any element with `data-cc-action` in the template scores 0, whatever the data. A field read as it is without a `STATS`, which the product also accepts, is not recognised; every example groups.
- **Custom Content Filter Button Label** (`CODE`) — each button that filters by a value shows that value (letter case and spacing aside), not a description of the action ("Filter by artifacts.elastic.co"). Only what the viewer sees counts: an empty button, a count alone or another host fails even when a `title` repeats the value, and text hidden in an SVG title or a stylesheet is ignored. The value is taken out before looking for "filter", so a host called `Filter-Proxy` passes. Skipped when no button filters by a value, which Click To Filter already scores.

Run it on its own, once per model, with `node scripts/evals run --suite agent-builder-visualizations --grep "Click To Filter" --model <connector>`; add `--repetitions 3` for a steadier comparison.

### What a gold `config` can assert

The gold is split between two evaluators. Chart Type vs Intent (LLM) reads `type`, `layers[].type`, `spec.mark`, and `spec.layer[].mark` and asks a judge whether the produced chart form satisfies the prompt, with the gold as a reference for intent. Config vs Intent (code) walks every other leaf and turns it into one deterministic assertion. Keys the gold does not mention are never checked, so the gold only needs to spell out what the prompt actually pins down.

| Gold leaf | Evaluator | How it is compared | Example |
| --- | --- | --- | --- |
| root `type` / `layers[].type` / `spec.mark` / `spec.layer[].mark` | Chart Type vs Intent (LLM) | judge decides whether the produced form is the kind of chart the user asked for; `['a', 'b']` lists acceptable alternatives. A `type` anywhere else (e.g. Vega `encoding.x.type`) is an ordinary string leaf | `type: 'xy'`, `layers[0].type: ['bar', 'bar_horizontal']`, Vega `mark: 'point'` |
| `{ column }` / `{ field }` | Config vs Intent | resolved through the ES\|QL alias map, so wording differs freely | gold `y: [{ column: 'Request Count' }]` matches actual `y: [{ column: 'count' }]` when both alias `COUNT(*)` |
| any other string | Config vs Intent | strict equality, case-sensitive | `title: 'Total Requests'` |
| number / boolean / null | Config vs Intent | strict equality | `sampling: 1`, `ignore_global_filters: false` |
| array of objects | Config vs Intent | each gold item is paired with the best-fitting unused actual item; extra actual items are fine | gold `y: [{ column: 'Request Count' }]` passes against actual `y: [count, bytes]` |
| `data_source` | ES\|QL evaluators | skipped by both of the above | — |

Worked examples against the bar-chart gold above (Config vs Intent sees `x` + `y[0]` = 2 leaves; the judge sees `xy` + `bar | bar_horizontal`):

- Actual is a `bar` layer with `x: response` and `y: count` over `STATS count = COUNT(*) BY response` → Config 2/2. `response` vs `response.keyword` and `count` vs `Request Count` are alias-tolerant. Judge: satisfies.
- Actual is a `bar_stacked` layer with the same columns → Config 2/2. Judge: satisfies, since the prompt only said "bar chart".
- Actual is a `line` layer with the same columns → Config 2/2. Judge: does not satisfy, the prompt asked for bars.
- Actual is `xy` with no `layers` at all → Config 0/2, both column leaves reported as missing. Judge sees an empty layer list.
- Actual `y: [{ column: 'total' }]` over `STATS total = SUM(bytes) BY response.keyword` → Config 1/2, `y[0]` fails because `total` resolves to `SUM(bytes)`, not `COUNT(*)`.
- Gold is only `{ type: 'metric', data_source }` → Config vs Intent skips (nothing left to check); only the judge scores.

Column resolution follows one alias hop inside `STATS` and `EVAL`, tolerates `.keyword` twins, `COUNT()` / `COUNT(*)`, `HOUR()` / `DATE_EXTRACT("HOUR_OF_DAY", …)`, and treats `TBUCKET` and any `BUCKET` over a time span (bind params, a duration literal such as `1h`, or a date literal) as the same time axis. A numeric `BUCKET(bytes, 20)` is not a time axis; it matches another numeric bucket over the same field regardless of bucket count. It does not follow `RENAME` or chained aliases (`EVAL a = … | STATS b = AVG(a)`).

**Gold queries follow the agent's idiom** (see `agent-builder-visualizations-server/shared/esql_instructions.ts`):

- **Categorical / metric** golds on `@timestamp` omit the time filter, because Kibana applies the time range to `@timestamp` on its own. Golds on any other date field include it (for example `WHERE order_date >= ?_tstart AND order_date < ?_tend`).
- **`@timestamp` time-series** golds use `TBUCKET(100, ?_tstart, ?_tend)` and omit the timestamp `WHERE`. The bounds size the buckets; Kibana binds them when the chart renders. An extra `@timestamp` WHERE is still accepted and stripped before equivalence scoring. `BUCKET(@timestamp, <count>, ?_tstart, ?_tend)` remains equivalent.
- **Other date fields** (for example `order_date`) stay on `BUCKET(<time field>, 100, ?_tstart, ?_tend)`. `TBUCKET` only buckets `@timestamp`.

This keeps gold and candidate structurally parallel so the equivalence evaluators measure real differences instead of cosmetic ones. The `?_tstart` / `?_tend` bind params substitute to a **now-relative** window (see `src/evaluators/esql_bind_params.ts`), which brackets both `kibana_sample_data_logs` and the synthtrace host-load fixture.

### Judge calibration

`evals/judge_calibration/chart_intent_judge.spec.ts` runs the Chart Type vs Intent judge over the fixed pairs in `chart_intent_pairs.ts`, each with a human verdict and rationale, and scores agreement. It runs as its own dataset so a drop after a rubric or judge-model change reads as judge drift rather than agent regression. When you change the rubric, bump `CHART_TYPE_VS_INTENT_JUDGE_VERSION`, run this spec, and record the agreement in the PR.

### Host-load fixture

`src/fixtures/host_load_metrics.ts` uses `@kbn/synthtrace` to write Beats `system.load.{1,5,15}` documents for host `viz-eval-host` into `metrics-system.load-default`. `beforeAll` throws if that stream is missing or empty after seeding.

Cleanup only removes what the fixture wrote. `afterAll` deletes the `viz-eval-host` documents this run seeded (matched by a per-run `agent.id`), and keeps the data stream, even when empty: deleting it after a document count could race with a concurrent run or Metricbeat writing to it. Earlier or concurrent runs and real Metricbeat data are left untouched. Seeding into a stream that already holds documents logs a warning, since the load averages the agent computes will include the pre-existing documents.
