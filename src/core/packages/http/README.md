# HTTP

A browser plugin calls [`core.http.get()`](/src/core/packages/http/browser/README.md) with a Kibana path. A server plugin registers that path on the router it gets from `core.http.createRouter()` during setup.

The [server contract](/src/core/packages/http/server/src/http_contract.ts) describes what plugins can register. Core uses the [internal contract](/src/core/packages/http/server-internal/src/internal_http_contract.ts) to associate each router with its plugin. In the [plugin setup context](/src/core/packages/plugins/server-internal/src/plugin_context.ts), `createRouter()` and `resources.register()` share that router.

## Following a route

1. [HttpService](/src/core/packages/http/server-internal/src/http_service.ts) registers the plugin's router with [HttpServer](/src/core/packages/http/server-internal/src/http_server.ts). The main server installs the collected routes on Hapi before listening. [Preboot](/src/core/packages/http/server-internal/README.md) can also register routes after its listener starts.
2. [Router](/src/core/packages/http/router-server-internal/src/router.ts) wraps the handler with the plugin's context and passes it to [buildRoute](/src/core/packages/http/router-server-internal/src/route.ts). On dispatch, the route validates the incoming request and calls the wrapped handler with a [Kibana request](/src/core/packages/http/router-server-internal/src/request/request.ts) and [response factory](/src/core/packages/http/router-server-internal/src/response/response.ts).
3. The [context container](/src/core/packages/http/server-internal/src/context/context_container.ts) decides [which providers the handler can use](/src/core/packages/http/server-internal/README.md#handler-context). One of them supplies [Core's request-scoped services](/src/core/packages/http/request-handler-context-server/README.md) when the handler awaits `context.core`.
4. The handler returns a Kibana response. The [adapter](/src/core/packages/http/router-server-internal/src/response/response_adapter.ts) translates it back to Hapi. For a route that boots the browser app, see [HTTP Resources](/src/core/packages/http/resources-server/README.md).

The [public router types](/src/core/packages/http/server/src/router) hide Hapi details such as [socket handling](/src/core/packages/http/router-server-internal/src/request/socket.ts). The HTTP server calls the [OpenAPI generator](/src/platform/packages/shared/kbn-router-to-openapispec), which also depends on the router. Keeping the router separate avoids a circular dependency.

To test a handler in isolation, use `mockRouter.createKibanaRequest()` and `mockRouter.createResponseFactory()` from the [router mocks](/src/core/packages/http/router-server-internal/mocks.ts). See the [HTTP integration tests](/src/core/packages/core/server/integration_tests/http) for behavior that depends on Hapi or server startup.
