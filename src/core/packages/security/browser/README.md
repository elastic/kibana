# @kbn/core-security-browser

Use `await coreStart.security.authc.getCurrentUser()` to identify the signed-in user. The [browser contract](src/authc.ts) rejects when there's no authenticated user. The [server contract](/src/core/packages/security/server/src/authc.ts) takes a request and can return `null` instead.

For [service accounts](src/service_accounts.ts), `isEnabled()` tells you whether the environment supports them. `canCreate()` tells you whether to offer creation to this user. The server still enforces access.

The [Security plugin](/x-pack/platform/plugins/shared/security/public/plugin.tsx) registers the implementation once during setup. Without a delegate, [SecurityService](src/security_service.ts) logs a warning at start and uses a [fallback](src/utils/default_implementation.ts): current-user lookup rejects and service accounts are disabled.

The [package root](index.ts) exports only public types. Core loads the service through [`/internal`](internal.ts). Tests can import `securityServiceMock` from [`@kbn/core-security-browser/mocks`](mocks.ts).
