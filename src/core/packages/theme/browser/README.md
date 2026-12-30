# @kbn/core-theme-browser

Plugins observe theme changes through `ThemeServiceStart`. Only the [internal start contract](src/internal_types.ts) exposes `setDarkMode()`, which switches modes without reloading the page or persisting the change.
