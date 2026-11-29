/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export {
  createRootWithSettings,
  getSupertest,
  createRoot,
  createRootWithCorePlugins,
  createTestServers,
  request,
} from './create_root';

export { createTestServerlessInstances, createServerlessKibana } from './create_serverless_root';

export type {
  TestServerlessUtils,
  TestServerlessESUtils,
  TestServerlessKibanaUtils,
} from './create_serverless_root';

export type { HttpMethod, TestElasticsearchUtils, TestKibanaUtils, TestUtils } from './create_root';

export {
  MIGRATOR_MANIFEST_SCHEMA_VERSION,
  CONDITIONAL_REGISTRATION_PREDICATES,
  APPLIED_ENABLEMENT_ALIASES,
  CUSTOM_ENABLEMENT_DEPRECATIONS,
  buildMigratorManifest,
  serializeMigratorManifest,
} from './migrator_manifest';
export type {
  ConditionalPredicate,
  AppliedEnablementAlias,
  CustomEnablementDeprecation,
  DeprecatedEnablementAlias,
  ManifestPluginEntry,
  ManifestSavedObjectTypeEntry,
  MigratorManifest,
  BuildMigratorManifestInput,
} from './migrator_manifest';

export {
  generateMigratorManifest,
  parseGenerateMigratorManifestCliArgs,
  runGenerateMigratorManifestCli,
} from './generate_migrator_manifest';
export type {
  GenerateMigratorManifestOptions,
  GenerateMigratorManifestResult,
  MigratorManifestCliArgs,
} from './generate_migrator_manifest';
