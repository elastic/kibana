# @kbn/core-notifications-browser-internal

This package contains the implementation and internal types for core's browser-side notifications service.

## Why this package is separate

[Rendering](../../rendering/browser/src/rendering_service.tsx) imports `NotificationsStart` from `@kbn/core-notifications-browser`. In the other direction, [ToastsService](src/toasts/toasts_service.tsx) uses `RenderingService.addContext` to render the global toast list. Moving the implementation into the contract package would create a TypeScript project cycle with `@kbn/core-rendering-browser`.
