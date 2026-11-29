/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  MOCK_ES_MTLS_PORT,
  MOCK_ES_PORT,
  MOCK_OTLP_PORT,
  MOCK_SERVICES_HOST,
} from './docker_utils.mjs';
import {
  buildOverrideFallbackScenarios,
  fallbackConfigCase,
} from './fallback_override_scenarios.mjs';

export const buildBaseKibanaYaml = ({
  profile = 'es',
  esHosts = [`https://${MOCK_SERVICES_HOST}:${MOCK_ES_PORT}`],
  tlsYaml = [
    'elasticsearch.ssl.verificationMode: full',
    'elasticsearch.ssl.certificateAuthorities: /fixtures/certs/ca.crt',
  ].join('\n'),
  otlpProtocol = 'http',
  extraYaml = '',
} = {}) =>
  `${[
    `serverless: ${profile}`,
    'elasticsearch.hosts:',
    ...esHosts.map((host) => `  - ${host}`),
    tlsYaml,
    'telemetry.metrics.enabled: true',
    'telemetry.metrics.exporters:',
    `  - ${otlpProtocol}:`,
    `      url: http://${MOCK_SERVICES_HOST}:${MOCK_OTLP_PORT}/v1/metrics`,
    'elastic.apm:',
    '  serviceName: kibana-migrator',
    '  environment: production',
    '  globalLabels:',
    '    project_id: test-project-123',
    extraYaml,
  ]
    .filter((line) => line.length > 0)
    .join('\n')}\n`;

const fallbackEsScenarioCase = (name, esScenario, expectedReason) => ({
  name,
  kind: 'fallback',
  profile: 'es',
  esScenario,
  expectedReason,
});

export const buildParityScenarios = () => [
  { name: 'noop_es', kind: 'noop', profile: 'es', esScenario: 'ok' },
  { name: 'noop_oblt_complete', kind: 'noop', profile: 'oblt', esScenario: 'ok' },
  {
    name: 'noop_oblt_logs_essentials',
    kind: 'noop',
    profile: 'oblt',
    tier: 'logs_essentials',
    esScenario: 'disabled_and_removed_meta',
    extraYaml: [
      'pricing.tiers.products:',
      '  - name: observability',
      '    tier: logs_essentials',
    ].join('\n'),
  },
  { name: 'noop_security', kind: 'noop', profile: 'security', esScenario: 'ok' },
  {
    name: 'noop_security_otlp_proto',
    kind: 'noop',
    profile: 'security',
    esScenario: 'ok',
    otlpProtocol: 'proto',
  },
  { name: 'noop_vectordb', kind: 'noop', profile: 'vectordb', esScenario: 'ok' },
  {
    name: 'noop_same_version_rollback',
    kind: 'noop',
    profile: 'es',
    esScenario: 'same_version_rollback',
  },
  {
    name: 'noop_legacy_pre_10_clamped',
    kind: 'noop',
    profile: 'es',
    esScenario: 'legacy_pre_10_clamped',
  },
  {
    name: 'noop_pkcs12_and_host_failover',
    kind: 'noop',
    profile: 'es',
    esScenario: 'ok',
    esHosts: [
      `https://${MOCK_SERVICES_HOST}:19999`,
      `https://${MOCK_SERVICES_HOST}:${MOCK_ES_MTLS_PORT}`,
    ],
    tlsYaml: [
      'elasticsearch.ssl.verificationMode: full',
      'elasticsearch.ssl.keystore.path: /fixtures/certs/client.p12',
      'elasticsearch.ssl.keystore.password: clientpass',
      'elasticsearch.ssl.truststore.path: /fixtures/certs/truststore.p12',
      'elasticsearch.ssl.truststore.password: trustpass',
    ].join('\n'),
  },
  fallbackEsScenarioCase(
    'fallback_lagged_doc_version',
    'lagged_doc_version',
    'doc_version_mismatch'
  ),
  fallbackEsScenarioCase(
    'fallback_mapping_mismatch',
    'mapping_mismatch',
    'mapping_version_mismatch'
  ),
  fallbackEsScenarioCase('fallback_schema_rollback', 'schema_rollback', 'version_rollback'),
  fallbackEsScenarioCase('fallback_root_field_drift', 'root_field_drift', 'root_mapping_drift'),
  fallbackEsScenarioCase('fallback_missing_index', 'missing_index', 'missing_index'),
  fallbackEsScenarioCase(
    'fallback_missing_global_alias',
    'missing_global_alias',
    'missing_global_alias'
  ),
  fallbackEsScenarioCase(
    'fallback_missing_version_alias',
    'missing_version_alias',
    'missing_version_alias'
  ),
  fallbackEsScenarioCase('fallback_alias_collision', 'alias_collision', 'alias_collision'),
  fallbackEsScenarioCase('fallback_v2_index', 'v2_index', 'non_zdt_algorithm'),
  fallbackEsScenarioCase('fallback_v2_partial_index', 'v2_partial_index', 'non_zdt_algorithm'),
  fallbackEsScenarioCase('fallback_unknown_algo_index', 'unknown_algo_index', 'non_zdt_algorithm'),
  fallbackEsScenarioCase(
    'fallback_converting_documents',
    'converting_documents',
    'converting_documents'
  ),
  fallbackEsScenarioCase(
    'fallback_unknown_stored_type_mapping',
    'unknown_stored_type_mapping',
    'unknown_stored_type'
  ),
  fallbackEsScenarioCase(
    'fallback_unknown_stored_type_doc',
    'unknown_stored_type_doc',
    'unknown_stored_type'
  ),
  fallbackConfigCase('fallback_active_wip_type', '', 'active_wip_type', {
    customManifestFixture: 'wip-manifest.json',
  }),
  fallbackConfigCase(
    'fallback_migrations_allow_wip_types',
    'migrations.allowWipTypes: ["config"]',
    'migrations_allow_wip_types_configured'
  ),
  fallbackConfigCase(
    'fallback_cond_infra_metrics_explorer',
    'xpack.infra.featureFlags.metricsExplorerEnabled: true',
    'conditional_registration_predicate_triggered',
    { profile: 'oblt' }
  ),
  fallbackConfigCase(
    'fallback_cond_streams_canvas',
    'xpack.streams.canvas.enabled: true',
    'conditional_registration_predicate_triggered',
    { profile: 'oblt' }
  ),
  fallbackConfigCase(
    'fallback_cond_security_response_actions',
    'xpack.securitySolution.enableExperimental: ["disable:responseActionsScriptLibraryManagement"]',
    'conditional_registration_predicate_triggered',
    { profile: 'security' }
  ),
  fallbackConfigCase(
    'fallback_cond_evals_mode_full',
    'xpack.evals.mode: full',
    'conditional_registration_predicate_triggered',
    { profile: 'oblt' }
  ),
  fallbackConfigCase(
    'fallback_cond_mitre_managed_source',
    'xpack.mitreAttack.managedSourceEnabled: false',
    'conditional_registration_predicate_triggered',
    { profile: 'security' }
  ),
  fallbackConfigCase(
    'fallback_disallowed_spaces_enabled',
    'xpack.spaces.enabled: false',
    'disallowed_plugin_enablement_override'
  ),
  fallbackConfigCase(
    'fallback_disallowed_mitre_enabled',
    'xpack.mitreAttack.enabled: false',
    'disallowed_plugin_enablement_override',
    { profile: 'security' }
  ),
  fallbackConfigCase(
    'fallback_namespace_conflict_uptime_synthetics',
    'xpack.synthetics.enabled: true',
    'enablement_alias_namespace_conflict',
    { profile: 'oblt' }
  ),
  ...buildOverrideFallbackScenarios(),
  {
    name: 'bypass_toggle_unset',
    kind: 'bypass',
    fastPathEnv: undefined,
    nodeRoles: '["migrator"]',
  },
  { name: 'bypass_toggle_false', kind: 'bypass', fastPathEnv: 'false', nodeRoles: '["migrator"]' },
  {
    name: 'bypass_missing_manifest',
    kind: 'bypass',
    fastPathEnv: 'true',
    nodeRoles: '["migrator"]',
    manifestPathOverride: '/fixtures/does-not-exist.json',
  },
  { name: 'bypass_role_ui', kind: 'bypass', fastPathEnv: 'true', nodeRoles: '["ui"]' },
  {
    name: 'bypass_role_background_tasks',
    kind: 'bypass',
    fastPathEnv: 'true',
    nodeRoles: '["background_tasks"]',
  },
  {
    name: 'bypass_role_multi_env',
    kind: 'bypass',
    fastPathEnv: 'true',
    nodeRoles: '["migrator","ui"]',
  },
  fallbackConfigCase(
    'fallback_role_multi_kibana_yml',
    'node.roles: ["migrator", "ui"]',
    'invalid_node_roles',
    { directBinKibana: true }
  ),
  fallbackConfigCase('fallback_role_multi_cli_override', '', 'invalid_node_roles', {
    extraArgs: ['--node.roles=["migrator","ui"]'],
  }),
  { name: 'signal_sigterm', kind: 'signal', signal: 'TERM', expectedExitCode: 143 },
  { name: 'signal_sigint', kind: 'signal', signal: 'INT', expectedExitCode: 130 },
];
