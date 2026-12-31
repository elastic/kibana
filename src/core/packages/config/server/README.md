# @kbn/core-config-server

The [Kibana server](/src/core/packages/root/server/src/server.ts) waits for plugin discovery before [validating configuration](src/ensure_valid_configuration.ts). A key can be unknown because the plugin that declares it is missing, even if the spelling is correct.

Preboot validates without logging deprecations unless `core.lifecycle.disablePreboot` is `true`, in which case it skips this check. Setup always validates the current configuration and reports deprecations.

The unknown-key check ignores paths under `dev.` and `elastic.apm.`. If strict validation fails during setup, the [Serverless workaround](/src/core/packages/root/server/src/core_config.ts) `core.enableStripUnknownConfigWorkaround` lets Kibana retry with unknown keys stripped. It is off by default and does not apply during preboot.

## Testing a configuration change

Use `@kbn/core-config-server/test_helpers` to [apply a deprecation provider](test_helpers.ts) without starting Kibana. Pass just the plugin's settings to `getDeprecationsFor`: it nests them under `path` for you. For a provider that reads from the root, pass the whole configuration to `getDeprecationsForGlobalSettings`.

Check both what the operator sees (`messages` and `levels`) and what Kibana will read (`migrated`). For example, the [CORS tests](src/deprecation/core_deprecations.test.ts) check that `server.cors: true` produces a warning and becomes `server.cors.enabled: true`, while the new form produces no warning.
