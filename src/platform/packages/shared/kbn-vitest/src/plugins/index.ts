/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export {
  getKbnPackageMap,
  kbnResolverPlugin,
  resolveEuiTestEnvImport,
  resolveFilesystemTarget,
  resolveKbnPackageImport,
  splitQuery,
} from './kbn_resolver_plugin';
export { kbnAssetsPlugin } from './kbn_assets_plugin';
export {
  inlineComputedEnumValues,
  kbnSyntaxTransformsPlugin,
  rewriteLazyObjects,
  transformKbnSyntax,
} from './kbn_syntax_transforms_plugin';
export {
  extractMockedKbnPackages,
  getFlattenableBarrelKey,
  GLOBAL_MOCKED_BARREL_TARGETS,
  KbnBarrelFlattener,
  kbnBarrelFlattenPlugin,
} from './kbn_barrel_flatten_plugin';
export type { BarrelAnalysis, BarrelExportTarget } from './kbn_barrel_flatten_plugin';
export { kbnImportReportPlugin } from './kbn_import_report_plugin';
