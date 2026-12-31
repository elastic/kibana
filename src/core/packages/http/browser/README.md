# @kbn/core-http-browser

Pass the route path to `core.http.get('/api/my_plugin/items')`. [Fetch](src/fetch.ts) prepends the server base path and space prefix by default. Calling `core.http.basePath.prepend` first would add them twice. Use `prepend` when building a link yourself, or `prependBasePath: false` when the request path already includes the prefix.

Fetch adds Kibana's headers and combines per-request `context` with the [current execution context](/src/core/packages/execution-context/browser/README.md). Use the `version` option for a versioned route; `kbn-` headers are reserved.

The [client](src/http_contract.ts) normally resolves to the parsed body. Set `asResponse: true` to inspect status and headers as well. To read the stream yourself, also set `rawResponse: true`; without `asResponse` that option throws.

[HttpService](src/http_service.ts) reads the base path and space ID from the page's injected metadata during setup. Start returns the same client, so interceptors installed during setup still apply. [Changing spaces](src/http_contract.ts) loads a new page.

`core.http.intercept()` affects other callers too, so keep the removal callback and invoke it when the interceptor is no longer needed. [Request hooks](src/intercept.ts) run in reverse registration order and response hooks in registration order. When an interceptor chain stops with `HttpInterceptHaltError`, `fetch` leaves the caller's promise pending rather than rejecting it.

The [package root](index.ts) exports the public types and utilities. Core uses [`/internal`](internal.ts).

## Testing requests

Use `httpServiceMock` and `createHttpFetchError` from [`@kbn/core-http-browser/mocks`](mocks.ts) to [stub a response](src/http_service.mock.ts). To exercise URL construction or interceptors, use [`setup()`](test_helpers.ts) from `@kbn/core-http-browser/test_helpers` and stub `window.fetch`. The helper runs the real client with mocked dependencies.

To simulate a space, configure `injectedMetadata.getBasePath` and `injectedMetadata.getSpaceId` in the callback passed to `setup`. That callback replaces the default one, and changing the mock after setup won't change the client's base path. Call `httpService.stop()` during teardown.
