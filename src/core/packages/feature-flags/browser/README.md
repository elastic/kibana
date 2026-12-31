# @kbn/core-feature-flags-browser

Browser plugins use [`coreStart.featureFlags`](src/types.ts) to follow a rollout as flag values change. In React, `useBooleanValue` reads the current value during render and keeps the subscription stable. Outside React, subscribe to `getBooleanValue$`. Choose a fallback the UI can safely use when the flag is missing or can't be evaluated.

## Why a flag can change after the first render

During `setup`, `getInitialFeatureFlags()` returns the snapshot injected into the page. Don't use it to decide what to render: it omits the separately injected overrides, doesn't track usage and won't update.

The [Core service](src/feature_flags_service.ts) applies those overrides to the snapshot. The [browser provider](src/seeded_ofrep_provider.ts) uses the result until it receives a fresh snapshot from [Kibana's flag endpoint](/src/core/packages/feature-flags/server-internal/src/ofrep_routes.ts). Startup doesn't wait for that request. Subscribers can see a fallback first and the evaluated value later.

Only Core should import the implementation. To inspect evaluations on the page, run `toggleFeatureFlagsHelper()` in the browser console to show the [helper](src/helper/flags_flyout.tsx) button.
