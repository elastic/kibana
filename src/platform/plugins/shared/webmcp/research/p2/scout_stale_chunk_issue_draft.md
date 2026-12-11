# Draft: Kibana issue — two dev-mode Kibana instances on one checkout share `target/public/bundles`, and Scout `start-server` beside `scripts/kibana --dev` serves a mixed bundle

Status: draft, not filed. Target repo: elastic/kibana. Suggested labels: `Team:Operations` (optimizer / dev CLI), `Team:AppEx-DX` (Scout), `bug`.

Supersedes an earlier draft that blamed watch rebuilds inside the Scout server. The sidebar examples
plugin code is not involved; it is simply in the plugin set that exists in only one of the two builds.

---

## Title

Two `--dev` Kibana instances on one checkout write the same `target/public/bundles` (unhashed `kibana.bundle.js`, `chunk-manifest.json`, hot updates); a Scout `start-server` next to `scripts/kibana --dev --run-examples` then serves a mixed bundle and every page fails with `Cannot read properties of undefined (reading 'call')`

## Description

The rspack optimizer writes one output directory per checkout, `target/public/bundles`, and one
persistent cache, `node_modules/.cache/.rspack-cache`. Neither is keyed by Kibana instance, port or
plugin set. When two dev-mode instances run on the same checkout, both optimizers watch the same
sources, both rebuild on the same edit, and both write the same unhashed files:
`kibana.bundle.js`, `kibana.bundle.js.map`, `chunk-manifest.json`, and `kibana.<hash>.hot-update.*`.
Hashed chunk files accumulate side by side (8,154 files in `chunks/` here) and are never cleaned.

The bootstrap renderer re-reads `chunk-manifest.json` on every request in dev and puts every chunk in
its `allChunks` list into the page's `load()` array. It does not intersect that list with the
plugins the serving instance enabled. So a page served by instance A can load, and at bootstrap
execute, plugin chunks that only instance B compiled, against a runtime and shared chunks from
whichever optimizer wrote `kibana.bundle.js` last. When the two builds' module graphs differ, plugin
bootstrap throws `Cannot read properties of undefined (reading 'call')` (the HMR runtime calling a
module factory that is not in the module map), and nothing short of a rebuild that re-aligns the
files fixes it. A cache-bypassing reload does not help.

The common way to get two instances is exactly what Scout UI tests and `@kbn/evals` suites invite:
a developer's `node scripts/kibana --dev --run-examples` on 5601 plus `node scripts/scout.js
start-server …` on 5620, which starts its own `--dev` Kibana (with `--plugin-path` test plugins and
without examples).

## Steps to reproduce

1. `node scripts/kibana --dev --run-examples` (instance A, port 5601). Wait for the build.
2. `node scripts/scout.js start-server --arch stateful --domain classic` (instance B, port 5620).
   Wait for its build. Note its optimizer logs a different plugin count (here 238 plugins, no examples).
3. Edit any file under a plugin both instances compile (we used Discover's `public/`). Both
   optimizers rebuild; the one that finishes last owns `kibana.bundle.js` and `chunk-manifest.json`.
4. Reload a page on instance B.

### Expected

Each instance serves a bundle consistent with its own build.

### Actual

Observed on instance B after step 3, on three separate occasions:

```
Uncaught (in promise) TypeError: Cannot read properties of undefined (reading 'call')
  at  (hot_module_replacement:62:1)
  at <anonymous> (text_input_app.tsx:170:1)
  at  (hot_module_replacement:62:1)
  at ./examples/sidebar_examples/public/counter_app.tsx (plugin-sidebarExamples.0253f73b.js:16:73)
  at  (hot_module_replacement:62:1)
  at <anonymous> (index.ts:15:1)
  ...
  --- Promise.then ---
  at <anonymous> (chunk_prefetch_trigger:7:1)
  at <anonymous> (kibana-unified-entry.js:430:1)
  at  (bootstrap.js:146:11)
```

Instance B never enabled `sidebarExamples` (its `/api/status` lists 252 plugins, none of them
examples), yet its bootstrap executes that plugin's entry: the chunk came from instance A's build via
the shared manifest.

## Evidence from this checkout

- `target/public/bundles/chunks/` holds two hashes of the same Discover chunk written in the same
  minute (`…discover_container_tsx.bca45c01.js` and `….51ee8995.js`, both Nov 3 18:35), one per
  optimizer.
- All 45 `plugin-*Example*` chunks date from Nov 2 19:46, from instance A's build (`examples: true`).
  Instance B's optimizer logged "Unified compilation: 316 bundles (core + 238 plugins …)" and never
  compiles them.
- `kibana.bundle.js` and `chunk-manifest.json` were rewritten at 12:29 today together with a
  `kibana.d1dbc101ad1ba829.hot-update.*` set. Instance B's optimizer log shows no compilation after
  12:03; the writer was instance A. The rewritten entry contains the `sidebarExamples` entry wrapper
  and a chunk map entry `"plugin-sidebarExamples": "0253f73b"`.
- `GET http://localhost:5620/bootstrap.js` on instance B right now lists 292 plugin chunks in
  `load()`, 45 of them example plugins, while `/api/status` on the same instance reports 252 plugins
  and no examples. Instance A reports 301 plugins including 48 examples.
- `bootstrap_renderer.ts` reads `target/public/bundles/chunk-manifest.json` per request in dev
  ("so HMR-triggered recompilations are picked up") and uses `manifest.allChunks` unfiltered.
- The HMR client port is baked into the entry (`__KBN_HMR_PORT__`); the entry on disk says 5678,
  which is instance A's SSE server (instance B's optimizer fell back to an ephemeral port). A page on
  instance B that loads A's entry therefore also subscribes to A's hot updates. Not isolated as a
  separate failure path, but it is the same class of mix.

Whether the page breaks at a given moment depends on which optimizer wrote last and whether the
manifest and the entry come from the same build; the window is every shared edit. That is why it
looked like "Scout breaks after watch rebuilds" and why the examples plugin is always the one in the
trace: it is the whole of the difference between the two plugin sets.

## Environment

Kibana `main` at 88adb2c13ab4 (Nov 3, 2026), macOS 25.6 (arm64), Node v24.22.1, Chrome 156.
Instance A: `node scripts/kibana --dev --run-examples`. Instance B: Scout stateful/classic with
`--serverConfigSet evals_tracing` (`--dev --no-dev-config --plugin-path …` x3).

## Impact

Any Scout or evals workflow run beside a normal dev server on the same checkout is unstable as soon
as a watched file changes; recovery is a Scout restart (3 to 5 minutes, recreates Elasticsearch).
The evals UI on the Scout Kibana shows a runtime error during the broken window although the scores
are already in `.evaluation-scores`.

## Possible directions

- Key the optimizer output directory (and the persistent cache) by instance, e.g. by port or by a
  hash of the effective plugin set, or let Scout pass a distinct `target` directory.
- Make the bootstrap renderer intersect `allChunks` with the plugins the serving instance enabled,
  so a foreign manifest cannot inject chunks.
- Refuse to start a second `--dev` optimizer on a checkout whose output directory is already owned
  by a live optimizer (a lock file next to `kibana.bundle.js`), with a clear message.

## Workaround

Run only one dev-mode Kibana per checkout: stop the personal dev server before `scout.js
start-server` or `node scripts/evals start`, or use a second checkout or worktree for Scout.
