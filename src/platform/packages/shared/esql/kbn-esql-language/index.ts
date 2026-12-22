/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { INDEX_PATTERN_COMMANDS, TRANSFORMATIONAL_COMMANDS } from './src/constants';

// Commands and definitions
export { esqlCommandRegistry } from './src/commands/registry';
export { ESQL_APPLY_TEXT_REPLACEMENT_COMMAND } from './src/commands/registry/constants';
export { DESCRIBE_COLUMNS } from './src/commands/registry/describe';
export { deriveQueryFieldNames } from './src/commands/registry/highlight/utils';
export { getRecommendedQueriesTemplates } from './src/commands/registry/options/recommended_queries';
export type { QueryTemplate } from './src/commands/registry/options/recommended_queries';
export type { IAdditionalFields } from './src/commands/registry/registry';
export type {
  ESQLColumnData,
  ESQLCommandSummary,
  ESQLCommandSummaryContext,
  FieldSummary,
} from './src/commands/registry/types';
// Used by the ES|QL definition generation scripts in @kbn/esql-scripts
export { Location } from './src/commands/registry/types';

export {
  comparisonFunctions,
  logicalOperators,
  nullCheckOperators,
  operatorsDefinitions,
} from './src/commands/definitions/all_operators';
export {
  COORDINATOR_LOOKUP_JOIN_PREFIX,
  FULL_TEXT_SEARCH_FUNCTIONS,
  GEOHASH_PRECISION_PARAM,
  GEOHEX_PRECISION_PARAM,
  GEOTILE_PRECISION_PARAM,
  TIME_SYSTEM_PARAMS,
} from './src/commands/definitions/constants';
export { EsqlCommandNames as CommandNames } from './src/commands/definitions/generated/commands/commands';
export { EsqlFunctionNames as FunctionNames } from './src/commands/definitions/generated/function_names';
export { EsqlSettingNames as SettingNames } from './src/commands/definitions/generated/settings';
export {
  FunctionDefinitionTypes,
  PromQLFunctionDefinitionTypes,
  isNumericType,
} from './src/commands/definitions/types';
export type {
  ESQLMessage,
  ElasticsearchCommandDefinition,
  FunctionDefinition,
  FunctionParameter,
  FunctionParameterType,
  PromQLESFunctionDefinition,
  Signature,
} from './src/commands/definitions/types';
export { getPromqlBracketsToClose } from './src/commands/definitions/utils/ast';
export { escapeEsqlColumnName } from './src/commands/definitions/utils/columns';
export {
  getNamedSubqueries,
  getReferencedNamedSubqueries,
  resolveNamedSubquerySources,
} from './src/commands/definitions/utils/named_subqueries';
export type { NamedSubquery } from './src/commands/definitions/utils/named_subqueries';
export { getIndexFromPromQLParams } from './src/commands/definitions/utils/promql';
export { matchesWildcardPattern } from './src/commands/definitions/utils/regex';
export { getUnmappedFieldsStrategy } from './src/commands/definitions/utils/settings';
export {
  getIndexSourcesFromQuery,
  shouldBeQuotedSource,
} from './src/commands/definitions/utils/sources';
export { inlineCasts as inlineCastsMapping } from '@elastic/esql-definitions/inline-cast';

// Language features
export { suggest } from './src/language/autocomplete/autocomplete';
export { getQuickFixesForMessage } from './src/language/code_actions';
export type { EsqlCodeAction } from './src/language/code_actions';
export { getDocumentHighlightItems } from './src/language/document_highlight';
export { getHoverItem } from './src/language/hover';
export { inlineSuggest } from './src/language/inline_suggestions/inline_suggest';
export { getSignatureHelp } from './src/language/signature_help';
export { validateQuery } from './src/language/validation/validation';
export type { ValidationOptions } from './src/language/validation/types';
