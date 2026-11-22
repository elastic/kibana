# Isomer

Hosts Kibana's shared Isomer runtime with its primitive packs. The server-only plugin is always enabled and registers no routes, saved objects, or UI.

Its start contract carries `getRuntime()`, which resolves a `createKibanaIsomerRuntime` with the components pack (`@kbn/isomer-components`), the Vega pack (`@kbn/isomer-primitives-vega`), the published charts pack (`@elastic/isomer-primitives-charts`), and the maps pack (`@kbn/isomer-primitives-maps`). Charts render as their summaries and data tables. Primitive schemas stay in memory for the life of the process once built, so the runtime and its packs load on the first call rather than at startup, and every later call shares that runtime. Call `getRuntime()` when a request needs it, not during `setup` or `start`.

## Drawing charts on the server

```yaml
xpack.isomer.charts.serverDraw: true
```

`server/charts_drawing.ts` draws charts with Elastic Charts' headless `renderChart` (`@kbn/isomer-charts-elastic-node`): `html` carries each chart as drawn, and `snapshot` is rasterized to a PNG by takumi. A chart takes its size from the render context: the box a container such as `grid` gives it, else its own size spec. The start contract's `getDrawing()` resolves it as `drawHtml`, `drawPng` and `drawPdf`, a one-page PDF the frame's size, and rejects unless this setting is on.

## Dev tools

- In dev mode, a hidden `isomerChartsBench` app draws compositions in the browser with the Elastic Charts engine, for comparison with Lens.
- In dev mode with server drawing on, `POST /internal/isomer/charts/render` renders a composition on the server.
- `scripts/render_dashboards.js`, a dev tool rather than for general use, draws converted dashboards on the server through the plugin's own drawing: each as a `grid` of its panels, written as a self-contained HTML page and a 2x PNG. With `--compare` it also diffs each drawn panel against its Lens reference.

## Follow-ups

These are gaps the dev tools work around or leave open. Each needs a decision in the packs or the composition, not a fix in a harness.

- **Dashboard layout.**
  - A `grid` sizes its panels from the render context's `size`, else a nominal width. No `snapshot` frame gives it one yet, so a page wider than that leaves its charts narrow.
- **Panels with no primitive.**
  - **Kibana's dashboard controls:** options lists and range sliders.
  - **Vega in Kibana's map mode:** it needs map tiles.
- **Maps.**
  - Road tiles and boundary files should come from Elastic Maps Service at runtime, the way Kibana Maps gets them: through the maps plugin's EMS client and settings, `map.emsUrl` and offline or self-hosted setups included. Nothing is vendored into the repository.
    - Until then, only `world_countries` is available, as a Maps test fixture that `render_dashboards.js` passes in.
  - The pack draws Web Mercator; Kibana draws these zooms on a globe.
  - Gaps against Kibana's styling:
    - a cluster's outline color;
    - a label's number format (Kibana prints `$16,723.8`);
    - label size by value;
    - only regions with joined values being drawn.
- **Server drawing.**
  - Tag clouds draw as their summary: `renderChart` can't draw word clouds.
  - `@takumi-rs/core` installs only the host platform's binaries.
  - The `isomer` page-load limit is unverified.
