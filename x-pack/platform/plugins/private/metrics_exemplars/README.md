# Metrics exemplars

Draws metric exemplars on Lens XY charts and opens an exemplar's details in a flyout when it's
clicked.

The plugin registers a Lens XY overlay provider. In the Observability solution, it applies to ES|QL
layers with a `TS` source and a `STATS` command, rendered by:

- Discover, including the histogram and the Metrics grid (`executionContext`:
  `{ type: 'application', name: 'discover' }`)
- dashboards (`{ type: 'dashboard' }`)

Exemplars are raw recorded values, so they can be on another scale than the chart's aggregation.

The provider fetches the exemplars by prepending `SET exemplars=true;` to the layer query.
Elasticsearch returns the newest 1,000 exemplars, its default result size and the most Lens draws per
overlay.

Clicking an exemplar opens a flyout with `core.overlays.openFlyoutTemplate`, so it works on every
surface. It shows the exemplar in Discover's doc viewer tabs: Table and JSON. An exemplar with a
`trace_id` and a `span_id` also gets a Trace overview tab with the same traces overview as Discover,
including the trace waterfall.

The provider is behind the `observability.metricsExemplarsEnabled` feature flag, off by default.
Enable it locally with:

```yaml
feature_flags.overrides:
  observability.metricsExemplarsEnabled: true
```

Clicking an exemplar reports a `metrics_exemplars_inspected` event. Its `has_trace` field says
whether the flyout offers the Trace overview tab. Where the click happened, such as the Discover
profile and the solution, comes from the event context. The flyout carries
`data-test-subj="metricsExemplarsFlyout"`, so the doc viewer's own click events in it, such as Open
in Discover, can be told apart from the same clicks in Discover.
