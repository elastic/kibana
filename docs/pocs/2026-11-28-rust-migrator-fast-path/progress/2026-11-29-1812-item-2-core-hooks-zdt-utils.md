# Item 2 Progress: Core Hooks & Shared Pure ZDT Utilities

- **Status:** PASS

## Files Changed

### Part A: Owning Plugin Attribution on Saved Object Types
- `src/core/packages/saved-objects/base-server-internal/src/saved_objects_type_registry.ts` (extended `ISavedObjectTypeRegistryInternal` and `SavedObjectTypeRegistry` with optional `pluginName` on `registerType` and `getTypeOwner`)
- `src/core/packages/saved-objects/base-server-internal/src/saved_objects_type_registry.test.ts` (added `getTypeOwner` unit tests)
- `src/core/packages/saved-objects/base-server-mocks/src/saved_objects_type_registry.mock.ts` (added `getTypeOwner: jest.fn()`)
- `src/core/packages/saved-objects/server-internal/src/object_types/registration.ts` (passed `'core'` owner when registering core types)
- `src/core/packages/saved-objects/server-internal/src/object_types/registration.test.ts` (updated assertion for `'core'` owner)
- `src/core/packages/saved-objects/server-internal/src/saved_objects_service.ts` (added `registerPluginType` and narrowed `getTypeRegistry` to `ISavedObjectTypeRegistryInternal` on `InternalSavedObjectsServiceSetup`)
- `src/core/packages/saved-objects/server-internal/src/saved_objects_service.test.ts` (added `registerPluginType` unit tests)
- `src/core/packages/saved-objects/server-mocks/src/saved_objects_service.mock.ts` (added `registerPluginType: jest.fn()`)
- `src/core/packages/plugins/server-internal/src/plugin_context.ts` (wrapped `savedObjects.registerType` to call `deps.savedObjects.registerPluginType(plugin.name, type)`)
- `src/core/packages/plugins/server-internal/src/plugin_context.test.ts` (added test verifying plugin owner attribution on `savedObjects.registerType`)

### Part B: Discovered Plugin Metadata, Isolated `enabled` Probing & Deprecation Capture
- `src/core/packages/plugins/server-internal/src/plugin.ts` (added optional `group?: ModuleGroup` to `PluginWrapper`)
- `src/core/packages/plugins/server-internal/src/discovery/plugins_discovery.ts` (passed `group: pkg.group` for repo package plugins)
- `src/core/packages/plugins/server-internal/src/discovery/plugins_discovery.test.ts` (added test for `PluginWrapper.group` preservation)
- `src/core/packages/plugins/server-internal/src/plugin_metadata_inspector.ts` (new cohesive module for isolated Serverless `enabled` sub-schema probing and cross-plugin filtered deprecation capture)
- `src/core/packages/plugins/server-internal/src/plugin_metadata_inspector.test.ts` (new comprehensive unit tests for probing and deprecations)
- `src/core/packages/plugins/server-internal/src/plugins_service.ts` (retained all discovered plugins in `handleDiscoveredPlugins` and exposed `getDiscoveredPluginsMetadata()`)
- `src/core/packages/plugins/server-internal/src/plugins_service.test.ts` (added test covering disabled, preboot, standard plugins and `forceEnableAllPlugins` independence)
- `src/core/packages/plugins/server-internal/src/index.ts` & `src/core/packages/plugins/server-internal/index.ts` (exported `DiscoveredPluginMetadata`, `PluginEnablementDeprecation`, `DiscoveredPluginsMetadata`)
- `src/core/packages/plugins/server-mocks/src/plugins_service.mock.ts` (added `getDiscoveredPluginsMetadata: jest.fn()`)
- `src/core/packages/root/server-internal/src/server.ts` (exposed `Server.getDiscoveredPluginsMetadata()`)
- `src/core/packages/root/server-internal/src/server.test.ts` (added delegation unit test)
- `src/core/packages/root/server-internal/src/root/index.ts` (exposed `Root.getDiscoveredPluginsMetadata()`)
- `src/core/packages/root/server-internal/src/root/index.test.mocks.ts` (added `getDiscoveredPluginsMetadata: jest.fn()`)
- `src/core/packages/root/server-internal/src/root/index.test.ts` (added delegation unit test)
- `src/core/packages/root/server-internal/src/index.ts` & `src/core/packages/root/server-internal/index.ts` (re-exported metadata types)

### Part C: Pure Saved Objects ZDT & Version Utilities in `@kbn/core-saved-objects-utils-server`
- `src/core/packages/saved-objects/utils-server/src/mappings_types.ts` (new pure mapping types module)
- `src/core/packages/saved-objects/utils-server/src/model_version.ts` & `model_version.test.ts` (new pure model version constants, types, helpers, and tests)
- `src/core/packages/saved-objects/utils-server/src/zdt_utils.ts` & `zdt_utils.test.ts` (new pure ZDT, root mapping, and plain-JS `getAliases` helpers and tests)
- `src/core/packages/saved-objects/utils-server/index.ts` (exported all moved types and helpers)
- `src/core/packages/saved-objects/base-server-internal/src/mappings/types.ts` (re-exported moved mapping types)
- `src/core/packages/saved-objects/base-server-internal/src/model_version/constants.ts` (re-exported moved constants)
- `src/core/packages/saved-objects/base-server-internal/src/model_version/version_map.ts` (re-exported `VirtualVersion`, `VirtualVersionMap`)
- `src/core/packages/saved-objects/base-server-internal/src/model_version/conversion.ts` (re-exported `modelVersionToVirtualVersion`, `assertValidModelVersion`, `assertValidVirtualVersion`)
- `src/core/packages/saved-objects/base-server-internal/src/model_version/version_compare.ts` (re-exported `compareVirtualVersions` and related types)
- `src/core/packages/saved-objects/base-server-internal/src/model_version/model_version_from_mappings.ts` (re-exported `getVirtualVersionsFromMappings`, `getVirtualVersionsFromMappingMeta`, and opts types)
- `src/core/packages/saved-objects/migration-server-internal/src/core/build_active_mappings.ts` (re-exported `getBaseMappings`)
- `src/core/packages/saved-objects/migration-server-internal/src/core/compare_mappings.ts` (re-exported `getUpdatedRootFields`)
- `src/core/packages/saved-objects/migration-server-internal/src/zdt/utils/check_index_algorithm.ts` (re-exported `checkIndexCurrentAlgorithm`, `CheckCurrentAlgorithmResult`)
- `src/core/packages/saved-objects/migration-server-internal/src/zdt/utils/get_current_index.ts` (re-exported `getCurrentIndex`)
- `src/core/packages/saved-objects/migration-server-internal/src/model/helpers.ts` (re-exported `Aliases`, `MultipleIndicesPerAlias`; wrapped plain-JS `getAliases` into `fp-ts` `Either`)

## Decisions Not Dictated by Spec
- In `plugin_metadata_inspector.ts`, probed the extracted `enabled` Joi schema directly via `enabledSchema.validate(value, { context, presence: 'required' })` instead of calling `Type.validate()` inside `try/catch`, which matches `Type.validate()` semantics identically without using exceptions for control flow and works uniformly for both `ObjectType` props and `_ids._byKey` fallback schemas.
- Added `buildFlavor: 'serverless'` alongside `dev: false, prod: true, serverless: true, dist: true` in the Serverless validation context so any schema inspecting `contextRef('buildFlavor')` evaluates consistently with Serverless production.
- Sorted `DiscoveredPluginsMetadata.plugins` by `id` and `enablementDeprecations` by a canonical ASCII key (`kind:scope:from:to` / `kind:scope:path`) and omitted the `group` property when `plugin.group` is `undefined` for deterministic serialization.
- Structured the moved pure utilities in `utils-server/src/` across three small focused files (`mappings_types.ts`, `model_version.ts`, `zdt_utils.ts`) to stay well under the ~300 line guideline.

## Verification Checks Run
1. Scoped TypeScript type checks (all exited 0):
   - `node scripts/type_check --project src/core/packages/saved-objects/utils-server/tsconfig.json` (0 errors, 0.8s)
   - `node scripts/type_check --project src/core/packages/saved-objects/base-server-internal/tsconfig.json` (0 errors, 0.3s)
   - `node scripts/type_check --project src/core/packages/saved-objects/base-server-mocks/tsconfig.json` (0 errors, 0.2s)
   - `node scripts/type_check --project src/core/packages/saved-objects/migration-server-internal/tsconfig.json` (0 errors, 13.2s)
   - `node scripts/type_check --project src/core/packages/saved-objects/server-internal/tsconfig.json` (0 errors, 2.0s)
   - `node scripts/type_check --project src/core/packages/saved-objects/server-mocks/tsconfig.json` (0 errors, 1.0s)
   - `node scripts/type_check --project src/core/packages/plugins/server-internal/tsconfig.json` (0 errors, 1.9s)
   - `node scripts/type_check --project src/core/packages/plugins/server-mocks/tsconfig.json` (0 errors, 1.5s)
   - `node scripts/type_check --project src/core/packages/root/server-internal/tsconfig.json` (0 errors, 2.4s)
2. Jest unit test suites (all exited 0):
   - `node scripts/jest src/core/packages/saved-objects/utils-server`: 5 suites passed, 49 tests passed
   - `node scripts/jest src/core/packages/saved-objects/base-server-internal`: 23 suites passed, 306 tests passed, 60 snapshots passed
   - `node scripts/jest src/core/packages/saved-objects/migration-server-internal`: 96 suites passed, 758 passed (1 pre-existing todo), 85 snapshots passed
   - `node scripts/jest src/core/packages/saved-objects/server-internal`: 6 suites passed, 110 tests passed, 16 snapshots passed
   - `node scripts/jest src/core/packages/plugins/server-internal`: 18 suites passed, 238 tests passed, 52 snapshots passed
   - `node scripts/jest src/core/packages/root/server-internal`: 3 suites passed, 50 tests passed, 5 snapshots passed
3. ESLint across all 44 new and modified files (exited 0):
   - `node scripts/eslint <44 files>`: oxlint passed all 44 files, 0 eslint errors, 0 warnings.

## Issues
None.

## Pattern Notes
Nothing.
