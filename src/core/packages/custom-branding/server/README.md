# @kbn/core-custom-branding-server

Custom branding lets Kibana show a deployment's logo, page title and favicons before the browser app starts, including on the login page.

During setup, the [Custom Branding plugin](/x-pack/platform/plugins/private/custom_branding/server/plugin.ts) registers a function that reads global UI settings when the license permits. [Core](src/custom_branding_service.ts) accepts only one registration and only calls a provider registered under the plugin name `customBranding`. A second registration throws.

**`getBrandingFor` is on the setup contract but rejects calls before start.** [Rendering](/src/core/packages/rendering/server-internal/src/rendering_service.tsx) calls it at page render time with the request and an `unauthenticated` flag. If the provider is missing or the lookup fails, rendering falls back to the defaults.

The [HTML template](/src/core/packages/rendering/server-internal/src/views/template.tsx) uses the logo, title and favicons immediately. Rendering passes only `logo`, `customizedLogo` and `pageTitle` to the [browser service](/src/core/packages/custom-branding/browser/README.md).

The [package root](index.ts) exports the public contract types. Core uses [`/internal`](internal.ts); tests can import `customBrandingServiceMock` from [`@kbn/core-custom-branding-server/mocks`](mocks.ts).
