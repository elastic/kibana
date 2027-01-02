/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Command registry - the main command registry instance and related utilities
export * from './registry';
export type {
  ESQLColumnData,
  ESQLCommandSummary,
  ESQLCommandSummaryContext,
  FieldSummary,
} from './registry/types';
export type { IAdditionalFields } from './registry/registry';
export { UnmappedFieldsStrategy } from './registry/types';
export { getUnmappedFieldsStrategy } from './definitions/utils/settings';

// Command definitions - constants, types, and utilities for defining commands
export * from './definitions/constants';
export * from './definitions/types';
export * from './definitions/all_operators';
export * from './definitions/utils/promql';
export * from './definitions/utils/named_subqueries';
export { inlineCasts as inlineCastsMapping } from '@elastic/esql-definitions/inline-cast';

// Utilities from definitions
export { ESQL_APPLY_TEXT_REPLACEMENT_COMMAND } from './registry/constants';
export { METADATA_FIELDS } from './registry/options/metadata';
export { DESCRIBE_COLUMNS } from './registry/describe';
export { getRecommendedQueriesTemplates } from './registry/options/recommended_queries';
export type { QueryTemplate } from './registry/options/recommended_queries';
export {
  TIME_SYSTEM_PARAMS,
  GEOTILE_PRECISION_PARAM,
  GEOHEX_PRECISION_PARAM,
  GEOHASH_PRECISION_PARAM,
  GEOTILE_PRECISION_SYSTEM_PARAM,
  GEOHEX_PRECISION_SYSTEM_PARAM,
  GEOHASH_PRECISION_SYSTEM_PARAM,
  GEO_PRECISION_SYSTEM_PARAMS,
  GEO_PRECISION_SYSTEM_PARAM_DESCRIPTIONS,
} from './definitions/utils/literals';
export { withAutoSuggest } from './definitions/utils/autocomplete/helpers';
export { getIndexSourcesFromQuery, shouldBeQuotedSource } from './definitions/utils/sources';
export { getPromqlBracketsToClose } from './definitions/utils/ast';
export { isFunctionAvailableAtLocation } from './definitions/utils/functions';
export { escapeEsqlColumnName } from './definitions/utils/columns';
export { matchesWildcardPattern } from './definitions/utils/regex';
export { deriveQueryFieldNames } from './registry/highlight/utils';
export {
  Commands as CommandNames,
  Functions as FunctionNames,
  Settings as SettingNames,
} from './definitions/keywords';
