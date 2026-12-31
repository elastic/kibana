# @kbn/core-ui-settings-server

[Advanced Settings](/docs/extend/tutorials/ui-settings.md) are shared by everyone in a space or across all spaces. For a preference each person can change independently, use [User Storage](/src/core/packages/user-storage/README.md#deciding-between-advanced-settings-and-user-storage).

## How a setting reaches the browser

1. In server `setup`, call `core.uiSettings.register` for a space setting or `registerGlobal` for a global one. Supply the default and validation schema. [UiSettingsService](src/ui_settings_service.ts) rejects duplicate keys within a scope at registration. At start it applies any allowlist, checks definitions and validates configured overrides. Keys outside the allowlist become strictly read-only, not absent.
2. In a route, use `(await context.core).uiSettings.client` or `.globalClient`. [Both clients](src/ui_settings_route_handler_context.ts) use the request's Saved Objects client, even for global values. Outside a handler, pass a scoped Saved Objects client to the matching [start factory](src/ui_settings_contracts.ts).
3. [Rendering](/src/core/packages/rendering/server-internal/src/rendering_service.tsx) sends runtime values in the page. [Settings forms](/src/core/packages/ui-settings/browser/README.md#when-you-need-full-definitions) fetch display metadata separately.

If a value can't be edited, check `uiSettings.overrides` or `uiSettings.globalOverrides` in `kibana.yml`. For example, an override of `theme:darkMode` takes precedence even over the user's profile preference. To test registration without starting Core, use `uiSettingsServiceMock` from [the server mocks](mocks.ts).
