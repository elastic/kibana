# @kbn/core-root-browser

[`__kbnBootstrap__`](src/kbn_bootstrap.ts) reads `kbn-injected-metadata` from the [server-rendered page](/src/core/packages/rendering/server-internal/README.md). It prepares translations and checks that both `sessionStorage` and `localStorage` are writable. A storage failure replaces the page with a reload prompt before `CoreSystem` exists. If translations fail to load but storage works, bootstrap reports the error through [Fatal Errors](/src/core/packages/fatal-errors/browser/README.md) after setup, before start.

## When the page is ready

[CoreSystem](src/core_system.ts) sets up Core services before [plugin setup](/src/core/packages/plugins/browser-internal/README.md). It then starts the services and plugins, clears the loading markup from the body, attaches the Core UI, notification and overlay targets, and asks [Rendering](/src/core/packages/rendering/browser/src/rendering_service.tsx) to mount the layout.

Don't append UI directly to the body during plugin start: clearing the loading markup removes it. Register an [application mount](/src/core/packages/lifecycle/browser/README.md) during setup instead.

`CoreSystem.start()` doesn't wait for an app to open. The legacy `Loaded Kibana` event fires separately when `currentAppId$` first emits a nonempty app ID.

Core imports `__kbnBootstrap__` and `CoreSystem` from [`@kbn/core-root-browser/internal`](internal.ts). The package root has no public exports.
