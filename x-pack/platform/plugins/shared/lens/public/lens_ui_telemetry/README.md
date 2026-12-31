# Lens telemetry

Lens reports product telemetry through two channels:

- **Usage counters** (`track_counter_events.ts`): daily aggregated UI counters such as `render_lens_*`, `save_lens_*` and `create_lens_*`.
- **Event-based telemetry (EBT)**: raw events. Only the ES|QL conversion funnel below uses custom EBT events today. `lens_chart_es_request_totals` and `lensVisualizationRenderTime` are `performance_metric` events reported with `@kbn/ebt-tools`.

## `lens_esql_conversion` EBT event

Tracks the DSL → ES|QL conversion funnel of the "Convert to ES|QL" button in the Lens inline editing flyout (feature flag `lens.enable_esql_conversion`). The schema is registered in `LensPlugin.setup` and defined in [esql_conversion_events.ts](./esql_conversion_events.ts).

| `event_name` | When it is reported |
| ------------ | ------------------- |
| `opened` | The editor flyout was opened with the convert button shown. Once per flyout session, after loading. |
| `not_clicked` | The flyout went away (applied, cancelled, closed, the host navigated away or the page was hidden) without the convert button ever being clicked. A closed browser tab is only reported on a best-effort basis (`pagehide`). `is_available` tells whether the button was enabled at that point, `failure_reason` why not. |
| `initiated` | The user clicked the convert button and the confirmation modal opened. |
| `cancelled` | The user dismissed the modal without converting. |
| `completed` | The user confirmed the conversion. |
| `saved` | The user applied the flyout while the chart is ES\|QL and was converted in that same flyout session. |
| `unavailable` | The convert button is shown but disabled. Reported once per `failure_reason` and flyout session. |

| Field | Type | Description |
| ----- | ---- | ----------- |
| `event_name` | `keyword` | Funnel step, see above. |
| `visualization_type` | `keyword` (optional) | Lens visualization type id, for example `lnsXY`. |
| `layer_count` | `short` (optional) | Number of data layers. Not set for `opened`, `not_clicked` and `unavailable`. |
| `has_query_annotations` | `boolean` (optional) | Whether query annotations are converted too. Not set for `opened`, `not_clicked` and `unavailable`. |
| `partial_rows` | `boolean` (optional) | Whether any converted layer can return partial rows. Not set for `opened`, `not_clicked` and `unavailable`. |
| `is_new_panel` | `boolean` (optional) | Whether the chart was created in the same flyout session. |
| `is_available` | `boolean` (optional) | Whether the convert button was enabled when the flyout closed. Only set for `not_clicked`. |
| `failure_reason` | `keyword` (optional) | `EsqlConversionFailureReason`. Set for `unavailable`, and for `not_clicked` when the button was disabled. |

No query text, field or index names are sent.

### Funnel analysis

In `ebt-kibana-browser`, `properties` is mapped as `flattened`, so every value is a keyword and ES|QL can't read `properties.event_name` directly. ES|QL can read `properties` as a JSON string, so extract the field with `DISSECT`. Discover (KQL) and Query DSL read the flattened sub-fields natively. Steps can be correlated per `context.session_id`.

```esql
FROM ebt-kibana-browser
| WHERE event_type == "lens_esql_conversion"
| EVAL p = TO_STRING(properties)
| DISSECT p "%{}\"event_name\":\"%{step}\"%{}"
| STATS events = COUNT(*) BY step
| SORT events DESC
```

```esql
FROM ebt-kibana-browser
| WHERE event_type == "lens_esql_conversion"
| EVAL p = TO_STRING(properties)
| DISSECT p "%{}\"event_name\":\"unavailable\"%{}\"failure_reason\":\"%{reason}\"%{}"
| WHERE reason IS NOT NULL
| STATS events = COUNT(*) BY reason
| SORT events DESC
```

The second query relies on the keys being sorted alphabetically in the serialized object (`event_name` before `failure_reason`), which is how the flattened field is returned.

### Checking the events locally

Set `telemetry.localShipper: true` in `config/kibana.dev.yml` to index every EBT event into the local `ebt-kibana-browser` index. `logging.browser.root.level: DEBUG` logs them in the browser console.
