# Isomer

Hosts Kibana's shared Isomer runtime with its primitive packs. The server-only plugin is always enabled and registers no routes, saved objects, or UI.

Its start contract carries `getRuntime()`, which resolves a `createKibanaIsomerRuntime` with the components pack (`@kbn/isomer-components`), the Vega pack (`@kbn/isomer-primitives-vega`), the published charts pack (`@elastic/isomer-primitives-charts`), and the maps pack (`@kbn/isomer-primitives-maps`). Charts render as their summaries and data tables. Primitive schemas stay in memory for the life of the process once built, so the runtime and its packs load on the first call rather than at startup, and every later call shares that runtime. Call `getRuntime()` when a request needs it, not during `setup` or `start`.

## Drawing charts on the server

```yaml
xpack.isomer.charts.serverDraw: true
```

The start contract's `getDrawing()` resolves `drawHtml`, `drawPng` and `drawPdf` (a one-page PDF the frame's size), and rejects unless this setting is on. `html` carries each chart as drawn, and `snapshot` is rasterized to a PNG or written to a PDF by takumi. A chart takes its size from the render context: the box a container such as `grid` gives it, else its own size spec.

Every drawing happens in a forked render process (`server/render_host`), never in Kibana's own:

- `server/render_host/child/` is that process. It alone loads Elastic Charts' headless `renderChart` (`@elastic/isomer-charts-elastic/node`) and takumi; `server/import_boundary.test.ts` fails if any other Kibana code imports them.
- The process is forked when the plugin starts and stays up, under a V8 heap cap (256 MB) and a 2 MB semi-space, which keeps its resident memory closer to its live heap. It draws one composition at a time.
- On Linux the process runs glibc's allocator with two arenas and an early trim (`MALLOC_ARENA_MAX=2`, `MALLOC_TRIM_THRESHOLD_=131072`, unless Kibana's environment sets them), and raises its own `oom_score_adj` to 1000: at a container's memory limit the kernel kills it, failing one draw, before Kibana.
- A draw rejects if the process dies, runs out of memory or takes over a minute, and the next draw forks a new process. Callers turn the rejection into text.
- The process keeps the markup of the charts it drew last (8 million characters), keyed by the chart's Scene, which carries its size, so a dashboard previewed and then exported draws its charts once.

## Drawing in the render service

```yaml
xpack.isomer.renderService.url: http://localhost:3000
```

With this setting, `getDrawing()` draws in the Isomer render service (`scripts/render_service`): each draw is the render host's message (`{ format, composition, options }`, with `html`, `png` or `pdf`), posted to `POST /v1/render-composition` with the vocabulary digest of this runtime's packs (`server/vocabulary.ts`), which the service checks before it draws. A saturated or draining answer is retried until `xpack.isomer.renderService.timeoutMs`.

- With `serverDraw` off, Kibana draws nothing and forks nothing: a draw rejects when the service is down, refuses it or runs out of time, and callers turn the rejection into text.
- With `serverDraw` also on, the forked process draws whenever the service is unavailable or renders another vocabulary. It is forked on that first draw, not at start, and exits when idle. A request the service rejected on its merits is not retried locally.
- Boundary files EMS loads in Kibana are not sent: the service draws maps on its own world outlines.

## Dev tools

- `scripts/render_dashboards.js` draws converted dashboards through the plugin's render process: each as a `grid` of its panels, written as a self-contained HTML page and a 2x PNG. With `--compare` it also diffs each drawn panel against its Lens reference.
- `scripts/probe_memory.js` draws one composition (`*.isomer.json` from the dashboard export's composition route) over and over through the render process, and prints each draw's wall time, the render process's resident memory and its high-water mark, and the calling process's resident memory: `--format png|pdf|html`, `--runs`, `--width`, `--scale`, `--heap-mb`, `--semi-space-mb`, and `--fresh` for a new render process each run.
- `ISOMER_MEMORY_PROBE=1` in the render process's environment (`probe_memory.js --stages`) logs one line per drawing to stderr: live heap and external memory after a forced GC at each stage, the peak RSS across the draw, and what remains after. Set it to a `.log` file name to append each record as JSON under `data/` as well.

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
