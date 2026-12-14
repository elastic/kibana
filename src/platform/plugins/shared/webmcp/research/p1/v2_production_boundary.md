# V2: activation and production boundary — slice 4 evidence

Nov 3, 2026 · Claude (Fable 5.1) with Eyo Okon Eyo · Kibana `feat/webmcp-plugin` at 6fcca9023a1c plus the slice 4 diff · Node v24.22.1 · Rspack 2.1.8 · Chrome 156 with WebMCP enabled, driven by the session's chrome-devtools MCP server

This record covers the packaging layers of V2 (R2). The dev-mode activation cases (dev + opt-in registers; dev without opt-in, unsupported API and plugin-absent paths register nothing) were observed in slices 2 and 3 and are not repeated here.

## Guardrail 1: optimizer integration test (permanent)

`packages/kbn-rspack-optimizer/src/integration_tests/rspack_compile.test.ts`, case "strips a NODE_ENV-guarded dynamic import and its chunk from dist builds only". A fixture plugin's `public/index.ts` runs `import('./dev_only')` inside `if (process.env.NODE_ENV !== 'production')`; `dev_only.ts` carries the marker `KBN_DEV_ONLY_FIXTURE_MARKER_7f3a9c`.

```text
node scripts/jest_integration packages/kbn-rspack-optimizer/src/integration_tests/rspack_compile.test.ts
Tests: 12 passed, 12 total
```

Asserted: dev compile emits the plugin bundle plus a separate async chunk and the marker is present only in the chunk; dist compile emits exactly `devOnlyImportFixturePlugin.plugin.js` and no emitted `.js` file contains the marker. This is the mechanism `use_discover_webmcp_tools.ts` relies on.

## Guardrail 2: Discover lint restriction

> Dec 11, 2026: main replaced ESLint with oxlint (#288625). The override now lives in `.oxlint/restricted_imports.mts` with the same scopes; the oxlint rule also matches dynamic `import()`, so the sanctioned loader `use_discover_webmcp_tools.ts` is exempt from the static-import pattern (the plugin value-import restriction still applies to it). Re-verified with `node scripts/lint`: clean on real code; two injected plugin value imports and one injected static `webmcp` import each flagged.

`.eslintrc.js` override for `src/platform/plugins/shared/discover/**` (tests, mocks and `__mocks__` excluded), rule `@typescript-eslint/no-restricted-imports` with `allowTypeImports: true`:

- any value import of `@kbn/webmcp-plugin` or `@kbn/webmcp-plugin/*` is an error everywhere in Discover;
- any static import matching `**/webmcp` or `**/webmcp/**` is an error outside `discover/public/webmcp/**`.

```text
node scripts/eslint src/platform/plugins/shared/discover/public/webmcp \
  src/platform/plugins/shared/discover/public/application/main/components/single_tab_view \
  src/platform/plugins/shared/discover/public/types.ts src/platform/plugins/shared/discover/public/build_services.ts
→ no eslint errors found (24 files)
```

Proof the rule fires (temporary edit to `use_discover_webmcp_tools.ts`, reverted; the file is unchanged in the commit):

```text
import { defineTool } from '@kbn/webmcp-plugin/public/define_tool';                       → 20:1 error  … restricted … (@typescript-eslint/no-restricted-imports)
import { registerDiscoverTools as staticRegister } from '../../../../webmcp/register_discover_tools'; → 21:1 error  … Discover's public/webmcp/ module is dev-only pilot code …
import { WebmcpPlugin } from '@kbn/webmcp-plugin/public';                                 → 22:1 error  … restricted …
```

The existing `import type { DiscoverToolSnapshot } from '../../../../webmcp/tool_context'` and the dynamic `import()` lint clean.

## Guardrail 3: built-bundle evidence and build task

Build (distribution mode, devOnly plugins excluded as `node scripts/build` does, cache off):

```text
node scripts/build_kibana_platform_plugins --dist --no-dev-only --no-cache --output-root <scratch>/dist-build
→ kibana (Rspack 2.1.8) compiled with 1 warning in 30.22 s (warning: pre-existing maps/non_serializable_instances.ts, unrelated)
output: <scratch>/dist-build/target/public/bundles  (1719 .js files; kibana.bundle.js + chunks/)
```

The same build was repeated with the default output root (`target/public/bundles` in the checkout) to serve the runtime check; results were identical.

Grep (`check_bundles.sh`, kept with the scratch artifacts; the same checks are what the build task runs):

```text
discover chunk files: plugin-discover.41db4a3a.js, plugin-discoverEnhanced…, plugin-discoverShared…, one_discover_shared_deps…
files named *webmcp*:                              0
files named *register_discover_tools*:             0
marker 'discover_get_experiment_state':   files containing it = 0
marker 'discover_run_fixture_query':      files containing it = 0
marker 'webmcp_fixture':                  files containing it = 0
marker 'register_discover_tools':         files containing it = 0
marker 'registerDiscoverTools':           files containing it = 0
marker 'modelContext':                    files containing it = 0
marker 'webmcp' (substring):              files containing it = 4  — see below
metrics.json plugin ids mentioning webmcp: none
```

The four `webmcp` substring hits are not pilot code:

- `chunks/51479…js`, `chunks/2154…js` (Discover main app, two theme variants): the residue of `useDiscoverWebmcpTools` after minification is `let{webmcp:e}=useDiscoverServices(), …, useEffect(()=>{},[e,t])` — an empty effect; no `import(` follows it. The hook's guard became `return` and the guarded branch was dropped from the module graph.
- `chunks/16543…js`: `build_services.ts` passing `webmcp: plugins.webmcp` through (undefined in production; a type-only contract).
- `chunks/vendors-heavy…js`: the worktree directory name (`webmcp-slice4-guardrails-…`) inside a maplibre `file://` path string. Build-location artifact, unrelated.

Build task added: `src/dev/build/tasks/assert_no_dev_only_plugins.ts` (`AssertNoDevOnlyPlugins`), run by `src/dev/build/build_distributables.ts` at the end of the generic-folder tasks, after bundles are built and packages are installed. It fails the build if any devOnly package is present under the build's `node_modules/<name>` or at its source path, or if any `target/public/bundles/**/*.js` contains one of `discover_get_experiment_state`, `discover_run_fixture_query`, `register_discover_tools`, `webmcp_fixture`. Unit test: `node scripts/jest src/dev/build/tasks/assert_no_dev_only_plugins.test.ts` (4 passed). The marker scan was also run directly against both dist outputs above: `[]` for each. Run inside a real distributable build on Dec 10, 2026 (Node v24.22.1):

```text
node scripts/build --skip-archives --skip-os-packages --skip-cdn-assets --skip-docker-contexts --skip-fips-provider --skip-serverless --skip-cloud-dependencies-download
info [  kibana  ] Building distributable versions of Kibana bundles
   │      kibana (Rspack 2.1.8) compiled with 1 warning in 21.02 s     (same pre-existing maplibre warning)
   │ info Brotli-compressing 1719 bundle files...
info [  kibana  ] Verify that no devOnly plugin or dev-only pilot code is baked into the build
   │ info no devOnly packages or dev-only bundle markers found in the build
```

Checked directly on `build/kibana` afterwards: `node_modules/@kbn/discover-plugin` present; `node_modules/@kbn/webmcp-plugin` and `src/platform/plugins/shared/webmcp` absent; no directory named `webmcp*` anywhere in the build; 0 bundle files named `*webmcp*`; 0 bundle files containing any pilot marker. Archives, OS packages, Docker images, CDN assets, FIPS and serverless variants were skipped; they package the same `build/kibana` tree and do not rebuild bundles.

## Guardrail 4: production-built runtime check

Server: the source checkout started without `--dev`, serving the dist bundles above from `target/public/bundles`, with its own config file (port 5699, scratch `path.data`, the repository's dev-mode default Elasticsearch credentials, telemetry off). The user's dev server on 5601 was not touched.

Run A — `webmcp.enabled: true` forced on:

```text
node scripts/kibana --config <scratch>/prod-run/kibana.prod.forced.yml
[FATAL][root] Reason: Unknown configuration key(s): "webmcp.enabled". Check for spelling errors and ensure that expected plugins are installed.
```

Outside dev mode the `webmcp` plugin is not discovered, so nothing owns the key and Kibana refuses to start. The opt-in cannot be forced on a production server; the "opt-in forced on" case therefore reduces to run B.

Run B — same config without the key:

```text
node scripts/kibana --config <scratch>/prod-run/kibana.prod.base.yml
[plugins-system.standard] Setting up [211] plugins: [… discover … discoverEnhanced …]   (no "webmcp" entry; the only log lines containing "webmcp" are the worktree path)
[status] Kibana is now available
```

Chrome (WebMCP enabled, isolated browser context), logged in with the repository's default dev superuser, `http://localhost:5699/app/discover` with the sample ecommerce ES|QL query rendered (2 documents). Evaluated in the page:

```json
{
  "modelContextPresent": true, "modelContextType": "[object ModelContext]",
  "getToolsResult": [], "getToolsLength": 0, "getToolsError": null,
  "pilotGlobals": [], "anyWindowKeyMentioningWebmcp": [],
  "loadedBundleCount": 245, "loadedBundlesMentioningWebmcpOrRegisterTools": [],
  "discoverChunksLoaded": ["chunks/plugin-discover.a338be8b.js", "chunks/plugin-discoverEnhanced.7a88d10c.js", "chunks/plugin-discoverShared.00a9845e.js", "chunks/plugin-discoveries.ead9dfbb.js"],
  "nodeEnvSentinel": "process undefined"
}
```

chrome-devtools MCP `list_webmcp_tools` on the same page: "No WebMCP tools available." Console: one CSP error for an inline script (the MCP server's own injection; Kibana's CSP blocked it; unrelated to the pilot).

So on a production-built Discover page with a WebMCP-capable browser, `document.modelContext` exists (the browser's) but exposes no tools, no pilot global is proposed, and no pilot chunk is requested.

## Limitations

- The runtime check ran the source checkout in production mode against the dist bundles, not an unpacked archive. The build-tree claim (plugin absent from the distributable and from its `node_modules`) was then observed on a real `node scripts/build` output on Dec 10 (above); the tar/zip archives themselves were not produced.
- Dev-mode `document.modelContext` here is Chrome's native object (flag on). The "unsupported API" case is covered by the plugin's adapter unit tests, not by this run.
- Both MCP categories: the native (`list_webmcp_tools`) view was checked; no third-party developer tools were listed either (`list_3p_developer_tools` reported none at page open). The regular MCP route was not separately exercised in production.
