# @kbn/isomer-charts-elastic-node

A `SceneRenderer` for the charts pack (`@elastic/isomer-primitives-charts`) that draws charts on Kibana's server with Elastic Charts' headless `renderChart` (`@elastic/charts/headless`, elastic/elastic-charts#2958): no DOM, canvas or worker. Each chart is the same specs the browser engine (`@elastic/isomer-charts-elastic`) builds, through its `sceneSpecs`, drawn as an inline SVG with HTML legends and metric panels, at the Scene's size.

```ts
const pack = createChartsPack({ sceneRenderers: [createElasticChartsNodeRenderer()] });
const { html, css } = runtime.surfaces.snapshot.render(composition);
const page = { html, css: `${elasticChartsNodeStylesheet('light')}\n${css}` };
```

- `createElasticChartsNodeRenderer()` draws `metric`, `xy`, `partition`, `heatmap` and `gauge` Scenes. `renderChart` can't draw word clouds, so `tagCloud` Scenes keep the pack's fallback. `renderChart` is synchronous: a large composition holds the thread it renders on.
- `elasticChartsNodeStylesheet(scheme)` is the CSS such a page needs once: Elastic Charts' `theme_only_<scheme>.css`, the host rules `renderChart`'s docs give for a page without EUI's global styles, and the engine's own rules.

`renderChart` measures text with Inter's advances, so the page draws in Inter.

`@elastic/charts` is a vendored build of elastic/elastic-charts#2958 until a release ships it; see `../vendor/README.md`.
