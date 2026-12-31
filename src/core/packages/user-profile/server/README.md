# @kbn/core-user-profile-server

Server plugins use [`coreStart.userProfile`](src/service.ts) to look up the profile associated with a request. A user can be authenticated without having a profile, for example when authenticating through a proxy. Handle `null` from both `getCurrent` and `getCurrentProfileId`.

In a route, `(await context.core).userProfile` [binds the request](src/user_profile_route_handler_context.ts) for you. Elsewhere, pass the request explicitly. Use `getCurrentProfileId` if you only need the identifier. `getCurrent` returns user information but omits application data unless you specify a `dataPath` within the `kibana` namespace.

For user pickers, `suggest` matches profiles by name. To limit results to users who can perform an action in a space, supply `requiredPrivileges` with the space ID. Without it, the service doesn't filter matches by privilege.

Only [Security](/x-pack/platform/plugins/shared/security/server/plugin.ts) should register a delegate during `setup`. The [service](src/user_profile_service.ts) rejects a second registration. If no delegate is present at `start`, the [fallback](src/utils/default_implementation.ts) returns `null` for the current profile and empty lists for searches.
