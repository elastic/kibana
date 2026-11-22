# isomerDashboards (demo only)

Exports a saved dashboard as a PDF drawn by Isomer, and as an HTML view. It's in the Dashboard share menu as **Export → PDF (Isomer)**.

- `POST /internal/isomer_dashboards/{id}/pdf` takes `{ timeRange?, screenWidth?, controls? }` and returns the PDF. `screenWidth` is the on-screen dashboard's width, so a map draws the area Kibana showed.
- `POST /internal/isomer_dashboards/{id}/composition` takes the same body and returns `{ composition }` as a download: the composition the PDF draws, which Agent Builder's `render_composition` tool accepts. The flyout's **Download composition** saves it.
- `POST /internal/isomer_dashboards/draw` takes `{ composition, format: 'png' | 'pdf', title? }` and draws that composition, reading nothing. The flyout previews the page with it, then prints the composition it previewed.
- `GET /isomer_dashboards/{id}/view?from&to&controls` returns the HTML view. A browser opens it in a tab, so it's an HTTP resource (`http.resources`), not an internal route, which `server.restrictInternalApis` would refuse without `x-elastic-internal-origin`.

The routes export the dashboard and its references with the requesting user's saved objects client. They lower it with `@kbn/isomer-lowering`, running its ES|QL and searches as that user, and draw it as the charts pack's `grid` with the `isomer` plugin's `getDrawing()`, on the pack's 960-pixel page. That needs `xpack.isomer.charts.serverDraw: true`.

A `grid` only stacks into one column when its host gives it a width, which neither `html` nor `snapshot` can, so the view is the same page, scaled to the screen.

This is a separate plugin because `dashboard` is an OSS plugin and can't depend on the x-pack `isomer` plugin. Where the export lives for real (D3) is Presentation's call.
