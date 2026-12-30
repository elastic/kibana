# @kbn/core-chrome-browser-internal-types

Internal type definitions for the Chrome service: `InternalChromeSetup` and `InternalChromeStart`.

`InternalChromeStart` extends the public `ChromeStart` with internal-only APIs consumed by chrome UI components (e.g. `getBadge$()`, `getHeaderBanner$()`, `getBreadcrumbsAppendExtensionsWithBadges$()`, `project.*`). Plugins should use `ChromeStart` from `@kbn/core-chrome-browser` instead.

## Why this package is separate

Chrome uses `browser-components`, which needs the internal Chrome contracts. Defining those contracts in `browser-internal` would make the implementation and components depend on each other. `browser-context` and `browser-mocks` can also reference these types without loading the service.

## Exports

| Export | Description |
|---|---|
| `InternalChromeSetup` | Type alias for `ChromeSetup` (reserved for future internal extensions) |
| `InternalChromeStart` | Extends `ChromeStart` with internal observable APIs and `project` sub-API |
