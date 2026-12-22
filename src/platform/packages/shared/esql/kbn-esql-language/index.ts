/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { createEditorLocationMapper } from './src/language/shared/editor_locations';
export { INDEX_PATTERN_COMMANDS, TRANSFORMATIONAL_COMMANDS } from './src/constants';

export {
  COORDINATOR_LOOKUP_JOIN_PREFIX,
  CommandNames,
  DESCRIBE_COLUMNS,
  ESQL_APPLY_TEXT_REPLACEMENT_COMMAND,
  FULL_TEXT_SEARCH_FUNCTIONS,
  FunctionDefinitionTypes,
  FunctionNames,
  GEOHASH_PRECISION_PARAM,
  GEOHEX_PRECISION_PARAM,
  GEOTILE_PRECISION_PARAM,
  PromQLFunctionDefinitionTypes,
  SettingNames,
  TIME_SYSTEM_PARAMS,
  comparisonFunctions,
  deriveQueryFieldNames,
  escapeEsqlColumnName,
  esqlCommandRegistry,
  getIndexFromPromQLParams,
  getIndexSourcesFromQuery,
  findNamedSubqueryForSource,
  getNamedSubqueries,
  getPromqlBracketsToClose,
  getRecommendedQueriesTemplates,
  getReferencedNamedSubqueries,
  getUnmappedFieldsStrategy,
  inlineCastsMapping,
  isNumericType,
  logicalOperators,
  matchesWildcardPattern,
  nullCheckOperators,
  operatorsDefinitions,
  resolveNamedSubquerySources,
  shouldBeQuotedSource,
} from './src/commands';
export type {
  ESQLColumnData,
  ESQLCommandSummary,
  ESQLCommandSummaryContext,
  ESQLMessage,
  ElasticsearchCommandDefinition,
  FieldSummary,
  FunctionDefinition,
  FunctionParameter,
  FunctionParameterType,
  IAdditionalFields,
  NamedSubquery,
  PromQLESFunctionDefinition,
  QueryTemplate,
  Signature,
} from './src/commands';

export {
  getDocumentHighlightItems,
  getHoverItem,
  getQuickFixesForMessage,
  getSignatureHelp,
  inlineSuggest,
  suggest,
  validateQuery,
} from './src/language';
export type { EsqlCodeAction, ValidationOptions } from './src/language';

// Used by the ES|QL definition generation scripts in @kbn/esql-scripts
export { Location } from './src/commands/registry/types';
