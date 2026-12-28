# @kbn/core-http-resources-server

Use `core.http.resources.register` in server setup for a GET route that serves a page or asset. The [registrar](src/http_resources_service.ts) extends the normal response factory with document helpers and excludes these routes from OpenAPI by default. Use the regular router for a JSON API.

`response.renderCoreApp()` passes the request and its UI Settings clients to [Rendering](/src/core/packages/rendering/server-internal/src/rendering_service.tsx). The response keeps cookies from both the renderer and the handler.

For a page such as login, `renderAnonymousCoreApp()` uses UI Settings defaults and omits user storage. Rendering alone doesn't make a plugin available on an anonymous page. Set `plugin.enabledOnAnonymousPages` in `kibana.jsonc` and register the path with [core.http.anonymousPaths.register](/src/core/packages/http/browser/src/anonymous_paths_service.ts) during browser setup. The [rendering helpers](src/types.ts) don't configure route authentication.

The [package root](index.ts) exports the public types. Core uses [`/internal`](internal.ts); tests can import `httpResourcesMock` from [`@kbn/core-http-resources-server/mocks`](mocks.ts).
