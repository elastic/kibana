# @kbn/core-ui-settings-browser

Read Advanced Settings through `core.settings`. Use `client` for the current space and `globalClient` for values shared across spaces. These are [separate registrations](/src/core/packages/ui-settings/server/README.md), not a lookup chain.

## Runtime entries vs full definitions

[SettingsService](src/settings_service.ts) seeds both clients from the page's bootstrap payload during setup and returns the same clients at start. On `SettingsStart`, each `IUiSettingsClient` reads and writes values. Its runtime state pairs each `UiSettingsRuntimeEntry` (default value, type and operational flags) with any user-provided value. Display metadata is separate.

### When you only need runtime values

`settings.client.get(key)` reads synchronously. Subscribe to `settings.client.get$(key)` for the current value followed by changes. Neither [read](src/ui_settings_client_common.ts) fetches metadata. For the actual light or dark mode, subscribe to [core.theme.theme$](/src/core/packages/theme/browser/src/types.ts) instead: the user's preference can differ from the space setting.

### When you need full definitions

For field labels, descriptions, categories and select options, use `settings.metadata` (`IUiSettingsMetadataClient`). It returns the [registered definitions](src/types.ts) without their server-side validation schemas. Merge them with the runtime state **from the same scope**:

```ts
import { mergeSettingDefinitions, normalizeSettings } from '@kbn/management-settings-utilities';

const definitions = await settings.metadata.getAll('namespace');
const merged = mergeSettingDefinitions(definitions, settings.client.getAll());
const normalized = normalizeSettings(merged);
```

For global settings, pair `'global'` with `settings.globalClient.getAll()`. The [metadata client](src/ui_settings_metadata_client.ts) calls `GET /internal/kibana/settings/metadata` or `GET /internal/kibana/global_settings/metadata` on demand. Handle loading and errors, or use `@kbn/management-settings-hooks` as in the [settings application guide](/src/platform/packages/shared/kbn-management/settings/application/README.md).

In tests, use `settingsServiceMock.createStartContract()` from [the browser mocks](mocks.ts) to stub the runtime clients and metadata independently.
