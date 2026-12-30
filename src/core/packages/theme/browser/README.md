# @kbn/core-theme-browser

Plugins subscribe to [`theme$`](src/types.ts) to get the current theme name and light or dark mode, then receive changes.

When [rendering the page](/src/core/packages/rendering/server-internal/src/rendering_service.tsx), Kibana uses the user's profile preference over the space's `theme:darkMode` setting unless `kibana.yml` overrides it. In `system` mode, Kibana follows the browser's color preference.

[Chrome](/src/core/packages/chrome/browser-internal/src/side_effects/sync_color_mode.ts) watches for changes and calls the [internal](src/internal_types.ts) `setDarkMode()` method. This updates the page without a reload but doesn't save the preference.
