/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { MOCK_SERVICES_HOST } from './docker_utils.mjs';

export const fallbackConfigCase = (name, extraYaml, expectedReason, opts = {}) => ({
  name,
  kind: 'fallback',
  profile: opts.profile ?? 'es',
  esScenario: opts.esScenario ?? 'ok',
  extraYaml,
  expectedReason,
  extraArgs: opts.extraArgs ?? [],
  extraEnv: opts.extraEnv ?? {},
  directBinKibana: opts.directBinKibana ?? false,
  customManifestFixture: opts.customManifestFixture,
  mountKeystore: opts.mountKeystore ?? false,
  tlsYaml: opts.tlsYaml,
  esHosts: opts.esHosts,
  forbiddenSecrets: opts.forbiddenSecrets ?? [],
});

export const buildOverrideFallbackScenarios = () => [
  fallbackConfigCase(
    'fallback_deprecated_case',
    'xpack.case.enabled: false',
    'deprecated_enablement_alias_configured'
  ),
  fallbackConfigCase(
    'fallback_deprecated_monitoring',
    'xpack.monitoring.enabled: false',
    'deprecated_enablement_alias_configured'
  ),
  fallbackConfigCase(
    'fallback_deprecated_digital_experience',
    'xpack.digital_experience.enabled: false',
    'deprecated_enablement_alias_configured'
  ),
  fallbackConfigCase(
    'fallback_deprecated_cloud_full_story',
    'xpack.cloud.full_story.enabled: false',
    'deprecated_enablement_alias_configured'
  ),
  fallbackConfigCase(
    'fallback_deprecated_telemetry_bool',
    'telemetry.enabled: false',
    'deprecated_enablement_alias_configured'
  ),
  fallbackConfigCase(
    'fallback_deprecated_telemetry_string',
    'telemetry.enabled: "FALSE"',
    'deprecated_enablement_alias_configured'
  ),
  fallbackConfigCase(
    'fallback_migrations_skip',
    'migrations.skip: true',
    'migrations_skip_enabled'
  ),
  fallbackConfigCase(
    'fallback_migrations_algorithm_v2',
    'migrations.algorithm: v2',
    'unsupported_migrations_algorithm'
  ),
  fallbackConfigCase(
    'fallback_migrations_discard_unknown',
    'migrations.discardUnknownObjects: true',
    'migrations_discard_objects_configured'
  ),
  fallbackConfigCase(
    'fallback_migrations_discard_corrupt',
    'migrations.discardCorruptObjects: true',
    'migrations_discard_objects_configured'
  ),
  fallbackConfigCase(
    'fallback_migrations_zdt_run_on_roles',
    'migrations.zdt.runOnRoles: ["ui"]',
    'migrations_zdt_run_on_roles_excluded'
  ),
  fallbackConfigCase(
    'fallback_plugins_initialize_false',
    'plugins.initialize: false',
    'plugins_initialize_disabled'
  ),
  fallbackConfigCase(
    'fallback_plugins_force_enable_all',
    'plugins.forceEnableAllPlugins: true',
    'plugins_force_enable_all'
  ),
  fallbackConfigCase(
    'fallback_plugins_paths',
    'plugins.paths: ["/tmp"]',
    'plugins_paths_configured'
  ),
  fallbackConfigCase(
    'fallback_plugins_invalid_groups',
    'plugins.allowlistPluginGroups: ["not_a_valid_group"]',
    'invalid_allowlist_plugin_groups'
  ),
  fallbackConfigCase('fallback_cli_plugin_path', '', 'disallowed_cli_flag', {
    extraArgs: ['--plugin-path=/tmp'],
  }),
  fallbackConfigCase('fallback_cli_oss', '', 'disallowed_cli_flag', {
    extraArgs: ['--oss'],
  }),
  fallbackConfigCase(
    'fallback_so_access_control_false',
    'savedObjects.enableAccessControl: false',
    'saved_objects_access_control_disabled'
  ),
  fallbackConfigCase(
    'fallback_es_skip_startup_check',
    'elasticsearch.skipStartupConnectionCheck: true',
    'elasticsearch_skip_startup_connection_check'
  ),
  fallbackConfigCase(
    'fallback_es_always_present_cert',
    'elasticsearch.ssl.alwaysPresentCertificate: true',
    'elasticsearch_ssl_always_present_certificate'
  ),
  fallbackConfigCase('fallback_env_kibana_index', '', 'legacy_kibana_index_configured', {
    extraEnv: { KIBANA_INDEX: '.custom_kibana' },
  }),
  fallbackConfigCase(
    'fallback_config_kibana_index',
    'kibana.index: ".custom_kibana"',
    'legacy_kibana_index_configured'
  ),
  fallbackConfigCase(
    'fallback_strip_unknown_config',
    'core.enableStripUnknownConfigWorkaround: true',
    'strip_unknown_config_workaround_enabled'
  ),
  fallbackConfigCase('fallback_cli_subcommand_profiler', '', 'unsupported_subcommand', {
    directBinKibana: true,
    extraArgs: ['profiler'],
  }),
  fallbackConfigCase('fallback_cli_help_flag', '', 'help_or_version_flag', {
    extraArgs: ['-h'],
  }),
  fallbackConfigCase('fallback_cli_version_flag', '', 'help_or_version_flag', {
    extraArgs: ['-V'],
  }),
  fallbackConfigCase('fallback_password_protected_keystore', '', 'password_protected_keystore', {
    mountKeystore: true,
  }),
  fallbackConfigCase('fallback_corrupt_manifest', '', 'invalid_manifest', {
    customManifestFixture: 'corrupt-manifest.json',
  }),
  fallbackConfigCase(
    'fallback_schema_mismatch_manifest',
    '',
    'unsupported_manifest_schema_version',
    { customManifestFixture: 'bad-schema-manifest.json' }
  ),
  fallbackConfigCase('fallback_stale_manifest_version', '', 'manifest_version_mismatch', {
    customManifestFixture: 'stale-version-manifest.json',
  }),
  fallbackConfigCase('fallback_stale_manifest_sha', '', 'manifest_commit_sha_mismatch', {
    customManifestFixture: 'stale-sha-manifest.json',
  }),
  fallbackConfigCase(
    'fallback_non_allowlisted_security_enabled',
    'xpack.securitySolution.enabled: false',
    'non_allowlisted_plugin_enablement_override'
  ),
  fallbackConfigCase(
    'fallback_non_allowlisted_uptime_enabled',
    'xpack.uptime.enabled: false',
    'non_allowlisted_plugin_enablement_override'
  ),
  fallbackConfigCase('fallback_cli_ambiguous_flag_swallow', '', 'ambiguous_cli_option_value', {
    extraArgs: ['--foo', '--migrations.skip=true'],
  }),
  fallbackConfigCase('fallback_es_untrusted_ca', '', 'elasticsearch_request_failed', {
    tlsYaml: [
      'elasticsearch.ssl.verificationMode: full',
      'elasticsearch.ssl.certificateAuthorities: /fixtures/certs/untrusted-ca.crt',
    ].join('\n'),
  }),
  fallbackConfigCase(
    'fallback_es_http_401_redaction',
    'elasticsearch.serviceAccountToken: SUPER_SECRET_SA_TOKEN_987654',
    'elasticsearch_request_failed',
    {
      esScenario: 'http_401',
      forbiddenSecrets: ['SUPER_SECRET_SA_TOKEN_987654', 'MY_SECRET_PASS_1234'],
    }
  ),
  fallbackConfigCase('fallback_es_connection_refused', '', 'elasticsearch_request_failed', {
    esHosts: [`https://${MOCK_SERVICES_HOST}:19999`],
  }),
];
