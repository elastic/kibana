# Isomer demo

Demo only. The stack is shared as a draft PR on `elastic/kibana`, for experimentation and performance testing, and is never merged. It keeps a working demo and hosts experiments; product PRs are written fresh and may copy from it.

**The demo:** export a Kibana dashboard as a PDF drawn by Isomer, from the Dashboard share menu, with no Alembic and no browser involved. The same drawing path gives Agent Builder a `render_composition` tool and chart pictures in Slack, and can run in a separate render service.

## Building the demo

The demo is a linear stack of `isomer/demo/*` branches on the PR lane head (`isomer/s5-image`). Its top, `isomer/demo/latest`, has everything, and is the branch to check out and run. Each branch below it adds one layer:

| Branch | What it adds |
|---|---|
| `isomer/demo/components` | the isomer and distillate `next` pins; the `snapshot` surface the merged plugin left out (Kibana's card frame, primitives' snapshot heights, `borealisLight` and the plugin's `create_runtime.ts`); packs styled through `isomerPackDistillery`; legacy Markdown in the components pack |
| `isomer/demo/charts` | the published `@elastic/isomer-primitives-charts`, registered in the runtime |
| `isomer/demo/vega` | `@kbn/isomer-primitives-vega`, registered in the runtime, drawn as Kibana draws Vega |
| `isomer/demo/charts-engines` | the published `@elastic/isomer-charts-elastic`; `@kbn/isomer-charts-elastic-node`, which draws charts on the server with Elastic Charts' headless `renderChart` until `render-host` replaces it with the published `@elastic/isomer-charts-elastic/node`; and `xpack.isomer.charts.serverDraw` |
| `isomer/demo/maps` | `@kbn/isomer-primitives-maps`, with stacked EMS layers |
| `isomer/demo/drawing` | `getDrawing()` on the `isomer` plugin's start contract (`drawHtml`, `drawPng`, `drawPdf`), and `render_dashboards.js` |
| `isomer/demo/lowering` | `@kbn/isomer-lowering`: Lens, Vega and Maps panels planned into ES\|QL and bound to the charts pack's own nodes (`xyChart`, `partitionChart`, `metric`, `gauge`, `heatmap`, `dataTable`), and a dashboard to its `grid` |
| `isomer/demo/dashboard-export` | the `isomerDashboards` plugin: **Export**, **PDF (Isomer)** in the Dashboard share menu, which previews the page, downloads the PDF or the composition, and opens the page as HTML |
| `isomer/demo/render-composition` | Agent Builder's `platform.isomer.render_composition` tool, over MCP, and a response's charts drawn as Slack images |
| `isomer/demo/render-host` | every drawing (`html`, PNG, PDF) in a forked render process that alone loads Elastic Charts and takumi |
| `isomer/demo/remote` | the Isomer render service (`scripts/render_service`), and `xpack.isomer.renderService.url` to draw in it |
| `isomer/demo/latest` | this file, `ISOMER_REQUESTS.md` and the rebuild script |

To fix a layer, commit to its branch, then restack everything above it from a worktree on `isomer/demo/latest`:

```sh
scripts/isomer_demo/rebuild.sh --base isomer/s5-image --bootstrap
```

The script restacks the branches onto the PR lane head when it has moved, and each onto the branch below when that one changed. Without `--base` it takes the head from the lane branches pushed to `upstream`, so pass `--base` while the local lane is ahead of the pushed one. It turns `rerere` on in the repository's config. Git can't rebase a branch checked out in another worktree, so check out only `isomer/demo/latest` while it runs. `--push upstream` then force-pushes `isomer/demo/latest`, with lease, which updates the draft PR. The layers below it stay local.

## Setup

```sh
node scripts/kbn bootstrap
node scripts/es snapshot --license trial
node scripts/kibana --dev --xpack.isomer.charts.serverDraw=true
```

To run beside another stack, add `-E http.port=9220 -E transport.port=9320` to the second command, and `--server.port=5611 --elasticsearch.hosts=http://localhost:9220` to the third.

Add the **Logs**, **Flights** and **eCommerce** sample data sets in Kibana under Home, then Add data, then Sample data. With curl, the install also needs the internal-origin header:

```sh
export KIBANA=http://localhost:5601   # include the dev base path if there is one
export AUTH=elastic:changeme
for set in logs flights ecommerce; do
  curl -fsS -u "$AUTH" -H 'kbn-xsrf: 1' -H 'x-elastic-internal-origin: kibana' -X POST "$KIBANA/api/sample_data/$set"
done
```

| Sample dashboard | id |
|---|---|
| `[Logs] Web Traffic` | `edf84fe0-e1a0-11e7-b6d5-4dc382ef7f5b` |
| `[Flights] Global Flight Dashboard` | `7adfa750-4c81-11e8-b3d7-01146121b73d` |
| `[eCommerce] Revenue Dashboard` | `722b74f0-b882-11e8-a6d9-e546fe2bba5f` |

### Where drawing happens

| Settings | Drawing |
|---|---|
| `xpack.isomer.charts.serverDraw: true` | In a render process Kibana forks at start and keeps, under a 256 MB heap cap. |
| `xpack.isomer.renderService.url: <url>` | In the render service. Kibana forks nothing, and a draw rejects when the service is down. |
| both | In the render service, with the forked process as the fallback, forked on the first failure. |
| neither | `getDrawing()` rejects, and charts are their summary text. |

Kibana's own process loads neither Elastic Charts nor takumi in any of them; `import_boundary.test.ts` in the `isomer` plugin fails if it could.

To run the render service without Docker, from the repository root:

```sh
node x-pack/platform/plugins/shared/isomer/scripts/render_service/bundle.js
NODE_PATH=$PWD/node_modules PORT=3100 node x-pack/platform/plugins/shared/isomer/target/render_service/dist/service.js
```

Then start Kibana with `--xpack.isomer.renderService.url=http://localhost:3100`. The service's README (`x-pack/platform/plugins/shared/isomer/scripts/render_service/README.md`) has the Docker image and the contract.

## Acceptance checks

"Done" for the demo means every check passes on `isomer/demo/latest`.

### 1. PDF from the share menu

Open `[Logs] Web Traffic`, then choose **Export**, **PDF (Isomer)**. The flyout shows a preview of the page. Choose **Download PDF**: the PDF is the previewed composition, drawn again without new queries.

The PDF should show the dashboard on the charts pack's `grid`, over the time range and in the time zone on screen. The page is as wide as the dashboard on screen, from 960 to 1,648 pixels, so panels keep Kibana's aspect; without a screen width it's 960:
- Lens charts drawn by Elastic Charts;
- Vega and Maps panels drawn;
- data tables and saved searches as tables, with Lens's column names, widths, alignment and cell or text colors;
- Markdown panels as Markdown, legacy Markdown visualizations at their saved font size and in their own stylesheet;
- a placeholder naming and linking each panel Isomer can't draw yet.

Repeat for Flights and eCommerce.

Without the UI:

```sh
for d in edf84fe0-e1a0-11e7-b6d5-4dc382ef7f5b 7adfa750-4c81-11e8-b3d7-01146121b73d 722b74f0-b882-11e8-a6d9-e546fe2bba5f; do
  curl -fsS -u "$AUTH" -H 'kbn-xsrf: 1' -H 'x-elastic-internal-origin: kibana' -H 'content-type: application/json' \
    -X POST "$KIBANA/internal/isomer_dashboards/$d/pdf" -d '{"timeRange":{"from":"now-7d","to":"now"},"screenWidth":1280,"timeZone":"America/New_York"}' -o "$d.pdf"
done
```

Without `timeZone`, the route uses `dateFormat:tz`, and UTC when that's `Browser`.

**Download composition** in the same flyout saves the previewed composition. Without the UI, POST `{}` to `$KIBANA/internal/isomer_dashboards/<id>/composition`, then POST its `composition` back to `$KIBANA/internal/isomer_dashboards/draw` with `"format": "png"` or `"pdf"` and the same `screenWidth` (the flyout gzips that body; a composition over 20 MB is refused).

### 2. The page as HTML

In the same flyout, choose **Open as a page**. The view is the dashboard on a 960-pixel page, with each chart as inline SVG, scaled to the screen.

Without the UI:

```sh
curl -fsS -u "$AUTH" -H 'x-elastic-internal-origin: kibana' \
  "$KIBANA/isomer_dashboards/edf84fe0-e1a0-11e7-b6d5-4dc382ef7f5b/view?from=now-7d&to=now" \
  -o logs.html && open logs.html
```

### 3. The lowering matches the converter

```sh
node scripts/jest x-pack/platform/packages/shared/isomer/isomer-lowering
```

The ported `charts-convert` plan snapshots should match as recorded. They were re-recorded where Kibana's behavior differs from `charts-convert`'s: Kibana's auto interval (3 hours for 7 days), terms ties broken by key, and ES|QL column order, and the bindings (official chart nodes, tables, Markdown, Vega, maps and `convertDashboard`) should pass.

### 4. The same drawing in the render service

Run the render service, restart Kibana with `xpack.isomer.renderService.url` and without `serverDraw`, and repeat check 1 with curl. The PDFs should match the forked process's. Stop the service and repeat: the request fails, and Kibana has forked no render process.

The service's own smoke test, against the running service:

```sh
x-pack/platform/plugins/shared/isomer/scripts/render_service/smoke.sh http://localhost:3100 /tmp/isomer-smoke
```

### 5. Agent Builder

- **The tool.** Agent Builder's MCP server at `/api/agent_builder/mcp` exposes `platform.isomer.render_composition`, which validates a composition and renders it to `markdown`, `text`, `slack` or `html`. With server drawing on, `html` carries each chart as inline SVG; a composition downloaded in check 1 is a ready input.
- **Slack.** A response whose composition holds an `xyChart`, `partitionChart`, `metric`, `legacyMetric`, `gauge` or `heatmap` posts each as a PNG, drawn on a 520-pixel page at 2x. With server drawing off they post as text.

## Known gaps

The checks above pass with these gaps. Every panel the export can't draw faithfully says why, by name, in its placeholder. Gaps that are Isomer's or Elastic Charts' to close are in `ISOMER_REQUESTS.md`.

- **Page width.** The PDF follows the screen's width up to a 1,600-pixel grid, but **Open as a page** stays at 960, and there's no one-column layout for phones.
- **Panel styling.** No panel cards on Kibana's recessed page, and no time-range line under the title.
- **Dashboard controls** filter every panel with their on-screen values, but aren't drawn. The flyout warns that unsaved changes won't print.
- **Tag clouds** draw as their summary sentence on the server.
- **Metrics** can run into the chart below them in a PNG, and heatmap legends truncate.
- **Maps** lower every source as Kibana fetches it, over EMS basemaps and boundaries. They refuse H3 hexagons, joins on documents, more than 150 markers, 2,000 cells or 100 arcs, and Kibana tile-map sources. Heatmaps draw as colored geotile cells, not a blurred density. Categorical and custom palettes draw with the nearest ramp, and say so in the outcome's notes.
- **Maps in the render service** draw on the service's own world outlines: boundary files EMS loads in Kibana aren't sent.
- **Vega map mode** follows Kibana's contract over the EMS basemap.
- **Vega data** is pruned to what the static drawing reads. Vega-Lite rows are kept whole, which is faithful but larger. A panel whose pruned data is still over 1,000,000 characters refuses.
- **Map styles**: markers draw as circles, without icons, icon orientation or label halos; by-value line color and label size draw at their defaults. The outcome's notes name each.
- **Lens charts**: a format prefix (eCommerce's `$`), a y-axis bound on one side and a duration format's input unit have no field in the chart nodes, and are named in the outcome's notes.
- **Lens data tables** don't draw `rowHeight` or a column `font`.
- **Hover** never draws: tooltips and hover-only data are left out of static output by design. Results carry a `scope` so hover data can be added later.
- **The tool has no PNG output**, and every `html` result carries Elastic Charts' 36 kB stylesheet.
- **Slack pictures** leave out `vega`, `map` and `tagCloud` nodes, which stay text, and a chart's title, which is only the image's alt text.
- **Memory**: the render process's resident memory is about twice its 256 MB heap cap drawing Flights, and repeated PDFs in one process raise it. Serverless, at 1 GB for Kibana and the process together, can only draw in the render service.
- **`@elastic/charts` is 74.0.0** for every Kibana chart, in the browser too, as Isomer `next` requires. Kibana's Jest resolver ignores `exports`, so the isomer plugin's Jest config maps `@elastic/charts` to its Node build.
- **The render service refuses on a vocabulary digest**, not on the pack versions `next` now stamps on compositions (elastic/isomer#501).
- **Kibana fidelity.** Side by side with Kibana at 1,280 pixels, the export matches its data, order, colors and layout, except: a metric with a progress bar fills its tile where Kibana colors only the bar; a percentage-stacked area leaves an all-empty bucket a gap where Kibana dips to zero; a grouped annotation's count draws as text beside its icon where Kibana draws a filled badge; byte formats print `3.06 MB` for Kibana's `3.06MB`; a missing term prints `-` for Kibana's `(blank)`; and the format prefixes under **Lens charts** are missing.

## Dev tools

All under `x-pack/platform/plugins/shared/isomer/scripts`, and none needs Kibana or Elasticsearch running.

- `render_dashboards.js --exports <dir> --out <dir> [--compare]` draws converted dashboards from JSON through the render process, for Lens comparisons.
- `probe_memory.js --composition <file.isomer.json>` draws one composition over and over through the render process and prints each draw's time and both processes' memory.
