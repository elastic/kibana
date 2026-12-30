# @kbn/core-theme-browser

[ThemeService](src/theme_service.ts) exposes the active theme and handles live color mode changes.
The public entry exports types only. Core uses `/internal` for the service and
its extended start contract. Use `/mocks` for test doubles.
