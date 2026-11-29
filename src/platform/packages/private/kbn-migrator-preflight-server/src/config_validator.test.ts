/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { validatePreflightConfig } from './config_validator';
import { createBaseValidConfig, createTestManifest } from './test_helpers';

describe('validatePreflightConfig', () => {
  const manifest = createTestManifest();

  it.each(['es', 'oblt', 'security', 'vectordb'] as const)(
    'accepts valid serverless "%s" migrator config',
    (mode) => {
      const result = validatePreflightConfig({
        config: createBaseValidConfig({
          serverless: mode,
          plugins: { allowlistPluginGroups: ['platform', 'search'] },
          migrations: {
            algorithm: 'zdt',
            skip: false,
            allowWipTypes: [],
            zdt: { runOnRoles: ['migrator', 'ui'] },
          },
          savedObjects: { enableAccessControl: true },
        }),
        manifest,
        env: {},
      });

      expect(result).toEqual({
        ok: true,
        serverlessMode: mode,
        allowlistPluginGroups: ['platform', 'search'],
      });
    }
  );

  it.each([
    ['missing node.roles', { node: {} }, 'invalid_node_roles'],
    ['wildcard node.roles', { node: { roles: ['*'] } }, 'invalid_node_roles'],
    ['ui role', { node: { roles: ['ui'] } }, 'invalid_node_roles'],
    ['background_tasks role', { node: { roles: ['background_tasks'] } }, 'invalid_node_roles'],
    ['multi-role migrator+ui', { node: { roles: ['migrator', 'ui'] } }, 'invalid_node_roles'],
    [
      'duplicate migrator role',
      { node: { roles: ['migrator', 'migrator'] } },
      'invalid_node_roles',
    ],
    ['non-array node.roles', { node: { roles: 'migrator' } }, 'invalid_node_roles'],
    ['missing serverless', { serverless: undefined }, 'invalid_serverless_mode'],
    ['unsupported serverless profile', { serverless: 'stateful' }, 'invalid_serverless_mode'],
    [
      'invalid allowlistPluginGroups entry',
      { plugins: { allowlistPluginGroups: ['not-a-group'] } },
      'invalid_allowlist_plugin_groups',
    ],
    [
      'non-array allowlistPluginGroups',
      { plugins: { allowlistPluginGroups: 'platform' } },
      'invalid_allowlist_plugin_groups',
    ],
    [
      'non-zdt migrations.algorithm',
      { migrations: { algorithm: 'v2' } },
      'unsupported_migrations_algorithm',
    ],
    ['missing migrations.algorithm', { migrations: {} }, 'unsupported_migrations_algorithm'],
    [
      'migrations.skip true',
      { migrations: { algorithm: 'zdt', skip: true } },
      'migrations_skip_enabled',
    ],
    [
      'migrations.discardUnknownObjects set',
      { migrations: { algorithm: 'zdt', discardUnknownObjects: true } },
      'migrations_discard_objects_configured',
    ],
    [
      'migrations.discardUnknownObjects false',
      { migrations: { algorithm: 'zdt', discardUnknownObjects: false } },
      'migrations_discard_objects_configured',
    ],
    [
      'migrations.discardCorruptObjects set',
      { migrations: { algorithm: 'zdt', discardCorruptObjects: true } },
      'migrations_discard_objects_configured',
    ],
    [
      'migrations.zdt.runOnRoles excludes migrator',
      { migrations: { algorithm: 'zdt', zdt: { runOnRoles: ['ui'] } } },
      'migrations_zdt_run_on_roles_excluded',
    ],
    [
      'migrations.zdt.runOnRoles non-array',
      { migrations: { algorithm: 'zdt', zdt: { runOnRoles: 'migrator' } } },
      'migrations_zdt_run_on_roles_excluded',
    ],
    [
      'migrations.allowWipTypes non-empty',
      { migrations: { algorithm: 'zdt', allowWipTypes: ['foo'] } },
      'migrations_allow_wip_types_configured',
    ],
    [
      'migrations.allowWipTypes non-array',
      { migrations: { algorithm: 'zdt', allowWipTypes: 'foo' } },
      'migrations_allow_wip_types_configured',
    ],
    ['plugins.initialize false', { plugins: { initialize: false } }, 'plugins_initialize_disabled'],
    [
      'plugins.forceEnableAllPlugins true',
      { plugins: { forceEnableAllPlugins: true } },
      'plugins_force_enable_all',
    ],
    [
      'plugins.paths non-empty',
      { plugins: { paths: ['/tmp/custom-plugin'] } },
      'plugins_paths_configured',
    ],
    [
      'plugins.paths non-array',
      { plugins: { paths: '/tmp/custom-plugin' } },
      'plugins_paths_configured',
    ],
    [
      'savedObjects.enableAccessControl false',
      { savedObjects: { enableAccessControl: false } },
      'saved_objects_access_control_disabled',
    ],
    [
      'elasticsearch.skipStartupConnectionCheck true',
      { elasticsearch: { skipStartupConnectionCheck: true } },
      'elasticsearch_skip_startup_connection_check',
    ],
    [
      'elasticsearch.ssl.alwaysPresentCertificate true',
      { elasticsearch: { ssl: { alwaysPresentCertificate: true } } },
      'elasticsearch_ssl_always_present_certificate',
    ],
    ['kibana.index set', { kibana: { index: '.kibana_custom' } }, 'legacy_kibana_index_configured'],
    [
      'core.enableStripUnknownConfigWorkaround true',
      { core: { enableStripUnknownConfigWorkaround: true } },
      'strip_unknown_config_workaround_enabled',
    ],
  ])('fails closed on %s', (_label, overrides, expectedReason) => {
    const result = validatePreflightConfig({
      config: createBaseValidConfig(overrides),
      manifest,
      env: {},
    });
    expect(result).toMatchObject({ ok: false, reason: expectedReason });
  });

  it('fails closed when KIBANA_INDEX env var is set', () => {
    const result = validatePreflightConfig({
      config: createBaseValidConfig(),
      manifest,
      env: { KIBANA_INDEX: '.kibana_legacy' },
    });
    expect(result).toMatchObject({ ok: false, reason: 'legacy_kibana_index_configured' });
  });

  it('handles all conditionalPredicates match modes', () => {
    expect(
      validatePreflightConfig({
        config: createBaseValidConfig({
          xpack: { infra: { featureFlags: { metricsExplorerEnabled: true } } },
        }),
        manifest,
        env: {},
      })
    ).toMatchObject({ ok: false, reason: 'conditional_registration_predicate_triggered' });

    expect(
      validatePreflightConfig({
        config: createBaseValidConfig({
          xpack: {
            securitySolution: {
              enableExperimental: ['disable:responseActionsScriptLibraryManagement'],
            },
          },
        }),
        manifest,
        env: {},
      })
    ).toMatchObject({ ok: false, reason: 'conditional_registration_predicate_triggered' });

    expect(
      validatePreflightConfig({
        config: createBaseValidConfig({
          xpack: { securitySolution: { enableExperimental: 'not-an-array' } },
        }),
        manifest,
        env: {},
      })
    ).toMatchObject({ ok: false, reason: 'conditional_registration_predicate_triggered' });

    expect(
      validatePreflightConfig({
        config: createBaseValidConfig({ xpack: { evals: { mode: 'dev' } } }),
        manifest,
        env: {},
      })
    ).toMatchObject({ ok: false, reason: 'conditional_registration_predicate_triggered' });

    expect(
      validatePreflightConfig({
        config: createBaseValidConfig({
          xpack: {
            infra: { featureFlags: { metricsExplorerEnabled: false } },
            securitySolution: { enableExperimental: ['unrelated'] },
            evals: { mode: 'runtime' },
          },
        }),
        manifest,
        env: {},
      })
    ).toMatchObject({ ok: true });
  });

  it('fails closed when both fromNamespace and toNamespace of appliedEnablementAliases exist', () => {
    expect(
      validatePreflightConfig({
        config: createBaseValidConfig({
          xpack: {
            uptime: { enabled: false },
            synthetics: { someOtherSetting: 1 },
          },
        }),
        manifest,
        env: {},
      })
    ).toMatchObject({ ok: false, reason: 'enablement_alias_namespace_conflict' });

    expect(
      validatePreflightConfig({
        config: createBaseValidConfig({
          xpack: { uptime: { enabled: false } },
        }),
        manifest,
        env: {},
      })
    ).toMatchObject({ ok: true });
  });

  it.each([
    ['rename enabled', { xpack: { legacyPlugin: { enabled: false } } }],
    ['rename namespace', { xpack: { oldNs: { enabled: true } } }],
    ['unused enabled', { xpack: { removedPlugin: { enabled: false } } }],
    ['custom defined', { xpack: { cloud: { full_story: { enabled: true } } } }],
    ['custom false boolean', { telemetry: { enabled: false } }],
    ['custom string "false"', { telemetry: { enabled: 'false' } }],
    ['custom string "FALSE"', { telemetry: { enabled: 'FALSE' } }],
  ])('fails closed on deprecated enablement alias (%s)', (_label, overrides) => {
    const result = validatePreflightConfig({
      config: createBaseValidConfig(overrides),
      manifest,
      env: {},
    });
    expect(result).toMatchObject({ ok: false, reason: 'deprecated_enablement_alias_configured' });
  });

  it('allows telemetry.enabled true', () => {
    expect(
      validatePreflightConfig({
        config: createBaseValidConfig({ telemetry: { enabled: true } }),
        manifest,
        env: {},
      })
    ).toMatchObject({ ok: true });
  });
});
