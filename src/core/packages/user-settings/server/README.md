# @kbn/core-user-settings-server

User Settings reads personal preferences from the `userSettings` section of the current user's profile. Core uses them when rendering a page. The [plugin setup contract](types.ts) is empty. Plugins that need profile data should use [User Profile](/src/core/packages/user-profile/server/README.md) at `start`.

The [service](src/user_settings_service.ts) exposes `getUserSettings(request)` to Core during `setup`, but the [server](/src/core/packages/root/server-internal/src/server.ts) only connects it to User Profile at `start`. Before then, or when there's no profile, the method returns no dark mode or locale preference and defaults `rememberSelectedSpace` to `true`.

`space_default` and `system` mean different things. The service maps `space_default` to `undefined` so [Rendering](/src/core/packages/rendering/server-internal/src/rendering_service.tsx) uses the space's `theme:darkMode` setting. It preserves `system` so the [browser theme](/src/core/packages/theme/browser/README.md) can follow the operating system. A `kibana.yml` override of `theme:darkMode` takes precedence over the profile.
