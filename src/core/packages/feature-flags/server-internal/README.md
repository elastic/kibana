# @kbn/core-feature-flags-server-internal

The server evaluates rollout flags using OpenFeature. Only Core should import this implementation. Plugins use the [public contracts](/src/core/packages/feature-flags/server/src/contracts.ts).

For a long-running service, subscribe to `coreStart.featureFlags.getBooleanValue$` to follow changes. For a single decision in a route, await `getBooleanValue` on `(await context.core).featureFlags`. The [route handler context](src/feature_flags_request_handler_context.ts) exposes one-shot reads that aren't on the plugin start contract. Both use the same evaluation context: `appendContext` changes it for the whole server, not just the current request.

## Why this package is separate

The Feature Flags service uses `InternalHttpServiceSetup` from `@kbn/core-http-server-internal`. HTTP already depends on the public `@kbn/core-feature-flags-server` contract. Moving this implementation into that contract package would create a TypeScript project cycle between Feature Flags and HTTP.

## Where the value comes from

The [service](src/feature_flags_service.ts) checks runtime overrides first, then `feature_flags.overrides` in `kibana.yml`. Either bypasses the provider. Otherwise the provider evaluates the flag with the supplied fallback. A runtime override takes effect immediately on the node that writes it; other nodes pick it up when they poll the saved object.

Registering the provider in `setup` is separate from supplying the browser snapshot. `setInitialFeatureFlagsGetter` supplies the values for both [page rendering](/src/core/packages/rendering/server-internal/src/rendering_service.tsx) and [subsequent browser requests](src/ofrep_routes.ts). If the getter fails during rendering, Core uses an empty snapshot so the page can still load.
