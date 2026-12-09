/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export {
  getReportingEndpoint,
  permissionsPolicyConfig,
  permissionsPolicyDirectiveSettings,
} from './config';
export type { PermissionsPolicyConfigType, PermissionsPolicyDirectiveSetting } from './config';
export { PermissionsPolicyDirectives, defaultRules } from './permissions_policy_directives';
export type { PermissionsPolicyDirectiveName } from './permissions_policy_directives';
export { addReportToParameter } from './report_to_parameter';
export {
  analyzeLegacyPolicy,
  describeLegacyPolicyMigration,
  KNOWN_PERMISSIONS_POLICY_DIRECTIVES,
} from './legacy_policy';
export type { LegacyPolicyAnalysis, LegacyPolicyMigration } from './legacy_policy';
