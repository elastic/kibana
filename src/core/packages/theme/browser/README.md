# @kbn/core-theme-browser

Plugins use the public `ThemeServiceStart` contract to observe theme changes. Only the [internal start contract](src/internal_types.ts) exposes `setDarkMode()` to switch modes without reloading the page.

## Entry points

- `@kbn/core-theme-browser`: [Public types](src/types.ts) only: `CoreTheme`, `ThemeServiceSetup` and `ThemeServiceStart`.
- `@kbn/core-theme-browser/internal`: [ThemeService](src/theme_service.ts), `InternalThemeServiceStart`, setup dependencies and system theme detection.
- `@kbn/core-theme-browser/mocks`: `themeServiceMock` for tests.
