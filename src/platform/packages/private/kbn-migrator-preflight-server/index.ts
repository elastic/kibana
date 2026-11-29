/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { getConfigPath, hasConfigPath, isPlainRecord } from './src/config_path';
export {
  MIGRATOR_MANIFEST_SCHEMA_VERSION,
  loadManifestFromFile,
  validateMigratorManifest,
  type AppliedEnablementAlias,
  type ConditionalPredicate,
  type CustomEnablementDeprecation,
  type DeprecatedEnablementAlias,
  type ManifestLoadResult,
  type ManifestPluginEntry,
  type ManifestSavedObjectTypeEntry,
  type MigratorManifest,
  type PluginEnablementDeprecation,
} from './src/manifest';
export {
  VALID_SERVERLESS_MODES,
  validatePreflightConfig,
  type ConfigValidationResult,
  type ServerlessMode,
  type ValidatePreflightConfigInput,
} from './src/config_validator';
export {
  resolveActivePluginsAndIndices,
  type ActivePrefixTypes,
  type PluginResolutionResult,
  type ResolveActivePluginsInput,
} from './src/plugin_resolver';
export { loadTlsOptions, type TlsLoadResult } from './src/tls_loader';
export {
  assertGetOnlyMethod,
  createEsReadOnlyClient,
  parseElasticsearchConfig,
  sendReadOnlyHttpRequest,
  type CreateEsReadOnlyClientOptions,
  type EsHttpResponse,
  type EsReadOnlyClient,
  type EsTransportRequestParams,
  type ParseElasticsearchConfigResult,
  type ParsedElasticsearchConfig,
} from './src/es_client';
export {
  verifyPrefixResponse,
  verifyZdtIndices,
  type PrefixVerificationTiming,
  type VerifyPrefixResponseInput,
  type VerifyPrefixResponseResult,
  type VerifyZdtIndicesInput,
  type VerifyZdtIndicesResult,
} from './src/zdt_verifier';
export {
  ECS_VERSION,
  buildEcsLogRecord,
  collectSecretsFromConfig,
  redactSensitiveText,
  writeEcsLog,
  type EcsLogOptions,
  type EcsLogRecord,
} from './src/ecs_logger';
export {
  buildOtlpResourceAttributes,
  type BuildOtlpResourceAttributesInput,
  type OtlpAttributes,
  type OtlpAttributeValue,
} from './src/otlp_resources';
export {
  DEFAULT_OTLP_EXPORT_TIMEOUT_MS,
  MIGRATION_METER_SCOPE,
  MIGRATION_MIGRATOR_ATTR,
  MIGRATION_TIME_METRIC_DESCRIPTION,
  MIGRATION_TIME_METRIC_NAME,
  MIGRATION_TIME_METRIC_UNIT,
  buildOtlpJsonPayload,
  exportMigrationMetrics,
  resolveOtlpExporters,
  type ExportMigrationMetricsInput,
  type OtlpProtocol,
  type OtlpTemporality,
  type ResolvedOtlpExporter,
} from './src/otlp_exporter';
export {
  resolveEcsServiceVersion,
  runMigratorPreflight,
  type RunMigratorPreflightInput,
  type RunMigratorPreflightResult,
} from './src/run_preflight';
