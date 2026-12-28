/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const REGISTRY_EXTENSIONS_ROUTE = '/internal/esql_registry/extensions/';
export const SOURCES_AUTOCOMPLETE_ROUTE = '/internal/esql/autocomplete/sources/';
export const SOURCES_AUTOCOMPLETE_PATHS = {
  all: `${SOURCES_AUTOCOMPLETE_ROUTE}all`,
  local: `${SOURCES_AUTOCOMPLETE_ROUTE}local`,
  remote: `${SOURCES_AUTOCOMPLETE_ROUTE}remote`,
} as const;
export const SOURCES_BY_NAME_ROUTE = '/internal/esql/sources/by_name';
export const JOIN_INDICES_AUTOCOMPLETE_ROUTE = '/internal/esql/autocomplete/join/indices';
export const TIMESERIES_INDICES_AUTOCOMPLETE_ROUTE =
  '/internal/esql/autocomplete/timeseries/indices';
export const TIMEFIELD_ROUTE = '/internal/esql/get_timefield';
export const SOURCE_INFO_ROUTE = '/internal/esql/source_info';
export const VIEWS_ROUTE = '/internal/esql/views';
export const VIEWS_BULK_DELETE_ROUTE = `${VIEWS_ROUTE}/_bulk_delete`;
export const DATASETS_ROUTE = '/internal/esql/datasets';

/** Id of the Elasticsearch feature (and UI capabilities key) registered by the ES|QL Views plugin. */
export const ESQL_VIEWS_FEATURE_ID = 'esqlViews';
/** UI capabilities exposed under {@link ESQL_VIEWS_FEATURE_ID}, each backed by ES|QL view index privileges. */
export const ESQL_VIEWS_CAPABILITIES = {
  read: 'read',
  create: 'create',
  edit: 'edit',
  delete: 'delete',
} as const;
export const NL_TO_ESQL_ROUTE = '/internal/esql/nl_to_esql';
export const SUGGEST_FIX_ROUTE = '/internal/esql/suggest_fix';
export const OPTIMIZE_QUERY_ROUTE = '/internal/esql/optimize_query';
export const EXPLAIN_ERROR_ROUTE = '/internal/esql/explain_error';
/** Whether the current user can use the editor's AI features. */
export const AI_AVAILABILITY_ROUTE = '/internal/esql/ai_availability';
export const NO_AI_CONNECTOR_ERROR_CODE = 'no_ai_connector';
export const FIX_WITH_AI_COMMAND_ID = 'esql.fixWithAI';

const LOOKUP_INDEX_ROUTE = '/internal/esql/lookup_index';
export const LOOKUP_INDEX_CREATE_ROUTE = `${LOOKUP_INDEX_ROUTE}/create`;
export const LOOKUP_INDEX_UPDATE_ROUTE = `${LOOKUP_INDEX_ROUTE}/update`;
export const LOOKUP_INDEX_RECREATE_ROUTE = `${LOOKUP_INDEX_ROUTE}/recreate`;
export const LOOKUP_INDEX_PRIVILEGES_ROUTE = `${LOOKUP_INDEX_ROUTE}/privileges`;
export const LOOKUP_INDEX_UPDATE_MAPPINGS_ROUTE = `${LOOKUP_INDEX_ROUTE}/update_mappings`;

/** Id of the UI action that opens the lookup index editor; registered only when the editor is available. */
export const ACTION_EDIT_LOOKUP_INDEX = 'ACTION_EDIT_LOOKUP_INDEX';

export enum SOURCES_TYPES {
  INDEX = 'Index',
  TIMESERIES = 'Timeseries',
  INTEGRATION = 'Integration',
  ALIAS = 'Alias',
  DATA_STREAM = 'Data Stream',
  LOOKUP = 'Lookup',
  WIRED_STREAM = 'Wired Stream',
  CLASSIC_STREAM = 'Classic Stream',
  QUERY_STREAM = 'Query Stream',
  EXTERNAL = 'External data',
  VIEW = 'View',
}
