# Draft: Kibana issue — Scout dev server serves a stale `plugin-sidebarExamples` chunk after watch rebuilds

Status: draft, not filed. Target repo: elastic/kibana. Suggested labels: `Team:AppEx-DX` (Scout), `Team:Operations` (optimizer), `bug`, `Feature:Scout`.

---

## Title

Scout `start-server`: after an optimizer watch rebuild, Kibana serves a stale `plugin-sidebarExamples` chunk and every page fails with `Cannot read properties of undefined (reading 'call')` until the server is restarted

## Description

`node scripts/scout.js start-server` runs Kibana in dev mode, so the optimizer stays in watch mode and rebuilds when a plugin source file changes. After such a rebuild, the browser bundle is inconsistent: the `plugin-sidebarExamples` chunk that the page loads no longer matches the shared chunks' module ids, and plugin bootstrap throws on every page load. A cache-bypassing reload does not help, and neither does touching a file to force another rebuild. Only restarting the Scout server (and so the optimizer) produces a consistent bundle again.

This makes a long-lived Scout server unusable for any workflow that edits plugin code between test runs, which is exactly what `@kbn/evals` suites and Scout UI tests do during development.

## Steps to reproduce

1. `node scripts/scout.js start-server --arch stateful --domain classic --serverConfigSet evals_tracing` (any config set; the point is dev mode with the examples plugins loaded).
2. Wait for Kibana to be ready and open any app, e.g. `/app/discover`. It renders.
3. Edit a source file in a plugin the optimizer watches (in our case files under `src/platform/plugins/shared/discover/public/`), save, and wait for the optimizer to report the rebuild.
4. Reload the page.

### Expected

The page loads with the rebuilt bundle.

### Actual

Every page fails during plugin bootstrap. Console:

```
Uncaught (in promise) TypeError: Cannot read properties of undefined (reading 'call')
  at  (hot_module_replacement:62:1)
  at <anonymous> (text_input_app.tsx:170:1)
  at  (hot_module_replacement:62:1)
  at ./examples/sidebar_examples/public/counter_app.tsx (plugin-sidebarExamples.<hash>.js:16:73)
  at  (hot_module_replacement:62:1)
  at <anonymous> (index.ts:15:1)
  at  (hot_module_replacement:62:1)
  at <anonymous> (counter_app.tsx:208:1)
  at  (hot_module_replacement:62:1)
  at <anonymous> (index.ts:17:1)
  --- Promise.then ---
  at <anonymous> (chunk_prefetch_trigger:7:1)
  at <anonymous> (kibana-unified-entry.js:430:1)
  at  (bootstrap.js:146:11)
```

The failing module is in `examples/sidebar_examples`, which was not edited. The `reading 'call'` is the rspack runtime calling a module factory that is `undefined` in the module map, which is what happens when a chunk built against one module-id table is loaded next to shared chunks built against another.

Once in this state:

- a hard reload (cache bypass) reproduces the error;
- editing another file to force a further rebuild reproduces the error with a new chunk hash;
- restarting `scout.js start-server` fixes it, until the next watch rebuild.

## Environment

- Kibana `main` at 88adb2c13ab4 (Nov 3, 2026), macOS 25.6 (arm64), Node v24.22.1, Chrome 156.
- Reproduced three times in one session, each time after a Discover edit while the Scout server was up. Observed with the Scout stateful/classic target; not tried with serverless.
- A plain `node scripts/kibana --dev --run-examples` on the same checkout stayed usable through the same Discover edits during the same days, but we did not test it side by side, so we cannot say whether the difference is in how Scout launches Kibana (`--no-dev-config`, `--plugin-path` for the test plugins) or in something else.

## Impact

Any workflow that keeps a Scout server up while editing plugin code needs a server restart after each rebuild, which on this machine costs 3 to 5 minutes and recreates Elasticsearch. For `@kbn/evals` it also means the evals UI on the Scout Kibana is unreachable ("runtime error" on the experiments page) until the restart, even though the scores are already in the `.evaluation-scores` data stream.

## Possible directions

- If the Scout launch is meant to be stable for the life of the server, disable optimizer watch mode for `start-server` (build once, serve static), or expose a flag to do so.
- Otherwise, find out why the `sidebarExamples` chunk is not rebuilt or invalidated with the shared chunks on a rebuild; the module-id mismatch points at chunk caching across rebuilds.

## Workaround

Restart the Scout server after any plugin edit, or make all code edits before starting it.
