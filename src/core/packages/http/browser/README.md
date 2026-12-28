# @kbn/core-http-browser

Pass a Kibana path such as `/api/my_plugin/items` to `core.http.get` without the space or server base path. [Fetch](src/fetch.ts) prepends the base path, adds Kibana's headers and combines per-request `context` with the [current execution context](/src/core/packages/execution-context/browser/README.md). Use the `version` option for a versioned route; `kbn-` headers are reserved.

The [client](src/http_contract.ts) normally resolves to the parsed body. Set `asResponse: true` to inspect status and headers as well. To read the stream yourself, also set `rawResponse: true`; without `asResponse` that option throws.

[HttpService](src/http_service.ts) keeps the same client from setup through start. `core.http.intercept()` affects other callers too, so keep the removal callback and invoke it when the interceptor is no longer needed. [Request hooks](src/intercept.ts) run in reverse registration order and response hooks in registration order. When an interceptor chain stops with `HttpInterceptHaltError`, `fetch` leaves the caller's promise pending rather than rejecting it.

The [package root](index.ts) exports the public types and utilities. Core uses [`/internal`](internal.ts); tests can import `httpServiceMock` and `createHttpFetchError` from [`@kbn/core-http-browser/mocks`](mocks.ts).
