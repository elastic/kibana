# Isomer

Hosts Kibana's shared Isomer runtime with its primitive packs. The server-only plugin is always enabled and registers no routes, saved objects, or UI.

Its start contract carries `getRuntime()`, which resolves a `createKibanaIsomerRuntime` with `@kbn/isomer-components`' `componentsPack` and `@elastic/isomer-primitives-charts`' `chartsPack`. Kibana's process registers no chart engine, so there a chart node renders as its summary and data table on every surface, and as text in Slack. The runtime keeps the SDK's input budget rather than the larger one the charts pack declares. Primitive schemas stay in memory for the life of the process once built, so the runtime and its packs load on the first call rather than at startup, and every later call shares that runtime. Call `getRuntime()` when a request needs it, not during `setup` or `start`.

## Server drawing

With `xpack.isomer.charts.serverDraw: true` (off by default), `getDrawing()` resolves `drawHtml`, which renders a composition on the `html` surface with its charts drawn by Elastic Charts (`@elastic/isomer-charts-elastic/node`), and the stylesheet they need. Without it, `getDrawing()` rejects.

Every drawing happens in a forked render process, the only code that loads the chart engine; a `no-restricted-imports` rule in `.oxlint/restricted_imports.mts` keeps everything else from importing it. The process starts on the first draw, draws one composition at a time under a 256 MB heap cap, and exits after a minute idle. A draw rejects when the process dies or takes over a minute, and the next draw starts a new process. A composition it can't draw rejects without restarting it. Once eight draws are running or waiting, the next rejects as busy.
