# @kbn/core-custom-branding-browser

Subscribe to `core.customBranding.customBranding$` during setup or start to get the logos and page title the [server](../server/README.md) selected for this page. [CustomBrandingService](src/custom_branding_service.ts) replays the values from [injected metadata](/src/core/packages/injected-metadata/browser/README.md). It doesn't watch for settings changes. Reload the page to pick them up.

`hasCustomBranding$` tells the [app router](/src/core/packages/application/browser-internal/src/ui/app_router.tsx) when to use a plain loading spinner. It checks whether the branding object has any keys, so a custom page title alone is enough. Favicons only affect the initial HTML and don't count toward this check.

The [package root](index.ts) exports the public contract types. Core uses [`/internal`](internal.ts); tests can import `customBrandingServiceMock` from [`@kbn/core-custom-branding-browser/mocks`](mocks.ts).
