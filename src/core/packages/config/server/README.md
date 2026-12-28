# @kbn/core-config-server

The [Kibana server](/src/core/packages/root/server/src/server.ts) waits for plugin discovery before [validating configuration](src/ensure_valid_configuration.ts). A key can be unknown because the plugin that declares it is missing, even if the spelling is correct.

Preboot checks the configuration without logging deprecations. Setup checks it again because the configuration may have changed, and reports deprecations then.

## Testing a configuration change

Use `@kbn/core-config-server/test_helpers` to [apply a deprecation provider](test_helpers.ts) without starting Kibana. Pass just the plugin's settings to `getDeprecationsFor`: it nests them under `path` for you. For a provider that reads from the root, pass the whole configuration to `getDeprecationsForGlobalSettings`.

Check both what the operator sees (`messages` and `levels`) and what Kibana will read (`migrated`). For example, the [CORS tests](src/deprecation/core_deprecations.test.ts) check that `server.cors: true` produces a warning and becomes `server.cors.enabled: true`, while the new form produces no warning.
