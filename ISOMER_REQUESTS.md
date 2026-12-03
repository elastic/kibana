# Isomer requests from the demo lane

Gaps the demo exposes in Isomer, Elastic Charts and the layers under them, each with where it was seen. This file is the list; an entry has an issue only where one is linked. Checked on 2026-12-03 against `@elastic/isomer-*` `0.4.1-main.20261203184836.g2ea7610`, `@elastic/distillate` `0.2.1-main.20261102191001.g998dd05` and `@elastic/charts` `74.0.0`.

Numbers are stable: a closed entry keeps its number under [Closed](#closed).

## Isomer packages

| # | Package | Request | Seen in | Status |
|---|---|---|---|---|
| 30 | `@elastic/isomer-primitives-charts` | A chart's `title` isn't drawn when the chart is the whole view: the card frame and the chart both leave it out. | `isomer/demo/render-composition`: Slack chart images have no title, only alt text | open |
| 31 | `@elastic/isomer-primitives-charts` | The pack exports none of its `grid` geometry (48 columns, 8 px gaps, 20 px rows, 24 px panel header, nominal width 912), so a host that sizes panel content before drawing restates it. | `isomer/demo/dashboard-export`, `isomer_dashboards/server/panel_size.ts` | open |
| 32 | `@elastic/isomer-primitives-charts` (packaging) | Node can't `import()` the ESM build: `lib/esm/entries/index.js` imports `./frame` with no extension and `package.json` has no `"type": "module"`. Kibana from source is unaffected (Babel). The other isomer packages share the layout; only the charts pack was tried. | `isomer/demo/remote`: the render service's bundle inlines the charts pack and its engine | open |
| 33 | `@elastic/isomer-sdk` | `buildCompositionJsonSchema` is in the typings but exported from no entry, so a host can't digest or publish the schema it validates against. | `isomer/demo/remote`, `isomer/server/vocabulary.ts` digests the authoring schema, which leaves out host-only fields | open |
| 16 | `@elastic/isomer-sdk` (`SceneRenderer`) | A Scene renderer can't contribute a stylesheet, so the host appends Elastic Charts' by hand, and every `html` result carries all 36 kB of it, charts or not. Request: `SceneRenderer.stylesheet?(scheme)`, collected by the surface. | `isomer/demo/render-host`, `render_host/child/charts_drawing.ts`; `isomer/demo/render-composition`, the tool's `html` | open |
| 36 | `@elastic/isomer-primitives-charts` | `resolveChart` is synchronous and takes 0.85–0.9 s for one xy chart at the pack's input budget (250,000 values). | `isomer/demo/charts-engines`, measured 2026-11-20; it blocks the render process | open |
| 37 | `@elastic/isomer-primitives-charts` (chart nodes) | Lens presentation with no field: a number format's `prefix` (eCommerce's `$`), a y-axis bound on one side only, a duration format's input unit, and cross-filter selection predicates. | `isomer/demo/lowering`, `official_nodes.ts` names each in the outcome's notes | open |
| 22 | `@elastic/isomer-primitives-charts` (`dataTable`) | Lens table settings with no field: `rowHeight` (only `density`), a column `font`, and `totalRows`. `summaryRow` is covered by `summary`. | `isomer/demo/lowering` | open |
| 38 | `@elastic/isomer-primitives-vega` | In isomer's repository but not published, so Kibana keeps its own Vega pack. There's no published maps pack. | `isomer/demo/vega`, `isomer/demo/maps` | open |
| 26 | `@elastic/isomer-runtime` | `snapshot.render` renders the React tree twice per draw: once to collect styles, once for markup. | `isomer/demo/drawing`; still two passes in `surfaces/snapshot.js` | open |
| 45 | `@elastic/isomer-primitives-charts` (`metric`) | A metric with a progress bar fills its whole tile with its color, and its `value` option colors the value too. Kibana colors only the bar (`metric_vis.tsx` passes `color: tileColor` to the bar). | `isomer/demo/lowering`: eCommerce's Sold Products per Day | open |
| 46 | `@elastic/isomer-charts-elastic` or the charts pack's resolver | A percentage-stacked area leaves a bucket where every series is empty as a gap two buckets wide; Kibana's Elastic Charts dips to zero there. Not narrowed to either. | `isomer/demo/lowering`: Logs' Response Codes Over Time, Nov 30 23:00 | open |
| 50 | `@elastic/isomer-charts-elastic` | A point annotation grouped per x bucket draws its count as text beside the icon; Kibana draws it in a filled circle in the annotation's color. | `isomer/demo/lowering`: Logs' Response Codes | open |
| 47 | `@elastic/isomer-primitives-charts` (formats) | A byte format prints `3.06 MB`; Kibana's numeral `0.0b` prints `3.06MB`. Formats are `Intl` options, which put a space before the unit. | `isomer/demo/lowering`: Logs' file type table | open |

## Elastic Charts and takumi

| # | Package | Request | Seen in | Status |
|---|---|---|---|---|
| 42 | `@elastic/charts/headless` | `renderChart` can't draw word clouds. | `isomer/demo/charts-engines`: tag clouds are their summary sentence on the server | open |
| 43 | `@elastic/charts/headless` | Text is measured with Inter's advances, which are narrow for `%`, `.` and `,`, so heatmap legends truncate. | `isomer/demo/charts-engines` | open |
| 7 | `@elastic/charts/headless` | Its markup relies on the host's CSS reset: without one, a metric's `h2` and `p` take user-agent margins in takumi. The host carries a `:where(.echChart)` reset. | `isomer/demo/charts-engines`, `isomer-charts-elastic-node/src/stylesheet.ts` | demo workaround |
| 44 | `@elastic/isomer-image-takumi`, or `@elastic/charts/headless` | A metric's value runs into the chart below it in a PNG. Not narrowed to either. | `isomer/demo/charts-engines` | open |

## Kibana

| # | Layer | Request | Seen in | Status |
|---|---|---|---|---|
| 24 | `isomer` plugin, `@kbn/isomer`, `@kbn/isomer-theme`, `@kbn/isomer-components` (#298225, #298226) | The plugin and components pack merged to main without the `snapshot` surface: Kibana's card frame and `borealisLight`, the runtime's `frames`, every primitive's `metrics.snapshotHeight`, and the plugin's `create_runtime.ts`. PNG and PDF drawing needs all of them. | `isomer/demo/components` | demo workaround |
| 4 | `isomer` plugin | The drawing contract: `getDrawing()` resolves `drawHtml`, `drawPng` and `drawPdf`, drawn in a forked render process or a render service, never in Kibana's process. | `isomer/demo/drawing`, `isomer/demo/render-host`, `isomer/demo/remote` | demo only |
| 19 | `isomer` plugin | The PR lane dropped the plugin's empty config. The demo restores it for `xpack.isomer.charts.serverDraw` and `xpack.isomer.renderService`. | `isomer/demo/charts-engines`, `isomer/demo/remote` | demo only |
| 5 | Maps pack | Server drawing loads `world_countries` from EMS, else from the Maps Scout fixture. Other boundaries need EMS, and none reaches a render service. | `isomer/demo/drawing`, `isomer/demo/remote` | demo only |
| 9 | Maps pack | Kibana draws a map's layers in order. The `map` node takes an ordered `layers` list of region, marker, cell and arc layers, each with its own ramp or static color. Heatmap cells still draw as a grid; a blurred density would be faithful. | `isomer/demo/maps` | demo only |
| 23 | Maps pack | Markers draw as circles, without icons, icon orientation or label halos; by-value line color and label size draw at defaults. | `isomer/demo/lowering` | open |
| 10 | Vega pack | Kibana map mode draws a Vega layer over map tiles. A `vega` node takes a host-stamped `basemap`: at most 16 tiles in the chart's pixel frame, each an inline `data:` URI, drawn beneath the chart and outside the spec. | `isomer/demo/vega` | demo only |
| 11 | Vega pack | The pack forced `autosize: fit` on every spec. Kibana keeps a spec's `autosize: none`, and map mode sets it. | `isomer/demo/vega` | demo only |
| 14 | Vega pack | A Kibana Vega panel's data is its queries' raw responses, which can pass the SDK's input budget. A `vega` node keeps its spec as authored and takes host `results`, pruned to what one static run reads. | `isomer/demo/vega`, `isomer/demo/lowering` | demo only |
| 12 | Vega pack | `oxlint`'s `react(no-danger)` fails `primitive.tsx`'s two `dangerouslySetInnerHTML` uses (the chart SVG and its JSON script). | `isomer/demo/vega` | open |
| 20 | `@kbn/isomer-components` | `markdown` takes an `appearance` (`kibanaLegacy` for the legacy Markdown visualization's stylesheet) and a `fontSize`. `table` columns take a `width` and a `color`, which nothing uses now that tables lower to `dataTable`. | `isomer/demo/components` | demo only |
| 21 | `@kbn/lens-common` | `getDefaultLabelFn` covers only the operations its ES\|QL conversion does. The demo ports the rest from Lens's operation definitions. | `isomer/demo/lowering`, `lens_labels.ts` | open |
| 13 | `isomer` plugin | `DrawOptions` takes a `width` for the page now. Not rechecked: whether text in a wide page is still estimated at the 760-pixel card's width. | `isomer/demo/drawing` | open |
| 48 | `@kbn/jest` | Kibana's Jest resolver ignores package `exports`, so `@elastic/charts` resolves to the browser build and `@elastic/charts/headless` to the Node build, and `renderChart` refuses a `<Chart>` from the other build. The isomer plugin's `jest.config.js` maps `@elastic/charts` to `dist/node/cjs`. | `isomer/demo/render-host`, `charts_drawing.test.ts` | demo workaround |
| 49 | `isomer_dashboards` | A missing term lowers to `null` and prints `-`; Kibana prints `(blank)`. | `isomer/demo/dashboard-export`: Logs' file type table | open |

## Closed

| # | Was | Closed by |
|---|---|---|
| 1 | No color mode in `BorealisTokenValues` for charts to read | The published pack's Scene carries its scheme. |
| 2 | The trimmed charts pack had no engine seam | The published pack takes `sceneRenderers`. |
| 3 | `prepareCharts` with `sizeFor` and `hintFor` | Gone: a chart takes its size from the render context, and nodes carry their presentation; 29 covered the rest. |
| 6 | The jsdom drawing worker under `--disallow-code-generation-from-strings` | No jsdom: headless `renderChart`. |
| 8 | The card frame API changed under the demo | Settled: `createKibanaCardFrame` and `cardContentWidth()`. |
| 15 | takumi's PDF writer drew nothing under a `mask-image` | takumi in isomer@next draws masked legends (checked 2026-11-21). |
| 17 | No token for Kibana's recessed page background | Withdrawn with the dashboard pack. |
| 18 | The PR lane's Jest presets named `@kbn/test` | The lane uses `@kbn/jest`. |
| 25 | `pdf()` blocked the event loop | isomer@next writes PDFs in a worker (elastic/isomer#269). |
| 27 | Distillate's handle and stylesheet costs | distillate@next (elastic/distillate#42, #43). |
| 28 | A drawn chart still rendered its hidden data table | Not in the published pack: Flights' `html` has three `<table>`s for 16 panels. |
| 41 | No `@elastic/charts` release with headless `renderChart` | 73.5.0 (2026-11-24); the demo is on 74.0.0, as isomer@next requires. |
| 29 | `snapshot` and `html` gave a node no page width | elastic/isomer#456: a frame's `contentWidth` tells nodes the page's width. The demo's `dashboard` frame draws the PDF at the screen's width. |
| 34 | Pack versions weren't in `next` | elastic/isomer#501 stamps compositions with their packs' versions. The demo's render service still refuses on its vocabulary digest. |
| 35 | No headless entry in `@elastic/isomer-charts-elastic` | `./node` in `next` (2026-11-25); the render process uses it and `@kbn/isomer-charts-elastic-node` is gone. It keeps no markup cache. |
