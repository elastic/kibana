/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export {
  createDefaultVitestReporters,
  createVitestNodeConfig,
  getDefaultNodeSetupFiles,
  VITEST_COVERAGE_DIR,
  VITEST_FS_MODULE_CACHE_PATH,
  VITEST_TEST_EXCLUDE,
  VITEST_TEST_INCLUDE,
} from './src/create_vitest_node_config';
export type { VitestNodeConfigOverrides } from './src/create_vitest_node_config';

export {
  extractMockedKbnPackages,
  getFlattenableBarrelKey,
  getKbnPackageMap,
  GLOBAL_MOCKED_BARREL_TARGETS,
  inlineComputedEnumValues,
  kbnAssetsPlugin,
  KbnBarrelFlattener,
  kbnBarrelFlattenPlugin,
  kbnImportReportPlugin,
  kbnResolverPlugin,
  kbnSyntaxTransformsPlugin,
  resolveEuiTestEnvImport,
  resolveFilesystemTarget,
  resolveKbnPackageImport,
  rewriteLazyObjects,
  splitQuery,
  transformKbnSyntax,
} from './src/plugins';
export type { BarrelAnalysis, BarrelExportTarget } from './src/plugins';

export {
  CiStatsVitestReporter,
  CompletionSentinelReporter,
  DEFAULT_TEST_GROUP_TYPE_VITEST_UNIT,
  escapeCdata,
  formatSerializedError,
  getAncestorTitles,
  getJunitReportPath,
  getUniqueJunitReportPath,
  JUnitVitestReporter,
  prettifyCommandLine,
  SlowTestVitestReporter,
  XmlElement,
} from './src/reporters';
export type {
  CiStatsVitestReporterOptions,
  JUnitVitestReporterOptions,
  SlowTestRecord,
  SlowTestReporterOptions,
  VitestCompletionSummary,
} from './src/reporters';

export {
  getCheckpointKey,
  isConfigCompleted,
  isInBuildkite,
  markConfigCompleted,
  markConfigCompletedSync,
} from './src/buildkite_checkpoint';

export {
  annotateConfigWithShard,
  expandShardedConfigs,
  getShardCountForConfig,
  loadShardConfig,
  parseShardAnnotation,
  resetShardConfigCache,
  SHARD_ANNOTATION_SEP,
} from './src/shard_config';
export type { ShardAnnotation, ShardMap } from './src/shard_config';

export {
  findVitestConfig,
  getTestsForVitestConfig,
  getVitestConfigs,
  isRootWorkspaceVitestConfig,
  VITEST_CONFIG_NAMES,
} from './src/configs';
export type {
  DuplicateVitestTestFile,
  JestVitestOverlap,
  VitestConfigsSummary,
  VitestConfigWithTests,
} from './src/configs';

export { runVitest } from './src/run';
export {
  executeVitestValidation,
  runVitestContract,
  VITEST_LABEL,
  VITEST_LOG_PREFIX,
} from './src/run_contract';
export type { VitestValidationResult } from './src/run_contract';

export {
  BoundedOutputTracker,
  createVitestBatches,
  evaluateBatchOutcome,
  runVitestAll,
  VITEST_ALL_FAILURE_EXIT_CODE,
} from './src/run_all';
export type { VitestBatchItem, VitestBatchRunResult } from './src/run_all';

export { runMoonVitestProject } from './src/run_moon_project';
export { parseMoonVitestOutput, runVitestViaMoon } from './src/run_vitest_via_moon';
export type {
  MoonVitestProgress,
  MoonVitestResult,
  MoonVitestTaskResult,
  VitestFailedTest,
} from './src/run_vitest_via_moon';

export { runCheckVitestConfigsCli } from './src/run_check_vitest_configs_cli';
export {
  evaluateVitestScenario,
  runVitestNegative,
  VITEST_NEGATIVE_SCENARIOS,
} from './src/run_negative';
export type {
  VitestNegativeScenario,
  VitestScenarioEvaluation,
  VitestScenarioOutcome,
} from './src/run_negative';

export {
  createImportReport,
  findImportChains,
  getPackageName,
} from './src/import_report/import_report';
export type {
  FindKibanaModuleId,
  ImportChain,
  ImportRecord,
  ImportReport,
  PackageImports,
  TestFileImports,
} from './src/import_report/import_report';
export { runVitestImportReportCli } from './src/import_report/run_vitest_import_report_cli';
