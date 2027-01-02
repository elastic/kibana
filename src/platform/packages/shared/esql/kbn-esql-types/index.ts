/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export {
  ESQLVariableType,
  EsqlControlType,
  VariableNamePrefix,
  type ESQLControlVariable,
  type PublishesESQLVariable,
  type PublishesESQLVariables,
  type StaticESQLControl,
  type QueryESQLControl,
  apiPublishesESQLVariable,
  apiPublishesESQLVariables,
  controlHasVariableName,
  isStaticESQLControl,
  isQueryESQLControl,
} from './src/variables_types';

export {
  type IndicesAutocompleteResult,
  type IndexAutocompleteItem,
  type ResolveIndexResponse,
  type ESQLSourceResult,
  type EsqlView,
  type EsqlViewsResult,
  type EsqlDataset,
  type EsqlDatasetsResult,
} from './src/sources_autocomplete_types';

export {
  type RecommendedQuery,
  type RecommendedField,
  type ESQLRegistrySolutionId,
  ESQL_CLASSIC_SOLUTION_ID,
} from './src/extensions_autocomplete_types';

export {
  type InferenceEndpointsAutocompleteResult,
  type InferenceEndpointAutocompleteItem,
} from './src/inference_endpoint_autocomplete_types';

export {
  REGISTRY_EXTENSIONS_ROUTE,
  SOURCES_AUTOCOMPLETE_ROUTE,
  SOURCES_AUTOCOMPLETE_PATHS,
  SOURCES_BY_NAME_ROUTE,
  JOIN_INDICES_AUTOCOMPLETE_ROUTE,
  TIMESERIES_INDICES_AUTOCOMPLETE_ROUTE,
  TIMEFIELD_ROUTE,
  VIEWS_ROUTE,
  VIEWS_BULK_DELETE_ROUTE,
  DATASETS_ROUTE,
  ESQL_VIEWS_FEATURE_ID,
  ESQL_VIEWS_CAPABILITIES,
  NL_TO_ESQL_ROUTE,
  SUGGEST_FIX_ROUTE,
  OPTIMIZE_QUERY_ROUTE,
  EXPLAIN_ERROR_ROUTE,
  AI_AVAILABILITY_ROUTE,
  NO_AI_CONNECTOR_ERROR_CODE,
  SOURCE_INFO_ROUTE,
  FIX_WITH_AI_COMMAND_ID,
  SOURCES_TYPES,
  LOOKUP_INDEX_CREATE_ROUTE,
  LOOKUP_INDEX_UPDATE_ROUTE,
  LOOKUP_INDEX_RECREATE_ROUTE,
  LOOKUP_INDEX_PRIVILEGES_ROUTE,
  LOOKUP_INDEX_UPDATE_MAPPINGS_ROUTE,
  ACTION_EDIT_LOOKUP_INDEX,
} from './src/constants';

export type {
  NlToEsqlResultStatus,
  NlToEsqlStage,
  NlToEsqlCode,
  NlToEsqlResponse,
  NlToEsqlErrorAttributes,
} from './src/nl_to_esql_types';

export { type EditLookupIndexContentContext } from './src/lookup_index_editor_types';

export {
  type ESQLTelemetryCallbacks,
  ControlTriggerSource,
  QuerySource,
  TelemetryControlCancelledReason,
  type TelemetryQuerySubmittedProps,
  type TelemetryLatencyProps,
} from './src/esql_telemetry_types';

export type { OptimizeQueryResponse } from './src/optimize_query_types';

export { type ESQLQueryStats, type ESQLControlsContext } from './src/editor_types';
export {
  type ESQLCallbacks,
  type PartialFieldsMetadataClient,
  type ESQLFieldWithMetadata,
  type ESQLFullTextMatch,
  type EsqlFieldType,
  esqlFieldTypes,
  KQL_TYPE_TO_KIND_MAP,
} from './src/editor_types';
