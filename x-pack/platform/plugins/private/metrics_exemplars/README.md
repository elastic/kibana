# Metrics exemplars

Draws metric exemplars on Lens XY charts that plot percentiles, and opens an exemplar's details in a
flyout when it's clicked.

The plugin registers a Lens XY overlay provider. In the Observability solution, it applies to ES|QL
layers with a `TS` source and a `STATS` command using `PERCENTILE`, rendered by:

- Discover, including the histogram and the Metrics grid (`executionContext`:
  `{ type: 'application', name: 'discover' }`)
- dashboards (`{ type: 'dashboard' }`)

Exemplars share the chart's Y axis, and their raw values only match it on percentile charts. Counter
rates and gauge averages are plotted on another scale, so they get no exemplars.

The provider fetches the exemplars by prepending `SET exemplars=true;` to the layer query.
Elasticsearch returns the newest 1,000 exemplars, its default result size and the most Lens draws per
overlay.

The provider is behind the `observability.metricsExemplarsEnabled` feature flag, off by default.
Enable it locally with:

```yaml
feature_flags.overrides:
  observability.metricsExemplarsEnabled: true
```
