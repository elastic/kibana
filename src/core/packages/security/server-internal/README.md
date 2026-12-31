# @kbn/core-security-server-internal

Plugins use [Core's security contract](/src/core/packages/security/server/src/contracts.ts) without depending directly on the [Security plugin](/x-pack/platform/plugins/shared/security/server/plugin.ts). That plugin registers the delegate once during setup. [SecurityService](src/security_service.ts) adapts it at start. Core also checks [FIPS configuration](src/fips/fips.ts) during setup, before the delegate is available.

## Why this package is separate

Security tests use the [HTTP router mocks](/src/core/packages/http/router-server-internal/mocks.ts). The router project already references the public Security contract. Moving the Security implementation and its tests into the contract package would create a TypeScript project cycle: Security → HTTP router → Security.

## Request scope and plugin scope

In a route, `(await context.core).security` [binds the request](src/security_route_handler_context.ts) to authentication and audit logging. Outside a handler, pass the request to `coreStart.security.authc.getCurrentUser(request)`. The [user and principal](/src/core/packages/security/server/src/authc.ts) answer different questions: a Task Manager request can carry the originating user's identity while `getPrincipal(request)` returns `null`.

Service account workloads belong to a **plugin**. Register the [workload type](src/workload_type_registry.ts) with `core.security.serviceAccounts.registerWorkloadType()` during setup. The [plugin context](/src/core/packages/plugins/server-internal/src/plugin_context.ts) supplies the plugin ID at registration and start. The [scoped service](src/utils/plugin_scoped_service_accounts.ts) rejects workload types that plugin hasn't registered, even if another plugin registered the same name.

## When there's no delegate

The [fallback](src/utils/default_implementation.ts) reports no current user or principal, disables API keys and service accounts, and provides a no-op audit logger. For types with an access policy, Core still applies [object-level security without a principal](src/utils/fail_closed_ols.ts). The [adapter](src/utils/convert_security_api.ts) also uses that fallback when a registered object-level security provider can't scope a particular request.

The [package root](index.ts) is private to Core and platform tools such as the Kibana setup CLI. Tests can import `securityServiceMock`, `auditLoggerMock` and `apiKeysMock` from [`@kbn/core-security-server-internal/mocks`](mocks.ts).
